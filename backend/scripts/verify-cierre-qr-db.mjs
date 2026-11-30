import assert from 'node:assert/strict';
import process from 'node:process';
import { randomInt, randomUUID } from 'node:crypto';
import { URL } from 'node:url';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../dist/db/prisma.service.js';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { InventarioSucursalesService } from '../dist/modules/inventario-sucursales/inventario-sucursales.service.js';
import { runWithAuditRequestContext } from '../dist/modules/autenticacion/audit-transaction.js';

const url = new URL(process.env.DATABASE_URL ?? '');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== '/auth_rbac_audit_test' || url.search || url.hash || url.username === '') {
  throw new Error('El verificador exige auth_rbac_audit_test en loopback sin parámetros de destino');
}
if (process.env.PUBLIC_ORIGIN !== 'http://127.0.0.1:4174') throw new Error('PUBLIC_ORIGIN local requerido');

const prisma = new PrismaService();
await prisma.$connect();
const branches = [];
// Lectura a unos 11 m del punto de las sucursales de prueba.
const enSitio = { latitud: 19.4327, longitud: -99.1332, precision: 8 };
let sabor;
try {
  const [{ database }] = await prisma.$queryRaw`SELECT current_database() AS database`;
  assert.equal(database, 'auth_rbac_audit_test');
  const config = new ConfigService();
  const auth = new AuthService(prisma, config);
  const admin = await prisma.usuarioInterno.findFirst({ where: { activo: true, roles: { some: { rol: { codigo: 'ADMIN_GENERAL' } } } }, select: { id: true } });
  assert.ok(admin, 'Se requiere un administrador DEMO existente');
  // Cuenta propia por corrida: la cuenta DEMO fija puede estar desactivada o eliminada por pruebas manuales.
  const username = `verificador-qr-${randomUUID().slice(0, 8)}`;
  let employee = await prisma.usuarioInterno.findUnique({ where: { username }, select: { id: true, activo: true } });
  if (!employee) {
    employee = await auth.createUser({ nombre: 'DEMO Empleada QR', username, roles: ['CAPTURISTA_SUCURSAL'] }, admin.id);
  }
  assert.equal(employee.activo, true);
  const runId = randomUUID().slice(0, 8);
  for (const nombre of [`Verificador QR ${runId} A`, `Verificador QR ${runId} B`]) {
    branches.push(await prisma.sucursal.create({ data: { nombre, latitud: 19.4326, longitud: -99.1332, radioMetros: 30 }, select: { id: true, nombre: true } }));
  }
  sabor = await prisma.sabor.create({ data: { nombre: `Fresa verificador QR ${runId}` } });
  // El cierre exige el surtido de la sucursal: sabores activos con stock objetivo.
  await prisma.stockObjetivoSucursal.createMany({ data: branches.map(({ id }) => ({ sucursalId: id, saborId: sabor.id, litros: '4' })) });
  const inviteId = randomUUID();
  const invite = await runWithAuditRequestContext({ requestId: inviteId, route: '/api/auth/invitations', method: 'POST', actorUserId: admin.id }, () => auth.createInvitation(employee.id, 60, admin.id, inviteId));
  const token = new URL(invite.url).searchParams.get('token');
  assert.ok(token);
  assert.equal((await auth.previewInvitation(token)).nombre, 'DEMO Empleada QR');
  assert.equal((await auth.previewInvitation(token)).nombre, 'DEMO Empleada QR');
  assert.equal((await prisma.invitacionEmpleada.findUniqueOrThrow({ where: { tokenHash: (await import('node:crypto')).createHash('sha256').update(token).digest('hex') } })).usadaAt, null);
  const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const cookies = new Map();
  const response = { cookie: (name, value) => cookies.set(name, value), headers: new Map(), setHeader(name, value) { this.headers.set(name, value); }, getHeader(name) { return this.headers.get(name); } };
  const activationId = randomUUID();
  await runWithAuditRequestContext({ requestId: activationId, route: '/api/auth/invitations/activate', method: 'POST' }, () => auth.activateInvitation(token, pin, response, activationId));
  assert.ok(cookies.get('unicornio_equipo_personal'));
  await assert.rejects(auth.previewInvitation(token));
  await assert.rejects(auth.activateInvitation(token, pin, response));
  const expired = await auth.createInvitation(employee.id, 5, admin.id);
  const expiredToken = new URL(expired.url).searchParams.get('token');
  await prisma.invitacionEmpleada.update({ where: { tokenHash: (await import('node:crypto')).createHash('sha256').update(expiredToken).digest('hex') }, data: { venceAt: new Date(0) } });
  await assert.rejects(auth.previewInvitation(expiredToken));
  await assert.rejects(auth.activateInvitation(expiredToken, pin, response));
  const request = { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' }, headers: { cookie: `unicornio_equipo_personal=${cookies.get('unicornio_equipo_personal')}` } };
  await assert.rejects(auth.login(username, pin, { ...request, headers: { cookie: '' } }, response));
  await assert.rejects(auth.login(username, pin, { ...request, headers: { cookie: 'unicornio_equipo=old-branch-token' } }, response));
  const login = await auth.login(username, pin, request, response);
  assert.equal(login.user.roles.includes('CAPTURISTA_SUCURSAL'), true);
  assert.equal(login.user.permissions.includes('inventario-sucursales:read'), false);
  const latestSession = () => prisma.sesion.findFirstOrThrow({ where: { usuarioId: employee.id, revokedAt: null, equipoPersonalId: { not: null } }, orderBy: { createdAt: 'desc' } });
  const session = await prisma.sesion.findFirstOrThrow({ where: { usuarioId: employee.id, revokedAt: null, equipoPersonalId: { not: null } }, orderBy: { createdAt: 'desc' } });
  let year = 2030;
  while (year < 2100 && await prisma.reporteInventarioSucursal.count({ where: { OR: [
    { sucursalId: branches[0].id, turno: 'VESPERTINO', fecha: new Date(`${year}-11-19T00:00:00.000Z`) },
    { sucursalId: branches[1].id, turno: 'MATUTINO', fecha: new Date(`${year}-11-20T00:00:00.000Z`) },
  ] } })) year++;
  assert.ok(year < 2100);
  const firstDate = `${year}-11-19`;
  process.env.LOCAL_DEMO_DATE = firstDate;
  const inventory = new InventarioSucursalesService(prisma, config);
  await assert.rejects(inventory.abrirCierre(branches[0].id, 'VESPERTINO', login.user, session.id), /Necesitamos tu ubicación/);
  await assert.rejects(inventory.abrirCierre(branches[0].id, 'VESPERTINO', login.user, session.id, { latitud: 19.44, longitud: -99.1332, precision: 8 }), /Estás a \d+ m de la sucursal/);
  const first = await inventory.abrirCierre(branches[0].id, 'VESPERTINO', login.user, session.id, enSitio);
  assert.equal(first.fecha, firstDate);
  await assert.rejects(inventory.reporte(branches[1].id, firstDate, 'MATUTINO', undefined, login.user, session.id));
  await assert.rejects(inventory.guardar({ sucursalId: branches[1].id, fecha: firstDate, turno: 'MATUTINO', detalles: [{ saborId: sabor.id, litros: '0' }] }, undefined, login.user, session.id));
  const saved = await inventory.guardar({ sucursalId: branches[0].id, fecha: firstDate, turno: 'VESPERTINO', detalles: [{ saborId: sabor.id, litros: '2.5' }] }, undefined, login.user, session.id);
  assert.equal(saved.estado, 'BORRADOR');
  const confirmed = await inventory.confirmar(saved.id, login.user, session.id, enSitio);
  assert.equal(confirmed.confirmadoPor.id, employee.id);
  assert.ok((await prisma.sesion.findUniqueOrThrow({ where: { id: session.id } })).revokedAt);
  const relogin = await auth.login(username, pin, request, response);
  const secondSession = await prisma.sesion.findFirstOrThrow({ where: { usuarioId: employee.id, revokedAt: null, equipoPersonalId: { not: null } }, orderBy: { createdAt: 'desc' } });
  await assert.rejects(inventory.confirmar(saved.id, relogin.user, secondSession.id, enSitio));
  process.env.LOCAL_DEMO_DATE = `${year}-11-20`;
  const nextInventory = new InventarioSucursalesService(prisma, config);
  const second = await nextInventory.abrirCierre(branches[1].id, 'MATUTINO', relogin.user, secondSession.id, enSitio);
  assert.equal(second.fecha, `${year}-11-20`);
  const next = await nextInventory.guardar({ sucursalId: branches[1].id, fecha: second.fecha, turno: 'MATUTINO', detalles: [{ saborId: sabor.id, litros: '0' }] }, undefined, relogin.user, secondSession.id);
  assert.equal((await nextInventory.confirmar(next.id, relogin.user, secondSession.id, enSitio)).confirmadoPor.id, employee.id);
  // Un cierre por fecha y turno: ya cerró el matutino de este día en la sucursal B; no puede cerrarlo también en A.
  const third = await auth.login(username, pin, request, response);
  const thirdSession = await latestSession();
  await assert.rejects(nextInventory.abrirCierre(branches[0].id, 'MATUTINO', third.user, thirdSession.id, enSitio), /Ya confirmaste el cierre matutino/);
  // Sí puede doblar turno: el vespertino del mismo día.
  const doble = await nextInventory.abrirCierre(branches[1].id, 'VESPERTINO', third.user, thirdSession.id, enSitio);
  const dobleDraft = await nextInventory.guardar({ sucursalId: branches[1].id, fecha: doble.fecha, turno: 'VESPERTINO', detalles: [{ saborId: sabor.id, litros: '1.5' }] }, undefined, third.user, thirdSession.id);
  assert.equal((await nextInventory.confirmar(dobleDraft.id, third.user, thirdSession.id, enSitio)).confirmadoPor.id, employee.id);
  // Defensa en la confirmación: dos sesiones abiertas en sucursales distintas para el mismo turno; solo una confirma.
  process.env.LOCAL_DEMO_DATE = `${year}-11-21`;
  const dayThree = new InventarioSucursalesService(prisma, config);
  const fourth = await auth.login(username, pin, request, response);
  const fourthSession = await latestSession();
  const openA = await dayThree.abrirCierre(branches[0].id, 'MATUTINO', fourth.user, fourthSession.id, enSitio);
  const draftA = await dayThree.guardar({ sucursalId: branches[0].id, fecha: openA.fecha, turno: 'MATUTINO', detalles: [{ saborId: sabor.id, litros: '2' }] }, undefined, fourth.user, fourthSession.id);
  const fifth = await auth.login(username, pin, request, response);
  const fifthSession = await latestSession();
  assert.notEqual(fifthSession.id, fourthSession.id);
  const openB = await dayThree.abrirCierre(branches[1].id, 'MATUTINO', fifth.user, fifthSession.id, enSitio);
  const draftB = await dayThree.guardar({ sucursalId: branches[1].id, fecha: openB.fecha, turno: 'MATUTINO', detalles: [{ saborId: sabor.id, litros: '3' }] }, undefined, fifth.user, fifthSession.id);
  await dayThree.confirmar(draftA.id, fourth.user, fourthSession.id, enSitio);
  await assert.rejects(dayThree.confirmar(draftB.id, fifth.user, fifthSession.id, enSitio), /Ya confirmaste el cierre matutino/);
  assert.equal((await prisma.reporteInventarioSucursal.findUniqueOrThrow({ where: { id: draftB.id } })).estado, 'BORRADOR');
  const personalDevice = await prisma.equipoPersonal.findFirstOrThrow({ where: { usuarioId: employee.id, revocadoAt: null }, orderBy: { id: 'desc' } });
  await auth.revokePersonalDevice(personalDevice.id, admin.id);
  assert.ok((await prisma.sesion.findUniqueOrThrow({ where: { id: secondSession.id } })).revokedAt);
  assert.equal(await prisma.eventoAuditoria.count({ where: { requestId: activationId, accion: 'MUTATION_SUCCEEDED' } }), 1);
  // La cuenta temporal sale del listado de Cuentas y permisos; su identidad queda para auditoría.
  await auth.setUserActive(employee.id, false, admin.id);
  await auth.removeInactiveUser(employee.id, admin.id);
  process.stdout.write('QR_DB_PASS: one closure per employee/date/shift, double shift allowed, confirmation-time guard; invitation preview, single use, expiry, old device rejection, personal PIN, two dates/branches, scope, duplicate, actor and revocation\n');
} finally {
  // Limpieza de los datos propios de la corrida; la auditoría append-only se conserva.
  if (branches.length) {
    // Los cierres confirmados quedan en el libro append-only del inventario en vivo (fase 5): esas sucursales
    // se conservan inactivas con sus cierres; el resto se borra.
    const conLibro = new Set((await prisma.movimientoInventarioSucursal.findMany({ where: { sucursalId: { in: branches.map(({ id }) => id) } }, select: { sucursalId: true }, distinct: ['sucursalId'] })).map(({ sucursalId }) => sucursalId));
    await prisma.sucursal.updateMany({ where: { id: { in: [...conLibro] } }, data: { activo: false } });
    const branchIds = branches.map(({ id }) => id).filter((id) => !conLibro.has(id));
    await prisma.detalleInventarioSucursal.deleteMany({ where: { reporte: { sucursalId: { in: branchIds } } } });
    await prisma.reporteInventarioSucursal.deleteMany({ where: { sucursalId: { in: branchIds } } });
    await prisma.stockObjetivoSucursal.deleteMany({ where: { sucursalId: { in: branchIds } } });
    await prisma.sucursal.deleteMany({ where: { id: { in: branchIds } } });
  }
  if (sabor) await prisma.sabor.delete({ where: { id: sabor.id } }).catch(() => prisma.sabor.update({ where: { id: sabor.id }, data: { activo: false } }));
  await prisma.$disconnect();
}
