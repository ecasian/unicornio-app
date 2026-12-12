// Verificador PostgreSQL de la fase C de insumos: requisiciones extraordinarias de la sucursal (yogurt e insumos), su
// cancelación por quien la hizo o por un administrador, la atención con un traspaso que surte varias (completa o parcial
// con nota), el regreso a abiertas al cancelar el traspaso, los avisos por mínimo y las restricciones de la base.
// Exige la base local aislada requisiciones_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { InicioService } from '../dist/modules/inicio/inicio.service.js';
import { registrarConteoInsumos } from '../dist/modules/insumos/insumos-sucursal.ledger.js';
import { InsumosService } from '../dist/modules/insumos/insumos.service.js';
import { InventarioVivoService } from '../dist/modules/inventario-sucursales/inventario-vivo.service.js';
import { sucursalesEnMinimo } from '../dist/modules/inventario-sucursales/minimos.js';
import { RequisicionesService } from '../dist/modules/requisiciones/requisiciones.service.js';
import { TraspasosService } from '../dist/modules/traspasos/traspasos.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/requisiciones_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado requisiciones_test');
}

const prisma = new PrismaClient();
const config = { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const requisiciones = new RequisicionesService(prisma);
const traspasos = new TraspasosService(prisma, config);
const insumos = new InsumosService(prisma);
const inicio = new InicioService(prisma, config);
const vivo = new InventarioVivoService(prisma);
const usuario = (u, roles = ['CAPTURISTA_SUCURSAL'], permissions = []) => ({ id: u.id, username: u.username, nombre: u.nombre, repartidorId: null, roles, permissions });

try {
  assert.equal(await prisma.requisicionSucursal.count(), 0, 'La base debe estar vacía de requisiciones');
  const s = randomUUID().slice(0, 6);
  const [p1, p2, p3] = await Promise.all(['Ana', 'Rosa', 'Dueña'].map((n) => prisma.usuarioInterno.create({ data: { nombre: n, username: `req-${['ana', 'rosa', 'duena'][['Ana', 'Rosa', 'Dueña'].indexOf(n)]}-${s}`, passwordHash: '!sin-acceso' } })));
  const ana = usuario(p1); const rosa = usuario(p2);
  const admin = usuario(p3, ['ADMIN_GENERAL'], ['traspasos:manage']);
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Colibrí ${s}` } });
  const otra = await prisma.sucursal.create({ data: { nombre: `Centro ${s}` } });
  const terminalDb = await prisma.terminalPos.create({ data: { sucursalId: sucursal.id, nombre: 'Caja' } });
  const terminal = { id: terminalDb.id, nombre: 'Caja', sucursal: { id: sucursal.id, nombre: sucursal.nombre } };
  const [fresa, nuez] = await Promise.all(['Fresa', 'Nuez'].map((n) => prisma.sabor.create({ data: { nombre: `${n} ${s}` } })));
  await prisma.stockObjetivoSucursal.create({ data: { sucursalId: sucursal.id, saborId: fresa.id, litros: 10, minimoLitros: 4 } });
  const envase = await insumos.crear({ nombre: `Envase ${s}`, piezasPorPaquete: 30 });
  await prisma.stockObjetivoInsumoSucursal.create({ data: { sucursalId: sucursal.id, insumoId: envase.id, minimo: 50, maximo: 150 } });

  // Levantar requisiciones: validaciones e idempotencia.
  const pedir = (actor, sabores, piezas, extra = {}) => requisiciones.crear(terminal, actor, { uuid: randomUUID(), sabores, insumos: piezas ? [{ insumoId: envase.id, piezas }] : [], ...extra });
  await assert.rejects(pedir(ana, [], 0), /al menos un sabor o un insumo/);
  await assert.rejects(pedir(ana, [{ saborId: nuez.id, litros: '2' }], 0), /surtido de la sucursal/);
  await assert.rejects(pedir(ana, [{ saborId: fresa.id, litros: '2' }, { saborId: fresa.id, litros: '1' }], 0), /No repitas/);
  const uuid = randomUUID();
  const r1 = await requisiciones.crear(terminal, ana, { uuid, sabores: [{ saborId: fresa.id, litros: '8' }], insumos: [{ insumoId: envase.id, piezas: 60 }], nota: ' Se acabó por el calor ' });
  assert.deepEqual([r1.estado, r1.nota, r1.sabores[0].litros, r1.insumos[0].piezas, r1.solicitadaPor.id], ['ABIERTA', 'Se acabó por el calor', '8', 60, p1.id]);
  assert.equal((await requisiciones.crear(terminal, ana, { uuid, sabores: [{ saborId: fresa.id, litros: '1' }], insumos: [] })).id, r1.id, 'Reenviar el uuid devuelve la misma');
  const r2 = await pedir(ana, [{ saborId: fresa.id, litros: '2' }], 0);
  const r3 = await pedir(rosa, [], 30);

  // Cancelación en la tablet: solo quien la hizo; en el ERP con motivo.
  await assert.rejects(requisiciones.cancelarEnTablet(terminal, rosa, r1.id, {}), /Solo quien hizo la requisición/);
  await assert.rejects(requisiciones.cancelarEnTablet({ ...terminal, sucursal: { id: otra.id, nombre: otra.nombre } }, ana, r1.id, {}), /no encontrada en esta sucursal/);
  const c3 = await requisiciones.cancelarEnTablet(terminal, rosa, r3.id, { motivo: 'Ya llegaron' });
  assert.deepEqual([c3.estado, c3.canceladaPor.id, c3.motivoCancelacion], ['CANCELADA', p2.id, 'Ya llegaron']);
  await assert.rejects(requisiciones.cancelarEnTablet(terminal, rosa, r3.id, {}), /Solo se cancela una requisición abierta/);
  const r4 = await pedir(rosa, [{ saborId: fresa.id, litros: '1.5' }], 0);
  await assert.rejects(requisiciones.cancelarEnErp(r4.id, admin, { motivo: '  ' }), /motivo/);
  assert.equal((await requisiciones.cancelarEnErp(r4.id, admin, { motivo: 'Duplicada' })).estado, 'CANCELADA');

  // Producción con inventario para atender.
  await prisma.conteoProduccion.create({ data: { actorUsuarioId: p3.id, detalles: { create: [{ saborId: fresa.id, litrosSistema: 0, litrosContados: 50 }] }, movimientos: { create: [{ saborId: fresa.id, tipo: 'CONTEO', litros: 50, actorUsuarioId: p3.id }] } } });
  await insumos.registrarConteo({ detalles: [{ insumoId: envase.id, piezas: 300 }] }, admin);

  // Un traspaso atiende varias: completo (10 L de fresa y 60 envases).
  await assert.rejects(traspasos.enviar({ sucursalId: sucursal.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidad: 1 }], requisicionIds: [r1.id, r3.id] }, admin), /requisiciones abiertas de la sucursal destino/);
  await assert.rejects(traspasos.enviar({ sucursalId: otra.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidad: 1 }], requisicionIds: [r1.id] }, admin), /requisiciones abiertas de la sucursal destino/);
  await assert.rejects(traspasos.enviar({ sucursalId: sucursal.id, detalles: [], requisicionIds: [r1.id] }, admin), /Agrega lo que surtes/);
  const t1 = await traspasos.enviar({ sucursalId: sucursal.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidad: 1 }], insumos: [{ insumoId: envase.id, piezas: 60 }], requisicionIds: [r1.id, r2.id] }, admin);
  assert.deepEqual(t1.requisiciones.map((r) => [r.id, r.estado]), [[r1.id, 'ATENDIDA'], [r2.id, 'ATENDIDA']]);
  const estado = async (id) => (await prisma.requisicionSucursal.findUniqueOrThrow({ where: { id } }));
  assert.equal((await estado(r1.id)).traspasoId, t1.id);

  // Cancelar el traspaso en camino regresa las requisiciones a abiertas.
  await traspasos.cancelar(t1.id, { motivo: 'Se descompuso la camioneta' }, admin);
  assert.deepEqual([(await estado(r1.id)).estado, (await estado(r1.id)).traspasoId, (await estado(r2.id)).estado], ['ABIERTA', null, 'ABIERTA']);

  // Surte menos: sin nota se rechaza; con nota quedan atendidas parcialmente.
  const parcial = { sucursalId: sucursal.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_6', cantidad: 1 }], insumos: [{ insumoId: envase.id, piezas: 60 }], requisicionIds: [r1.id, r2.id] };
  await assert.rejects(traspasos.enviar(parcial, admin), /surte menos de lo pedido/);
  const t2 = await traspasos.enviar({ ...parcial, nota: 'Solo había 6 L de fresa' }, admin);
  assert.deepEqual(t2.requisiciones.map((r) => [r.estado, r.notaAtencion]), [['ATENDIDA_PARCIAL', 'Solo había 6 L de fresa'], ['ATENDIDA_PARCIAL', 'Solo había 6 L de fresa']]);
  await assert.rejects(requisiciones.cancelarEnTablet(terminal, ana, r1.id, {}), /Solo se cancela una requisición abierta/);

  // Consultas: la tablet ve las de su sucursal; el ERP filtra por estado.
  assert.equal((await requisiciones.deSucursal(sucursal.id)).requisiciones.length, 4);
  assert.deepEqual((await requisiciones.listar({ estado: 'CANCELADA' })).requisiciones.map((r) => r.id).sort(), [r3.id, r4.id].sort());

  // Avisos por mínimo: solo con los libros iniciados; en el mínimo o debajo.
  assert.deepEqual(await sucursalesEnMinimo(prisma), [], 'Sin libros iniciados no hay avisos');
  const turno = await prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: terminalDb.id, sucursalId: sucursal.id, usuarioId: p1.id, fondoInicial: 0 } });
  const reporte = await prisma.reporteInventarioSucursal.create({ data: { sucursalId: sucursal.id, fecha: new Date('2026-12-01T00:00:00Z'), turno: 'VESPERTINO', estado: 'CONFIRMADO', confirmadoAt: new Date(), detalles: { create: [{ saborId: fresa.id, litros: 4 }] } } });
  await prisma.movimientoInventarioSucursal.create({ data: { sucursalId: sucursal.id, saborId: fresa.id, tipo: 'CONTEO_INICIAL', litros: 4, ocurridoAt: new Date(), reporteId: reporte.id } });
  await prisma.$transaction((tx) => registrarConteoInsumos(tx, { id: turno.id, sucursalId: sucursal.id }, [{ insumoId: envase.id, piezas: 80 }], { at: new Date(), usuarioId: p1.id, sinConexion: false }));
  const avisos = await sucursalesEnMinimo(prisma);
  assert.deepEqual(avisos.map((a) => [a.sucursalId, a.sabores.map((x) => x.saborId), a.insumos.length]), [[sucursal.id, [fresa.id], 0]], '4 L con mínimo 4 está en el mínimo; 80 envases con mínimo 50, no');
  const resumen = await vivo.resumen();
  assert.equal(resumen.sucursales.find((x) => x.id === sucursal.id).enMinimo, 1);
  const detalle = await vivo.detalle(sucursal.id);
  assert.deepEqual([detalle.sabores[0].minimoLitros, detalle.sabores[0].enMinimo], ['4.000', true]);

  // Pendientes del inicio para quien envía traspasos.
  const r5 = await pedir(ana, [], 30);
  const { pendientes } = await inicio.pendientes(admin);
  const cantidad = (tipo) => pendientes.find((p) => p.tipo === tipo)?.cantidad ?? 0;
  assert.deepEqual([cantidad('REQUISICIONES_ABIERTAS'), cantidad('SUCURSALES_EN_MINIMO')], [1, 1]);
  assert.deepEqual((await inicio.pendientes(usuario(p1, ['OPERADOR_PRODUCCION'], []))).pendientes, [], 'Sin traspasos:manage no ve estos pendientes');

  // Reglas de la base.
  await assert.rejects(prisma.detalleRequisicionInsumo.update({ where: { requisicionId_insumoId: { requisicionId: r5.id, insumoId: envase.id } }, data: { piezas: 1 } }), /no se modifican ni se borran/);
  await assert.rejects(prisma.requisicionSucursal.update({ where: { id: r5.id }, data: { estado: 'ATENDIDA' } }), /RequisicionSucursal_estado_check/);
  await assert.rejects(prisma.detalleRequisicionSabor.create({ data: { requisicionId: r5.id, saborId: fresa.id, litros: 0 } }), /DetalleRequisicionSabor_litros_check/);

  console.log('Requisiciones fase C verificadas en PostgreSQL: levantar con idempotencia y surtido, cancelación por quien la hizo y por el administrador, traspaso que atiende varias (completo y parcial con nota), regreso a abiertas al cancelar el traspaso, avisos por mínimo, pendientes del inicio y restricciones.');
} finally {
  await prisma.$disconnect();
}
