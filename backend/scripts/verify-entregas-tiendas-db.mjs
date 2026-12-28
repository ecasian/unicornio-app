// Verificador PostgreSQL de la entrega real y la merma en las visitas a tiendas: se capturan después del
// levantamiento con sus mismas combinaciones, una corrección del mismo día crea una versión nueva, las filas no
// se modifican y las visitas del administrador muestran entrega, merma, agotados y la venta estimada desde la
// visita anterior (existencia anterior − merma + entregado − existencia actual). Lo entregado sale del inventario de
// producción (litros equivalentes; la corrección registra la diferencia; se permite negativo) solo en entregas nuevas
// con el conteo inicial de producción hecho. Exige la base local aislada y vacía entregas_tiendas_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AdminVisitasService } from '../dist/modules/admin-visitas/admin-visitas.service.js';
import { ExistenciasService } from '../dist/modules/existencias/existencias.service.js';
import { InventarioProduccionService } from '../dist/modules/inventario-produccion/inventario-produccion.service.js';
import { StockObjetivoService } from '../dist/modules/stock-objetivo/stock-objetivo.service.js';
import { EntregasService } from '../dist/modules/visitas/entregas.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/entregas_tiendas_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado entregas_tiendas_test');
}

const prisma = new PrismaClient();
const config = { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const existencias = new ExistenciasService(prisma, new StockObjetivoService(prisma), config);
const entregas = new EntregasService(prisma, config);
const visitasAdmin = new AdminVisitasService(prisma, config);
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);

try {
  assert.equal(await prisma.entregaVisita.count(), 0, 'La base debe estar vacía de entregas');
  const s = randomUUID().slice(0, 6);
  const litro = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 1 } });
  // En orden: los movimientos se comparan ordenados por saborId (Fresa primero).
  const fresa = await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } });
  const nuez = await prisma.sabor.create({ data: { nombre: `Nuez ${s}` } });
  await prisma.saborPresentacion.createMany({ data: [fresa, nuez].map((sabor) => ({ saborId: sabor.id, presentacionId: litro.id, habilitada: true })) });
  const tienda = await prisma.cliente.create({ data: { nombre: `Abarrotes ${s}`, celular: '5512345678', direccion: 'Calle 1', manejaMedioLitro: false } });
  await prisma.stockObjetivo.createMany({ data: [{ clienteId: tienda.id, saborId: fresa.id, presentacionId: litro.id, cantidad: 10 }, { clienteId: tienda.id, saborId: nuez.id, presentacionId: litro.id, cantidad: 5 }] });
  const repartidor = await prisma.repartidor.create({ data: { nombre: `Jonathan ${s}` } });
  const visita = (horasAtras) => prisma.visitaCliente.create({ data: { clienteId: tienda.id, repartidorId: repartidor.id, llegadaAt: new Date(Date.now() - horasAtras * 3_600_000) } });
  const fila = (sabor, cantidad) => ({ saborId: sabor.id, presentacionId: litro.id, cantidad });
  const entrega = (sabor, entregado, merma) => ({ saborId: sabor.id, presentacionId: litro.id, entregado, merma });

  // Primera visita del día: Nuez agotada.
  const v1 = await visita(0.5);
  await rechaza(entregas.registrar(tienda.id, v1.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 6, 1), entrega(nuez, 5, 0)] }), /Primero registra el levantamiento/, 'Entrega antes del levantamiento');
  await existencias.create(tienda.id, { visitaClienteId: v1.id, repartidorId: repartidor.id, existencias: [fila(fresa, 4), fila(nuez, 0)] });
  await rechaza(entregas.registrar(tienda.id, v1.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 6, 1)] }), /cada combinación del levantamiento/, 'Falta una combinación');
  await rechaza(entregas.registrar(tienda.id, v1.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 6, 1), entrega(fresa, 1, 0)] }), /No repitas/, 'Combinación repetida');
  const otro = await prisma.repartidor.create({ data: { nombre: `Otro ${s}` } });
  await rechaza(entregas.registrar(tienda.id, v1.id, { repartidorId: otro.id, detalles: [entrega(fresa, 6, 1), entrega(nuez, 5, 0)] }), /no corresponde al repartidor/, 'Otro repartidor');

  // Se capturó 5 envases de Fresa por error y se corrige a 6 el mismo día: queda una versión nueva. Volver a registrar no corrige.
  const original = await entregas.registrar(tienda.id, v1.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 5, 1), entrega(nuez, 5, 0)] });
  const corregida = await entregas.corregir(tienda.id, v1.id, original.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 6, 1), entrega(nuez, 5, 0)] });
  assert.equal(corregida.corrigeEntregaId, original.id);
  await rechaza(entregas.registrar(tienda.id, v1.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 5, 1), entrega(nuez, 5, 0)] }), /ya tiene una entrega registrada/, 'Registrar no convierte en corrección');
  const vigente = (await entregas.vigente(tienda.id, v1.id)).entrega;
  const porSabor = new Map(vigente.detalles.map((d) => [d.saborId, [d.entregado, d.merma]]));
  assert.deepEqual([vigente.id, porSabor.get(fresa.id), porSabor.get(nuez.id)], [corregida.id, [6, 1], [5, 0]]);
  await rechaza(prisma.detalleEntregaVisita.updateMany({ where: { entregaId: original.id }, data: { entregado: 9 } }), /no se modifican/, 'Modificar entrega');
  await rechaza(prisma.entregaVisita.create({ data: { visitaClienteId: v1.id } }), /EntregaVisita_visita_original_key|Unique/, 'Segunda entrega original');

  // Segunda visita: venta estimada = (4 − 1 + 6 − 7) + (0 − 0 + 5 − 3) = 4 L.
  const v2 = await visita(0.1);
  await existencias.create(tienda.id, { visitaClienteId: v2.id, repartidorId: repartidor.id, existencias: [fila(fresa, 7), fila(nuez, 3)] });
  const deV2 = await entregas.registrar(tienda.id, v2.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 3, 0), entrega(nuez, 2, 1)] });
  const { visitas } = await visitasAdmin.get({ clienteId: tienda.id });
  const porId = new Map(visitas.map((v) => [v.id, v]));
  assert.deepEqual(porId.get(v1.id).entrega, { entregadoLitros: 11, mermaLitros: 1 });
  assert.equal(porId.get(v1.id).agotados, 1, 'Nuez en cero cuenta como agotado');
  assert.equal(porId.get(v1.id).ventaDesdeVisitaAnterior, null, 'Sin visita anterior no hay venta estimada');
  assert.equal(porId.get(v2.id).ventaDesdeVisitaAnterior.litros, 4);
  assert.deepEqual(porId.get(v2.id).entrega, { entregadoLitros: 5, mermaLitros: 1 });

  // Una visita de otro día ya no admite entrega.
  const ayer = await visita(30);
  await rechaza(entregas.registrar(tienda.id, ayer.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 1, 0), entrega(nuez, 1, 0)] }), /venció a las 6:00/, 'Visita de otro día');

  // Inventario de producción: sin conteo inicial nada se descuenta, ni en la corrección posterior de esa visita.
  assert.equal(await prisma.movimientoInventarioProduccion.count(), 0, 'Sin conteo inicial no se descuenta');
  assert.equal(corregida.descuentaProduccion, false);
  const operador = await prisma.usuarioInterno.create({ data: { nombre: `Operador ${s}`, username: `verif-entregas-op-${s}`, passwordHash: '!sin-acceso', activo: false } });
  const actor = { id: operador.id, username: operador.username, nombre: operador.nombre, repartidorId: null, roles: ['OPERADOR_PRODUCCION'], permissions: [] };
  await prisma.conteoProduccion.create({ data: { actorUsuarioId: operador.id, movimientos: { create: [{ saborId: fresa.id, tipo: 'CONTEO', litros: 5 }] } } });
  const sinDescuento = await entregas.corregir(tienda.id, v2.id, deV2.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 4, 0), entrega(nuez, 2, 1)] }, actor);
  assert.equal(sinDescuento.descuentaProduccion, false, 'La corrección de una entrega que no descontó tampoco descuenta');
  assert.equal(await prisma.movimientoInventarioProduccion.count({ where: { entregaVisitaId: { not: null } } }), 0);

  // Tienda con ½ L: entrega nueva descuenta litros equivalentes por sabor y permite saldo negativo.
  const medio = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 0.5 } });
  await prisma.saborPresentacion.createMany({ data: [{ saborId: fresa.id, presentacionId: medio.id, habilitada: true }] });
  const tienda2 = await prisma.cliente.create({ data: { nombre: `Miscelánea ${s}`, direccion: 'Calle 2', manejaMedioLitro: true } });
  await prisma.stockObjetivo.createMany({ data: [
    { clienteId: tienda2.id, saborId: fresa.id, presentacionId: litro.id, cantidad: 10 },
    { clienteId: tienda2.id, saborId: fresa.id, presentacionId: medio.id, cantidad: 4 },
    { clienteId: tienda2.id, saborId: nuez.id, presentacionId: litro.id, cantidad: 3 },
  ] });
  const v3 = await prisma.visitaCliente.create({ data: { clienteId: tienda2.id, repartidorId: repartidor.id, llegadaAt: new Date(Date.now() - 600_000) } });
  await existencias.create(tienda2.id, { visitaClienteId: v3.id, repartidorId: repartidor.id, existencias: [
    { saborId: fresa.id, presentacionId: litro.id, cantidad: 6 }, { saborId: fresa.id, presentacionId: medio.id, cantidad: 1 }, { saborId: nuez.id, presentacionId: litro.id, cantidad: 1 },
  ] });
  const e3 = (litros1, medios, nuez1) => [
    { saborId: fresa.id, presentacionId: litro.id, entregado: litros1, merma: 1 }, { saborId: fresa.id, presentacionId: medio.id, entregado: medios, merma: 0 },
    { saborId: nuez.id, presentacionId: litro.id, entregado: nuez1, merma: 0 },
  ];
  const primera = await entregas.registrar(tienda2.id, v3.id, { repartidorId: repartidor.id, detalles: e3(4, 3, 2) }, actor);
  assert.equal(primera.descuentaProduccion, true);
  const movs = (entregaId) => prisma.movimientoInventarioProduccion.findMany({ where: { entregaVisitaId: entregaId }, orderBy: { saborId: 'asc' } })
    .then((rows) => rows.map((m) => [m.tipo, m.saborId, m.litros.toString(), m.actorUsuarioId]));
  assert.deepEqual(await movs(primera.id), [['ENTREGA_TIENDA', fresa.id, '-5.5', operador.id], ['ENTREGA_TIENDA', nuez.id, '-2', operador.id]], '4 L + 3 × ½ L de Fresa y 2 L de Nuez; la merma no cuenta');
  const saldo = async (sabor) => (await prisma.movimientoInventarioProduccion.aggregate({ where: { saborId: sabor.id }, _sum: { litros: true } }))._sum.litros.toString();
  assert.deepEqual([await saldo(fresa), await saldo(nuez)], ['-0.5', '-2'], 'Se permite saldo negativo');

  // Corrección: solo la diferencia (Fresa ½ L de 3 a 1 regresa 1 L); Nuez sin cambio no registra nada.
  const correccion = await entregas.corregir(tienda2.id, v3.id, primera.id, { repartidorId: repartidor.id, detalles: e3(4, 1, 2) }, actor);
  assert.deepEqual(await movs(correccion.id), [['AJUSTE_ENTREGA_TIENDA', fresa.id, '1', operador.id]]);
  const igual = await entregas.corregir(tienda2.id, v3.id, correccion.id, { repartidorId: repartidor.id, detalles: e3(4, 1, 2) }, actor);
  assert.deepEqual(await movs(igual.id), [], 'Una corrección igual no mueve producción');
  assert.deepEqual([await saldo(fresa), await saldo(nuez)], ['0.5', '-2']);
  const { movimientos } = await new InventarioProduccionService(prisma).consultar();
  assert.ok(movimientos.some((m) => m.tipo === 'ENTREGA_TIENDA' && m.tienda === tienda2.nombre && m.descripcion === 'Salida por entrega a tienda'));

  // Reglas en la base: la salida siempre resta, solo entregas que descuentan y un movimiento por sabor.
  await rechaza(prisma.movimientoInventarioProduccion.create({ data: { saborId: nuez.id, tipo: 'ENTREGA_TIENDA', litros: 1, entregaVisitaId: correccion.id } }), /entrega_signo_check/, 'Entrega positiva');
  await rechaza(prisma.movimientoInventarioProduccion.create({ data: { saborId: fresa.id, tipo: 'ENTREGA_TIENDA', litros: -1, entregaVisitaId: sinDescuento.id } }), /no descuenta del inventario/, 'Entrega que no descuenta');
  await rechaza(prisma.movimientoInventarioProduccion.create({ data: { saborId: fresa.id, tipo: 'ENTREGA_TIENDA', litros: -1, entregaVisitaId: primera.id } }), /entrega_sabor_key|Unique/, 'Dos movimientos del mismo sabor');
  await rechaza(prisma.movimientoInventarioProduccion.create({ data: { saborId: fresa.id, tipo: 'ENTREGA_TIENDA', litros: -1 } }), /referencia_check/, 'Entrega sin referencia');

  console.log('Entrega real y merma en tiendas verificadas en PostgreSQL: después del levantamiento, combinaciones completas, corrección versionada, filas inmutables, agotados, venta estimada desde la visita anterior y descuento del inventario de producción (litros equivalentes, diferencia en correcciones, saldo negativo, solo con conteo inicial).');
} finally {
  await prisma.$disconnect();
}
