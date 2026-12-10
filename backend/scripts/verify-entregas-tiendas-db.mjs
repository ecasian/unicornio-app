// Verificador PostgreSQL de la entrega real y la merma en las visitas a tiendas: se capturan después del
// levantamiento con sus mismas combinaciones, una corrección del mismo día crea una versión nueva, las filas no
// se modifican y las visitas del administrador muestran entrega, merma, agotados y la venta estimada desde la
// visita anterior (existencia anterior − merma + entregado − existencia actual). Exige la base local aislada y
// vacía entregas_tiendas_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AdminVisitasService } from '../dist/modules/admin-visitas/admin-visitas.service.js';
import { ExistenciasService } from '../dist/modules/existencias/existencias.service.js';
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
  const [fresa, nuez] = await Promise.all(['Fresa', 'Nuez'].map((nombre) => prisma.sabor.create({ data: { nombre: `${nombre} ${s}` } })));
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

  // Se capturó 5 envases de Fresa por error y se corrige a 6 el mismo día: queda una versión nueva.
  const original = await entregas.registrar(tienda.id, v1.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 5, 1), entrega(nuez, 5, 0)] });
  const corregida = await entregas.registrar(tienda.id, v1.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 6, 1), entrega(nuez, 5, 0)] });
  assert.equal(corregida.corrigeEntregaId, original.id);
  const vigente = (await entregas.vigente(tienda.id, v1.id)).entrega;
  const porSabor = new Map(vigente.detalles.map((d) => [d.saborId, [d.entregado, d.merma]]));
  assert.deepEqual([vigente.id, porSabor.get(fresa.id), porSabor.get(nuez.id)], [corregida.id, [6, 1], [5, 0]]);
  await rechaza(prisma.detalleEntregaVisita.updateMany({ where: { entregaId: original.id }, data: { entregado: 9 } }), /no se modifican/, 'Modificar entrega');
  await rechaza(prisma.entregaVisita.create({ data: { visitaClienteId: v1.id } }), /EntregaVisita_visita_original_key|Unique/, 'Segunda entrega original');

  // Segunda visita: venta estimada = (4 − 1 + 6 − 7) + (0 − 0 + 5 − 3) = 4 L.
  const v2 = await visita(0.1);
  await existencias.create(tienda.id, { visitaClienteId: v2.id, repartidorId: repartidor.id, existencias: [fila(fresa, 7), fila(nuez, 3)] });
  await entregas.registrar(tienda.id, v2.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 3, 0), entrega(nuez, 2, 1)] });
  const { visitas } = await visitasAdmin.get({ clienteId: tienda.id });
  const porId = new Map(visitas.map((v) => [v.id, v]));
  assert.deepEqual(porId.get(v1.id).entrega, { entregadoLitros: 11, mermaLitros: 1 });
  assert.equal(porId.get(v1.id).agotados, 1, 'Nuez en cero cuenta como agotado');
  assert.equal(porId.get(v1.id).ventaDesdeVisitaAnterior, null, 'Sin visita anterior no hay venta estimada');
  assert.equal(porId.get(v2.id).ventaDesdeVisitaAnterior.litros, 4);
  assert.deepEqual(porId.get(v2.id).entrega, { entregadoLitros: 5, mermaLitros: 1 });

  // Una visita de otro día ya no admite entrega.
  const ayer = await visita(30);
  await rechaza(entregas.registrar(tienda.id, ayer.id, { repartidorId: repartidor.id, detalles: [entrega(fresa, 1, 0), entrega(nuez, 1, 0)] }), /mismo día de la visita/, 'Visita de otro día');

  console.log('Entrega real y merma en tiendas verificadas en PostgreSQL: después del levantamiento, combinaciones completas, corrección versionada, filas inmutables, agotados y venta estimada desde la visita anterior.');
} finally {
  await prisma.$disconnect();
}
