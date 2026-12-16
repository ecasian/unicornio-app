// Verificador PostgreSQL de la vista remota de los dueños (sucursales en vivo): estado de la tablet, caja abierta con
// el efectivo esperado, venta del día sin canceladas y por método, sabores en el mínimo, cancelaciones por aprobar,
// últimos tickets del detalle, sucursales sin caja e inactivas, y el permiso de la migración. Exige la base local
// aislada vista_remota_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCancelacionesRemotasService } from '../dist/modules/pos/pos-cancelaciones-remotas.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosEnVivoService } from '../dist/modules/pos/pos-en-vivo.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/vista_remota_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado vista_remota_test');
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
const enVivo = new PosEnVivoService(prisma, caja, config);
const CLAVE_ADMIN = 'clave-admin-segura-123';

try {
  assert.equal(await prisma.rolPermiso.count({ where: { rol: { codigo: 'ADMIN_GENERAL' }, permiso: { codigo: 'vista-remota:read' } } }), 1, 'La migración da el permiso a ADMIN_GENERAL');
  assert.equal(await prisma.rolPermiso.count({ where: { rol: { codigo: { not: 'ADMIN_GENERAL' } }, permiso: { codigo: 'vista-remota:read' } } }), 0, 'Solo ADMIN_GENERAL');

  const fresa = await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } });
  const colibri = await prisma.sucursal.create({ data: { nombre: `En vivo ${s} A Colibrí` } });
  const sinCaja = await prisma.sucursal.create({ data: { nombre: `En vivo ${s} B Sin caja` } });
  const inactiva = await prisma.sucursal.create({ data: { nombre: `En vivo ${s} C Cerrada`, activo: false } });
  // Mínimo de 9.8 L: después de vender medio litro queda en 9.5 y entra al aviso.
  await prisma.stockObjetivoSucursal.create({ data: { sucursalId: colibri.id, saborId: fresa.id, litros: 20, minimoLitros: '9.8' } });
  await prisma.horarioTurnoSucursal.createMany({ data: [{ sucursalId: colibri.id, turno: 'MATUTINO', inicioMinutos: 0, finMinutos: 1438 }, { sucursalId: colibri.id, turno: 'VESPERTINO', inicioMinutos: 1438, finMinutos: 1440 }] });
  const conteo = [{ saborId: fresa.id, litros: '10' }];
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto, permissions) => {
    const u = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${s}`, username: `verif-vivo-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] } } });
    return { id: u.id, username: u.username, nombre: u.nombre, repartidorId: null, roles: [codigo], permissions };
  };
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915', ['pos:vender']);
  const admin = await usuario('Admin', 'ADMIN_GENERAL', CLAVE_ADMIN, ['vista-remota:read']);

  const vaso = await catalogo.crearProducto({ nombre: `En vivo ${s} Vaso`, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '40', toppingsIncluidos: 0, orden: 0, litrosYogurt: '0.25' });
  const alta = await terminales.crear(colibri.id, 'Caja Colibrí', admin.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.8.0.12')).token);
  const cat = await catalogo.catalogoTerminal(terminal);
  let consecutivo = 0;
  const vender = (pagos) => ventas.registrar(terminal, ana, {
    uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version,
    renglones: [{ productoId: vaso.id, saborId: fresa.id, cantidad: 1, precioUnitario: '40.00', esRegalo: false }], pagos,
  });
  const fila = async (id) => (await enVivo.resumen()).sucursales.find((x) => x.sucursal.id === id);

  // Sin turno ni ventas todavía: tablet en línea (se acaba de emparejar), sin caja, día en cero.
  let a = await fila(colibri.id);
  assert.deepEqual([a.tablet.nombre, a.tablet.enLinea, a.caja, a.hoy.ventaNeta, a.hoy.tickets, a.hoy.ultimaVentaAt], ['Caja Colibrí', true, null, '0.00', 0, null]);

  // Turno 1 arranca el libro; turno 2 abierto con fondo, ventas, retiro y una cancelación.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '0', conteo });
  await prisma.turnoCaja.updateMany({ where: { sucursalId: colibri.id, estado: 'ABIERTO' }, data: { cierreProgramadoAt: new Date(Date.now() - 60_000) } });
  await caja.corteZ(terminal, ana, { efectivoContado: '0', conteo });
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '500', conteo });
  const v1 = await vender([{ metodo: 'EFECTIVO', monto: '40.00' }]);
  await vender([{ metodo: 'TARJETA_DEBITO', monto: '40.00' }]);
  const v3 = await vender([{ metodo: 'EFECTIVO', monto: '20.00' }, { metodo: 'TRANSFERENCIA', monto: '20.00' }]);
  await caja.registrarMovimiento(terminal, ana, { uuid: randomUUID(), tipo: 'RETIRO', monto: '30', motivo: 'Entrega a Fer' });
  await caja.cancelarVenta(terminal, ana, v1.id, { motivo: 'Error de sabor', autorizacion: { username: admin.username, password: CLAVE_ADMIN } });
  await remotas.solicitar(terminal, ana, v3.id, { uuid: randomUUID(), motivo: 'Cliente molesto' });

  a = await fila(colibri.id);
  assert.equal(a.caja.cajera.nombre, ana.nombre);
  assert.deepEqual([a.caja.fondoInicial, a.caja.ventas, a.caja.totalVentas, a.caja.retiros], ['500.00', 2, '80.00', '30.00']);
  assert.equal(a.caja.efectivoEsperado, '490.00', 'Fondo 500 + efectivo 20 (la venta cancelada no cuenta) − retiro 30');
  assert.deepEqual([a.hoy.ventaNeta, a.hoy.tickets, a.hoy.canceladas, a.hoy.totalCancelado], ['80.00', 2, 1, '40.00']);
  assert.deepEqual(a.hoy.porMetodo, { EFECTIVO: '20.00', TARJETA_CREDITO: '0.00', TARJETA_DEBITO: '40.00', TRANSFERENCIA: '20.00' });
  assert.ok(a.hoy.ultimaVentaAt);
  assert.equal(a.cancelacionesPorAprobar, 1);
  assert.deepEqual(a.enMinimo, { sabores: 1, insumos: 0 }, 'Quedan 9.5 L con mínimo de 9.8');
  assert.deepEqual(a.pedidos, { porConfirmar: 0, entreganHoy: 0 });

  // Sucursal sin caja aparece en cero; la inactiva no aparece.
  const b = await fila(sinCaja.id);
  assert.deepEqual([b.tablet, b.caja, b.hoy.ventaNeta, b.cancelacionesPorAprobar, b.enMinimo.sabores], [null, null, '0.00', 0, 0]);
  assert.equal(await fila(inactiva.id), undefined);

  // La tablet deja de verse en línea a los 5 minutos sin contacto.
  await prisma.terminalPos.update({ where: { id: terminal.id }, data: { ultimoUsoAt: new Date(Date.now() - 6 * 60_000) } });
  assert.equal((await fila(colibri.id)).tablet.enLinea, false);

  // Detalle: últimos tickets (el más reciente primero, con la cancelada marcada) y lo que está en el mínimo.
  const detalle = await enVivo.detalle(colibri.id);
  assert.deepEqual(detalle.ultimosTickets.map((t) => [t.cancelada, t.total]), [[false, '40.00'], [false, '40.00'], [true, '40.00']]);
  assert.equal(detalle.ultimosTickets[2].motivoCancelacion, 'Error de sabor');
  assert.equal(detalle.ultimosTickets[0].renglones[0].sabor, `Fresa ${s}`);
  assert.equal(detalle.ultimosTickets[0].cajera, ana.nombre);
  assert.deepEqual(detalle.minimos.sabores, [{ sabor: `Fresa ${s}`, saldo: '9.500', minimo: '9.800' }]);
  await assert.rejects(enVivo.detalle(inactiva.id), /no encontrada/);

  // Solo lectura: consultar no cambia nada.
  const antes = await Promise.all([prisma.ventaPos.count(), prisma.movimientoCaja.count(), prisma.eventoAuditoria.count()]);
  await enVivo.resumen(); await enVivo.detalle(colibri.id);
  assert.deepEqual(await Promise.all([prisma.ventaPos.count(), prisma.movimientoCaja.count(), prisma.eventoAuditoria.count()]), antes);

  console.log('Vista remota verificada en PostgreSQL: tablet en línea, caja abierta con efectivo esperado, venta del día sin canceladas y por método, mínimos, cancelaciones por aprobar, detalle con últimos tickets, sucursales sin caja e inactivas, solo lectura y permiso.');
} finally {
  await prisma.$disconnect();
}
