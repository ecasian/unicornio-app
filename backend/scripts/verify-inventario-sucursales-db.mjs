import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { InventarioSucursalesService } from '../dist/modules/inventario-sucursales/inventario-sucursales.service.js';

/* global process, URL, console */

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL requerido');
const parsed = new URL(databaseUrl);
const database = parsed.pathname.replace(/^\//, '').split('/')[0];
if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) || !database.startsWith('unicornio_inventario_sucursales_')) {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado unicornio_inventario_sucursales_*');
}

const prisma = new PrismaClient();
const suffix = randomUUID().slice(0, 8);
const fecha = '2100-01-02';
const matutino = 'MATUTINO';
const vespertino = 'VESPERTINO';
const branchIds = [];
const flavorIds = [];
const reportIds = [];
let fixtureUserId;

async function expectReject(promise, pattern, label) {
  try { await promise; } catch (error) {
    const message = String(error?.message ?? error);
    if (pattern && !pattern.test(message)) throw new Error(`${label}: mensaje inesperado: ${message}`, { cause: error });
    return error;
  }
  throw new Error(`${label}: la operación se aceptó`);
}
const service = new InventarioSucursalesService(prisma, { get: () => 'America/Mexico_City' });

try {
  await prisma.$connect();
  const [centro, norte, sur, concurrente] = await Promise.all(['Centro', 'Norte', 'Sur', 'Concurrencia'].map((name) => prisma.sucursal.create({ data: { nombre: `DB ${suffix} ${name}` } })));
  branchIds.push(centro.id, norte.id, sur.id, concurrente.id);
  const [fresa, nuez] = await Promise.all(['Fresa', 'Nuez'].map((name) => prisma.sabor.create({ data: { nombre: `DB ${suffix} ${name}` } })));
  flavorIds.push(fresa.id, nuez.id);
  // Surtido de cada sucursal = sabores activos con StockObjetivoSucursal; el cierre exige todos.
  await prisma.stockObjetivoSucursal.createMany({ data: [
    { sucursalId: centro.id, saborId: fresa.id, litros: '10' }, { sucursalId: centro.id, saborId: nuez.id, litros: '0' },
    { sucursalId: norte.id, saborId: fresa.id, litros: '8' },
    { sucursalId: sur.id, saborId: fresa.id, litros: '5' }, { sucursalId: sur.id, saborId: nuez.id, litros: '5' },
    { sucursalId: concurrente.id, saborId: fresa.id, litros: '3' },
  ] });

  const legacy = await prisma.reporteInventarioSucursal.create({ data: { sucursalId: centro.id, fecha: new Date('2100-01-01T00:00:00Z'), turno: null, estado: 'CONFIRMADO', confirmadoAt: new Date('2100-01-01T20:00:00Z') } });
  reportIds.push(legacy.id);
  await prisma.detalleInventarioSucursal.create({ data: { reporteId: legacy.id, saborId: fresa.id, litros: '3.125' } });

  const first = await service.guardar({ fecha, sucursalId: centro.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '0' }, { saborId: nuez.id, litros: '2.5' }] });
  reportIds.push(first.id);
  const edited = await service.guardar({ fecha, sucursalId: centro.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '0.000' }, { saborId: nuez.id, litros: '2.500' }] });
  if (edited.id !== first.id) throw new Error('Draft update created a second report for the same branch/date');
  if (edited.detalles.find((item) => item.saborId === fresa.id)?.litros !== '0') throw new Error('Explicit zero was not preserved');
  if (edited.detalles.find((item) => item.saborId === nuez.id)?.litros !== '2.5') throw new Error('Exact decimal was not preserved');

  const evening = await service.guardar({ fecha, sucursalId: centro.id, turno: vespertino, detalles: [{ saborId: fresa.id, litros: '4.25' }, { saborId: nuez.id, litros: '0' }] });
  reportIds.push(evening.id);
  if (evening.id === first.id || evening.turno !== vespertino) throw new Error('Matutino and vespertino did not create independent snapshots');
  let duplicateShiftRejected = false;
  try { await prisma.reporteInventarioSucursal.create({ data: { fecha: new Date(`${fecha}T00:00:00Z`), sucursalId: centro.id, turno: matutino } }); }
  catch { duplicateShiftRejected = true; }
  if (!duplicateShiftRejected) throw new Error('PostgreSQL unique key allowed duplicate branch/date/shift reports');

  let duplicateRejected = false;
  try { await service.guardar({ fecha, sucursalId: centro.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '1' }, { saborId: fresa.id, litros: '2' }] }); }
  catch { duplicateRejected = true; }
  if (!duplicateRejected) throw new Error('Duplicate flavor rows were accepted');
  let negativeRejected = false;
  try { await service.guardar({ fecha, sucursalId: centro.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '-0.5' }] }); }
  catch { negativeRejected = true; }
  if (!negativeRejected) throw new Error('Negative liters were accepted');

  const northDraft = await service.guardar({ fecha, sucursalId: norte.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '6.5' }] });
  reportIds.push(northDraft.id);
  const southDraft = await service.guardar({ fecha, sucursalId: sur.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '0.5' }] });
  reportIds.push(southDraft.id);
  const emptyDraft = await service.guardar({ fecha: '2100-01-07', sucursalId: sur.id, turno: matutino, detalles: [] });
  reportIds.push(emptyDraft.id);
  let emptyConfirmationRejected = false;
  try { await service.confirmar(emptyDraft.id); }
  catch { emptyConfirmationRejected = true; }
  if (!emptyConfirmationRejected) throw new Error('An empty draft was confirmed without an explicit flavor quantity');
  await service.confirmar(first.id);
  await service.confirmar(evening.id);
  await service.confirmar(northDraft.id);
  let locked = false;
  try { await service.guardar({ fecha, sucursalId: centro.id, turno: matutino, detalles: [{ saborId: nuez.id, litros: '99' }] }); }
  catch { locked = true; }
  if (!locked) throw new Error('Confirmed report was editable');
  let confirmReplayRejected = false;
  try { await service.confirmar(first.id); }
  catch { confirmReplayRejected = true; }
  if (!confirmReplayRejected) throw new Error('Repeated confirmation was accepted');

  const result = await service.consultar(fecha, matutino);
  const eveningResult = await service.consultar(fecha, vespertino);
  if (eveningResult.consolidado.find((item) => item.saborId === fresa.id)?.litros !== '4.25' || eveningResult.sucursales.some((item) => item.turno !== vespertino)) throw new Error('Evening summary was mixed with another shift');
  if (result.sucursales.some((item) => item.turno !== matutino) || result.consolidado.some((item) => item.litros === '10.75')) throw new Error('Morning summary includes evening inventory');
  if (result.historicosAnterioresSinTurno.find((item) => item.sucursalId === centro.id)?.reporte.id !== legacy.id) throw new Error('Legacy report without shift was not exposed separately');
  if (result.ultimoInventarioConfirmadoPorSucursal.find((item) => item.sucursalId === centro.id)?.reporte?.id !== first.id || eveningResult.ultimoInventarioConfirmadoPorSucursal.find((item) => item.sucursalId === centro.id)?.reporte?.id !== evening.id) throw new Error('Latest confirmed report was not scoped to its shift/date');
  const fresaTotal = result.consolidado.find((item) => item.saborId === fresa.id)?.litros;
  const nuezTotal = result.consolidado.find((item) => item.saborId === nuez.id)?.litros;
  if (fresaTotal !== '6.5' || nuezTotal !== '2.5') throw new Error(`Drafts/zeros were mishandled in exact consolidated totals: ${fresaTotal}, ${nuezTotal}`);
  if (!result.sucursalesPendientes.some((item) => item.id === sur.id)) throw new Error('Unconfirmed branch was not reported pending');
  if (result.sucursales.some((item) => item.sucursalId === sur.id)) throw new Error('Unconfirmed draft appeared in the confirmed summary');
  if (result.sucursales.find((item) => item.sucursalId === centro.id)?.detalles.length !== 2) throw new Error('Absent flavors were synthesized or explicit rows lost');
  if (result.sucursales.find((item) => item.sucursalId === norte.id)?.detalles.some((item) => item.saborId === nuez.id)) throw new Error('An absent flavor was synthesized as an implicit zero');

  let negativeConstraintRejected = false;
  try { await prisma.detalleInventarioSucursal.create({ data: { reporteId: southDraft.id, saborId: nuez.id, litros: '-0.001' } }); }
  catch { negativeConstraintRejected = true; }
  if (!negativeConstraintRejected) throw new Error('PostgreSQL accepted negative liters');

  const otherDate = await service.guardar({ fecha: '2100-01-03', sucursalId: centro.id, turno: matutino, detalles: [{ saborId: nuez.id, litros: '1.5' }] });
  reportIds.push(otherDate.id);
  if (await prisma.reporteInventarioSucursal.count({ where: { sucursalId: centro.id } }) !== 4) throw new Error('Historical report for another date was not preserved');

  const rollbackDate = new Date('2100-01-04T00:00:00.000Z');
  let rollbackTriggered = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.reporteInventarioSucursal.create({ data: { sucursalId: sur.id, fecha: rollbackDate, turno: matutino } });
      throw new Error('force rollback');
    });
  } catch { rollbackTriggered = true; }
  if (!rollbackTriggered || await prisma.reporteInventarioSucursal.count({ where: { sucursalId: sur.id, fecha: rollbackDate, turno: matutino } }) !== 0) throw new Error('PostgreSQL transaction rollback failed');

  const serviceRollbackDate = '2100-01-08';
  let serviceRollbackTriggered = false;
  try { await service.guardar({ fecha: serviceRollbackDate, sucursalId: sur.id, turno: matutino, detalles: [{ saborId: nuez.id, litros: '100000000000' }] }); }
  catch { serviceRollbackTriggered = true; }
  if (!serviceRollbackTriggered || await prisma.reporteInventarioSucursal.count({ where: { sucursalId: sur.id, fecha: new Date(`${serviceRollbackDate}T00:00:00Z`), turno: matutino } }) !== 0) {
    throw new Error('Failed detail insert left a partial report instead of rolling back the service transaction');
  }

  const race = await Promise.allSettled([
    service.guardar({ fecha: '2100-01-05', sucursalId: concurrente.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '1' }] }),
    service.guardar({ fecha: '2100-01-05', sucursalId: concurrente.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '2' }] }),
  ]);
  const concurrentReport = await prisma.reporteInventarioSucursal.findFirst({ where: { fecha: new Date('2100-01-05T00:00:00Z'), sucursalId: concurrente.id, turno: matutino, estado: { not: 'SUSTITUIDO' } } });
  if (!concurrentReport || race.filter((item) => item.status === 'fulfilled').length < 1) throw new Error('Concurrent draft creation did not leave a valid unique report');
  reportIds.push(concurrentReport.id);
  const duplicateCount = await prisma.reporteInventarioSucursal.count({ where: { fecha: new Date('2100-01-05T00:00:00Z'), sucursalId: concurrente.id, turno: matutino } });
  if (duplicateCount !== 1) throw new Error('Concurrent requests produced duplicate reports');

  const raceDraft = await service.guardar({ fecha: '2100-01-06', sucursalId: concurrente.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '0.5' }] });
  reportIds.push(raceDraft.id);
  const raceResult = await Promise.allSettled([
    service.guardar({ fecha: '2100-01-06', sucursalId: concurrente.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '1.5' }] }),
    service.confirmar(raceDraft.id),
  ]);
  if (raceResult.every((item) => item.status === 'rejected')) throw new Error('Concurrent draft edit and confirmation both failed');
  let finalReport = await prisma.reporteInventarioSucursal.findUnique({ where: { id: raceDraft.id }, include: { detalles: true } });
  if (finalReport?.estado !== 'CONFIRMADO') {
    await service.confirmar(raceDraft.id);
    finalReport = await prisma.reporteInventarioSucursal.findUnique({ where: { id: raceDraft.id }, include: { detalles: true } });
  }
  if (finalReport?.estado !== 'CONFIRMADO' || finalReport.detalles.length !== 1) throw new Error('Concurrent confirmation did not preserve one coherent snapshot');
  let postRaceEditRejected = false;
  try { await service.guardar({ fecha: '2100-01-06', sucursalId: concurrente.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '9' }] }); }
  catch { postRaceEditRejected = true; }
  if (!postRaceEditRejected) throw new Error('Concurrent confirmation allowed a later edit');


  // --- Surtido obligatorio al confirmar ---
  const sinSurtido = await prisma.sucursal.create({ data: { nombre: `DB ${suffix} Sin surtido` } });
  branchIds.push(sinSurtido.id);
  const vacio = await service.guardar({ fecha: '2100-01-09', sucursalId: sinSurtido.id, turno: matutino, detalles: [] });
  reportIds.push(vacio.id);
  await expectReject(service.confirmar(vacio.id), /no tiene sabores configurados/, 'Sucursal sin surtido');
  await expectReject(service.guardar({ fecha: '2100-01-09', sucursalId: sinSurtido.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '1' }] }), /surtido/, 'Sabor fuera del surtido');
  const incompleto = await service.guardar({ fecha: '2100-01-09', sucursalId: centro.id, turno: matutino, detalles: [{ saborId: fresa.id, litros: '1' }] });
  reportIds.push(incompleto.id);
  await expectReject(service.confirmar(incompleto.id), /Faltan: .*Nuez/, 'Cierre incompleto');

  // --- Corrección versionada ---
  const fixtureUser = await prisma.usuarioInterno.create({ data: { nombre: `Verificador inventario ${suffix}`, username: `verificador-inv-${suffix}`, passwordHash: '!sin-acceso', activo: false } });
  fixtureUserId = fixtureUser.id;
  const actor = { id: fixtureUser.id, username: fixtureUser.username, nombre: fixtureUser.nombre, repartidorId: null, roles: ['ADMIN_GENERAL'], permissions: ['inventario-sucursales:correct'] };
  const completo = (fresaLitros) => [{ saborId: fresa.id, litros: fresaLitros }, { saborId: nuez.id, litros: '2.5' }];
  await expectReject(service.corregir(incompleto.id, { detalles: completo('1'), motivo: 'Prueba de borrador' }, actor), /Solo se corrigen cierres confirmados/, 'Borrador no corregible');
  await expectReject(service.corregir(first.id, { detalles: [{ saborId: fresa.id, litros: '1' }], motivo: 'Conteo equivocado' }, actor), /Faltan/, 'Corrección incompleta');
  await expectReject(service.corregir(first.id, { detalles: completo('1'), motivo: '  ' }, actor), /motivo/, 'Motivo vacío');
  await expectReject(service.corregir(legacy.id, { detalles: completo('1'), motivo: 'Histórico sin turno' }, actor), /sin turno/, 'Histórico sin turno');
  const corrected = await service.corregir(first.id, { detalles: completo('1.25'), motivo: 'Conteo equivocado de fresa' }, actor);
  reportIds.push(corrected.id);
  if (corrected.corrigeReporteId !== first.id || corrected.estado !== 'CONFIRMADO' || corrected.confirmadoPor?.id !== fixtureUser.id || corrected.motivoCorreccion !== 'Conteo equivocado de fresa') {
    throw new Error('La corrección no creó una versión confirmada enlazada con actor y motivo');
  }
  const originalAfter = await prisma.reporteInventarioSucursal.findUniqueOrThrow({ where: { id: first.id }, include: { detalles: { orderBy: { saborId: 'asc' } } } });
  if (originalAfter.estado !== 'SUSTITUIDO' || originalAfter.confirmadoPorId !== null || originalAfter.detalles.find((item) => item.saborId === fresa.id)?.litros.toString() !== '0' || originalAfter.detalles.find((item) => item.saborId === nuez.id)?.litros.toString() !== '2.5') {
    throw new Error('El cierre original no quedó SUSTITUIDO con sus detalles y su autor intactos');
  }
  const afterSummary = await service.consultar(fecha, matutino);
  if (afterSummary.sucursales.find((item) => item.sucursalId === centro.id)?.id !== corrected.id) throw new Error('La consulta no usa la versión vigente');
  if (afterSummary.consolidado.find((item) => item.saborId === fresa.id)?.litros !== '7.75') throw new Error('El consolidado sumó la versión sustituida');
  const view = await service.reporte(centro.id, fecha, matutino);
  if (view.reporte?.id !== corrected.id || view.versionesAnteriores[0]?.id !== first.id || view.versionesAnteriores[0]?.corregidoPorReporteId !== corrected.id) {
    throw new Error('El reporte no muestra la versión vigente y su historial');
  }
  await expectReject(service.corregir(first.id, { detalles: completo('3'), motivo: 'Segunda corrección' }, actor), /ya fue corregido/, 'Original sustituido');
  await expectReject(service.confirmar(first.id), /sustituido/, 'Confirmar sustituido');
  await expectReject(service.guardar({ fecha, sucursalId: centro.id, turno: matutino, detalles: completo('9') }), /confirmado/, 'Editar tras corrección');
  const twoCurrent = await expectReject(prisma.reporteInventarioSucursal.create({ data: { sucursalId: centro.id, fecha: new Date(`${fecha}T00:00:00Z`), turno: matutino, estado: 'CONFIRMADO' } }), null, 'Dos reportes vigentes');
  if (twoCurrent.code !== 'P2002') throw new Error('El índice parcial no bloqueó un segundo reporte vigente');
  await expectReject(prisma.reporteInventarioSucursal.create({ data: { sucursalId: norte.id, fecha: new Date('2100-01-10T00:00:00Z'), turno: matutino, estado: 'CONFIRMADO', corrigeReporteId: northDraft.id } }), /correccion_check/, 'Corrección sin motivo');
  const raceFix = await Promise.allSettled([
    service.corregir(corrected.id, { detalles: completo('2'), motivo: 'Carrera A' }, actor),
    service.corregir(corrected.id, { detalles: completo('3'), motivo: 'Carrera B' }, actor),
  ]);
  const raceFixed = raceFix.filter((item) => item.status === 'fulfilled');
  if (raceFixed.length !== 1) throw new Error(`Dos correcciones simultáneas de la misma versión: ${raceFixed.length} aceptadas`);
  reportIds.push(raceFixed[0].value.id);
  if (await prisma.reporteInventarioSucursal.count({ where: { sucursalId: centro.id, fecha: new Date(`${fecha}T00:00:00Z`), turno: matutino, estado: { not: 'SUSTITUIDO' } } }) !== 1) {
    throw new Error('La carrera de correcciones dejó más de una versión vigente');
  }

  console.log('PASS: surtido obligatorio, corrección versionada con historial, índice de vigencia y carrera de correcciones; PostgreSQL exact Decimal values, explicit zeros, duplicate/negative validation, unique branch/date/shift, independent shifts, editable drafts, immutable confirmation, confirmed-only consolidation, pending branches, absent flavor distinction, history, row-lock concurrency and transaction rollback');
} finally {
  // Los cierres confirmados quedan en el libro append-only del inventario en vivo (fase 5): esas sucursales,
  // sus cierres y sabores se conservan y la sucursal queda inactiva; el resto se borra.
  const conLibro = new Set((await prisma.movimientoInventarioSucursal.findMany({ where: { sucursalId: { in: branchIds } }, select: { sucursalId: true }, distinct: ['sucursalId'] })).map(({ sucursalId }) => sucursalId));
  await prisma.sucursal.updateMany({ where: { id: { in: [...conLibro] } }, data: { activo: false } });
  for (const id of conLibro) branchIds.splice(branchIds.indexOf(id), 1);
  const fixtureReports = { OR: [{ id: { in: reportIds } }, { sucursalId: { in: branchIds } }], NOT: { sucursalId: { in: [...conLibro] } } };
  await prisma.detalleInventarioSucursal.deleteMany({ where: { reporte: fixtureReports } });
  // Las correcciones referencian a la versión anterior con RESTRICT: se borra desde la versión más reciente.
  for (;;) {
    const removed = await prisma.reporteInventarioSucursal.deleteMany({ where: { ...fixtureReports, corregidoPor: { is: null } } });
    if (!removed.count) break;
  }
  await prisma.stockObjetivoSucursal.deleteMany({ where: { sucursalId: { in: branchIds } } });
  if (fixtureUserId) await prisma.usuarioInterno.delete({ where: { id: fixtureUserId } }).catch(() => prisma.usuarioInterno.update({ where: { id: fixtureUserId }, data: { activo: false, eliminadoAt: new Date(), passwordHash: '' } }));
  await prisma.sucursal.deleteMany({ where: { id: { in: branchIds } } });
  for (const id of flavorIds) await prisma.sabor.delete({ where: { id } }).catch(() => prisma.sabor.update({ where: { id }, data: { activo: false } }));
  await prisma.$disconnect();
}
