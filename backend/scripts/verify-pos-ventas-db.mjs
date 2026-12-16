// Verificador PostgreSQL del POS (fase 2): registro de ventas con precios por sucursal,
// sabores del surtido, promoción de regalo, 2x1 en hielitos, pagos mixtos, idempotencia, folios,
// inmutabilidad, orden de cajeras por uso y datos del ticket. Exige la base local
// aislada pos_terminales_test y limpia lo que crea.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/pos_terminales_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado pos_terminales_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const created = { sabores: [], sucursales: [], usuarios: [], productos: [], terminales: [] };
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const ventas = new PosVentasService(prisma, new PosCajaService(prisma, auth, config));

async function expectReject(promise, pattern, label) {
  try { await promise; } catch (error) {
    const message = String(error?.message ?? error);
    if (pattern && !pattern.test(message)) throw new Error(`${label}: mensaje inesperado: ${message}`, { cause: error });
    return error;
  }
  throw new Error(`${label}: la operación se aceptó`);
}

let regaloPrevio = null;
try {
  // Si la base aislada ya tiene un regalo predeterminado, se libera mientras dura la prueba.
  regaloPrevio = await prisma.productoPos.findFirst({ where: { regaloPredeterminado: true }, select: { id: true } });
  if (regaloPrevio) await prisma.productoPos.update({ where: { id: regaloPrevio.id }, data: { regaloPredeterminado: false } });

  const [fresa, apagado, mango] = await Promise.all(['Fresa', 'Apagado', 'Mango'].map((nombre) => prisma.sabor.create({ data: { nombre: `Venta ${s} ${nombre}` } })));
  created.sabores.push(fresa.id, apagado.id, mango.id);
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Venta ${s} Colibrí` } });
  created.sucursales.push(sucursal.id);
  await prisma.stockObjetivoSucursal.createMany({ data: [fresa, apagado, mango].map(({ id }) => ({ sucursalId: sucursal.id, saborId: id, litros: 10 })) });
  await prisma.sabor.update({ where: { id: apagado.id }, data: { activo: false } });

  const rolEmpleada = await prisma.rol.findUniqueOrThrow({ where: { codigo: 'CAPTURISTA_SUCURSAL' } });
  const [ana, rosa, beto] = await Promise.all(['Ana', 'Rosa', 'Beto'].map((nombre) => prisma.usuarioInterno.create({ data: {
    nombre: `${nombre} ${s}`, username: `verif-venta-${nombre.toLowerCase()}-${s}`, passwordHash: 'x', roles: { create: [{ rolId: rolEmpleada.id }] },
  } })));
  created.usuarios.push(ana.id, rosa.id, beto.id);

  const crear = (data) => catalogo.crearProducto({ toppingsIncluidos: 0, orden: 0, ...data, nombre: `Venta ${s} ${data.nombre}` }).then((p) => { created.productos.push(p.id); return p; });
  const litro = await crear({ nombre: 'Litro envase', categoriaId: CATEGORIA.LITRO, requiereSabor: true, precioBase: '65', cuentaParaRegalo: true });
  const trigo = await crear({ nombre: 'Trigo 100 g', categoriaId: CATEGORIA.CEREAL, requiereSabor: false, precioBase: '10', regaloPredeterminado: true });
  const rikiroz = await crear({ nombre: 'Rikiroz 100 g', categoriaId: CATEGORIA.CEREAL, requiereSabor: false, precioBase: '10', canjeableComoRegalo: true });
  const coco = await crear({ nombre: 'Coco 100 g', categoriaId: CATEGORIA.CEREAL, requiereSabor: false, precioBase: '20' });
  const vaso = await crear({ nombre: 'Vaso chico', categoriaId: CATEGORIA.VASO, requiereSabor: true, toppingsIncluidos: 2, precioBase: '41' });
  await catalogo.reemplazarPreciosSucursal(vaso.id, [{ sucursalId: sucursal.id, precio: '52' }]);
  const hielito = await crear({ nombre: 'Hielito', categoriaId: CATEGORIA.HIELITO, esHielito: true, requiereSabor: true, precioBase: '15' });
  const hielitoChico = await crear({ nombre: 'Hielito chico', categoriaId: CATEGORIA.HIELITO, esHielito: true, requiereSabor: true, precioBase: '12' });

  // Banderas de la promoción.
  await expectReject(crear({ nombre: 'Otro regalo', categoriaId: CATEGORIA.CEREAL, requiereSabor: false, precioBase: '1', regaloPredeterminado: true }), /otro producto marcado como regalo/, 'Dos regalos predeterminados');
  await expectReject(crear({ nombre: 'Mezcla', categoriaId: CATEGORIA.LITRO, requiereSabor: true, precioBase: '1', cuentaParaRegalo: true, canjeableComoRegalo: true }), /no puede ser también regalo/, 'Suma y regalo a la vez');

  const alta = await terminales.crear(sucursal.id, 'Caja venta', ana.id);
  created.terminales.push(alta.id);
  const { token } = await terminales.emparejar(alta.codigo, '10.9.0.1');
  const terminal = await terminales.autenticarTerminal(token);
  const otra = await prisma.terminalPos.create({ data: { sucursalId: sucursal.id, nombre: 'Revocada', revocadaAt: new Date() } });
  created.terminales.push(otra.id);
  const cajera = { id: ana.id, username: ana.username, nombre: ana.nombre, repartidorId: null, roles: ['CAPTURISTA_SUCURSAL'], permissions: ['pos:vender'] };
  await prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: alta.id, sucursalId: sucursal.id, usuarioId: ana.id, fondoInicial: 0 } });

  // Catálogo con promoción, ticket e impresora.
  await terminales.configurarImpresora(alta.id, ' 192.168.1.50 ', 9100);
  await catalogo.configurarTicket({ mensaje: '¡Gracias, vuelve pronto!', sucursales: [{ sucursalId: sucursal.id, direccion: 'Av. Colibrí 123', telefono: '' }] });
  const cat = await catalogo.catalogoTerminal(terminal);
  assert.deepEqual(cat.impresora, { host: '192.168.1.50', puerto: 9100 });
  assert.deepEqual(cat.ticket, { direccion: 'Av. Colibrí 123', telefono: null, mensaje: '¡Gracias, vuelve pronto!' });
  assert.deepEqual(cat.promocion, { regaloCada: 2, cargoCambio: '2.00' });
  assert.ok(cat.productos.some((p) => p.id === hielito.id && p.esHielito), 'El catálogo marca los hielitos (2x1)');
  assert.equal(cat.productos.find(({ id }) => id === litro.id).cuentaParaRegalo, true);

  const base = () => ({ uuid: randomUUID(), vendidaAt: new Date().toISOString(), versionCatalogo: cat.version });
  const L = (cantidad = 1) => ({ productoId: litro.id, saborId: fresa.id, cantidad, precioUnitario: '65.00', esRegalo: false });
  const V = { productoId: vaso.id, saborId: fresa.id, cantidad: 1, precioUnitario: '52.00', esRegalo: false };
  const R = (producto = trigo, precio = '0.00') => ({ productoId: producto.id, cantidad: 1, precioUnitario: precio, esRegalo: true });

  // Venta completa: 2 litros + vaso con precio de la sucursal + regalo, pago mixto con cambio.
  const datos = { ...base(), consecutivo: 1, renglones: [L(2), V, R()], pagos: [{ metodo: 'EFECTIVO', monto: '82.00', recibido: '100' }, { metodo: 'TARJETA_DEBITO', monto: '100' }] };
  const venta = await ventas.registrar(terminal, cajera, datos);
  assert.deepEqual([venta.total, venta.cambio, venta.duplicada, venta.folio], ['182.00', '18.00', false, `${alta.id}-000001`]);
  const guardada = await prisma.ventaPos.findUniqueOrThrow({ where: { id: venta.id }, include: { detalles: { orderBy: { renglon: 'asc' } }, pagos: true } });
  assert.deepEqual(guardada.detalles.map((d) => [d.nombreProducto.replace(`Venta ${s} `, ''), d.nombreSabor?.replace(`Venta ${s} `, '') ?? null, d.cantidad, d.importe.toFixed(2), d.esRegalo]),
    [['Litro envase', 'Fresa', 2, '130.00', false], ['Vaso chico', 'Fresa', 1, '52.00', false], ['Trigo 100 g', null, 1, '0.00', true]]);
  assert.equal(guardada.usuarioId, ana.id);
  assert.equal(guardada.efectivoRecibido.toFixed(2), '100.00');

  // Idempotencia y folios.
  assert.equal((await ventas.registrar(terminal, cajera, datos)).duplicada, true);
  assert.equal(await prisma.ventaPos.count({ where: { terminalId: alta.id } }), 1);
  const choque = await expectReject(ventas.registrar(terminal, cajera, { ...datos, uuid: randomUUID() }), /folio ya se usó/, 'Consecutivo repetido');
  assert.equal(choque.getResponse().ultimoConsecutivo, 1);
  assert.equal(await ventas.ultimoConsecutivo(alta.id), 1);
  await expectReject(ventas.registrar({ ...terminal, id: otra.id }, cajera, datos), /otra terminal/, 'Mismo uuid en otra terminal');

  // Validaciones de catálogo y promoción.
  const pago = (monto) => [{ metodo: 'TARJETA_CREDITO', monto }];
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [{ ...V, precioUnitario: '41.00' }], pagos: pago('41') }), /precio de .* cambió/, 'Precio base en vez del de la sucursal');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [{ ...V, saborId: undefined }], pagos: pago('52') }), /Elige el sabor/, 'Sin sabor');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [{ ...V, saborId: apagado.id }], pagos: pago('52') }), /sabor del ticket ya no se vende/, 'Sabor inactivo');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [L(1), R()], pagos: pago('65') }), /más regalos/, 'Regalo con un solo litro');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [L(2), R(coco, '2.00')], pagos: pago('132') }), /no puede darse como regalo/, 'Coco como regalo');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [L(2), R(rikiroz, '0.00')], pagos: pago('130') }), /precio del regalo/, 'Canje sin cargo');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [V], pagos: pago('50') }), /no suman el total/, 'Pagos incompletos');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [V], pagos: [{ metodo: 'EFECTIVO', monto: '52', recibido: '50' }] }), /recibido es menor/, 'Efectivo insuficiente');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [V], pagos: [{ metodo: 'TRANSFERENCIA', monto: '52', recibido: '60' }] }), /Solo el efectivo/, 'Recibido en transferencia');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), vendidaAt: new Date(Date.now() + 3_600_000).toISOString(), consecutivo: 2, renglones: [V], pagos: pago('52') }), /hora de la tablet/, 'Fecha futura');

  // Canje válido: 4 litros = 2 regalos, uno cambiado por rikiroz con cargo.
  const canje = await ventas.registrar(terminal, cajera, { ...base(), consecutivo: 2, renglones: [L(4), R(), R(rikiroz, '2.00')], pagos: [{ metodo: 'TRANSFERENCIA', monto: '262' }] });
  assert.equal(canje.total, '262.00');

  // 2x1 en hielitos (promoción 1 que siembra la migración, ligada a la categoría Hielitos): de cada dos, de cualquier
  // sabor, sale gratis el más barato; se guarda como descuento con su desglose.
  const P = (unidades, descuento) => [{ promocionId: 1, unidades, descuento }];
  const H = (producto, cantidad, precio, sabor = fresa) => ({ productoId: producto.id, saborId: sabor.id, cantidad, precioUnitario: precio, esRegalo: false });
  const dosPorUno = await ventas.registrar(terminal, cajera, { ...base(), consecutivo: 3, renglones: [H(hielito, 1, '15.00'), H(hielito, 1, '15.00', mango), H(hielitoChico, 1, '12.00')], descuento: '12.00', promociones: P(3, '12.00'), pagos: pago('30') });
  assert.deepEqual([dosPorUno.total, dosPorUno.descuento], ['30.00', '12.00'], 'Tres hielitos: sale gratis el más barato');
  const cuatro = await ventas.registrar(terminal, cajera, { ...base(), consecutivo: 4, renglones: [H(hielito, 2, '15.00'), H(hielitoChico, 2, '12.00'), V], descuento: '24.00', promociones: P(4, '24.00'), pagos: pago('82') });
  assert.deepEqual([cuatro.total, cuatro.descuento], ['82.00', '24.00'], 'Cuatro hielitos y un vaso: los dos más baratos gratis');
  const guardada2x1 = await prisma.ventaPos.findUniqueOrThrow({ where: { id: cuatro.id }, include: { detalles: true, descuentosPromocion: true } });
  assert.equal(guardada2x1.descuento.toFixed(2), '24.00');
  assert.deepEqual(guardada2x1.descuentosPromocion.map((d) => [d.promocionId, d.nombrePromocion, d.unidades, d.descuento.toFixed(2)]), [[1, '2x1 en hielitos', 4, '24.00']]);
  assert.deepEqual(guardada2x1.detalles.map((d) => d.importe.toFixed(2)).sort(), ['24.00', '30.00', '52.00'], 'Los renglones conservan su precio');
  assert.equal(venta.descuento, '0.00', 'Sin hielitos no hay descuento');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 5, renglones: [H(hielito, 2, '15.00')], pagos: pago('30') }), /promociones del ticket no coinciden/, 'Dos hielitos sin descuento');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 5, renglones: [H(hielito, 1, '15.00')], descuento: '15.00', promociones: P(1, '15.00'), pagos: pago('0.01') }), /promociones del ticket no coincide/, 'Descuento con un solo hielito');
  await expectReject(ventas.registrar(terminal, cajera, { ...base(), consecutivo: 5, renglones: [H(hielito, 2, '15.00')], descuento: '15.00', promociones: [], pagos: pago('15') }), /no suma el descuento/, 'Desglose que no suma el descuento');
  // Sin internet (tolerante) se registra tal como se cobró y queda la diferencia para revisión.
  const sinRed = await ventas.registrar(terminal, cajera, { ...base(), consecutivo: 5, renglones: [H(hielito, 2, '15.00')], pagos: pago('30') }, undefined, { tolerante: true, sinConexion: true });
  assert.deepEqual([sinRed.total, sinRed.descuento, sinRed.diferencias.map((d) => d.tipo)], ['30.00', '0.00', ['PROMOCION']]);

  // Inmutabilidad en PostgreSQL.
  await expectReject(prisma.ventaPos.update({ where: { id: venta.id }, data: { total: 1 } }), /no se modifican/, 'Modificar venta');
  await expectReject(prisma.detalleVentaPos.update({ where: { ventaId_renglon: { ventaId: venta.id, renglon: 1 } }, data: { cantidad: 9 } }), /no se modifican/, 'Modificar renglón');
  await expectReject(prisma.detalleVentaPos.create({ data: { ventaId: venta.id, renglon: 9, productoId: vaso.id, nombreProducto: 'x', cantidad: 2, precioUnitario: 1, importe: 5 } }), /DetalleVentaPos_montos_check/, 'Importe incoherente');

  // Orden de la lista de cajeras por uso de esta caja.
  await prisma.sesionPos.createMany({ data: [
    { terminalId: alta.id, usuarioId: rosa.id, tokenHash: `r1-${s}`, expiresAt: new Date(), revokedAt: new Date() },
    { terminalId: alta.id, usuarioId: rosa.id, tokenHash: `r2-${s}`, expiresAt: new Date(), revokedAt: new Date() },
  ] });
  const lista = (await terminales.listarCajeras(alta.id)).filter(({ id }) => created.usuarios.includes(id));
  assert.deepEqual(lista.map(({ id, frecuente }) => [id, frecuente]), [[rosa.id, true], [ana.id, false], [beto.id, false]], 'Frecuentes primero; el resto por nombre');

  const auditoria = await prisma.eventoAuditoria.count({ where: { accion: 'POS_SALE_CREATED', metadata: { path: ['terminalId'], equals: alta.id } } });
  assert.equal(auditoria, 5);

  console.log('PASS: venta con precio por sucursal, sabores del surtido, promoción con regalo y canje, 2x1 en hielitos, pago mixto con cambio, idempotencia por uuid, folio único por caja, validaciones de catálogo y pagos, inmutabilidad, orden de cajeras por uso, ticket e impresora en el catálogo');
} finally {
  const ventaIds = (await prisma.ventaPos.findMany({ where: { terminalId: { in: created.terminales } }, select: { id: true } })).map(({ id }) => id);
  await prisma.cancelacionVentaPos.deleteMany({ where: { ventaId: { in: ventaIds } } });
  await prisma.pagoVentaPos.deleteMany({ where: { ventaId: { in: ventaIds } } });
  await prisma.detalleVentaPos.deleteMany({ where: { ventaId: { in: ventaIds } } });
  await prisma.descuentoPromocionVentaPos.deleteMany({ where: { ventaId: { in: ventaIds } } });
  await prisma.ventaPos.deleteMany({ where: { id: { in: ventaIds } } });
  await prisma.turnoCaja.deleteMany({ where: { terminalId: { in: created.terminales } } });
  await prisma.sesionPos.deleteMany({ where: { terminalId: { in: created.terminales } } });
  await prisma.terminalPos.deleteMany({ where: { id: { in: created.terminales } } });
  await prisma.precioProductoPosSucursal.deleteMany({ where: { productoId: { in: created.productos } } });
  await prisma.productoPos.deleteMany({ where: { id: { in: created.productos } } });
  await prisma.stockObjetivoSucursal.deleteMany({ where: { sucursalId: { in: created.sucursales } } });
  await prisma.sucursal.deleteMany({ where: { id: { in: created.sucursales } } });
  await prisma.sabor.deleteMany({ where: { id: { in: created.sabores } } });
  await prisma.usuarioRol.deleteMany({ where: { usuarioId: { in: created.usuarios } } });
  for (const id of created.usuarios) {
    await prisma.usuarioInterno.delete({ where: { id } }).catch(() => prisma.usuarioInterno.update({ where: { id }, data: { activo: false, eliminadoAt: new Date(), passwordHash: '' } }));
  }
  if (regaloPrevio) await prisma.productoPos.update({ where: { id: regaloPrevio.id }, data: { regaloPredeterminado: true } });
  await prisma.$disconnect();
}
