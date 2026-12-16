// Verificador PostgreSQL del POS (fase 7): pedidos anticipados y un solo turno de caja por turno de sucursal.
// Captura en la tablet con anticipo (mitad a total), fechas, precios, cupo diario de natas, calendario de
// todas las sucursales (celular solo de la propia), confirmación y rechazo de producción, envío ligado a un
// traspaso (también sin litros), recepción, entrega cobrando el resto, devolución del anticipo, cancelación
// con administrador y efecto en el efectivo esperado del corte.
// Exige la base local aislada pedidos_anticipados_test. Usa nombres únicos por corrida y es repetible.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { InventarioProduccionService } from '../dist/modules/inventario-produccion/inventario-produccion.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosPedidosService } from '../dist/modules/pos/pos-pedidos.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { HorariosService } from '../dist/modules/sucursales/horarios.service.js';
import { TraspasosService } from '../dist/modules/traspasos/traspasos.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/pedidos_anticipados_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado pedidos_anticipados_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const caja = new PosCajaService(prisma, auth, config);
const pedidos = new PosPedidosService(prisma, caja, config);
const horarios = new HorariosService(prisma);
const produccion = new InventarioProduccionService(prisma);
const traspasos = new TraspasosService(prisma);

const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const dia = (n) => new Date(new Date(`${hoy}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const conteo = (pares) => pares.map(([saborId, litros]) => ({ saborId, litros }));

try {
  // Corridas anteriores: sus pedidos abiertos se cancelan para liberar el cupo de natas (los pagos no se borran).
  await prisma.pedidoAnticipado.updateMany({ where: { estado: { in: ['PENDIENTE', 'CONFIRMADO', 'EN_CAMINO', 'EN_SUCURSAL'] } }, data: { estado: 'CANCELADO' } });
  const fresa = await prisma.sabor.create({ data: { nombre: `Pedidos ${s} Fresa` } });
  const ciruela = await prisma.sabor.create({ data: { nombre: `Pedidos ${s} Ciruela` } }); // no está en el surtido: igual se puede pedir
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Pedidos ${s} Colibrí` } });
  const otra = await prisma.sucursal.create({ data: { nombre: `Pedidos ${s} Carranza` } });
  for (const { id } of [sucursal, otra]) {
    await prisma.stockObjetivoSucursal.create({ data: { sucursalId: id, saborId: fresa.id, litros: 20 } });
    await horarios.guardar(id, { horarios: [{ turno: 'MATUTINO', inicio: '00:00', fin: '23:58' }, { turno: 'VESPERTINO', inicio: '23:58', fin: '24:00' }] });
  }
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto) => prisma.usuarioInterno.create({ data: {
    nombre: `${nombre} ${s}`, username: `verif-pedidos-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] },
  } });
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915');
  const rosa = await usuario('Rosa', 'CAPTURISTA_SUCURSAL', '482916');
  const adminFila = await usuario('Admin', 'ADMIN_GENERAL', 'clave-admin-segura-123');
  const admin = { id: adminFila.id, nombre: adminFila.nombre, username: adminFila.username, repartidorId: null, roles: ['ADMIN_GENERAL'], permissions: [] };
  const autorizacion = { username: adminFila.username, password: 'clave-admin-segura-123' };
  const tablet = async (sucursalId, persona, pin, ip) => {
    const alta = await terminales.crear(sucursalId, `Caja pedidos ${ip}`, admin.id);
    const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, ip)).token);
    const cajera = (await terminales.autenticarSesion(terminal, (await terminales.iniciarSesion(terminal, persona.username, pin)).sesionToken)).user;
    return { terminal, cajera };
  };
  const { terminal, cajera } = await tablet(sucursal.id, ana, '482915', '10.9.1.1');
  const { terminal: terminalOtra, cajera: cajeraOtra } = await tablet(otra.id, rosa, '482916', '10.9.1.2');

  // 1) Catálogo: los productos de pedido; las natas no se venden en mostrador.
  const litro = await catalogo.crearProducto({ nombre: `Pedidos ${s} Litro sin azúcar`, categoriaId: CATEGORIA.LITRO, requiereSabor: true, precioBase: '120', pedidoAnticipado: true });
  const natas = await catalogo.crearProducto({ nombre: `Pedidos ${s} Natas ½ kg`, categoriaId: CATEGORIA.EXTRA, requiereSabor: false, precioBase: '90', pedidoAnticipado: true, ventaMostrador: false, kgNatas: '0.5' });
  await catalogo.reemplazarPreciosSucursal(litro.id, [{ sucursalId: otra.id, precio: '130' }]);
  const mostrador = await catalogo.catalogoTerminal(terminal);
  assert.ok(mostrador.productos.some((p) => p.id === litro.id) && !mostrador.productos.some((p) => p.id === natas.id), 'Las natas son solo por pedido');
  const paraPedir = await pedidos.catalogo(terminal);
  assert.deepEqual(paraPedir.productos.filter((p) => [litro.id, natas.id].includes(p.id)).map((p) => [p.precio, p.kgNatas]), [['120.00', null], ['90.00', '0.500']]);
  assert.ok(paraPedir.sabores.some((x) => x.id === ciruela.id), 'Se pide de cualquier sabor activo');
  // Un producto puede cobrar lo mismo que otro en cada sucursal (litro sin azúcar = litro en envase, distinto en San Fernando).
  const envase = await catalogo.crearProducto({ nombre: `Pedidos ${s} Litro envase`, categoriaId: CATEGORIA.LITRO, requiereSabor: true, precioBase: '100' });
  await catalogo.reemplazarPreciosSucursal(envase.id, [{ sucursalId: otra.id, precio: '110' }]);
  const sinAzucar = await catalogo.crearProducto({ nombre: `Pedidos ${s} Sin azúcar`, categoriaId: CATEGORIA.PEDIDO_ANTICIPADO, requiereSabor: true, precioBase: '1', pedidoAnticipado: true, ventaMostrador: false, precioIgualAId: envase.id });
  assert.deepEqual(sinAzucar.precioIgualA, { id: envase.id, nombre: envase.nombre });
  await assert.rejects(catalogo.crearProducto({ nombre: `Pedidos ${s} Cadena`, categoriaId: CATEGORIA.EXTRA, requiereSabor: false, precioBase: '1', precioIgualAId: sinAzucar.id }), /precio propio/);
  await assert.rejects(catalogo.actualizarProducto(sinAzucar.id, { precioIgualAId: sinAzucar.id }), /propio precio/);
  assert.equal(paraPedir.productos.find((p) => p.id === sinAzucar.id), undefined);
  const precioSinAzucar = async (t) => (await pedidos.catalogo(t)).productos.find((p) => p.id === sinAzucar.id).precio;
  assert.deepEqual([await precioSinAzucar(terminal), await precioSinAzucar(terminalOtra)], ['100.00', '110.00']);
  assert.deepEqual([paraPedir.primeraFecha, paraPedir.fechaSugerida], [dia(1), dia(2)]);

  // 2) Sin turno abierto no se captura (el anticipo entra al corte).
  const base = (extra = {}) => ({
    uuid: randomUUID(), clienteNombre: 'Lupita Pérez', clienteCelular: '5512345678', fechaEntrega: dia(3),
    detalles: [{ productoId: litro.id, saborId: ciruela.id, cantidad: 2, precioUnitario: '120.00' }], anticipo: { metodo: 'EFECTIVO', monto: '120.00' }, ...extra,
  });
  await assert.rejects(pedidos.crear(terminal, cajera, base()), /Abre tu turno/);
  await caja.abrir(terminal, cajera, { uuid: randomUUID(), fondoInicial: '500', conteo: conteo([[fresa.id, '20']]) });
  await caja.abrir(terminalOtra, cajeraOtra, { uuid: randomUUID(), fondoInicial: '300', conteo: conteo([[fresa.id, '20']]) });

  // 3) Validaciones: anticipo de la mitad al total, fecha desde mañana, precio vigente, sabor.
  await assert.rejects(pedidos.crear(terminal, cajera, base({ anticipo: { metodo: 'EFECTIVO', monto: '119.99' } })), /anticipo debe ser de \$120\.00/);
  await assert.rejects(pedidos.crear(terminal, cajera, base({ anticipo: { metodo: 'EFECTIVO', monto: '240.01' } })), /anticipo/);
  await assert.rejects(pedidos.crear(terminal, cajera, base({ fechaEntrega: hoy })), /a partir de mañana/);
  await assert.rejects(pedidos.crear(terminal, cajera, base({ fechaEntrega: '2027-02-31' })), /no existe en el calendario/);
  assert.equal((await pedidos.calendario(dia(79), dia(79), { todos: false })).pedidos.every((p) => p.clienteCelular === null), true);
  await assert.rejects(pedidos.crear(terminal, cajera, base({ fechaEntrega: dia(91) })), /a partir de mañana/);
  await assert.rejects(pedidos.crear(terminal, cajera, base({ detalles: [{ productoId: litro.id, saborId: ciruela.id, cantidad: 1, precioUnitario: '130.00' }] })), /cambió a \$120\.00/);
  await assert.rejects(pedidos.crear(terminal, cajera, base({ detalles: [{ productoId: litro.id, cantidad: 1, precioUnitario: '120.00' }] })), /Elige un sabor/);

  // 4) Captura correcta; reenviar el mismo uuid devuelve el mismo pedido.
  const datosA = base();
  const a = (await pedidos.crear(terminal, cajera, datosA)).pedido;
  assert.deepEqual([a.estado, a.total, a.anticipo, a.resto, a.detalles[0].sabor], ['PENDIENTE', '240.00', '120.00', '120.00', ciruela.nombre]);
  const reenvio = await pedidos.crear(terminal, cajera, datosA);
  assert.deepEqual([reenvio.duplicado, reenvio.pedido.id], [true, a.id]);
  assert.ok((await pedidos.pendientes()).pendientesDeConfirmar >= 1, 'Producción ve el pedido de inmediato');

  // 5) Cupo de natas por día (1 kg): dos de ½ kg llenan el día; el tercero se rechaza; otro día sí entra.
  await pedidos.configurar('1.000');
  const conNatas = (fecha, cantidad, extra = {}) => base({ fechaEntrega: fecha, detalles: [{ productoId: natas.id, cantidad, precioUnitario: '90.00' }], anticipo: { metodo: 'TARJETA_DEBITO', monto: String(90 * cantidad) }, ...extra });
  const diaNatas = dia(80);
  const b = (await pedidos.crear(terminal, cajera, conNatas(diaNatas, 2))).pedido;
  assert.equal(b.kgNatas, '1.000');
  await assert.rejects(pedidos.crear(terminalOtra, cajeraOtra, conNatas(diaNatas, 1)), /Ya no hay cupo de natas.*quedan 0\.000 kg/);
  const c = (await pedidos.crear(terminalOtra, cajeraOtra, conNatas(dia(81), 1, { detalles: [{ productoId: natas.id, cantidad: 1, precioUnitario: '90.00' }, { productoId: litro.id, saborId: fresa.id, cantidad: 1, precioUnitario: '130.00' }], anticipo: { metodo: 'EFECTIVO', monto: '110.00' } }))).pedido;
  assert.deepEqual([c.total, c.sucursal.id], ['220.00', otra.id]);

  // 6) Calendario: todas las sucursales; el celular solo de los pedidos propios; cupo libre por día.
  const cal = await pedidos.calendario(dia(79), dia(81), { sucursalId: sucursal.id });
  assert.deepEqual(cal.dias.map((d) => [d.fecha, d.natasLibresKg]), [[dia(79), '1.000'], [diaNatas, '0.000'], [dia(81), '0.500']]);
  assert.ok(cal.dias[1].pedidos >= 1 && cal.pedidos.some((p) => p.id === b.id) && cal.pedidos.some((p) => p.id === c.id));
  assert.equal(cal.pedidos.find((p) => p.id === b.id).clienteCelular, '5512345678');
  assert.equal(cal.pedidos.find((p) => p.id === c.id).clienteCelular, null, 'El celular de otra sucursal no se muestra');
  await assert.rejects(pedidos.calendario(dia(0), dia(70), { todos: true }), /máximo 62 días/);

  // 7) Producción confirma A y rechaza B; el rechazo libera el cupo de natas.
  assert.equal((await pedidos.confirmar(a.id, admin)).estado, 'CONFIRMADO');
  await assert.rejects(pedidos.confirmar(a.id, admin), /pendiente/);
  await assert.rejects(pedidos.rechazar(b.id, 'x', admin), /motivo/);
  assert.equal((await pedidos.rechazar(b.id, 'No hay leche suficiente', admin)).motivoRechazo, 'No hay leche suficiente');
  assert.equal((await pedidos.calendario(diaNatas, diaNatas, { todos: true })).dias[0].natasLibresKg, '1.000');

  // 8) Traspaso: solo pedidos confirmados de la sucursal destino; puede ir sin litros.
  await produccion.registrarConteo({ detalles: conteo([[fresa.id, '100'], [ciruela.id, '100']]) }, admin);
  await assert.rejects(traspasos.enviar({ sucursalId: sucursal.id, detalles: [] }, admin), /al menos un sabor, un insumo o un pedido/);
  await assert.rejects(traspasos.enviar({ sucursalId: otra.id, detalles: [], pedidoIds: [a.id] }, admin), /confirmados de la sucursal destino/);
  await assert.rejects(traspasos.enviar({ sucursalId: sucursal.id, detalles: [], pedidoIds: [b.id] }, admin), /confirmados/);
  // Un traspaso cancelado regresa sus pedidos a confirmados.
  const cancelable = await traspasos.enviar({ sucursalId: sucursal.id, detalles: [], pedidoIds: [a.id] }, admin);
  assert.equal((await prisma.pedidoAnticipado.findUniqueOrThrow({ where: { id: a.id } })).estado, 'EN_CAMINO');
  await assert.rejects(pedidos.rechazar(a.id, 'Ya no se puede', admin), /no se ha enviado/);
  await traspasos.cancelar(cancelable.id, { motivo: 'Se descompuso la camioneta' }, admin);
  assert.deepEqual(Object.values(await prisma.pedidoAnticipado.findUniqueOrThrow({ where: { id: a.id }, select: { estado: true, traspasoId: true } })), ['CONFIRMADO', null]);
  const envio = await traspasos.enviar({ sucursalId: sucursal.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_4', cantidad: 1 }], pedidoIds: [a.id] }, admin);
  assert.deepEqual(envio.pedidos.map((p) => [p.id, p.estado]), [[a.id, 'EN_CAMINO']]);
  await assert.rejects(pedidos.entregar(terminal, cajera, a.id, { pagos: [{ metodo: 'EFECTIVO', monto: '120.00' }] }), /todavía no llega/);

  // 9) La tablet recibe el traspaso: el pedido queda en la sucursal y aparece por atender junto con el rechazado.
  const pendientesTablet = await traspasos.pendientesDeSucursal(sucursal.id);
  assert.deepEqual(pendientesTablet.traspasos.find((t) => t.id === envio.id).pedidos[0].detalles, [`2 × ${litro.nombre} ${ciruela.nombre}`]);
  await traspasos.recibir(envio.id, { detalles: [{ saborId: fresa.id, formato: 'CUBETA_4', cantidadRecibida: 1 }] }, cajera, sucursal.id);
  const atender = await pedidos.porAtender(sucursal.id);
  assert.deepEqual(atender.pedidos.map((p) => [p.id, p.estado]).sort(), [[a.id, 'EN_SUCURSAL'], [b.id, 'RECHAZADO']].sort());

  // 10) Entrega cobrando exactamente el resto; no se entrega dos veces.
  await assert.rejects(pedidos.entregar(terminal, cajera, a.id, { pagos: [{ metodo: 'EFECTIVO', monto: '100.00' }] }), /sumar el resto: \$120\.00/);
  await assert.rejects(pedidos.entregar(terminalOtra, cajeraOtra, a.id, { pagos: [{ metodo: 'EFECTIVO', monto: '120.00' }] }), /no encontrado en esta sucursal/);
  const entregado = (await pedidos.entregar(terminal, cajera, a.id, { pagos: [{ metodo: 'EFECTIVO', monto: '70.00' }, { metodo: 'TRANSFERENCIA', monto: '50.00' }] })).pedido;
  assert.equal(entregado.estado, 'ENTREGADO');
  await assert.rejects(pedidos.entregar(terminal, cajera, a.id, { pagos: [] }), /ya se entregó/);

  // 11) Devolución del anticipo del rechazado (sin clave) y una sola vez.
  await assert.rejects(pedidos.devolverAnticipo(terminal, cajera, a.id), /rechazado/);
  const dev = await pedidos.devolverAnticipo(terminal, cajera, b.id);
  assert.deepEqual([dev.efectivoDevuelto, dev.pedido.anticipoDevuelto], ['180.00', true]);
  await assert.rejects(pedidos.devolverAnticipo(terminal, cajera, b.id), /ya se devolvió/);

  // 12) Cancelación a petición del cliente: exige administrador y devuelve el anticipo en efectivo.
  const d = (await pedidos.crear(terminal, cajera, base({ anticipo: { metodo: 'EFECTIVO', monto: '200.00' } }))).pedido;
  await assert.rejects(pedidos.cancelar(terminal, cajera, d.id, { motivo: 'Ya no lo quiere', autorizacion: { ...autorizacion, password: 'incorrecta-123456' } }), /autorización del administrador no es válida/);
  const cancelado = await pedidos.cancelar(terminal, cajera, d.id, { motivo: 'Ya no lo quiere', autorizacion });
  assert.deepEqual([cancelado.pedido.estado, cancelado.efectivoDevuelto, cancelado.pedido.anticipoDevuelto], ['CANCELADO', '200.00', true]);
  await assert.rejects(pedidos.cancelar(terminal, cajera, d.id, { motivo: 'Otra vez', autorizacion }), /ya no se puede cancelar/);

  // 13) Corte: efectivo esperado = fondo 500 + anticipo A 120 + anticipo D 200 + liquidación 70 − devoluciones 180 − 200 = 510.
  const turno = await prisma.turnoCaja.findFirstOrThrow({ where: { terminalId: terminal.id, estado: 'ABIERTO' } });
  const resumen = await caja.resumen(turno.id);
  assert.deepEqual(resumen.pedidos, {
    anticipos: '500.00', liquidaciones: '120.00', devoluciones: '380.00',
    porMetodo: { EFECTIVO: '10.00', TARJETA_CREDITO: '0.00', TARJETA_DEBITO: '180.00', TRANSFERENCIA: '50.00' },
  });
  assert.equal(resumen.efectivoEsperado, '510.00');
  // La devolución no puede exceder el efectivo de la caja.
  const e = (await pedidos.crear(terminal, cajera, base({ anticipo: { metodo: 'TARJETA_CREDITO', monto: '240.00' } }))).pedido;
  await pedidos.rechazar(e.id, 'Sin producción ese día', admin);
  await caja.registrarMovimiento(terminal, cajera, { uuid: randomUUID(), tipo: 'RETIRO', monto: '300.00', motivo: 'Depósito' });
  await assert.rejects(pedidos.devolverAnticipo(terminal, cajera, e.id), /No hay suficiente efectivo/);

  // 14) Un solo turno de caja por turno de sucursal y día: tras cerrar antes el matutino, la caja abre el vespertino.
  const cierre = { efectivoContado: '140.00', conteo: conteo([[fresa.id, '24']]), motivoCierreAnticipado: 'Cambio de cajera', autorizacion };
  await caja.corteZ(terminal, cajera, cierre);
  const segundo = await caja.abrir(terminal, cajera, { uuid: randomUUID(), fondoInicial: '100', conteo: conteo([[fresa.id, '24']]) });
  assert.equal(segundo.turno.turnoSucursal, 'VESPERTINO', 'El matutino ya tuvo su caja');
  await caja.corteZ(terminal, cajera, { ...cierre, efectivoContado: '100.00' });
  await assert.rejects(caja.abrir(terminal, cajera, { uuid: randomUUID(), fondoInicial: '100', conteo: conteo([[fresa.id, '24']]) }), /Ya no quedan turnos del día/);
  await assert.rejects(prisma.turnoCaja.create({ data: {
    uuid: randomUUID(), terminalId: terminal.id, sucursalId: sucursal.id, usuarioId: ana.id, fondoInicial: '0', turnoSucursal: 'MATUTINO', fecha: new Date(`${hoy}T00:00:00Z`), cierreProgramadoAt: new Date(),
  } }), /ya tuvo su turno de caja|Unique constraint/);

  // 15) Los pagos de pedidos no se modifican.
  await assert.rejects(prisma.pagoPedidoAnticipado.updateMany({ where: { pedidoId: a.id }, data: { monto: '1' } }), /no se modifican/);

  await prisma.sucursal.updateMany({ where: { id: { in: [sucursal.id, otra.id] } }, data: { activo: false } });
  console.log('verify-pedidos-anticipados-db: OK');
} finally {
  await prisma.$disconnect();
}
