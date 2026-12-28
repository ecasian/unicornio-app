// DN-4: una visita iniciada antes de medianoche se termina hasta las 06:00 del día siguiente, con su fecha operativa
// original. Mueve el reloj del proceso (no el de PostgreSQL) para probar los límites exactos con la API completa.
// Exige la base local aislada y vacía continuidad_visitas_test, ya migrada.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createVerifierSession } from './verifier-session.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/continuidad_visitas_test') {
  throw new Error('Verificador bloqueado: requiere PostgreSQL local aislado continuidad_visitas_test');
}
process.env.BUSINESS_TIMEZONE = 'America/Mexico_City';

// Reloj del servidor bajo control: los instantes explícitos no cambian; solo «ahora».
const RelojReal = globalThis.Date;
let desfase = 0;
globalThis.Date = class Date extends RelojReal {
  constructor(...args) { if (args.length) super(...args); else super(RelojReal.now() + desfase); }
  static now() { return RelojReal.now() + desfase; }
};
/** Hora local de México (UTC−6, sin horario de verano). */
const local = (texto) => new RelojReal(`${texto}-06:00`);
const reloj = (texto) => { desfase = local(texto).getTime() - RelojReal.now(); };

const { AppModule } = await import('../dist/app.module.js');
const { PrismaService } = await import('../dist/db/prisma.service.js');
const app = await NestFactory.create(AppModule, { logger: false });
const prisma = app.get(PrismaService);
const sesiones = [];
const fallas = [];

async function caso(nombre, prueba) {
  try { await prueba(); console.log(`✓ ${nombre}`); } catch (error) {
    fallas.push(nombre);
    console.log(`✗ ${nombre}\n  ${String(error.message).split('\n').filter(Boolean).slice(0, 8).join('\n  ')}`);
  }
}

try {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  assert.equal(await prisma.visitaCliente.count(), 0, 'La base debe estar vacía de visitas');

  const sesion = async (nombre, opciones) => { const s = await createVerifierSession(prisma, nombre, opciones); sesiones.push(s); return s; };
  const pedir = async (cuenta, metodo, ruta, cuerpo) => {
    const r = await cuenta.fetch(`${api}${ruta}`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ok = async (promesa, status) => { const r = await promesa; assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };

  const ana = await prisma.repartidor.create({ data: { nombre: 'Repartidor A' } });
  const beto = await prisma.repartidor.create({ data: { nombre: 'Repartidor B' } });
  const admin = await sesion('continuidad');
  const cuentaAna = await sesion('continuidad-a', { rol: 'REPARTIDOR', repartidorId: ana.id });
  const cuentaBeto = await sesion('continuidad-b', { rol: 'REPARTIDOR', repartidorId: beto.id });
  // El reloj de la prueba avanza meses: las sesiones no deben caducar a la mitad.
  await prisma.sesion.updateMany({ data: { expiresAt: new RelojReal('2030-01-01T00:00:00Z') } });
  await prisma.conteoProduccion.create({ data: { actorUsuarioId: (await prisma.usuarioInterno.findFirstOrThrow()).id } });
  const litro = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 1 } });

  const escenario = async () => {
    const s = randomUUID().slice(0, 6);
    const sabor = await prisma.sabor.create({ data: { nombre: `Sabor ${s}` } });
    const tienda = await prisma.cliente.create({ data: { nombre: `Tienda ${s}`, direccion: 'Calle 1', manejaMedioLitro: false } });
    await prisma.stockObjetivo.create({ data: { clienteId: tienda.id, saborId: sabor.id, presentacionId: litro.id, cantidad: 10 } });
    const clave = { saborId: sabor.id, presentacionId: litro.id };
    const base = `/clientes/${tienda.id}`;
    return {
      id: tienda.id,
      llegar: (cuerpo = {}, repartidorId = ana.id, cuenta = cuentaAna) => pedir(cuenta, 'POST', `${base}/visitas`, { repartidorId, ...cuerpo }),
      hoy: (repartidorId = ana.id, cuenta = cuentaAna) => pedir(cuenta, 'GET', `${base}/visitas/hoy?repartidorId=${repartidorId}`),
      contar: (visitaClienteId, cantidad, repartidorId = ana.id, cuenta = cuentaAna) => pedir(cuenta, 'POST', `${base}/registros-existencias`, { repartidorId, visitaClienteId, existencias: [{ ...clave, cantidad }] }),
      corregir: (id, cantidad) => pedir(cuentaAna, 'POST', `${base}/registros-existencias/${id}/correcciones`, { existencias: [{ ...clave, cantidad }] }),
      entregar: (id, entregado, repartidorId = ana.id, cuenta = cuentaAna) => pedir(cuenta, 'POST', `${base}/visitas/${id}/entrega`, { repartidorId, detalles: [{ ...clave, entregado, merma: 0 }] }),
      corregirEntrega: (id, entregaId, entregado) => pedir(cuentaAna, 'POST', `${base}/visitas/${id}/entrega/${entregaId}/correcciones`, { repartidorId: ana.id, detalles: [{ ...clave, entregado, merma: 0 }] }),
      visitas: () => prisma.visitaCliente.findMany({ where: { clienteId: tienda.id }, orderBy: { id: 'asc' } }),
      litros: async () => Number((await prisma.movimientoInventarioProduccion.aggregate({ where: { saborId: sabor.id }, _sum: { litros: true } }))._sum.litros ?? 0),
      producir: async (fecha) => (await ok(pedir(admin, 'GET', `/produccion?fecha=${fecha}`), 200)).consolidado.find((p) => p.saborId === sabor.id)?.cantidad ?? 0,
    };
  };
  const dia = (visita) => visita.fechaLocal.toISOString().slice(0, 10);

  await caso('Visita iniciada a las 23:59 se retoma a las 00:01 y se termina con su fecha original', async () => {
    const t = await escenario();
    reloj('2027-03-10T23:59:00');
    const visita = await ok(t.llegar({ fecha: '2027-03-10', numeroDelDia: 1 }), 201);
    reloj('2027-03-11T00:01:00');
    const hoy = await ok(t.hoy(), 200);
    assert.deepEqual([hoy.fecha, hoy.visitas, hoy.diaAnterior.fecha, hoy.diaAnterior.limite], ['2027-03-11', [], '2027-03-10', local('2027-03-11T06:00:00').toISOString()]);
    assert.deepEqual(hoy.diaAnterior.visitas.map((v) => [v.id, v.estado, v.fecha]), [[visita.id, 'LLEGADA', '2027-03-10']]);
    const registro = await ok(t.contar(visita.id, 2), 201);
    const entrega = await ok(t.entregar(visita.id, 8), 201);
    const filas = await t.visitas();
    assert.deepEqual(filas.map(dia), ['2027-03-10'], 'No crea otra visita y conserva su día');
    assert.equal(filas[0].llegadaAt.toISOString(), visita.llegadaAt);
    const guardado = await prisma.registroExistencias.findUniqueOrThrow({ where: { id: registro.id } });
    assert.ok(guardado.createdAt >= local('2027-03-11T00:01:00'), 'El levantamiento guarda su instante real');
    assert.deepEqual([await t.producir('2027-03-10'), await t.producir('2027-03-11'), await t.litros()], [8, 0, -8]);
    assert.equal((await ok(t.hoy(), 200)).diaAnterior.visitas[0].entregaVigenteId, entrega.id);
  });

  await caso('Límite de las 06:00: 05:59 acepta; 06:00 y 06:01 rechazan', async () => {
    for (const [hora, status] of [['05:59:00', 201], ['05:59:58', 201], ['06:00:00', 409], ['06:01:00', 409]]) {
      const conteo = await escenario(); const entrega = await escenario();
      reloj('2027-04-02T22:00:00');
      const sinContar = await ok(conteo.llegar(), 201);
      const sinEntrega = await ok(entrega.llegar(), 201);
      await ok(entrega.contar(sinEntrega.id, 4), 201);
      reloj(`2027-04-03T${hora}`);
      const a = await conteo.contar(sinContar.id, 1);
      const b = await entrega.entregar(sinEntrega.id, 6);
      assert.deepEqual([a.status, b.status], [status, status], `${hora} ${JSON.stringify(a.body)}`);
      if (status === 409) for (const { body } of [a, b]) assert.match(body.message, /venció a las 6:00 a\. m\./);
      assert.equal((await ok(conteo.hoy(), 200)).diaAnterior.visitas.length, 1, 'Vencida, la visita se conserva y se informa');
    }
  });

  await caso('Cambio de mes, de año y 29 de febrero conservan la fecha operativa', async () => {
    for (const [noche, madrugada] of [['2027-04-30', '2027-05-01'], ['2027-12-31', '2028-01-01'], ['2028-02-29', '2028-03-01']]) {
      const t = await escenario();
      reloj(`${noche}T23:30:00`);
      const visita = await ok(t.llegar({ fecha: noche, numeroDelDia: 1 }), 201);
      reloj(`${madrugada}T02:00:00`);
      assert.equal((await ok(t.hoy(), 200)).diaAnterior.fecha, noche);
      await ok(t.contar(visita.id, 3), 201);
      await ok(t.entregar(visita.id, 7), 201);
      assert.deepEqual((await t.visitas()).map(dia), [noche]);
      assert.deepEqual([await t.producir(noche), await t.producir(madrugada)], [7, 0]);
    }
  });

  await caso('La llegada con respuesta perdida a las 23:59 y repetida a las 00:01 devuelve la misma visita', async () => {
    const t = await escenario();
    reloj('2027-05-10T23:59:30');
    const visita = await ok(t.llegar({ fecha: '2027-05-10', numeroDelDia: 1 }), 201);
    reloj('2027-05-11T00:01:00');
    const repetida = await ok(t.llegar({ fecha: '2027-05-10', numeroDelDia: 1 }), 200);
    assert.deepEqual([repetida.id, repetida.retomada], [visita.id, true]);
    assert.equal((await ok(t.llegar(), 200)).id, visita.id, 'La pantalla anterior (sin fecha ni número) también la retoma');
    assert.equal((await t.visitas()).length, 1);
    const u = await escenario();
    assert.equal((await u.llegar({ fecha: '2027-05-10', numeroDelDia: 1 })).status, 409, 'Si nunca llegó, no se registra con una fecha pasada ni se cambia de día sin avisar');
    assert.equal((await u.visitas()).length, 0);
    reloj('2027-05-11T06:00:00');
    assert.equal((await t.llegar({ fecha: '2027-05-10', numeroDelDia: 1 })).status, 409, 'Vencido el plazo ya no se retoma');
  });

  await caso('Una visita nueva legítima durante la madrugada convive con la pendiente', async () => {
    const t = await escenario();
    reloj('2027-06-01T23:40:00');
    const deAyer = await ok(t.llegar({ fecha: '2027-06-01', numeroDelDia: 1 }), 201);
    await ok(t.contar(deAyer.id, 2), 201);
    reloj('2027-06-02T04:00:00');
    const deHoy = await ok(t.llegar({ fecha: '2027-06-02', numeroDelDia: 1 }), 201);
    assert.notEqual(deHoy.id, deAyer.id);
    assert.equal((await ok(t.llegar({ fecha: '2027-06-02', numeroDelDia: 1 }), 200)).id, deHoy.id);
    await ok(t.entregar(deAyer.id, 8), 201);
    await ok(t.contar(deHoy.id, 9), 201);
    const hoy = await ok(t.hoy(), 200);
    assert.deepEqual([hoy.visitas.map((v) => v.id), hoy.diaAnterior.visitas.map((v) => v.id)], [[deHoy.id], [deAyer.id]]);
    assert.deepEqual((await t.visitas()).map(dia), ['2027-06-01', '2027-06-02']);
    assert.deepEqual([await t.producir('2027-06-01'), await t.producir('2027-06-02')], [8, 1]);
  });

  await caso('La madrugada termina lo pendiente, pero no amplía la corrección de una entrega ya registrada', async () => {
    const t = await escenario();
    reloj('2027-07-05T23:00:00');
    const visita = await ok(t.llegar(), 201);
    await ok(t.contar(visita.id, 2), 201);
    const { id: original } = await ok(t.entregar(visita.id, 5), 201);
    const { id: vigente } = await ok(t.corregirEntrega(visita.id, original, 6), 201);
    reloj('2027-07-06T00:30:00');
    for (const rechazo of [await t.entregar(visita.id, 8), await t.corregirEntrega(visita.id, vigente, 8)]) {
      assert.equal(rechazo.status, 409);
      assert.match(rechazo.body.message, /ya está registrada/);
    }
    assert.deepEqual([await prisma.entregaVisita.count({ where: { visitaClienteId: visita.id } }), await t.litros()], [2, -6]);
    const u = await escenario();
    reloj('2027-07-05T23:00:00');
    const otra = await ok(u.llegar(), 201);
    const registro = await ok(u.contar(otra.id, 2), 201);
    reloj('2027-07-06T00:30:00');
    const respuestas = await Promise.all([u.entregar(otra.id, 8), u.entregar(otra.id, 8)]);
    assert.deepEqual(respuestas.map((r) => r.status).sort(), [201, 409], 'Dos envíos simultáneos dejan una sola entrega');
    assert.equal(await u.litros(), -8);
    const correccion = await ok(u.corregir(registro.id, 3), 201);
    assert.equal(correccion.visitaClienteId, otra.id, 'La corrección del levantamiento conserva su regla: misma visita y mismo día');
    assert.deepEqual([await u.producir('2027-07-05'), await u.producir('2027-07-06')], [7, 0]);
  });

  await caso('Lo tardío agrega su pedido al día original sin tocar los pedidos que ya existían', async () => {
    const t = await escenario();
    reloj('2027-08-01T20:00:00');
    const primera = await ok(t.llegar(), 201);
    const antes = await ok(t.contar(primera.id, 4), 201);
    reloj('2027-08-01T23:50:00');
    const segunda = await ok(t.llegar({ fecha: '2027-08-01', numeroDelDia: 2 }), 201);
    const foto = () => prisma.pedidoProduccion.findUniqueOrThrow({ where: { id: antes.pedidoProduccion.id }, include: { detalles: true } });
    const previo = await foto();
    reloj('2027-08-02T01:00:00');
    await ok(t.contar(segunda.id, 9), 201);
    assert.deepEqual(await foto(), previo);
    assert.equal(await t.producir('2027-08-01'), 7);
  });

  await caso('Un repartidor no ve ni termina de madrugada la visita de otro', async () => {
    const t = await escenario();
    reloj('2027-09-01T23:55:00');
    const deAna = await ok(t.llegar(), 201);
    reloj('2027-09-02T00:05:00');
    assert.equal((await t.hoy(ana.id, cuentaBeto)).status, 403);
    assert.deepEqual((await ok(t.hoy(beto.id, cuentaBeto), 200)).diaAnterior.visitas, []);
    assert.equal((await t.contar(deAna.id, 1, beto.id, cuentaBeto)).status, 400);
    assert.equal((await t.contar(deAna.id, 1, ana.id, cuentaBeto)).status, 403);
    assert.equal((await t.entregar(deAna.id, 1, beto.id, cuentaBeto)).status, 403);
    assert.notEqual((await ok(t.llegar({}, beto.id, cuentaBeto), 201)).id, deAna.id, 'Sin fecha tampoco retoma la visita ajena');
  });

  await caso('Las visitas históricas sin fecha ni número también se terminan y no se modifican', async () => {
    const t = await escenario();
    const historica = await prisma.visitaCliente.create({ data: { clienteId: t.id, repartidorId: ana.id, llegadaAt: local('2027-10-01T23:30:00') } });
    const antigua = await prisma.visitaCliente.create({ data: { clienteId: t.id, repartidorId: ana.id, llegadaAt: local('2027-09-30T23:30:00') } });
    reloj('2027-10-02T00:10:00');
    const { diaAnterior } = await ok(t.hoy(), 200);
    assert.deepEqual(diaAnterior.visitas.map((v) => [v.id, v.numeroDelDia, v.fecha]), [[historica.id, 1, '2027-10-01']]);
    await ok(t.contar(historica.id, 2), 201);
    await ok(t.entregar(historica.id, 8), 201);
    assert.equal((await t.contar(antigua.id, 2)).status, 409, 'La de hace dos días ya no se termina');
    assert.deepEqual(await prisma.visitaCliente.findMany({ where: { clienteId: t.id }, orderBy: { id: 'asc' } }), [historica, antigua]);
  });
} catch (error) {
  console.error(error);
  fallas.push('preparación');
} finally {
  desfase = 0;
  for (const s of sesiones) await s.close();
  await app.close();
}
console.log(fallas.length ? `\n${fallas.length} casos fallaron.` : '\nContinuidad de visitas (DN-4) verificada con PostgreSQL local.');
if (fallas.length) process.exitCode = 1;
