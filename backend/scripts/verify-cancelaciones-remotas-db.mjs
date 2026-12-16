// Verificador PostgreSQL de cancelaciones a distancia: la tablet pide cancelar una venta del turno abierto
// (idempotente, una pendiente por venta, solo la dueña del turno), el administrador la rechaza o la aprueba en el ERP
// (misma cancelación que con contraseña: regresa el yogurt y baja el efectivo esperado), vence con el corte Z o si la
// venta se cancela antes con contraseña, pendientes del inicio y reglas de datos. Exige la base local aislada
// cancelaciones_remotas_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { InicioService } from '../dist/modules/inicio/inicio.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCancelacionesRemotasService } from '../dist/modules/pos/pos-cancelaciones-remotas.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/cancelaciones_remotas_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado cancelaciones_remotas_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const caja = new PosCajaService(prisma, auth, config);
const ventas = new PosVentasService(prisma, caja);
const remotas = new PosCancelacionesRemotasService(prisma, caja, config);
const inicio = new InicioService(prisma, config);
const CLAVE_ADMIN = 'clave-admin-segura-123';
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);

try {
  assert.equal(await prisma.solicitudCancelacionVentaPos.count(), 0, 'La base debe estar vacía de solicitudes');
  const fresa = await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } });
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Remotas ${s} Colibrí` } });
  await prisma.stockObjetivoSucursal.create({ data: { sucursalId: sucursal.id, saborId: fresa.id, litros: 10 } });
  await prisma.horarioTurnoSucursal.createMany({ data: [{ sucursalId: sucursal.id, turno: 'MATUTINO', inicioMinutos: 0, finMinutos: 1438 }, { sucursalId: sucursal.id, turno: 'VESPERTINO', inicioMinutos: 1438, finMinutos: 1440 }] });
  const conteo = [{ saborId: fresa.id, litros: '10' }];
  const yaEsHora = () => prisma.turnoCaja.updateMany({ where: { sucursalId: sucursal.id, estado: 'ABIERTO' }, data: { cierreProgramadoAt: new Date(Date.now() - 60_000) } });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto, permissions) => {
    const u = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${s}`, username: `verif-remotas-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] } } });
    return { id: u.id, username: u.username, nombre: u.nombre, repartidorId: null, roles: [codigo], permissions };
  };
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915', ['pos:vender']);
  const rosa = await usuario('Rosa', 'CAPTURISTA_SUCURSAL', '739164', ['pos:vender']);
  const admin = await usuario('Admin', 'ADMIN_GENERAL', CLAVE_ADMIN, ['pos:cancelaciones-remotas']);
  // La migración da el permiso a los administradores generales.
  assert.equal(await prisma.rolPermiso.count({ where: { rol: { codigo: 'ADMIN_GENERAL' }, permiso: { codigo: 'pos:cancelaciones-remotas' } } }), 1);

  const vaso = await catalogo.crearProducto({ nombre: `Remotas ${s} Vaso`, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '40', toppingsIncluidos: 0, orden: 0, litrosYogurt: '0.5' });
  const alta = await terminales.crear(sucursal.id, 'Caja remotas', admin.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.8.0.11')).token);
  const cat = await catalogo.catalogoTerminal(terminal);
  let consecutivo = 0;
  const vender = () => ventas.registrar(terminal, ana, {
    uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version,
    renglones: [{ productoId: vaso.id, saborId: fresa.id, cantidad: 1, precioUnitario: '40.00', esRegalo: false }], pagos: [{ metodo: 'EFECTIVO', monto: '40.00' }],
  });
  const saldoFresa = async () => Number((await prisma.movimientoInventarioSucursal.aggregate({ where: { sucursalId: sucursal.id, saborId: fresa.id }, _sum: { litros: true } }))._sum.litros ?? 0);

  // Turno 1: el primer cierre arranca el libro de yogurt.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '0', conteo });
  await yaEsHora();
  await caja.corteZ(terminal, ana, { efectivoContado: '0', conteo });

  // Turno 2.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '100', conteo });
  const turnoId = (await prisma.turnoCaja.findFirstOrThrow({ where: { terminalId: terminal.id, estado: 'ABIERTO' } })).id;
  const v1 = await vender();
  const v2 = await vender();
  const v3 = await vender();
  assert.equal(await saldoFresa(), 8.5);

  // Pedir: idempotente por uuid, una pendiente por venta, solo la dueña del turno.
  const uuid1 = randomUUID();
  const s1 = await remotas.solicitar(terminal, ana, v1.id, { uuid: uuid1, motivo: '  El cliente se arrepintió ' });
  assert.deepEqual([s1.estado, s1.motivo, s1.venta.total, s1.efectivoDevuelto, s1.solicitadaPor.nombre], ['PENDIENTE', 'El cliente se arrepintió', '40.00', '40.00', ana.nombre]);
  assert.equal((await remotas.solicitar(terminal, ana, v1.id, { uuid: uuid1, motivo: 'Otra vez' })).id, s1.id, 'Reenviar devuelve la misma');
  await rechaza(remotas.solicitar(terminal, ana, v2.id, { uuid: uuid1, motivo: 'Otra venta' }), /ya se usó/, 'uuid de otra venta');
  await rechaza(remotas.solicitar(terminal, ana, v1.id, { uuid: randomUUID(), motivo: 'Duplicada' }), /ya tiene una cancelación pedida/, 'Segunda pendiente');
  await rechaza(remotas.solicitar(terminal, rosa, v2.id, { uuid: randomUUID(), motivo: 'No es mi turno' }), /turno de/, 'Otra cajera');
  assert.equal((await caja.ventasDelTurno(terminal)).ventas.find((v) => v.id === v1.id).cancelacionPedida, true);
  assert.deepEqual((await inicio.pendientes(admin)).pendientes.find((p) => p.tipo === 'CANCELACIONES_POR_APROBAR'), { tipo: 'CANCELACIONES_POR_APROBAR', cantidad: 1 });
  assert.equal((await inicio.pendientes({ ...admin, permissions: [] })).pendientes.length, 0, 'Sin permiso no se cuenta');

  // Rechazar: la venta no se cancela y se puede volver a pedir.
  await rechaza(remotas.rechazar(s1.id, admin, 'no'), /3 a 200/, 'Rechazo sin motivo');
  const r1 = await remotas.rechazar(s1.id, admin, 'Sí se entregó el producto');
  assert.deepEqual([r1.estado, r1.respondidaPor.nombre, r1.motivoRechazo], ['RECHAZADA', admin.nombre, 'Sí se entregó el producto']);
  await rechaza(remotas.aprobar(s1.id, admin), /ya fue respondida/, 'Aprobar una rechazada');
  assert.equal(await prisma.cancelacionVentaPos.count({ where: { ventaId: v1.id } }), 0);

  // Aprobar: misma cancelación que con contraseña.
  const s2 = await remotas.solicitar(terminal, ana, v1.id, { uuid: randomUUID(), motivo: 'Se cobró dos veces' });
  const a2 = await remotas.aprobar(s2.id, admin);
  assert.equal(a2.estado, 'APROBADA');
  const cancelacion = await prisma.cancelacionVentaPos.findUniqueOrThrow({ where: { ventaId: v1.id } });
  assert.deepEqual([cancelacion.solicitadaPorId, cancelacion.autorizadaPorId, cancelacion.motivo, a2.cancelacionId], [ana.id, admin.id, 'Se cobró dos veces', cancelacion.id]);
  assert.equal(await saldoFresa(), 9, 'Regresa el yogurt');
  assert.equal((await caja.resumen(turnoId)).efectivoEsperado, '180.00', 'El efectivo esperado ya no incluye la venta');
  await rechaza(remotas.aprobar(s2.id, admin), /ya fue respondida/, 'Aprobar dos veces');
  await rechaza(remotas.solicitar(terminal, ana, v1.id, { uuid: randomUUID(), motivo: 'Ya cancelada' }), /ya está cancelada/, 'Pedir una cancelada');

  // Si se cancela con contraseña mientras espera, la solicitud vence.
  const s3 = await remotas.solicitar(terminal, ana, v2.id, { uuid: randomUUID(), motivo: 'Producto equivocado' });
  await caja.cancelarVenta(terminal, ana, v2.id, { motivo: 'Producto equivocado', autorizacion: { username: admin.username, password: CLAVE_ADMIN } });
  assert.equal((await prisma.solicitudCancelacionVentaPos.findUniqueOrThrow({ where: { id: s3.id } })).estado, 'VENCIDA');
  await rechaza(remotas.aprobar(s3.id, admin), /ya fue respondida o venció/, 'Aprobar una vencida');

  // El corte Z vence lo pendiente; aprobar después no cancela.
  const s4 = await remotas.solicitar(terminal, ana, v3.id, { uuid: randomUUID(), motivo: 'Cliente molesto' });
  assert.deepEqual((await remotas.delTurno(terminal)).solicitudes.map((x) => x.estado), ['PENDIENTE', 'VENCIDA', 'APROBADA', 'RECHAZADA']);
  const lista = await remotas.listar();
  assert.deepEqual(lista.pendientes.map((x) => x.id), [s4.id]);
  assert.equal(lista.pendientes[0].venta.renglones[0].sabor, `Fresa ${s}`);
  assert.equal(lista.respondidas.length, 3);
  await yaEsHora();
  await caja.corteZ(terminal, ana, { efectivoContado: '140', conteo: [{ saborId: fresa.id, litros: '9' }] });
  assert.equal((await prisma.solicitudCancelacionVentaPos.findUniqueOrThrow({ where: { id: s4.id } })).estado, 'VENCIDA');
  await rechaza(remotas.aprobar(s4.id, admin), /venció/, 'Aprobar después del corte');
  assert.equal(await prisma.cancelacionVentaPos.count({ where: { ventaId: v3.id } }), 0);
  assert.deepEqual((await remotas.delTurno(terminal)).solicitudes, [], 'Sin turno abierto no hay solicitudes');

  // Reglas de datos.
  await rechaza(prisma.solicitudCancelacionVentaPos.update({ where: { id: s1.id }, data: { motivoRechazo: 'Otro' } }), /ya fue respondida/, 'Cambiar una respondida');
  await rechaza(prisma.solicitudCancelacionVentaPos.delete({ where: { id: s1.id } }), /no se borran/, 'Borrar');
  await rechaza(prisma.solicitudCancelacionVentaPos.create({ data: { uuid: randomUUID(), ventaId: v3.id, turnoId, terminalId: terminal.id, sucursalId: sucursal.id, solicitadaPorId: ana.id, motivo: 'Aprobada sin cancelación', estado: 'APROBADA', respondidaAt: new Date(), respondidaPorId: admin.id } }),
    /SolicitudCancelacionVentaPos_estado_check/, 'Aprobada sin cancelación');

  console.log('Cancelaciones a distancia verificadas en PostgreSQL: solicitud idempotente y única por venta, rechazo con motivo, aprobación con el mismo efecto que la contraseña, vencimiento por cancelación local y por corte Z, pendientes del inicio y reglas de datos.');
} finally {
  await prisma.$disconnect();
}
