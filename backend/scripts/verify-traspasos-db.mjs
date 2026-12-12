// Verificador PostgreSQL del inventario de producción y de los traspasos de producción a sucursal.
// Exige una base local aislada traspasos_produccion_test y limpia los datos que crea.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { InventarioProduccionService } from '../dist/modules/inventario-produccion/inventario-produccion.service.js';
import { TraspasosService } from '../dist/modules/traspasos/traspasos.service.js';
import { YogurtBaseService } from '../dist/modules/yogurt-base/yogurt-base.service.js';
import { QueProducirService } from '../dist/modules/que-producir/que-producir.service.js';
import { ProduccionService } from '../dist/modules/produccion/produccion.service.js';
import { AbastecimientoSucursalesService } from '../dist/modules/abastecimiento-sucursales/abastecimiento-sucursales.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/traspasos_produccion_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado traspasos_produccion_test');
}

const prisma = new PrismaClient();
const suffix = randomUUID().slice(0, 8);
const created = { sabores: [], sucursales: [], usuarios: [], lotes: [] };
// Puntos de prueba: producción y la sucursal, y lecturas a unos 11 m de cada una.
const PRODUCCION = { latitud: 19.4, longitud: -99.1 };
const enProduccion = { latitud: 19.4001, longitud: -99.1, precision: 10 };
const enSucursal = { latitud: 19.4327, longitud: -99.1332, precision: 8 };
let ubicacionProduccionPrevia = null;
const inventario = new InventarioProduccionService(prisma);
const traspasos = new TraspasosService(prisma);
const yogurt = new YogurtBaseService(prisma, { get: () => 'America/Mexico_City' }, new QueProducirService(prisma, new ProduccionService(prisma, { get: () => 'America/Mexico_City' }), new AbastecimientoSucursalesService(prisma, { get: () => 'America/Mexico_City' }), { get: () => 'America/Mexico_City' }));

async function expectReject(promise, pattern, label) {
  try { await promise; } catch (error) {
    const message = String(error?.message ?? error);
    if (pattern && !pattern.test(message)) throw new Error(`${label}: mensaje inesperado: ${message}`, { cause: error });
    return error;
  }
  throw new Error(`${label}: la operación se aceptó`);
}

const saldo = async (saborId) => (await prisma.movimientoInventarioProduccion.aggregate({ where: { saborId }, _sum: { litros: true } }))._sum.litros?.toString() ?? '0';
const usuario = async (nombre) => {
  const user = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${suffix}`, username: `verif-trasp-${nombre.toLowerCase()}-${suffix}`, passwordHash: '!sin-acceso', activo: false } });
  created.usuarios.push(user.id);
  return { id: user.id, username: user.username, nombre: user.nombre, repartidorId: null, roles: [], permissions: [] };
};

try {
  const [fresa, nuez, inactivo] = await Promise.all(['Fresa', 'Nuez', 'Inactivo'].map((nombre) => prisma.sabor.create({ data: { nombre: `Traspaso ${suffix} ${nombre}` } })));
  created.sabores.push(fresa.id, nuez.id, inactivo.id);
  await prisma.sabor.update({ where: { id: inactivo.id }, data: { activo: false } });
  const colibri = await prisma.sucursal.create({ data: { nombre: `Traspaso ${suffix} Colibrí`, latitud: 19.4326, longitud: -99.1332, radioMetros: 30 } });
  created.sucursales.push(colibri.id);
  const [operador, empleada, admin] = [await usuario('Operador'), await usuario('Empleada'), await usuario('Admin')];

  // Presencia física: sin ubicación de producción configurada nadie (salvo el administrador) envía ni cuenta.
  ubicacionProduccionPrevia = await prisma.ubicacionProduccion.findUnique({ where: { id: 1 } });
  await prisma.ubicacionProduccion.deleteMany();
  await expectReject(inventario.registrarConteo({ ubicacion: enProduccion, detalles: [{ saborId: fresa.id, litros: '1' }] }, operador), /producción todavía no está configurada/, 'Producción sin ubicación');
  await prisma.ubicacionProduccion.create({ data: { id: 1, ...PRODUCCION, radioMetros: 30 } });
  await expectReject(inventario.registrarConteo({ detalles: [{ saborId: fresa.id, litros: '1' }] }, operador), /Necesitamos tu ubicación/, 'Conteo sin ubicación');
  await expectReject(inventario.registrarConteo({ ubicacion: enSucursal, detalles: [{ saborId: fresa.id, litros: '1' }] }, operador), /Estás a \d+ m de producción/, 'Conteo fuera de producción');
  await expectReject(inventario.registrarConteo({ ubicacion: { ...enProduccion, precision: 80 }, detalles: [{ saborId: fresa.id, litros: '1' }] }, operador), /muy imprecisa/, 'Conteo con señal imprecisa');

  // Sin conteo inicial de producción no se puede enviar (solo comprobable si la base aislada no tiene conteos ajenos).
  if ((await prisma.conteoProduccion.count()) === 0) {
    await expectReject(traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidad: 1 }] }, operador), /conteo inicial/, 'Envío sin conteo inicial');
  }

  // Conteo inicial: el primero funciona como inventario inicial.
  const inicial = await inventario.registrarConteo({ ubicacion: enProduccion, detalles: [{ saborId: fresa.id, litros: '30' }, { saborId: nuez.id, litros: '5' }] }, operador);
  assert.deepEqual(inicial.detalles.map(({ litrosSistema, diferencia }) => [litrosSistema, diferencia]), [['0', '30'], ['0', '5']]);
  assert.equal(await saldo(fresa.id), '30');
  await expectReject(inventario.registrarConteo({ ubicacion: enProduccion, detalles: [{ saborId: inactivo.id, litros: '1' }] }, operador), /activos/, 'Conteo de sabor inactivo');

  // El saborizado suma lo obtenido y un reintento idempotente no duplica la entrada.
  const leche = await prisma.materiaPrima.create({ data: { nombre: `Leche verify-traspasos ${Date.now()}`, unidad: 'LITRO' } });
  const lote = await yogurt.createLot({ fechaElaboracion: '2100-02-01', cubetas10L: 2, cubetas6L: 0, cubetas4L: 0, litrosReales: 20, lecheMateriaPrimaId: leche.id, litrosLeche: 24, natasKg: 1 });
  created.lotes.push(lote.id);
  const claveSolicitud = randomUUID();
  await yogurt.condition({ loteId: lote.id, saborId: fresa.id, claveSolicitud, litrosConsumidos: 10, litrosObtenidos: 9.5 }, operador);
  await yogurt.condition({ loteId: lote.id, saborId: fresa.id, claveSolicitud, litrosConsumidos: 10, litrosObtenidos: 9.5 }, operador);
  assert.equal(await saldo(fresa.id), '39.5');
  assert.equal(await prisma.movimientoInventarioProduccion.count({ where: { saborId: fresa.id, tipo: 'SABORIZADO' } }), 1);

  // Un conteo posterior registra la diferencia contra el saldo del sistema.
  const ajuste = await inventario.registrarConteo({ ubicacion: enProduccion, detalles: [{ saborId: fresa.id, litros: '39' }] }, operador);
  assert.deepEqual([ajuste.detalles[0].litrosSistema, ajuste.detalles[0].diferencia], ['39.5', '-0.5']);
  const vista = await inventario.consultar();
  assert.equal(vista.saldos.find((item) => item.saborId === fresa.id)?.litros, '39');
  assert.equal(vista.saldos.some((item) => item.saborId === inactivo.id), false, 'Un sabor inactivo sin saldo no se muestra');

  // Envío: cubetas y litro suelto; se descuenta de producción y no permite enviar más de lo que hay.
  await expectReject(traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidad: 1 }, { saborId: fresa.id, formato: 'LITRO', cantidad: 2 }] }, operador), /No repitas/, 'Línea duplicada');
  await expectReject(traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: inactivo.id, formato: 'LITRO', cantidad: 1 }] }, operador), /activos/, 'Sabor inactivo');
  await expectReject(traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: nuez.id, formato: 'CUBETA_6', cantidad: 1 }] }, operador), /no tiene suficiente inventario/, 'Envío sin saldo');
  const primero = await traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, nota: 'Surtido matutino', detalles: [
    { saborId: fresa.id, formato: 'CUBETA_10', cantidad: 2 }, { saborId: fresa.id, formato: 'LITRO', cantidad: 1 }, { saborId: nuez.id, formato: 'CUBETA_4', cantidad: 1 },
  ] }, operador);
  assert.equal(primero.estado, 'ENVIADO');
  assert.deepEqual(await prisma.traspasoSucursal.findUniqueOrThrow({ where: { id: primero.id }, select: { envioDistanciaM: true, envioPrecisionM: true } }), { envioDistanciaM: 11, envioPrecisionM: 10 });
  assert.equal((await prisma.conteoProduccion.findFirstOrThrow({ where: { actorUsuarioId: operador.id }, orderBy: { id: 'asc' } })).distanciaM, 11);
  assert.equal(primero.litrosEnviados, '25');
  assert.equal(await saldo(fresa.id), '18');
  assert.equal(await saldo(nuez.id), '1');
  await expectReject(traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: nuez.id, formato: 'CUBETA_4', cantidad: 1 }] }, operador), /Nuez.*hay 1 L, se envían 4 L/, 'Saldo insuficiente');

  // Pendientes de la sucursal y recepción con diferencia: solo se acredita lo recibido.
  assert.deepEqual((await traspasos.pendientesDeSucursal(colibri.id)).traspasos.map(({ id }) => id), [primero.id]);
  await expectReject(traspasos.recibir(primero.id, { detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidadRecibida: 2 }] }, empleada, colibri.id), /cada línea/, 'Recepción incompleta');
  await expectReject(traspasos.recibir(primero.id, { detalles: [] }, empleada, colibri.id + 100000), /no encontrado en esta sucursal/, 'Recepción desde la tablet de otra sucursal');
  const recibido = await traspasos.recibir(primero.id, { nota: 'Llegó una cubeta de fresa', detalles: [
    { saborId: fresa.id, formato: 'CUBETA_10', cantidadRecibida: 1 }, { saborId: fresa.id, formato: 'LITRO', cantidadRecibida: 1 }, { saborId: nuez.id, formato: 'CUBETA_4', cantidadRecibida: 1 },
  ] }, empleada, colibri.id);
  assert.equal(recibido.estado, 'CON_DIFERENCIA');
  assert.equal(recibido.litrosRecibidos, '15');
  assert.equal(recibido.recibidoPor.id, empleada.id);
  // Fase 6: la recepción se hace en la tablet de la sucursal y ya no guarda ubicación.
  assert.equal((await prisma.traspasoSucursal.findUniqueOrThrow({ where: { id: primero.id } })).recepcionDistanciaM, null);
  const deAdmin = await traspasos.enviar({ sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidad: 1 }] }, { ...admin, roles: ['ADMIN_GENERAL'] });
  assert.equal((await prisma.traspasoSucursal.findUniqueOrThrow({ where: { id: deAdmin.id } })).envioDistanciaM, null, 'El administrador opera sin ubicación');
  await traspasos.cancelar(deAdmin.id, { motivo: 'Prueba de administrador' }, { ...admin, roles: ['ADMIN_GENERAL'] });
  await expectReject(traspasos.recibir(primero.id, { detalles: recibido.detalles.map(({ saborId, formato, cantidadEnviada }) => ({ saborId, formato, cantidadRecibida: cantidadEnviada })) }, empleada, colibri.id), /ya fue recibido/, 'Doble recepción');
  assert.deepEqual((await traspasos.pendientesDeSucursal(colibri.id)).traspasos, []);

  // Resolución del administrador: ajustar producción regresa lo no recibido.
  await expectReject(traspasos.resolver(primero.id, { resolucion: 'AJUSTAR_PRODUCCION', nota: '  ' }, admin), /Explica/, 'Resolución sin nota');
  const resuelto = await traspasos.resolver(primero.id, { resolucion: 'AJUSTAR_PRODUCCION', nota: 'La cubeta no salió de producción' }, admin);
  assert.equal(resuelto.estado, 'RESUELTO');
  assert.equal(resuelto.resueltoPor.id, admin.id);
  assert.equal(await saldo(fresa.id), '28');
  await expectReject(traspasos.resolver(primero.id, { resolucion: 'PERDIDA', nota: 'Otra vez' }, admin), /diferencia pendiente/, 'Doble resolución');

  // Recepción exacta: queda RECIBIDO y no admite resolución.
  const exacto = await traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_6', cantidad: 1 }] }, operador);
  const exactoRecibido = await traspasos.recibir(exacto.id, { detalles: [{ saborId: fresa.id, formato: 'CUBETA_6', cantidadRecibida: 1 }] }, empleada, colibri.id);
  assert.equal(exactoRecibido.estado, 'RECIBIDO');
  await expectReject(traspasos.resolver(exacto.id, { resolucion: 'PERDIDA', nota: 'Sin diferencia' }, admin), /diferencia pendiente/, 'Resolver recibido');
  assert.equal(await saldo(fresa.id), '22');

  // Pérdida: la diferencia queda registrada sin regresar a producción.
  const perdido = await traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidad: 2 }] }, operador);
  // Con diferencia la nota es obligatoria (3 a 500 caracteres) y sin ella no se recibe nada.
  await expectReject(traspasos.recibir(perdido.id, { detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidadRecibida: 1 }] }, empleada, colibri.id), /explica la diferencia/, 'Diferencia sin nota');
  await expectReject(traspasos.recibir(perdido.id, { nota: '  ok ', detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidadRecibida: 1 }] }, empleada, colibri.id), /explica la diferencia/, 'Diferencia con nota muy corta');
  assert.equal((await prisma.traspasoSucursal.findUniqueOrThrow({ where: { id: perdido.id } })).estado, 'ENVIADO', 'Sin nota el traspaso sigue en camino');
  await traspasos.recibir(perdido.id, { nota: 'Falta un litro', detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidadRecibida: 1 }] }, empleada, colibri.id);
  await traspasos.resolver(perdido.id, { resolucion: 'PERDIDA', nota: 'Se derramó en el camino' }, admin);
  assert.equal(await saldo(fresa.id), '20');
  assert.equal(await prisma.movimientoInventarioProduccion.count({ where: { traspasoId: perdido.id, tipo: 'AJUSTE_TRASPASO' } }), 0);

  // Recibido de más con ajuste: se descuenta de producción lo que salió de más.
  const demas = await traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_4', cantidad: 1 }] }, operador);
  await traspasos.recibir(demas.id, { nota: 'Llegaron dos cubetas', detalles: [{ saborId: fresa.id, formato: 'CUBETA_4', cantidadRecibida: 2 }] }, empleada, colibri.id);
  await traspasos.resolver(demas.id, { resolucion: 'AJUSTAR_PRODUCCION', nota: 'Se cargó una cubeta extra' }, admin);
  assert.equal(await saldo(fresa.id), '12');

  // Dos envíos simultáneos que juntos exceden el saldo: solo uno se acepta.
  const carrera = await Promise.allSettled([
    traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidad: 1 }] }, operador),
    traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidad: 1 }] }, operador),
  ]);
  assert.equal(carrera.filter(({ status }) => status === 'fulfilled').length, 1, 'Dos envíos simultáneos no deben sobregirar producción');
  assert.equal(await saldo(fresa.id), '2');

  // Cancelación: solo en camino, con motivo, por quien lo envió o un administrador general; los litros regresan a producción.
  const adminGeneral = { ...admin, roles: ['ADMIN_GENERAL'] };
  const aCancelar = await traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidad: 1 }] }, operador);
  assert.equal(await saldo(fresa.id), '1');
  await expectReject(traspasos.cancelar(aCancelar.id, { motivo: 'No me toca' }, empleada), /administrador o quien envió/, 'Cancelación por otra persona');
  await expectReject(traspasos.cancelar(aCancelar.id, { motivo: '  ' }, operador), /motivo/, 'Cancelación sin motivo');
  const cancelado = await traspasos.cancelar(aCancelar.id, { motivo: 'Sabor equivocado' }, operador);
  assert.deepEqual([cancelado.estado, cancelado.canceladoPor.id, cancelado.motivoCancelacion], ['CANCELADO', operador.id, 'Sabor equivocado']);
  assert.equal(await saldo(fresa.id), '2');
  assert.equal((await prisma.movimientoInventarioProduccion.findFirstOrThrow({ where: { traspasoId: aCancelar.id, tipo: 'CANCELACION_TRASPASO' } })).litros.toString(), '1');
  assert.equal((await traspasos.pendientesDeSucursal(colibri.id)).traspasos.some(({ id }) => id === aCancelar.id), false, 'Un cancelado no aparece en recepción');
  await expectReject(traspasos.recibir(aCancelar.id, { detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidadRecibida: 1 }] }, empleada, colibri.id), /cancelado/, 'Recibir cancelado');
  await expectReject(traspasos.cancelar(aCancelar.id, { motivo: 'Otra vez' }, operador), /ya estaba cancelado/, 'Doble cancelación');
  await expectReject(traspasos.cancelar(exacto.id, { motivo: 'Ya llegó' }, adminGeneral), /en camino/, 'Cancelar recibido');
  const porAdmin = await traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidad: 1 }] }, operador);
  assert.equal((await traspasos.cancelar(porAdmin.id, { motivo: 'La sucursal cerró temprano' }, adminGeneral)).estado, 'CANCELADO');
  assert.equal(await saldo(fresa.id), '2');

  // Cancelación y recepción simultáneas: solo una gana y el saldo queda coherente.
  const disputado = await traspasos.enviar({ ubicacion: enProduccion, sucursalId: colibri.id, detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidad: 1 }] }, operador);
  await expectReject(prisma.traspasoSucursal.update({ where: { id: disputado.id }, data: { estado: 'CANCELADO' } }), /cancelacion_check/, 'Cancelado sin datos');
  const choque = await Promise.allSettled([
    traspasos.cancelar(disputado.id, { motivo: 'Se canceló en el camino' }, operador),
    traspasos.recibir(disputado.id, { detalles: [{ saborId: fresa.id, formato: 'LITRO', cantidadRecibida: 1 }] }, empleada, colibri.id),
  ]);
  assert.equal(choque.filter(({ status }) => status === 'fulfilled').length, 1, 'Cancelar y recibir a la vez: solo una operación gana');
  const final = await prisma.traspasoSucursal.findUniqueOrThrow({ where: { id: disputado.id } });
  assert.equal(await saldo(fresa.id), final.estado === 'CANCELADO' ? '2' : '1');

  // Historial de la tablet: solo la sucursal de la terminal, todos los estados, turno de recepción por horario.
  await prisma.horarioTurnoSucursal.createMany({ data: [
    { sucursalId: colibri.id, turno: 'MATUTINO', inicioMinutos: 0, finMinutos: 1 },
    { sucursalId: colibri.id, turno: 'VESPERTINO', inicioMinutos: 1, finMinutos: 1440 },
  ] });
  const historial = await traspasos.historialDeSucursal(colibri.id);
  const todosDeColibri = await prisma.traspasoSucursal.findMany({ where: { sucursalId: colibri.id }, select: { id: true } });
  assert.deepEqual(new Set(historial.traspasos.map(({ id }) => id)), new Set(todosDeColibri.map(({ id }) => id)), 'El historial trae todos los traspasos de la sucursal de hoy');
  assert.ok(historial.traspasos.some(({ estado }) => estado === 'CANCELADO') && historial.traspasos.some(({ estado }) => estado === 'RESUELTO'), 'Incluye cancelados y resueltos');
  const recibidoHoy = historial.traspasos.find(({ id }) => id === perdido.id);
  assert.deepEqual(recibidoHoy.recepcion, { fecha: historial.hasta, turno: 'VESPERTINO' }, 'Turno de recepción según el horario de la sucursal');
  assert.equal(recibidoHoy.notaRecepcion, 'Falta un litro');
  assert.equal(historial.traspasos.find(({ estado }) => estado === 'CANCELADO').recepcion, null, 'Sin recepción no hay turno');
  assert.equal(JSON.stringify(historial).includes('saldo'), false, 'El historial no expone saldos de inventario');
  assert.equal((await traspasos.historialDeSucursal(colibri.id + 100000).catch((error) => error)).status, 404, 'Otra sucursal inexistente');
  await expectReject(traspasos.historialDeSucursal(colibri.id, '2026-01-01', '2026-03-01'), /máximo 31 días/, 'Rango de más de 31 días');
  await expectReject(traspasos.historialDeSucursal(colibri.id, '2026-03-02', '2026-03-01'), /anterior o igual/, 'Rango invertido');
  assert.deepEqual((await traspasos.historialDeSucursal(colibri.id, '2000-01-01', '2000-01-31')).traspasos, [], 'Rango sin traspasos');

  // Restricciones de PostgreSQL.
  await expectReject(prisma.traspasoSucursal.update({ where: { id: exacto.id }, data: { estado: 'RESUELTO' } }), /Transición de traspaso no permitida/, 'Recibido a resuelto');
  await expectReject(prisma.traspasoSucursal.update({ where: { id: exacto.id }, data: { estado: 'ENVIADO', recibidoPorId: null, recibidoAt: null } }), /Transición de traspaso no permitida/, 'Reabrir recibido');
  await expectReject(prisma.traspasoSucursal.update({ where: { id: perdido.id }, data: { recibidoAt: null } }), /recepcion_check/, 'Recepción incoherente');
  await expectReject(prisma.movimientoInventarioProduccion.create({ data: { saborId: fresa.id, tipo: 'CONTEO', litros: 1, traspasoId: exacto.id } }), /referencia_check/, 'Movimiento sin referencia correcta');
  await expectReject(prisma.movimientoInventarioProduccion.create({ data: { saborId: fresa.id, tipo: 'TRASPASO_SALIDA', litros: 0, traspasoId: exacto.id } }), /litros_check/, 'Movimiento en cero');
  await expectReject(prisma.detalleTraspaso.create({ data: { traspasoId: exacto.id, saborId: nuez.id, formato: 'LITRO', cantidadEnviada: 0 } }), /cantidadEnviada_check/, 'Cantidad enviada en cero');

  console.log('PASS: conteo inicial y ajustes, saborizado idempotente, envío en cubetas y litros con saldo suficiente, recepción con diferencia, resolución por ajuste y por pérdida, recibido de más, carrera de envíos, candado de conteo inicial, presencia física por ubicación, cancelación con regreso a producción, carrera cancelar/recibir y restricciones PostgreSQL');
} finally {
  await prisma.ubicacionProduccion.deleteMany();
  if (ubicacionProduccionPrevia) await prisma.ubicacionProduccion.create({ data: ubicacionProduccionPrevia });
  const traspasoIds = (await prisma.traspasoSucursal.findMany({ where: { sucursalId: { in: created.sucursales } }, select: { id: true } })).map(({ id }) => id);
  await prisma.movimientoInventarioProduccion.deleteMany({ where: { saborId: { in: created.sabores } } });
  await prisma.detalleConteoProduccion.deleteMany({ where: { saborId: { in: created.sabores } } });
  await prisma.conteoProduccion.deleteMany({ where: { actorUsuarioId: { in: created.usuarios } } });
  await prisma.detalleTraspaso.deleteMany({ where: { traspasoId: { in: traspasoIds } } });
  await prisma.traspasoSucursal.deleteMany({ where: { id: { in: traspasoIds } } });
  await prisma.horarioTurnoSucursal.deleteMany({ where: { sucursalId: { in: created.sucursales } } });
  await prisma.acondicionamientoYogurtBase.deleteMany({ where: { loteId: { in: created.lotes } } });
  await prisma.sucursal.deleteMany({ where: { id: { in: created.sucursales } } });
  await prisma.sabor.deleteMany({ where: { id: { in: created.sabores } } });
  await prisma.usuarioInterno.deleteMany({ where: { id: { in: created.usuarios } } });
  await prisma.$disconnect();
}
