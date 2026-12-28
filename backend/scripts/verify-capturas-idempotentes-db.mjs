// Fase 0B, PR 4A: levantamientos, entregas y sus correcciones con clave de solicitud y versión esperada. Los casos llevan el
// número de la matriz de docs/FASE-0B-PR4-DISENO.md (T…) o de las precisiones de la autorización (P…). Usa la API completa,
// con el contexto de auditoría de main.ts, y mueve el reloj del proceso (no el de PostgreSQL) para los plazos.
// Exige la base local aislada y vacía capturas_idempotentes_test, ya migrada.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { request as solicitudHttp } from 'node:http';
import process from 'node:process';
import { setTimeout as esperar } from 'node:timers/promises';
import { URL } from 'node:url';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createVerifierSession } from './verifier-session.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/capturas_idempotentes_test') {
  throw new Error('Verificador bloqueado: requiere PostgreSQL local aislado capturas_idempotentes_test');
}
process.env.BUSINESS_TIMEZONE = 'America/Mexico_City';

const RelojReal = globalThis.Date;
let desfase = 0;
globalThis.Date = class Date extends RelojReal {
  constructor(...args) { if (args.length) super(...args); else super(RelojReal.now() + desfase); }
  static now() { return RelojReal.now() + desfase; }
};
/** Fija la hora local de México (UTC−6) del servidor. */
const reloj = (texto) => { desfase = new RelojReal(`${texto}-06:00`).getTime() - RelojReal.now(); };

const { AppModule } = await import('../dist/app.module.js');
const { PrismaService } = await import('../dist/db/prisma.service.js');
const { runWithAuditRequestContext } = await import('../dist/modules/autenticacion/audit-transaction.js');
const app = await NestFactory.create(AppModule, { logger: false });
const prisma = app.get(PrismaService);
const sesiones = [];
const fallas = [];
const escenarios = [];
let casos = 0;

try {
  app.use((request, _response, next) => {
    request.auditRequestId = randomUUID();
    runWithAuditRequestContext({ requestId: request.auditRequestId, route: new URL(request.originalUrl, 'http://local').pathname, method: request.method }, next);
  });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const puerto = app.getHttpServer().address().port;
  assert.equal(await prisma.visitaCliente.count(), 0, 'La base debe estar vacía de visitas');

  const sesion = async (nombre, opciones) => { const s = await createVerifierSession(prisma, nombre, opciones); sesiones.push(s); return s; };
  const pedir = async (cuenta, metodo, ruta, cuerpo) => {
    const r = await cuenta.fetch(`http://127.0.0.1:${puerto}/api${ruta}`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ok = async (promesa, status) => { const r = await promesa; assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };
  const conflicto = async (promesa, codigo) => { const r = await promesa; assert.deepEqual([r.status, r.body.codigo], [409, codigo], JSON.stringify(r.body)); return r.body; };
  const estados = (respuestas) => respuestas.map((r) => r.status).sort();

  const ana = await prisma.repartidor.create({ data: { nombre: 'Repartidor A' } });
  const beto = await prisma.repartidor.create({ data: { nombre: 'Repartidor B' } });
  const admin = await sesion('capturas');
  const cuentaAna = await sesion('capturas-a', { rol: 'REPARTIDOR', repartidorId: ana.id });
  const cuentaBeto = await sesion('capturas-b', { rol: 'REPARTIDOR', repartidorId: beto.id });
  const operador = await sesion('capturas-op', { rol: 'OPERADOR_PRODUCCION' });
  await prisma.sesion.updateMany({ data: { expiresAt: new RelojReal('2035-01-01T00:00:00Z') } });
  const usuario = async (repartidorId) => (await prisma.usuarioInterno.findFirstOrThrow({ where: { repartidorId } })).id;
  const [usuarioAna, usuarioAdmin] = [await usuario(ana.id), (await prisma.usuarioInterno.findFirstOrThrow({ where: { nombre: 'Verificador capturas' } })).id];
  const litro = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 1 } });
  const medio = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 0.5 } });

  /** Tienda con dos sabores: Fresa en 1 L y ½ L, y Nuez en 1 L. Objetivos 10, 4 y 5. */
  async function escenario({ repartidor = ana, cuenta = cuentaAna, conteo = [2, 1, 0] } = {}) {
    const s = randomUUID().slice(0, 6);
    const fresa = await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } });
    const nuez = await prisma.sabor.create({ data: { nombre: `Nuez ${s}` } });
    const tienda = await prisma.cliente.create({ data: { nombre: `Tienda ${s}`, direccion: 'Calle 1', manejaMedioLitro: true } });
    const filas = [[fresa, litro], [fresa, medio], [nuez, litro]].map(([sabor, presentacion]) => ({ saborId: sabor.id, presentacionId: presentacion.id }));
    await prisma.stockObjetivo.createMany({ data: filas.map((f, i) => ({ ...f, clienteId: tienda.id, cantidad: [10, 4, 5][i] })) });
    const base = `/clientes/${tienda.id}`;
    // `null` manda la solicitud sin clave, como las pantallas anteriores.
    const conClave = (clave) => (clave === null ? {} : { claveSolicitud: clave });
    const detalles = (entregado, merma = [0, 0, 0]) => filas.map((f, i) => ({ ...f, entregado: entregado[i], merma: merma[i] }));
    const existencias = (cantidades) => filas.map((f, i) => ({ ...f, cantidad: cantidades[i] }));
    const t = {
      tienda, fresa, nuez, filas, base, detalles, existencias, repartidor,
      llegar: (cuerpo = {}) => pedir(cuenta, 'POST', `${base}/visitas`, { repartidorId: repartidor.id, ...cuerpo }),
      contar: (visitaId, cantidades, clave = randomUUID()) => pedir(cuenta, 'POST', `${base}/registros-existencias`, { repartidorId: repartidor.id, visitaClienteId: visitaId, existencias: existencias(cantidades), ...conClave(clave) }),
      recontar: (id, cantidades, clave = randomUUID()) => pedir(cuenta, 'POST', `${base}/registros-existencias/${id}/correcciones`, { existencias: existencias(cantidades), ...conClave(clave) }),
      entregar: (entregado, clave = randomUUID(), merma, visitaId = t.visita.id) => pedir(cuenta, 'POST', `${base}/visitas/${visitaId}/entrega`, { repartidorId: repartidor.id, detalles: detalles(entregado, merma), ...conClave(clave) }),
      corregir: (id, entregado, clave = randomUUID(), merma, visitaId = t.visita.id) => pedir(cuenta, 'POST', `${base}/visitas/${visitaId}/entrega/${id}/correcciones`, { repartidorId: repartidor.id, detalles: detalles(entregado, merma), ...conClave(clave) }),
      consultar: (clave, visitaId = t.visita.id) => pedir(cuenta, 'GET', `${base}/visitas/${visitaId}/solicitudes/${clave}`),
      vigente: async () => (await ok(pedir(cuenta, 'GET', `${base}/visitas/${t.visita.id}/entrega`), 200)).entrega,
      /** Todo lo que un rechazo o un reintento no debe tocar. */
      foto: async () => ({
        visitas: await prisma.visitaCliente.findMany({ where: { clienteId: tienda.id }, orderBy: { id: 'asc' } }),
        registros: await prisma.registroExistencias.findMany({ where: { clienteId: tienda.id }, include: { detalles: true }, orderBy: { id: 'asc' } }),
        pedidos: await prisma.pedidoProduccion.findMany({ where: { clienteId: tienda.id }, include: { detalles: true }, orderBy: { id: 'asc' } }),
        bitacora: await prisma.movimientoBitacora.findMany({ where: { clienteId: tienda.id }, orderBy: { id: 'asc' } }),
        entregas: await prisma.entregaVisita.findMany({ where: { visitaCliente: { clienteId: tienda.id } }, include: { detalles: true }, orderBy: { id: 'asc' } }),
        movimientos: await prisma.movimientoInventarioProduccion.findMany({ where: { entregaVisita: { visitaCliente: { clienteId: tienda.id } } }, orderBy: { id: 'asc' } }),
      }),
      libro: async (sabor = fresa) => (await prisma.movimientoInventarioProduccion.findMany({ where: { saborId: sabor.id, entregaVisitaId: { not: null } }, orderBy: { id: 'asc' } })).map((m) => Number(m.litros)),
    };
    t.sinCambios = async (accion) => { const antes = await t.foto(); const r = await accion(); assert.deepEqual(await t.foto(), antes, 'No debe cambiar nada de negocio'); return r; };
    t.visita = await ok(t.llegar(), 201);
    if (conteo) t.registro = await ok(t.contar(t.visita.id, conteo), 201);
    escenarios.push(t);
    return t;
  }

  /** Si descuenta, el libro es el negativo de la entrega vigente por visita y sabor; si no, no tiene movimientos. Nunca hay dos vigentes. */
  async function comprobarLibros() {
    const visitas = await prisma.visitaCliente.findMany({ include: {
      entregas: { include: { detalles: { include: { presentacion: true } }, corregidaPor: true, movimientosProduccion: true }, orderBy: { id: 'asc' } },
      registrosExistencias: { include: { corregidoPor: true, pedidoProduccion: true } },
    } });
    for (const v of visitas) {
      assert.ok(v.registrosExistencias.filter((r) => !r.corregidoPor).length <= 1, 'Un solo levantamiento vigente');
      for (const r of v.registrosExistencias) if (r.pedidoProduccion) assert.equal(r.pedidoProduccion.estado, r.corregidoPor ? 'SUSTITUIDO' : 'VIGENTE');
      const vigentes = v.entregas.filter((e) => !e.corregidaPor);
      assert.ok(vigentes.length <= 1, 'Una sola entrega vigente');
      if (!vigentes.length) continue;
      const movimientos = v.entregas.flatMap((e) => e.movimientosProduccion);
      assert.ok(v.entregas.every((e) => e.descuentaProduccion === vigentes[0].descuentaProduccion), 'Las correcciones heredan si descuenta');
      if (!vigentes[0].descuentaProduccion) { assert.equal(movimientos.length, 0, 'Sin conteo inicial no hay movimientos'); continue; }
      const sumar = (mapa, saborId, litros) => mapa.set(saborId, (mapa.get(saborId) ?? 0) + litros);
      const libro = new Map(); const entregado = new Map();
      for (const m of movimientos) sumar(libro, m.saborId, Number(m.litros));
      for (const d of vigentes[0].detalles) sumar(entregado, d.saborId, -d.entregado * Number(d.presentacion.litrosEquivalentes));
      for (const saborId of new Set([...libro.keys(), ...entregado.keys()])) assert.equal(libro.get(saborId) ?? 0, entregado.get(saborId) ?? 0, `Libro de la visita ${v.id}, sabor ${saborId}`);
    }
  }

  const filtro = process.argv[2];
  async function caso(nombre, prueba) {
    if (filtro && !nombre.includes(filtro)) return;
    casos += 1;
    try { await prueba(); await comprobarLibros(); console.log(`✓ ${nombre}`); } catch (error) {
      fallas.push(nombre);
      console.log(`✗ ${nombre}\n  ${String(error.stack ?? error.message).split('\n').filter(Boolean).slice(0, 12).join('\n  ')}`);
    }
  }

  // --- Inventario sin conteo inicial (antes de registrar el primero) ------------------------------------------------
  reloj('2027-03-01T10:00:00');
  await caso('T29 Una entrega sin conteo inicial y sus correcciones nunca mueven inventario, aunque después haya conteo', async () => {
    const t = await escenario();
    const original = await ok(t.entregar([8, 2, 1]), 201);
    assert.equal(original.descuentaProduccion, false);
    await ok(pedir(admin, 'POST', '/inventario-produccion/conteos', { detalles: [{ saborId: t.fresa.id, litros: '50' }] }), 201);
    const clave = randomUUID();
    const correccion = await ok(t.corregir(original.id, [5, 2, 1], clave), 201);
    assert.equal(correccion.descuentaProduccion, false);
    await ok(t.corregir(original.id, [5, 2, 1], clave), 200);
    await conflicto(t.entregar([9, 9, 9]), 'YA_REGISTRADA');
    assert.deepEqual([await t.libro(t.fresa), await t.libro(t.nuez)], [[], []]);
    const auditadas = await prisma.eventoAuditoria.findMany({ where: { accion: 'MUTATION_SUCCEEDED', metadata: { path: ['recurso'], equals: 'EntregaVisita' } }, orderBy: { id: 'asc' } });
    assert.deepEqual(auditadas.map((a) => [a.metadata.targetId, a.metadata.creada, a.actorUsuarioId, a.metadata.repartidorId]),
      [[String(original.id), true, usuarioAna, ana.id], [String(correccion.id), true, usuarioAna, ana.id], [String(correccion.id), false, usuarioAna, ana.id]],
      'P3: la auditoría identifica al responsable aunque no haya movimiento de inventario');
  });
  if (filtro) await ok(pedir(admin, 'POST', '/inventario-produccion/conteos', { detalles: [{ saborId: (await prisma.sabor.findFirstOrThrow({ where: { activo: true } })).id, litros: '50' }] }), 201);

  // --- Versiones ----------------------------------------------------------------------------------------------------
  await caso('T01 V6: B guarda 8 y A crea 7 sin haberlo visto: se rechaza con la vigente y nada cambia', async () => {
    const t = await escenario();
    const deB = await ok(t.entregar([8, 0, 0]), 201);
    const rechazo = await t.sinCambios(() => conflicto(t.entregar([7, 0, 0]), 'YA_REGISTRADA'));
    assert.deepEqual([rechazo.vigente.id, rechazo.vigente.detalles[0].entregado, rechazo.correccionPermitida], [deB.id, 8, true]);
    assert.ok(rechazo.vigente.createdAt, 'Informa cuándo se guardó');
    assert.deepEqual(await t.libro(), [-8]);
    // T05: la corrección es una segunda acción explícita, sobre la versión que ya vio.
    const correccion = await ok(t.corregir(deB.id, [7, 0, 0]), 201);
    assert.deepEqual([correccion.corrigeEntregaId, await t.libro()], [deB.id, [-8, 1]]);
  });
  await caso('T03 y T06 Dos equipos corrigen la misma versión: gana uno; el otro recibe la nueva y vuelve a comparar', async () => {
    const t = await escenario();
    const uno = await ok(t.entregar([8, 0, 0]), 201);
    const dos = await ok(t.corregir(uno.id, [5, 0, 0]), 201);
    const rechazo = await t.sinCambios(() => conflicto(t.corregir(uno.id, [6, 0, 0]), 'VERSION_ANTERIOR'));
    assert.deepEqual([rechazo.vigente.id, rechazo.vigente.detalles[0].entregado], [dos.id, 5]);
    const tres = await ok(t.corregir(dos.id, [4, 0, 0]), 201);
    assert.equal((await t.sinCambios(() => conflicto(t.corregir(dos.id, [6, 0, 0]), 'VERSION_ANTERIOR'))).vigente.id, tres.id, 'Cambió otra vez mientras comparaba');
  });
  await caso('T04 y T12 Una creación atrasada no deshace una corrección; repetir su clave devuelve la original, ya no vigente', async () => {
    const t = await escenario();
    const clave = randomUUID();
    const original = await ok(t.entregar([8, 0, 0], clave), 201);
    const correccion = await ok(t.corregir(original.id, [3, 0, 0]), 201);
    const repetida = await t.sinCambios(() => ok(t.entregar([8, 0, 0], clave), 200));
    assert.deepEqual([repetida.id, repetida.repetida, repetida.vigente], [original.id, true, false]);
    await t.sinCambios(() => conflicto(t.entregar([8, 0, 0]), 'YA_REGISTRADA'));
    await t.sinCambios(() => conflicto(t.entregar([8, 0, 0], null), 'YA_REGISTRADA'));
    assert.equal((await t.vigente()).id, correccion.id);
    const consulta = await ok(t.consultar(clave), 200);
    assert.deepEqual([consulta.estado, consulta.entrega.id, consulta.entrega.vigente], ['GUARDADA', original.id, false]);
  });
  await caso('T07 No se corrige una entrega de otra visita u otra tienda, tampoco con SQL directo', async () => {
    const [t, u] = [await escenario(), await escenario()];
    const [deT, deU] = [await ok(t.entregar([1, 0, 0]), 201), await ok(u.entregar([2, 0, 0]), 201)];
    await t.sinCambios(() => u.sinCambios(async () => {
      assert.equal((await t.corregir(deU.id, [9, 0, 0])).status, 404);
      assert.equal((await t.corregir(999_999, [9, 0, 0])).status, 404);
      await assert.rejects(prisma.entregaVisita.create({ data: { visitaClienteId: t.visita.id, corrigeEntregaId: deU.id } }), /misma visita/);
      await assert.rejects(prisma.registroExistencias.create({ data: { clienteId: t.tienda.id, repartidorId: ana.id, visitaClienteId: t.visita.id, corrigeRegistroExistenciasId: u.registro.id } }), /misma visita/);
    }));
    assert.ok(deT.vigente);
  });
  await caso('T08 y T30 Levantamiento y corrección de existencias en dos equipos: conflicto con el vigente y un solo pedido', async () => {
    const t = await escenario();
    const rechazo = await t.sinCambios(() => conflicto(t.contar(t.visita.id, [9, 0, 0]), 'YA_REGISTRADA'));
    assert.deepEqual([rechazo.vigente.id, rechazo.vigente.detalles.map((d) => d.cantidad)], [t.registro.id, [2, 1, 0]]);
    const correccion = await ok(t.recontar(t.registro.id, [3, 1, 0]), 201);
    const segunda = await t.sinCambios(() => conflicto(t.recontar(t.registro.id, [4, 1, 0]), 'VERSION_ANTERIOR'));
    assert.deepEqual([segunda.vigente.id, segunda.vigente.pedidoProduccion.estado], [correccion.id, 'VIGENTE']);
    assert.deepEqual((await t.foto()).pedidos.map((p) => p.estado), ['SUSTITUIDO', 'VIGENTE']);
  });

  // --- Idempotencia -------------------------------------------------------------------------------------------------
  await caso('T09, T10 y P1 Repetir las cuatro escrituras devuelve lo mismo, con otro orden de renglones o el UUID en mayúsculas', async () => {
    const t = await escenario({ conteo: null });
    const claves = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const registro = await ok(t.contar(t.visita.id, [2, 1, 0], claves[0]), 201);
    const recuento = await ok(t.recontar(registro.id, [3, 1, 0], claves[1]), 201);
    const entrega = await ok(t.entregar([7, 2, 5], claves[2], [1, 0, 0]), 201);
    const correccion = await ok(t.corregir(entrega.id, [6, 2, 5], claves[3], [1, 0, 0]), 201);
    assert.ok([registro, recuento, entrega, correccion].every((r) => r.repetida === false));
    const alReves = (lista) => [...lista].reverse();
    const enviar = (ruta, cuerpo) => pedir(cuentaAna, 'POST', `${t.base}${ruta}`, cuerpo);
    await t.sinCambios(async () => {
      for (const variante of [(c) => c, (c) => c.toUpperCase(), (c) => ` ${c} `]) {
        const respuestas = [
          await ok(enviar('/registros-existencias', { repartidorId: ana.id, visitaClienteId: t.visita.id, existencias: alReves(t.existencias([2, 1, 0])), claveSolicitud: variante(claves[0]) }), 200),
          await ok(enviar(`/registros-existencias/${registro.id}/correcciones`, { existencias: alReves(t.existencias([3, 1, 0])), claveSolicitud: variante(claves[1]) }), 200),
          await ok(enviar(`/visitas/${t.visita.id}/entrega`, { repartidorId: ana.id, detalles: alReves(t.detalles([7, 2, 5], [1, 0, 0])), claveSolicitud: variante(claves[2]) }), 200),
          await ok(enviar(`/visitas/${t.visita.id}/entrega/${entrega.id}/correcciones`, { repartidorId: ana.id, detalles: alReves(t.detalles([6, 2, 5], [1, 0, 0])), claveSolicitud: variante(claves[3]) }), 200),
        ];
        assert.deepEqual(respuestas.map((r) => [r.id, r.repetida, r.vigente]), [[registro.id, true, false], [recuento.id, true, true], [entrega.id, true, false], [correccion.id, true, true]]);
      }
      assert.deepEqual((await ok(t.consultar(claves[3].toUpperCase()), 200)).entrega.id, correccion.id);
    });
  });
  await caso('T11 y P1 La misma clave con otra cantidad, merma, visita, versión, tienda u operación se rechaza sin revelar nada', async () => {
    const [t, u] = [await escenario(), await escenario()];
    const clave = randomUUID();
    const entrega = await ok(t.entregar([8, 0, 0], clave), 201);
    const claveConteo = randomUUID();
    const recuento = await ok(t.recontar(t.registro.id, [4, 1, 0], claveConteo), 201);
    const otraVisita = await ok(t.llegar({ numeroDelDia: 2, fecha: t.visita.fecha }), 201);
    await t.sinCambios(() => u.sinCambios(async () => {
      for (const intento of [
        t.entregar([7, 0, 0], clave), t.entregar([8, 0, 0], clave, [1, 0, 0]), t.entregar([0, 8, 0], clave), t.entregar([8, 0, 0], clave, undefined, otraVisita.id),
        t.corregir(entrega.id, [8, 0, 0], clave), u.entregar([8, 0, 0], clave), u.contar(u.visita.id, [8, 0, 0], clave), u.recontar(u.registro.id, [8, 0, 0], clave),
        t.recontar(t.registro.id, [5, 1, 0], claveConteo), t.recontar(recuento.id, [4, 1, 0], claveConteo), t.entregar([4, 1, 0], claveConteo),
      ]) {
        const rechazo = await conflicto(intento, 'CLAVE_EN_USO');
        assert.deepEqual(Object.keys(rechazo).sort(), ['codigo', 'error', 'message', 'statusCode'], 'Sin datos del otro registro');
      }
    }));
  });
  await caso('T13 y T14 Repetir no recalcula el pedido ni exige que la tienda y el sabor sigan activos', async () => {
    const t = await escenario({ conteo: null });
    const [conteo, reparto] = [randomUUID(), randomUUID()];
    const registro = await ok(t.contar(t.visita.id, [2, 1, 0], conteo), 201);
    const entrega = await ok(t.entregar([8, 0, 0], reparto), 201);
    await prisma.stockObjetivo.updateMany({ where: { clienteId: t.tienda.id }, data: { cantidad: 90 } });
    await prisma.cliente.update({ where: { id: t.tienda.id }, data: { activo: false } });
    await prisma.sabor.update({ where: { id: t.fresa.id }, data: { activo: false } });
    await t.sinCambios(async () => {
      const repetido = await ok(t.contar(t.visita.id, [2, 1, 0], conteo), 200);
      assert.deepEqual([repetido.id, repetido.pedidoProduccion], [registro.id, registro.pedidoProduccion]);
      assert.equal((await ok(t.entregar([8, 0, 0], reparto), 200)).id, entrega.id);
    });
  });
  await caso('T15 Una solicitud rechazada se vuelve a evaluar con la misma clave; una versión vieja nunca pasa', async () => {
    const t = await escenario({ conteo: null });
    const clave = randomUUID();
    assert.equal((await t.entregar([8, 0, 0], clave)).status, 409, 'Todavía sin levantamiento');
    await ok(t.contar(t.visita.id, [2, 1, 0]), 201);
    const entrega = await ok(t.entregar([8, 0, 0], clave), 201);
    const atrasada = randomUUID();
    await ok(t.corregir(entrega.id, [6, 0, 0]), 201);
    for (let i = 0; i < 2; i += 1) await t.sinCambios(() => conflicto(t.corregir(entrega.id, [7, 0, 0], atrasada), 'VERSION_ANTERIOR'));
  });
  await caso('T16 y T41 Sin clave (pantallas anteriores) solo se crea o se corrige con versión; mal formada se rechaza', async () => {
    const t = await escenario({ conteo: null });
    await t.sinCambios(async () => {
      for (const mala of ['', 'abc', 7, {}, '00000000-0000-0000-0000-000000000000', '{6f9619ff-8b86-4011-b42d-00c04fc964ff}']) assert.equal((await t.contar(t.visita.id, [2, 1, 0], mala)).status, 400, String(mala));
    });
    const registro = await ok(t.contar(t.visita.id, [2, 1, 0], null), 201);
    await t.sinCambios(() => conflicto(t.contar(t.visita.id, [2, 1, 0], null), 'YA_REGISTRADA'));
    await ok(t.recontar(registro.id, [3, 1, 0], null), 201);
    await t.sinCambios(() => conflicto(t.recontar(registro.id, [3, 1, 0], null), 'VERSION_ANTERIOR'));
    await ok(t.entregar([8, 0, 0], null), 201);
    await t.sinCambios(() => conflicto(t.entregar([7, 0, 0], null), 'YA_REGISTRADA'));
    assert.deepEqual((await t.foto()).entregas.map((e) => e.claveSolicitud), [null]);
  });

  // --- Concurrencia y fallas ----------------------------------------------------------------------------------------
  const veces = (n, accion) => Promise.all(Array.from({ length: n }, (_, i) => accion(i)));
  await caso('T17 Diez copias simultáneas con la misma clave, en cada escritura, guardan una sola vez', async () => {
    const t = await escenario({ conteo: null });
    let version;
    for (const accion of [
      (clave) => t.contar(t.visita.id, [2, 1, 0], clave), (clave) => t.recontar(version, [3, 1, 0], clave),
      (clave) => t.entregar([8, 1, 2], clave), (clave) => t.corregir(version, [7, 1, 2], clave),
    ]) {
      const clave = randomUUID();
      const respuestas = await veces(10, () => accion(clave));
      assert.deepEqual(estados(respuestas), [...Array(9).fill(200), 201]);
      const ids = new Set(respuestas.map((r) => r.body.id));
      assert.equal(ids.size, 1);
      [version] = ids;
    }
    const { registros, pedidos, bitacora, entregas } = await t.foto();
    assert.deepEqual([registros.length, pedidos.length, bitacora.length, entregas.length, await t.libro()], [2, 2, 4, 2, [-8.5, 1]]);
  });
  await caso('T18 y T19 Diez creaciones y diez correcciones simultáneas con claves distintas: una guardada y nueve conflictos', async () => {
    const t = await escenario({ conteo: null });
    const conteos = await veces(10, (i) => t.contar(t.visita.id, [i, 0, 0]));
    assert.deepEqual(estados(conteos), [201, ...Array(9).fill(409)]);
    const registro = conteos.find((r) => r.status === 201).body;
    assert.deepEqual(estados(await veces(10, (i) => t.recontar(registro.id, [i, 1, 1]))), [201, ...Array(9).fill(409)]);
    const creaciones = await veces(10, (i) => t.entregar([i + 1, 0, 0]));
    assert.deepEqual(estados(creaciones), [201, ...Array(9).fill(409)]);
    const ganadora = creaciones.find((r) => r.status === 201).body;
    assert.ok(creaciones.filter((r) => r.status === 409).every((r) => r.body.codigo === 'YA_REGISTRADA' && r.body.vigente.id === ganadora.id));
    assert.deepEqual(await t.libro(), [-ganadora.detalles[0].entregado]);
    assert.deepEqual(estados(await veces(10, (i) => t.corregir(ganadora.id, [20 + i, 0, 0]))), [201, ...Array(9).fill(409)]);
    const { registros, pedidos, entregas } = await t.foto();
    assert.deepEqual([registros.length, pedidos.map((p) => p.estado), entregas.length], [2, ['SUSTITUIDO', 'VIGENTE'], 2]);
  });
  await caso('T20 Entregas, correcciones de existencias, conteos de producción y traspasos a la vez: sin interbloqueos y con saldo exacto', async () => {
    const tiendas = await Promise.all([escenario(), escenario(), escenario()]);
    const sucursal = await prisma.sucursal.findFirst() ?? await prisma.sucursal.create({ data: { nombre: 'Sucursal' } });
    const contado = tiendas[0].fresa;
    await ok(pedir(admin, 'POST', '/inventario-produccion/conteos', { detalles: [{ saborId: contado.id, litros: '100' }] }), 201);
    const respuestas = await Promise.all(tiendas.flatMap((t) => [
      t.entregar([8, 0, 0]), t.entregar([7, 0, 0]), t.recontar(t.registro.id, [4, 1, 0]), t.recontar(t.registro.id, [5, 1, 0]),
      pedir(admin, 'POST', '/traspasos', { sucursalId: sucursal.id, detalles: [{ saborId: contado.id, formato: 'LITRO', cantidad: 5 }] }),
      pedir(admin, 'POST', '/inventario-produccion/conteos', { detalles: [{ saborId: tiendas[1].nuez.id, litros: '30' }] }),
    ]));
    assert.ok(respuestas.every((r) => r.status === 201 || r.status === 409), JSON.stringify(respuestas.map((r) => [r.status, r.body?.message])));
    assert.equal(respuestas.filter((r) => r.status === 409).length, 6, 'Un conflicto por tienda en entrega y en existencias');
    const saldo = await prisma.movimientoInventarioProduccion.aggregate({ where: { saborId: contado.id }, _sum: { litros: true } });
    const entregado = (await tiendas[0].vigente()).detalles[0].entregado;
    assert.equal(Number(saldo._sum.litros), 100 - 15 - entregado);
  });

  /** Detiene la escritura después de insertar y antes de confirmar, hasta que se llame a `soltar`. */
  async function retener(tabla, accion) {
    await prisma.$executeRawUnsafe('CREATE FUNCTION "prueba_retener"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock_shared(555, 1); RETURN NEW; END $$');
    await prisma.$executeRawUnsafe(`CREATE TRIGGER "prueba_retener" AFTER INSERT ON "${tabla}" FOR EACH ROW EXECUTE FUNCTION "prueba_retener"()`);
    let soltar;
    const abierta = new Promise((resolver) => { soltar = resolver; });
    let tomado;
    const listo = new Promise((resolver) => { tomado = resolver; });
    const candado = prisma.$transaction(async (tx) => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(555, 1)`; tomado(); await abierta; }, { timeout: 20_000 });
    await listo;
    try { return await accion(async () => { soltar(); await candado; }); } finally {
      soltar(); await candado;
      await prisma.$executeRawUnsafe(`DROP TRIGGER "prueba_retener" ON "${tabla}"`);
      await prisma.$executeRawUnsafe('DROP FUNCTION "prueba_retener"()');
    }
  }
  const enEspera = async (n) => {
    for (let i = 0; i < 200; i += 1) {
      const [{ total }] = await prisma.$queryRaw`SELECT count(*)::int AS total FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
      if (total === n) return;
      await esperar(20);
    }
    assert.fail(`No hay ${n} solicitudes en espera`);
  };
  await caso('P2 Consultar la clave de una escritura en proceso no afirma que falló, y reenviarla no la duplica', async () => {
    for (const [tabla, preparar] of [
      ['MovimientoInventarioProduccion', async (t) => ({ enviar: (clave) => t.entregar([8, 0, 0], clave), otra: () => t.entregar([7, 0, 0]), cuantos: (f) => f.entregas.length, esperado: 1 })],
      ['MovimientoInventarioProduccion', async (t) => { const { id } = await ok(t.entregar([9, 0, 0]), 201); return { enviar: (clave) => t.corregir(id, [8, 0, 0], clave), otra: () => t.corregir(id, [7, 0, 0]), cuantos: (f) => f.entregas.length, esperado: 2 }; }],
      ['MovimientoBitacora', async (t) => ({ enviar: (clave) => t.recontar(t.registro.id, [4, 1, 0], clave), otra: () => t.recontar(t.registro.id, [5, 1, 0]), cuantos: (f) => f.registros.length, esperado: 2 })],
    ]) {
      const t = await escenario();
      const { enviar, otra, cuantos, esperado } = await preparar(t);
      const clave = randomUUID();
      await retener(tabla, async (soltar) => {
        const antes = await t.foto();
        const primera = enviar(clave);
        await enEspera(1);
        const inicio = RelojReal.now();
        assert.deepEqual(await ok(t.consultar(clave), 200), { estado: 'SIN_CONFIRMAR' });
        assert.ok(RelojReal.now() - inicio < 2000, 'La consulta no espera a la escritura');
        assert.deepEqual(await t.foto(), antes, 'Lo pendiente todavía no se ve');
        const copia = enviar(clave);
        const distinta = otra();
        await enEspera(3);
        await soltar();
        const [a, b, c] = await Promise.all([primera, copia, distinta]);
        assert.deepEqual([a.status, b.status, c.status], [201, 200, 409], JSON.stringify([a.body, b.body, c.body]));
        assert.equal(a.body.id, b.body.id);
      });
      assert.equal((await ok(t.consultar(clave), 200)).estado, 'GUARDADA');
      const foto = await t.foto();
      assert.equal(cuantos(foto), esperado);
      assert.equal(foto.pedidos.filter((p) => p.estado === 'VIGENTE').length, 1);
      if (tabla === 'MovimientoInventarioProduccion') assert.equal((await t.libro()).reduce((a, b) => a + b), -8);
    }
  });
  await caso('T21 y T23 Se corta la conexión con la escritura en curso: se guarda, la copia del navegador y la consulta la reconocen', async () => {
    const t = await escenario();
    const clave = randomUUID();
    const cuerpo = JSON.stringify({ repartidorId: ana.id, detalles: t.detalles([8, 0, 0]), claveSolicitud: clave });
    const cabeceras = await new Promise((resolver) => {
      const { fetch } = globalThis; globalThis.fetch = async (_u, init) => { resolver(init.headers); return { status: 200 }; };
      void cuentaAna.fetch('x').finally(() => { globalThis.fetch = fetch; });
    });
    await retener('MovimientoInventarioProduccion', async (soltar) => {
      const cortada = solicitudHttp({ host: '127.0.0.1', port: puerto, method: 'POST', path: `/api${t.base}/visitas/${t.visita.id}/entrega`,
        headers: { ...cabeceras, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(cuerpo) } });
      const cerrada = new Promise((resolver) => { cortada.on('error', resolver); cortada.on('close', resolver); });
      cortada.end(cuerpo);
      await enEspera(1);
      cortada.destroy();
      await cerrada;
      const copia = t.entregar([8, 0, 0], clave);
      await enEspera(2);
      await soltar();
      assert.equal((await copia).status, 200, 'La copia recibe lo que guardó la primera');
    });
    assert.equal((await ok(t.consultar(clave), 200)).entrega.vigente, true);
    assert.deepEqual([(await t.foto()).entregas.length, await t.libro()], [1, [-8]]);
  });
  await caso('T24 La persona descarta y captura otra cantidad; la primera copia llega después y se rechaza', async () => {
    const t = await escenario();
    const perdida = randomUUID();
    await ok(t.entregar([6, 0, 0]), 201);
    await t.sinCambios(() => conflicto(t.entregar([8, 0, 0], perdida), 'YA_REGISTRADA'));
    assert.deepEqual(await ok(t.consultar(perdida), 200), { estado: 'SIN_CONFIRMAR' });
    assert.deepEqual(await t.libro(), [-6]);
  });
  await caso('T25 Una falla al confirmar revierte todo y el reintento con la misma clave guarda una sola vez', async () => {
    const t = await escenario();
    const fallar = async (tabla, accion) => {
      await prisma.$executeRawUnsafe('CREATE FUNCTION "prueba_fallar"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'falla provocada al confirmar\'; END $$');
      await prisma.$executeRawUnsafe(`CREATE CONSTRAINT TRIGGER "prueba_fallar" AFTER INSERT ON "${tabla}" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "prueba_fallar"()`);
      try { return await accion(); } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER "prueba_fallar" ON "${tabla}"`);
        await prisma.$executeRawUnsafe('DROP FUNCTION "prueba_fallar"()');
      }
    };
    const [conteo, reparto] = [randomUUID(), randomUUID()];
    await t.sinCambios(() => fallar('MovimientoBitacora', async () => assert.equal((await t.recontar(t.registro.id, [4, 1, 0], conteo)).status, 500)));
    await ok(t.recontar(t.registro.id, [4, 1, 0], conteo), 201);
    await t.sinCambios(() => fallar('MovimientoInventarioProduccion', async () => assert.equal((await t.entregar([8, 0, 0], reparto)).status, 500)));
    assert.deepEqual(await ok(t.consultar(reparto), 200), { estado: 'SIN_CONFIRMAR' });
    await ok(t.entregar([8, 0, 0], reparto), 201);
    await ok(t.entregar([8, 0, 0], reparto), 200);
    assert.deepEqual(await t.libro(), [-8]);
  });
  await caso('T36 y P3 Corregir el conteo mientras se captura no impide la entrega: se guarda y avisa cuál es el conteo vigente', async () => {
    const t = await escenario();
    const recuento = await ok(t.recontar(t.registro.id, [6, 1, 0]), 201);
    const entrega = await ok(t.entregar([8, 0, 0]), 201);
    assert.equal(entrega.registroVigenteId, recuento.id);
    // DN-5: otro repartidor visita la misma tienda el mismo día; sus visitas no chocan entre sí.
    const otra = await ok(pedir(cuentaBeto, 'POST', `${t.base}/visitas`, { repartidorId: beto.id }), 201);
    await ok(pedir(cuentaBeto, 'POST', `${t.base}/registros-existencias`, { repartidorId: beto.id, visitaClienteId: otra.id, existencias: t.existencias([9, 1, 0]), claveSolicitud: randomUUID() }), 201);
    await ok(pedir(cuentaBeto, 'POST', `${t.base}/visitas/${otra.id}/entrega`, { repartidorId: beto.id, detalles: t.detalles([1, 0, 0]), claveSolicitud: randomUUID() }), 201);
    assert.deepEqual([(await t.vigente()).id, await t.libro()], [entrega.id, [-8, -1]]);
  });

  // --- Fechas -------------------------------------------------------------------------------------------------------
  await caso('T31 y T32 A las 05:59:59 se guarda, a las 06:00 ya no, y a las 06:05 se confirma lo que se guardó antes', async () => {
    reloj('2027-04-02T22:00:00');
    const [t, u] = [await escenario(), await escenario()];
    const sinContar = await escenario({ conteo: null });
    reloj('2027-04-03T05:59:55');
    const [clave, conteo] = [randomUUID(), randomUUID()];
    const entrega = await ok(t.entregar([8, 0, 0], clave), 201);
    const registro = await ok(sinContar.contar(sinContar.visita.id, [2, 1, 0], conteo), 201);
    reloj('2027-04-03T06:00:00');
    await u.sinCambios(() => conflicto(u.entregar([8, 0, 0]), 'PLAZO_VENCIDO'));
    reloj('2027-04-03T06:05:00');
    await t.sinCambios(async () => assert.equal((await ok(t.entregar([8, 0, 0], clave), 200)).id, entrega.id));
    await sinContar.sinCambios(async () => assert.equal((await ok(sinContar.contar(sinContar.visita.id, [2, 1, 0], conteo), 200)).id, registro.id));
    assert.equal((await ok(t.consultar(clave), 200)).estado, 'GUARDADA');
  });
  await caso('T33 De madrugada no se corrige la entrega de ayer: responde con la guardada y sin ofrecer corregirla', async () => {
    reloj('2027-05-02T22:00:00');
    const t = await escenario();
    const clave = randomUUID();
    const entrega = await ok(t.entregar([8, 0, 0]), 201);
    const correccion = await ok(t.corregir(entrega.id, [7, 0, 0], clave), 201);
    reloj('2027-05-03T00:30:00');
    await t.sinCambios(async () => {
      const alCrear = await conflicto(t.entregar([5, 0, 0]), 'YA_REGISTRADA');
      const alCorregir = await conflicto(t.corregir(correccion.id, [5, 0, 0]), 'SOLO_MISMO_DIA');
      for (const c of [alCrear, alCorregir]) assert.deepEqual([c.vigente.id, c.correccionPermitida], [correccion.id, false]);
      assert.equal((await conflicto(t.corregir(entrega.id, [5, 0, 0]), 'VERSION_ANTERIOR')).correccionPermitida, false);
      await ok(t.corregir(entrega.id, [7, 0, 0], clave), 200);
    });
  });

  // --- Permisos y trazabilidad --------------------------------------------------------------------------------------
  await caso('T34 Un repartidor no usa rutas, claves ni versiones de otro, tampoco al repetir', async () => {
    const t = await escenario();
    const clave = randomUUID();
    const entrega = await ok(t.entregar([8, 0, 0], clave), 201);
    const deBeto = await escenario({ repartidor: beto, cuenta: cuentaBeto });
    await t.sinCambios(async () => {
      const ruta = `${t.base}/visitas/${t.visita.id}`;
      const cuerpo = (repartidorId) => ({ repartidorId, detalles: t.detalles([8, 0, 0]), claveSolicitud: clave });
      for (const [metodo, destino, datos] of [
        ['GET', `${ruta}/solicitudes/${clave}`], ['GET', `${ruta}/solicitudes/${clave.toUpperCase()}`], ['POST', `${ruta}/entrega`, cuerpo(ana.id)], ['POST', `${ruta}/entrega`, cuerpo(beto.id)],
        ['POST', `${ruta}/entrega/${entrega.id}/correcciones`, cuerpo(ana.id)], ['POST', `${ruta}/entrega/${entrega.id}/correcciones`, cuerpo(beto.id)],
        ['POST', `${t.base}/registros-existencias/${t.registro.id}/correcciones`, { existencias: t.existencias([2, 1, 0]), claveSolicitud: clave }],
      ]) {
        const r = await pedir(cuentaBeto, metodo, destino, datos);
        assert.equal(r.status, 403, destino);
        assert.ok(!JSON.stringify(r.body).includes('entregado'));
      }
    });
    assert.deepEqual(await ok(deBeto.consultar(clave), 200), { estado: 'SIN_CONFIRMAR' }, 'Desde su propia visita no sabe que esa clave existe');
    const ajena = await deBeto.sinCambios(() => conflicto(deBeto.entregar([8, 0, 0], clave), 'CLAVE_EN_USO'));
    assert.equal(ajena.vigente, undefined);
    // Con la cuenta desactivada en su ficha, el reintento también se niega.
    await prisma.repartidor.update({ where: { id: ana.id }, data: { activo: false } });
    assert.deepEqual([(await t.entregar([8, 0, 0], clave)).status, (await t.consultar(clave)).status], [403, 403]);
    await prisma.repartidor.update({ where: { id: ana.id }, data: { activo: true } });
  });
  await caso('T35 Las rutas nuevas exigen sesión, permiso, origen y token CSRF, y no aceptan variantes', async () => {
    const t = await escenario();
    const entrega = await ok(t.entregar([8, 0, 0]), 201);
    const ruta = `${t.base}/visitas/${t.visita.id}`;
    const correccion = `${ruta}/entrega/${entrega.id}/correcciones`;
    const cuerpo = { repartidorId: ana.id, detalles: t.detalles([1, 0, 0]), claveSolicitud: randomUUID() };
    const anonima = { fetch: (url, init) => globalThis.fetch(url, init) };
    const sinCsrf = { fetch: (url, init) => { const real = globalThis.fetch; globalThis.fetch = (u, i) => { const h = { ...i.headers }; delete h['X-CSRF-Token']; return real(u, { ...i, headers: h }); };
      try { return cuentaAna.fetch(url, init); } finally { globalThis.fetch = real; } } };
    await t.sinCambios(async () => {
      assert.equal((await pedir(anonima, 'GET', `${ruta}/solicitudes/${randomUUID()}`)).status, 401);
      assert.ok([401, 403].includes((await pedir(anonima, 'POST', correccion, cuerpo)).status));
      assert.equal((await pedir(sinCsrf, 'POST', correccion, cuerpo)).status, 403);
      assert.equal((await pedir(operador, 'POST', correccion, cuerpo)).status, 403);
      assert.equal((await pedir(operador, 'GET', `${ruta}/solicitudes/${randomUUID()}`)).status, 403);
      for (const variante of [`${correccion}/`, `${ruta}/entrega/%31/correcciones`]) assert.equal((await pedir(cuentaAna, 'POST', variante, cuerpo)).status, 403, variante);
      assert.ok([400, 403].includes((await pedir(cuentaAna, 'GET', `${ruta}/solicitudes/abc`)).status));
    });
  });
  await caso('P3 Cada versión tiene un único responsable auditado, distinto del repartidor cuando captura un administrador', async () => {
    const t = await escenario();
    const clave = randomUUID();
    const deAna = await ok(t.entregar([8, 0, 0], clave), 201);
    const deAdmin = await ok(pedir(admin, 'POST', `${t.base}/visitas/${t.visita.id}/entrega/${deAna.id}/correcciones`, { repartidorId: ana.id, detalles: t.detalles([8, 0, 0], [2, 0, 0]), claveSolicitud: randomUUID() }), 201);
    assert.equal((await t.foto()).movimientos.filter((m) => m.entregaVisitaId === deAdmin.id).length, 0, 'Corregir solo la merma no mueve inventario');
    await ok(pedir(admin, 'POST', `${t.base}/visitas/${t.visita.id}/entrega`, { repartidorId: ana.id, detalles: t.detalles([8, 0, 0]), claveSolicitud: clave }), 200);
    const autores = async (recurso, id) => (await prisma.eventoAuditoria.findMany({ where: { accion: 'MUTATION_SUCCEEDED', AND: [
      { metadata: { path: ['recurso'], equals: recurso } }, { metadata: { path: ['targetId'], equals: String(id) } }, { metadata: { path: ['creada'], equals: true } },
    ] } })).map((e) => [e.actorUsuarioId, e.metadata.repartidorId, e.metadata.visitaId, e.metadata.corrigeId]);
    assert.deepEqual(await autores('EntregaVisita', deAna.id), [[usuarioAna, ana.id, t.visita.id, null]], 'Repetirla desde otra cuenta no cambia a su responsable');
    assert.deepEqual(await autores('EntregaVisita', deAdmin.id), [[usuarioAdmin, ana.id, t.visita.id, deAna.id]]);
    assert.deepEqual(await autores('RegistroExistencias', t.registro.id), [[usuarioAna, ana.id, t.visita.id, null]]);
    for (const e of await prisma.entregaVisita.findMany({ select: { id: true } })) assert.equal((await autores('EntregaVisita', e.id)).length, 1, `Entrega ${e.id}`);
    for (const r of await prisma.registroExistencias.findMany({ select: { id: true } })) assert.equal((await autores('RegistroExistencias', r.id)).length, 1, `Registro ${r.id}`);
    await assert.rejects(prisma.$executeRaw`UPDATE "EventoAuditoria" SET "actorUsuarioId" = 1`, 'La auditoría no se modifica');
  });
  await caso('T28 Con 1 L y ½ L el libro iguala a la entrega vigente después de varias correcciones y rechazos', async () => {
    const t = await escenario();
    let { id } = await ok(t.entregar([8, 3, 5]), 201);
    for (const cantidades of [[7, 3, 5], [7, 3, 0], [0, 0, 0], [9, 1, 2]]) {
      await conflicto(t.entregar([1, 1, 1]), 'YA_REGISTRADA');
      ({ id } = await ok(t.corregir(id, cantidades), 201));
    }
    const suma = async (sabor) => (await t.libro(sabor)).reduce((a, b) => a + b, 0);
    assert.deepEqual([await suma(t.fresa), await suma(t.nuez)], [-9.5, -2]);
  });
  await caso('Historial: las entregas no se modifican y ninguna versión se pierde', async () => {
    const t = await escenario();
    const entrega = await ok(t.entregar([8, 0, 0]), 201);
    await assert.rejects(prisma.entregaVisita.update({ where: { id: entrega.id }, data: { claveSolicitud: randomUUID() } }), /no se modifican/);
    await assert.rejects(prisma.entregaVisita.delete({ where: { id: entrega.id } }));
  });
  const errores = await prisma.errorServidor.count();
  if (!filtro) assert.equal(errores, 2, 'Solo los dos errores provocados en T25');
} catch (error) {
  console.error(error);
  fallas.push('preparación');
} finally {
  desfase = 0;
  for (const s of sesiones) await s.close();
  await app.close();
}
console.log(fallas.length ? `\n${fallas.length} casos fallaron.` : `\n${casos} casos de capturas idempotentes y control de versiones verificados con PostgreSQL local.`);
if (fallas.length) process.exitCode = 1;
