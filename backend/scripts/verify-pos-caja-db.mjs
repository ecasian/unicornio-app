// Verificador PostgreSQL del POS (fase 3): turnos por cajera con fondo, ventas
// ligadas al turno, entradas y retiros, apertura del cajón, corte X autorizado,
// cancelaciones con clave de administrador, corte Z a ciegas (propio y ajeno),
// inmutabilidad y consulta de cortes. Exige la base local aislada pos_terminales_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';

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
const caja = new PosCajaService(prisma, auth, config);
const ventas = new PosVentasService(prisma, caja);
const CLAVE_ADMIN = 'clave-admin-segura-123';

async function expectReject(promise, pattern, label) {
  try { await promise; } catch (error) {
    const message = String(error?.message ?? error);
    if (pattern && !pattern.test(message)) throw new Error(`${label}: mensaje inesperado: ${message}`, { cause: error });
    return error;
  }
  throw new Error(`${label}: la operación se aceptó`);
}

try {
  const fresa = await prisma.sabor.create({ data: { nombre: `Caja ${s} Fresa` } });
  created.sabores.push(fresa.id);
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Caja ${s} Colibrí` } });
  created.sucursales.push(sucursal.id);
  await prisma.stockObjetivoSucursal.create({ data: { sucursalId: sucursal.id, saborId: fresa.id, litros: 10 } });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto) => {
    const u = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${s}`, username: `verif-caja-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] } } });
    created.usuarios.push(u.id);
    return { id: u.id, username: u.username, nombre: u.nombre, repartidorId: null, roles: [codigo], permissions: ['pos:vender'] };
  };
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915');
  const rosa = await usuario('Rosa', 'CAPTURISTA_SUCURSAL', '482916');
  const admin = await usuario('Admin', 'ADMIN_GENERAL', CLAVE_ADMIN);
  const autorizacion = { username: admin.username, password: CLAVE_ADMIN };

  const vaso = await catalogo.crearProducto({ nombre: `Caja ${s} Vaso`, categoria: 'VASO', requiereSabor: true, precioBase: '50', toppingsIncluidos: 0, orden: 0 });
  created.productos.push(vaso.id);
  const alta = await terminales.crear(sucursal.id, 'Caja turnos', admin.id);
  created.terminales.push(alta.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.8.0.1')).token);
  const version = (await catalogo.catalogoTerminal(terminal)).version;
  let consecutivo = 0;
  const vender = (cajera, cantidad, pagos) => ventas.registrar(terminal, cajera, {
    uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: version,
    renglones: [{ productoId: vaso.id, saborId: fresa.id, cantidad, precioUnitario: '50.00', esRegalo: false }], pagos,
  });

  // Sin turno no se vende.
  await expectReject(vender(ana, 1, [{ metodo: 'EFECTIVO', monto: '50' }]), /Abre tu turno/, 'Venta sin turno');
  consecutivo -= 1;

  // Apertura idempotente y una sola caja abierta.
  const uuidTurno = randomUUID();
  const abierto = await caja.abrir(terminal, ana, { uuid: uuidTurno, fondoInicial: '500' });
  assert.equal(abierto.turno.fondoInicial, '500.00');
  assert.equal((await caja.abrir(terminal, ana, { uuid: uuidTurno, fondoInicial: '500' })).turno.id, abierto.turno.id);
  await expectReject(caja.abrir(terminal, rosa, { uuid: randomUUID(), fondoInicial: '100' }), /turno abierto de Ana/, 'Segundo turno');
  assert.equal((await caja.consultarTurno(terminal, rosa)).turno.propio, false);
  assert.ok(!('efectivoEsperado' in (await caja.consultarTurno(terminal, ana)).turno), 'El turno no revela lo esperado');

  // Ventas solo de la dueña del turno.
  await expectReject(vender(rosa, 1, [{ metodo: 'EFECTIVO', monto: '50' }]), /turno de Ana/, 'Venta en turno ajeno');
  consecutivo -= 1;
  const v1 = await vender(ana, 2, [{ metodo: 'EFECTIVO', monto: '100' }]);
  await vender(ana, 1, [{ metodo: 'TARJETA_CREDITO', monto: '50' }]);
  const v3 = await vender(ana, 1, [{ metodo: 'EFECTIVO', monto: '50', recibido: '100' }]);
  assert.equal((await prisma.ventaPos.findUniqueOrThrow({ where: { id: v1.id } })).turnoId, abierto.turno.id);

  // Movimientos de efectivo.
  const uuidEntrada = randomUUID();
  await caja.registrarMovimiento(terminal, ana, { uuid: uuidEntrada, tipo: 'ENTRADA', monto: '200', motivo: 'Cambio de monedas' });
  assert.equal((await caja.registrarMovimiento(terminal, ana, { uuid: uuidEntrada, tipo: 'ENTRADA', monto: '200', motivo: 'Cambio de monedas' })).duplicado, true);
  await caja.registrarMovimiento(terminal, ana, { uuid: randomUUID(), tipo: 'RETIRO', monto: '300', motivo: 'Entrega a Fer' });
  await expectReject(caja.registrarMovimiento(terminal, ana, { uuid: randomUUID(), tipo: 'RETIRO', monto: '5000', motivo: 'Demasiado' }), /mayor al efectivo/, 'Retiro mayor al esperado');
  await caja.registrarMovimiento(terminal, ana, { uuid: randomUUID(), tipo: 'APERTURA_CAJON', monto: '0', motivo: 'Dar cambio' });
  await expectReject(caja.registrarMovimiento(terminal, rosa, { uuid: randomUUID(), tipo: 'ENTRADA', monto: '10', motivo: 'Ajena' }), /turno de Ana/, 'Movimiento en turno ajeno');

  // Corte X solo con administrador.
  await expectReject(caja.corteX(terminal, ana, undefined), /autorización de un administrador/, 'Corte X sin clave');
  await expectReject(caja.corteX(terminal, ana, { ...autorizacion, password: 'otra-clave-equivocada' }), /no es válida/, 'Corte X con clave equivocada');
  await expectReject(caja.corteX(terminal, ana, { username: ana.username, password: '482915' }), /no es válida/, 'Empleada como autorizadora');
  const x = await caja.corteX(terminal, ana, autorizacion);
  assert.deepEqual([x.resumen.ventas, x.resumen.totalVentas, x.resumen.porMetodo.EFECTIVO, x.resumen.porMetodo.TARJETA_CREDITO, x.resumen.entradas, x.resumen.retiros, x.resumen.aperturasCajon, x.resumen.efectivoEsperado],
    [3, '200.00', '150.00', '50.00', '200.00', '300.00', 1, '550.00']);

  // Cancelación con clave de administrador.
  await expectReject(caja.cancelarVenta(terminal, ana, v3.id, { motivo: 'Se equivocó de sabor', autorizacion: { ...autorizacion, password: 'mal-mal-mal-mal' } }), /no es válida/, 'Cancelar sin clave válida');
  const cancelada = await caja.cancelarVenta(terminal, ana, v3.id, { motivo: 'Se equivocó de sabor', autorizacion });
  assert.deepEqual([cancelada.efectivoDevuelto, cancelada.autorizadoPor], ['50.00', admin.nombre]);
  await expectReject(caja.cancelarVenta(terminal, ana, v3.id, { motivo: 'Otra vez', autorizacion }), /ya está cancelada/, 'Cancelar dos veces');
  const tras = await caja.resumen(abierto.turno.id);
  assert.deepEqual([tras.ventas, tras.cancelaciones, tras.totalCancelado, tras.efectivoEsperado], [2, 1, '50.00', '500.00']);
  assert.equal((await caja.ventasDelTurno(terminal)).ventas.find(({ id }) => id === v3.id).cancelada, true);

  // Corte Z a ciegas por la dueña: faltan $5.
  const z = await caja.corteZ(terminal, ana, { efectivoContado: '495', nota: 'Faltó una moneda' });
  assert.deepEqual([z.resumen.efectivoEsperado, z.efectivoContado, z.diferencia, z.autorizadoPor], ['500.00', '495.00', '-5.00', null]);
  await expectReject(caja.corteZ(terminal, ana, { efectivoContado: '1' }), /No hay turno abierto/, 'Corte Z dos veces');
  await expectReject(caja.cancelarVenta(terminal, ana, v1.id, { motivo: 'Tarde', autorizacion }), /turno abierto/, 'Cancelar venta de turno cortado');

  // Segundo turno de Rosa, cortado por Ana con autorización.
  await caja.abrir(terminal, rosa, { uuid: randomUUID(), fondoInicial: '0' });
  await vender(rosa, 1, [{ metodo: 'EFECTIVO', monto: '50' }]);
  await expectReject(caja.corteZ(terminal, ana, { efectivoContado: '50' }), /autorización de un administrador/, 'Corte ajeno sin clave');
  const zAjeno = await caja.corteZ(terminal, ana, { efectivoContado: '50', autorizacion });
  assert.deepEqual([zAjeno.diferencia, zAjeno.autorizadoPor, zAjeno.turno.cajera.id], ['0.00', admin.nombre, rosa.id]);

  // Restricciones de PostgreSQL.
  await expectReject(prisma.turnoCaja.update({ where: { id: abierto.turno.id }, data: { notaCierre: 'cambio' } }), /no se modifican/, 'Modificar turno cerrado');
  const mov = await prisma.movimientoCaja.findFirstOrThrow({ where: { turnoId: abierto.turno.id } });
  await expectReject(prisma.movimientoCaja.update({ where: { id: mov.id }, data: { motivo: 'otro motivo' } }), /no se modifican/, 'Modificar movimiento');
  const t3 = await prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: alta.id, sucursalId: sucursal.id, usuarioId: ana.id, fondoInicial: 0 } });
  await expectReject(prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: alta.id, sucursalId: sucursal.id, usuarioId: rosa.id, fondoInicial: 0 } }), /TurnoCaja_abierto_key|Unique constraint/, 'Dos turnos abiertos');
  await expectReject(prisma.turnoCaja.update({ where: { id: t3.id }, data: { estado: 'CERRADO' } }), /TurnoCaja_cierre_check/, 'Cerrar sin datos de corte');
  await expectReject(prisma.movimientoCaja.create({ data: { uuid: randomUUID(), turnoId: t3.id, usuarioId: ana.id, tipo: 'RETIRO', monto: 0, motivo: 'Cero' } }), /MovimientoCaja_monto_check/, 'Retiro en cero');

  // Consulta de cortes para el ERP.
  const cortes = await caja.cortes(undefined, sucursal.id);
  assert.deepEqual(cortes.turnos.map((t) => [t.cajera.id, t.estado, t.diferencia]), [[ana.id, 'CERRADO', '-5.00'], [rosa.id, 'CERRADO', '0.00'], [ana.id, 'ABIERTO', null]]);

  const fallidas = await prisma.eventoAuditoria.count({ where: { accion: 'POS_ADMIN_AUTH_FAILED', metadata: { path: ['terminalId'], equals: alta.id } } });
  assert.equal(fallidas, 3);
  const textoAuditoria = JSON.stringify(await prisma.eventoAuditoria.findMany({ where: { metadata: { path: ['terminalId'], equals: alta.id } }, select: { metadata: true } }));
  assert.ok(!textoAuditoria.includes(CLAVE_ADMIN), 'La auditoría no guarda contraseñas');

  console.log('PASS: turno por cajera con fondo y caja única, venta ligada al turno propio, entradas, retiros con tope y apertura del cajón, corte X autorizado, cancelación con clave de administrador, corte Z a ciegas propio y ajeno, inmutabilidad, consulta de cortes y auditoría sin contraseñas');
} finally {
  const turnos = (await prisma.turnoCaja.findMany({ where: { terminalId: { in: created.terminales } }, select: { id: true } })).map(({ id }) => id);
  const ventaIds = (await prisma.ventaPos.findMany({ where: { terminalId: { in: created.terminales } }, select: { id: true } })).map(({ id }) => id);
  await prisma.cancelacionVentaPos.deleteMany({ where: { ventaId: { in: ventaIds } } });
  await prisma.movimientoCaja.deleteMany({ where: { turnoId: { in: turnos } } });
  await prisma.pagoVentaPos.deleteMany({ where: { ventaId: { in: ventaIds } } });
  await prisma.detalleVentaPos.deleteMany({ where: { ventaId: { in: ventaIds } } });
  await prisma.ventaPos.deleteMany({ where: { id: { in: ventaIds } } });
  await prisma.turnoCaja.deleteMany({ where: { id: { in: turnos } } });
  await prisma.sesionPos.deleteMany({ where: { terminalId: { in: created.terminales } } });
  await prisma.terminalPos.deleteMany({ where: { id: { in: created.terminales } } });
  await prisma.productoPos.deleteMany({ where: { id: { in: created.productos } } });
  await prisma.stockObjetivoSucursal.deleteMany({ where: { sucursalId: { in: created.sucursales } } });
  await prisma.sucursal.deleteMany({ where: { id: { in: created.sucursales } } });
  await prisma.sabor.deleteMany({ where: { id: { in: created.sabores } } });
  await prisma.usuarioRol.deleteMany({ where: { usuarioId: { in: created.usuarios } } });
  for (const id of created.usuarios) {
    await prisma.usuarioInterno.delete({ where: { id } }).catch(() => prisma.usuarioInterno.update({ where: { id }, data: { activo: false, eliminadoAt: new Date(), passwordHash: '' } }));
  }
  await prisma.$disconnect();
}
