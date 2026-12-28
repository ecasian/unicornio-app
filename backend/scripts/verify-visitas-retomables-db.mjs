// Visitas a tiendas externas recuperables e idempotentes: una llegada repetida devuelve la visita en curso, la segunda
// visita legítima se pide con su número y cada repartidor solo ve las suyas. Cada caso usa su propia tienda.
// Exige la base local aislada y vacía visitas_retomables_test, ya migrada.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createVerifierSession } from './verifier-session.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/visitas_retomables_test') {
  throw new Error('Verificador bloqueado: requiere PostgreSQL local aislado visitas_retomables_test');
}
const ZONA = 'America/Mexico_City';
process.env.BUSINESS_TIMEZONE = ZONA;

const { AppModule } = await import('../dist/app.module.js');
const { PrismaService } = await import('../dist/db/prisma.service.js');
const { resolveBusinessDate } = await import('../dist/modules/produccion/business-date.js');
const { VisitasService } = await import('../dist/modules/visitas/visitas.service.js');

const app = await NestFactory.create(AppModule, { logger: false });
const prisma = app.get(PrismaService);
const sesiones = [];
const fallas = [];

async function caso(nombre, prueba) {
  try {
    await prueba();
    console.log(`✓ ${nombre}`);
  } catch (error) {
    fallas.push(nombre);
    console.log(`✗ ${nombre}\n  ${String(error.message).split('\n').filter(Boolean).slice(0, 12).join('\n  ')}`);
  }
}

try {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  assert.equal(await prisma.visitaCliente.count(), 0, 'La base debe estar vacía de visitas');

  const sesion = async (nombre, opciones) => { const s = await createVerifierSession(prisma, nombre, opciones); sesiones.push(s); return s; };
  const pedirCon = async (cuenta, metodo, ruta, cuerpo) => {
    const r = await cuenta.fetch(`${api}${ruta}`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ok = async (promesa, status) => { const r = await promesa; assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };

  const admin = await sesion('visitas');
  const ana = await prisma.repartidor.create({ data: { nombre: 'Repartidor A' } });
  const beto = await prisma.repartidor.create({ data: { nombre: 'Repartidor B' } });
  const cuentaAna = await sesion('reparto-a', { rol: 'REPARTIDOR', repartidorId: ana.id });
  const cuentaBeto = await sesion('reparto-b', { rol: 'REPARTIDOR', repartidorId: beto.id });
  const cuentaProduccion = await sesion('produccion', { rol: 'OPERADOR_PRODUCCION' });
  await prisma.conteoProduccion.create({ data: { actorUsuarioId: (await prisma.usuarioInterno.findFirstOrThrow()).id } });
  const litro = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 1 } });
  const hoy = resolveBusinessDate(undefined, ZONA, new Date(), 'today');

  const escenario = async () => {
    const s = randomUUID().slice(0, 6);
    const sabor = await prisma.sabor.create({ data: { nombre: `Sabor ${s}` } });
    const tienda = await prisma.cliente.create({ data: { nombre: `Tienda ${s}`, direccion: 'Calle 1', manejaMedioLitro: false } });
    await prisma.stockObjetivo.create({ data: { clienteId: tienda.id, saborId: sabor.id, presentacionId: litro.id, cantidad: 10 } });
    const clave = { saborId: sabor.id, presentacionId: litro.id };
    const base = `/clientes/${tienda.id}`;
    return {
      id: tienda.id, base,
      llegar: (numeroDelDia, repartidorId = ana.id, cuenta = admin) => pedirCon(cuenta, 'POST', `${base}/visitas`, { repartidorId, ...(numeroDelDia === undefined ? {} : { numeroDelDia, fecha: hoy.fecha }) }),
      hoy: (repartidorId = ana.id, cuenta = admin) => pedirCon(cuenta, 'GET', `${base}/visitas/hoy?repartidorId=${repartidorId}`),
      contar: (visitaClienteId, cantidad) => pedirCon(admin, 'POST', `${base}/registros-existencias`, { repartidorId: ana.id, visitaClienteId, existencias: [{ ...clave, cantidad }] }),
      corregir: (id, cantidad) => pedirCon(admin, 'POST', `${base}/registros-existencias/${id}/correcciones`, { existencias: [{ ...clave, cantidad }] }),
      entregar: (id, entregado) => pedirCon(admin, 'POST', `${base}/visitas/${id}/entrega`, { repartidorId: ana.id, detalles: [{ ...clave, entregado, merma: 0 }] }),
      visitas: () => prisma.visitaCliente.findMany({ where: { clienteId: tienda.id }, orderBy: { id: 'asc' } }),
      litros: async () => Number((await prisma.movimientoInventarioProduccion.aggregate({ where: { saborId: sabor.id }, _sum: { litros: true } }))._sum.litros ?? 0),
      producir: async () => (await ok(pedirCon(admin, 'GET', `/produccion?fecha=${hoy.fecha}`), 200)).consolidado.find((p) => p.saborId === sabor.id)?.cantidad ?? 0,
    };
  };
  const diez = (accion) => Promise.all(Array.from({ length: 10 }, accion));
  const unaSola = (respuestas) => {
    assert.equal(new Set(respuestas.map((r) => r.body.id)).size, 1, 'Todas las respuestas deben traer la misma visita');
    assert.deepEqual(respuestas.map((r) => r.status).sort(), [...Array(9).fill(200), 201], 'Una crea (201) y nueve retoman (200)');
    assert.equal(respuestas.filter((r) => r.body.retomada).length, 9);
  };

  await caso('Diez llegadas simultáneas generan una sola visita', async () => {
    const t = await escenario();
    const respuestas = await diez(() => t.llegar(1));
    assert.equal((await t.visitas()).length, 1);
    unaSola(respuestas);
  });

  await caso('Diez llegadas simultáneas de la pantalla anterior (sin número) generan una sola visita', async () => {
    const t = await escenario();
    const respuestas = await diez(() => t.llegar());
    assert.equal((await t.visitas()).length, 1);
    unaSola(respuestas);
  });

  await caso('Reintentar una llegada cuya respuesta se perdió devuelve la misma visita', async () => {
    const t = await escenario();
    const primera = await ok(t.llegar(1), 201);
    assert.equal(primera.retomada, false);
    const reintento = await ok(t.llegar(1), 200);
    assert.deepEqual([reintento.id, reintento.llegadaAt, reintento.retomada, reintento.numeroDelDia], [primera.id, primera.llegadaAt, true, 1]);
    assert.equal((await t.visitas()).length, 1);
  });

  await caso('Diez solicitudes simultáneas de la segunda visita generan una sola visita adicional', async () => {
    const t = await escenario();
    await ok(t.contar((await ok(t.llegar(1), 201)).id, 2), 201);
    const respuestas = await diez(() => t.llegar(2));
    assert.equal((await t.visitas()).length, 2);
    unaSola(respuestas);
    assert.equal(respuestas[0].body.numeroDelDia, 2);
  });

  await caso('La segunda visita exige el levantamiento de la anterior y no se saltan números', async () => {
    const t = await escenario();
    assert.equal((await t.llegar(2)).status, 409, 'No hay visita 1 que continuar');
    await ok(t.llegar(1), 201);
    assert.equal((await t.llegar(2)).status, 409, 'La visita 1 sigue sin levantamiento');
    assert.equal((await t.llegar(3)).status, 409);
    for (const invalido of [0, -1, 1.5, 'dos']) assert.equal((await t.llegar(invalido)).status, 400, String(invalido));
    assert.equal((await t.visitas()).length, 1);
  });

  await caso('El avance se recupera en cada paso con visitas/hoy, sin escribir nada', async () => {
    const t = await escenario();
    const estado = async () => { const { visitas } = await ok(t.hoy(), 200); return visitas.map((v) => [v.numeroDelDia, v.estado, v.registroVigenteId, v.entregaVigenteId]); };
    assert.deepEqual(await estado(), []);
    const visita = await ok(t.llegar(1), 201);
    assert.deepEqual(await estado(), [[1, 'LLEGADA', null, null]]);
    const registro = await ok(t.contar(visita.id, 2), 201);
    assert.deepEqual(await estado(), [[1, 'LEVANTADA', registro.id, null]]);
    const correccion = await ok(t.corregir(registro.id, 3), 201);
    assert.deepEqual(await estado(), [[1, 'LEVANTADA', correccion.id, null]]);
    const entrega = await ok(t.entregar(visita.id, 7), 201);
    const eventos = await prisma.eventoAuditoria.count();
    assert.deepEqual(await estado(), [[1, 'ENTREGADA', correccion.id, entrega.id]]);
    assert.equal(await prisma.eventoAuditoria.count(), eventos, 'Consultar no registra mutaciones');
    const cuerpo = await ok(t.hoy(), 200);
    assert.deepEqual([cuerpo.fecha, cuerpo.timezone, cuerpo.visitas[0].llegadaAt], [hoy.fecha, ZONA, visita.llegadaAt]);
  });

  await caso('Volver a llegar después de recargar no repite pedido ni descuento', async () => {
    const t = await escenario();
    const visita = await ok(t.llegar(1), 201);
    await ok(t.contar(visita.id, 2), 201);
    await ok(t.entregar(visita.id, 8), 201);
    const otra = await ok(t.llegar(1), 200);
    assert.equal(otra.id, visita.id);
    assert.equal((await t.contar(otra.id, 2)).status, 409, 'La misma visita no admite otro levantamiento');
    assert.deepEqual([await t.producir(), await t.litros()], [8, -8]);
  });

  await caso('Dos visitas legítimas conservan su historial', async () => {
    const t = await escenario();
    const una = await ok(t.llegar(1), 201);
    const registroUno = await ok(t.contar(una.id, 2), 201);
    const entregaUno = await ok(t.entregar(una.id, 5), 201);
    const dos = await ok(t.llegar(2), 201);
    const registroDos = await ok(t.contar(dos.id, 6), 201);
    const entregaDos = await ok(t.entregar(dos.id, 3), 201);
    const { visitas } = await ok(t.hoy(), 200);
    assert.deepEqual(visitas.map((v) => [v.id, v.numeroDelDia, v.registroVigenteId, v.entregaVigenteId]),
      [[una.id, 1, registroUno.id, entregaUno.id], [dos.id, 2, registroDos.id, entregaDos.id]]);
    assert.equal((await ok(t.llegar(1), 200)).id, una.id, 'Pedir la visita 1 devuelve la 1, no la más reciente');
    assert.equal((await ok(t.llegar(), 200)).id, dos.id, 'Sin número se retoma la más reciente');
    const historial = await ok(pedirCon(admin, 'GET', `/admin/visitas?fecha=${hoy.fecha}&clienteId=${t.id}`), 200);
    assert.deepEqual(historial.visitas.map((v) => v.id), [dos.id, una.id]);
    assert.equal(await t.litros(), -8);
  });

  await caso('Reconoce las visitas de hoy registradas antes de la migración y no las modifica', async () => {
    const t = await escenario();
    const antes = [];
    for (const minutos of [1, 0]) antes.push(await prisma.visitaCliente.create({ data: { clienteId: t.id, repartidorId: ana.id, llegadaAt: new Date(Math.max(hoy.start.getTime(), Date.now() - 1000) - minutos + 1) } }));
    assert.deepEqual((await ok(t.hoy(), 200)).visitas.map((v) => [v.id, v.numeroDelDia]), [[antes[0].id, 1], [antes[1].id, 2]]);
    assert.equal((await ok(t.llegar(1), 200)).id, antes[0].id);
    assert.equal((await ok(t.llegar(), 200)).id, antes[1].id);
    await ok(t.contar(antes[1].id, 2), 201);
    const tercera = await ok(t.llegar(3), 201);
    const filas = await t.visitas();
    assert.deepEqual(filas.slice(0, 2), antes, 'Las filas anteriores conservan sus columnas nuevas en nulo');
    assert.deepEqual([filas[2].id, filas[2].numeroDelDia], [tercera.id, 3]);
  });

  await caso('Pedir una visita con la fecha de hoy no retoma la de ayer y el inicio del día local sí cuenta como hoy', async () => {
    const t = await escenario();
    const ayer = await prisma.visitaCliente.create({ data: { clienteId: t.id, repartidorId: ana.id, llegadaAt: new Date(hoy.start.getTime() - 1) } });
    assert.deepEqual((await ok(t.hoy(), 200)).visitas, []);
    assert.equal((await t.llegar(2)).status, 409, 'Una pantalla abierta desde ayer no crea la segunda visita de hoy');
    const nueva = await ok(t.llegar(1), 201);
    assert.notEqual(nueva.id, ayer.id);
    const u = await escenario();
    const medianoche = await prisma.visitaCliente.create({ data: { clienteId: u.id, repartidorId: ana.id, llegadaAt: hoy.start } });
    assert.equal((await ok(u.llegar(1), 200)).id, medianoche.id);
  });

  await caso('El día de la visita es el de la zona comercial configurada, no el de UTC', async () => {
    // En cualquier momento, al menos una de estas dos zonas está en un día distinto del de UTC.
    const fechas = [];
    for (const zona of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      const t = await escenario();
      const servicio = new VisitasService(prisma, { get: () => zona });
      const { visita } = await servicio.create(t.id, { repartidorId: ana.id, numeroDelDia: 1 });
      const [fila] = await t.visitas();
      assert.equal(fila.id, visita.id);
      assert.equal(fila.fechaLocal.toISOString().slice(0, 10), resolveBusinessDate(undefined, zona, fila.llegadaAt, 'today').fecha);
      fechas.push(fila.fechaLocal.toISOString().slice(0, 10));
    }
    assert.notEqual(fechas[0], fechas[1]);
  });

  await caso('Un repartidor no consulta ni registra visitas ajenas', async () => {
    const t = await escenario();
    const deAna = await ok(t.llegar(1, ana.id, cuentaAna), 201);
    assert.equal((await ok(t.hoy(ana.id, cuentaAna), 200)).visitas[0].id, deAna.id);
    assert.equal((await t.hoy(ana.id, cuentaBeto)).status, 403);
    assert.equal((await pedirCon(cuentaBeto, 'GET', `${t.base}/visitas/hoy`)).status, 403, 'Sin repartidor no se listan las de todos');
    assert.equal((await t.llegar(1, ana.id, cuentaBeto)).status, 403);
    assert.deepEqual((await ok(t.hoy(beto.id, cuentaBeto), 200)).visitas, [], 'No revela que otro repartidor ya visitó la tienda');
    const deBeto = await ok(t.llegar(1, beto.id, cuentaBeto), 201);
    assert.notEqual(deBeto.id, deAna.id, 'Cada repartidor tiene su propia visita 1');
    assert.equal((await t.hoy(ana.id, cuentaProduccion)).status, 403);
    assert.equal((await globalThis.fetch(`${api}${t.base}/visitas/hoy?repartidorId=${ana.id}`)).status, 401);
    for (const invalido of ['', '0', 'x']) assert.equal((await t.hoy(invalido)).status, 400, invalido);
    assert.equal((await pedirCon(admin, 'GET', `/clientes/999999/visitas/hoy?repartidorId=${ana.id}`)).status, 404);
  });

  await caso('Variantes de la ruta no evitan la comprobación de propiedad', async () => {
    const t = await escenario();
    const deAna = await ok(t.llegar(), 201);
    const registro = await ok(t.contar(deAna.id, 2), 201);
    const codificado = (id) => [...String(id)].map((c) => `%3${c}`).join('');
    const intentos = [
      ['POST', `${t.base}/visitas/`, { repartidorId: ana.id }],
      ['GET', `${t.base}/visitas/hoy/?repartidorId=${ana.id}`],
      ['GET', `${t.base}/registros-existencias/${registro.id}/`],
      ['GET', `${t.base}/registros-existencias/${codificado(registro.id)}`],
      ['POST', `${t.base}/registros-existencias/${registro.id}/correcciones/`, { existencias: [{ saborId: registro.detalles[0].saborId, presentacionId: litro.id, cantidad: 9 }] }],
      ['POST', `${t.base}/visitas/${codificado(deAna.id)}/entrega`, { repartidorId: ana.id, detalles: [{ saborId: registro.detalles[0].saborId, presentacionId: litro.id, entregado: 1, merma: 0 }] }],
    ];
    const abiertos = [];
    for (const [metodo, ruta, cuerpo] of intentos) {
      const { status } = await pedirCon(cuentaBeto, metodo, ruta, cuerpo);
      if (status !== 403) abiertos.push(`${metodo} ${ruta} → ${status}`);
    }
    assert.deepEqual(abiertos, []);
    assert.equal(await prisma.entregaVisita.count({ where: { visitaClienteId: deAna.id } }), 0);
  });

  await caso('PostgreSQL impide repetir el número del día y numerar a medias', async () => {
    const t = await escenario();
    const fechaLocal = new Date(`${hoy.fecha}T00:00:00Z`);
    const fila = (datos) => prisma.visitaCliente.create({ data: { clienteId: t.id, repartidorId: ana.id, ...datos } });
    await fila({ fechaLocal, numeroDelDia: 1 });
    await assert.rejects(fila({ fechaLocal, numeroDelDia: 1 }), (e) => e.code === 'P2002');
    for (const datos of [{ fechaLocal }, { numeroDelDia: 2 }, { fechaLocal, numeroDelDia: 0 }]) await assert.rejects(fila(datos), /VisitaCliente_numeroDelDia_check/);
    await fila({}); await fila({});
  });
} catch (error) {
  console.error(error);
  fallas.push('preparación');
} finally {
  for (const s of sesiones) await s.close();
  await app.close();
}
console.log(fallas.length ? `\n${fallas.length} casos fallaron.` : '\nVisitas recuperables verificadas con PostgreSQL local.');
if (fallas.length) process.exitCode = 1;
