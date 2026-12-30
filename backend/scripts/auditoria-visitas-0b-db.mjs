// Auditoría de la Fase 0B (visitas a tiendas externas): reproduce por HTTP, contra PostgreSQL local, el comportamiento
// ACTUAL ante recargas, reintentos y solicitudes simultáneas. No es una prueba de regresión: cada caso DEFECTO pasa
// mientras el defecto exista, y cada caso PROTEGIDO comprueba una defensa que no debe perderse. No va en el CI; al
// implementar cada corrección, su caso se convierte en verificador con el resultado contrario (docs/FASE-0B-VISITAS.md).
// Exige la base local aislada y vacía visitas_auditoria_0b_test, ya migrada, el backend compilado y PUBLIC_ORIGIN local.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createVerifierSession } from './verifier-session.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/visitas_auditoria_0b_test') {
  throw new Error('Auditoría bloqueada: requiere PostgreSQL local aislado visitas_auditoria_0b_test');
}
process.env.BUSINESS_TIMEZONE = 'America/Mexico_City';

const { AppModule } = await import('../dist/app.module.js');
const { PrismaService } = await import('../dist/db/prisma.service.js');
const { resolveBusinessDate } = await import('../dist/modules/produccion/business-date.js');

const app = await NestFactory.create(AppModule, { logger: false });
const prisma = app.get(PrismaService);
const resultados = [];
let sesion;

async function caso(tipo, id, nombre, prueba) {
  try {
    const evidencia = await prueba();
    resultados.push(true);
    console.log(`${tipo === 'DEFECTO' ? 'REPRODUCIDO' : 'PROTEGIDO  '} ${id} ${nombre}\n            ${evidencia}`);
  } catch (error) {
    resultados.push(false);
    console.log(`NO COINCIDE ${id} ${nombre}\n            ${String(error.message).split('\n').join('\n            ')}`);
  }
}

try {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  assert.equal(await prisma.visitaCliente.count(), 0, 'La base debe estar vacía de visitas');
  sesion = await createVerifierSession(prisma, 'auditoria-0b');

  const pedir = async (metodo, ruta, cuerpo) => {
    const r = await sesion.fetch(`${api}${ruta}`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ok = async (promesa, status = 201) => { const r = await promesa; assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };

  const hoy = resolveBusinessDate(undefined, 'America/Mexico_City', new Date(), 'today');
  const manana = resolveBusinessDate(undefined, 'America/Mexico_City', new Date(hoy.end.getTime() + 3_600_000), 'today').fecha;
  const litro = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 1 } });
  const repartidor = await prisma.repartidor.create({ data: { nombre: 'Repartidor 0B' } });
  // Conteo inicial de producción: a partir de él las entregas descuentan inventario.
  const actor = await prisma.usuarioInterno.findFirstOrThrow();
  await prisma.conteoProduccion.create({ data: { actorUsuarioId: actor.id } });

  // Cada caso usa su propia tienda y su propio sabor, con objetivo de 10 envases de 1 litro.
  const escenario = async () => {
    const s = randomUUID().slice(0, 6);
    const sabor = await prisma.sabor.create({ data: { nombre: `Sabor ${s}` } });
    const tienda = await prisma.cliente.create({ data: { nombre: `Tienda ${s}`, direccion: 'Calle 1', manejaMedioLitro: false } });
    await prisma.stockObjetivo.create({ data: { clienteId: tienda.id, saborId: sabor.id, presentacionId: litro.id, cantidad: 10 } });
    const clave = { saborId: sabor.id, presentacionId: litro.id };
    const c = {
      id: tienda.id, sabor,
      llegar: () => pedir('POST', `/clientes/${tienda.id}/visitas`, { repartidorId: repartidor.id }),
      contar: (visitaId, cantidad) => pedir('POST', `/clientes/${tienda.id}/registros-existencias`, { repartidorId: repartidor.id, visitaClienteId: visitaId, existencias: [{ ...clave, cantidad }] }),
      corregir: (registroId, cantidad) => pedir('POST', `/clientes/${tienda.id}/registros-existencias/${registroId}/correcciones`, { existencias: [{ ...clave, cantidad }] }),
      entregar: (visitaId, entregado, merma = 0) => pedir('POST', `/clientes/${tienda.id}/visitas/${visitaId}/entrega`, { repartidorId: repartidor.id, detalles: [{ ...clave, entregado, merma }] }),
      visitas: () => prisma.visitaCliente.count({ where: { clienteId: tienda.id } }),
      vigentes: () => prisma.pedidoProduccion.count({ where: { clienteId: tienda.id, estado: 'VIGENTE' } }),
      inventario: async () => Number((await prisma.movimientoInventarioProduccion.aggregate({ where: { saborId: sabor.id }, _sum: { litros: true } }))._sum.litros ?? 0),
      producir: async (fecha = hoy.fecha) => (await ok(pedir('GET', `/produccion?fecha=${fecha}`), 200)).consolidado.find((p) => p.saborId === sabor.id)?.cantidad ?? 0,
      // Antigüedad controlada: solo es posible porque la base es local y desechable.
      mover: (visitaId, llegadaAt) => prisma.visitaCliente.update({ where: { id: visitaId }, data: { llegadaAt } }),
    };
    return c;
  };

  await caso('DEFECTO', 'R01', 'Reintentar la llegada crea otra visita', async () => {
    const t = await escenario();
    const a = await ok(t.llegar()); const b = await ok(t.llegar());
    assert.notEqual(a.id, b.id); assert.equal(await t.visitas(), 2);
    return '2 solicitudes iguales → 2 visitas';
  });

  await caso('DEFECTO', 'R02', 'Llegadas simultáneas crean una visita cada una', async () => {
    const t = await escenario();
    const r = await Promise.all(Array.from({ length: 10 }, () => t.llegar()));
    assert.ok(r.every((x) => x.status === 201)); assert.equal(await t.visitas(), 10);
    return '10 solicitudes a la vez → 10 visitas';
  });

  await caso('DEFECTO', 'R03', 'Recargar después del levantamiento obliga a repetirlo y duplica la producción', async () => {
    const t = await escenario();
    await ok(t.contar((await ok(t.llegar())).id, 2));
    // La pantalla perdió su estado: la única salida es otra llegada y otro levantamiento.
    await ok(t.contar((await ok(t.llegar())).id, 2));
    const que = await ok(pedir('GET', `/produccion/que-producir?fecha=${manana}`), 200);
    const total = que.totalPorSabor.find((f) => f.saborId === t.sabor.id).totalLitros;
    assert.deepEqual([await t.vigentes(), await t.producir(), total], [2, 16, '16']);
    return 'Faltan 8 L; hay 2 pedidos vigentes, /produccion y «Qué producir» piden 16 L';
  });

  await caso('DEFECTO', 'R04', 'Repetir la visita con su entrega descuenta dos veces el inventario de producción', async () => {
    const t = await escenario();
    for (let i = 0; i < 2; i++) { const v = await ok(t.llegar()); await ok(t.contar(v.id, 2)); await ok(t.entregar(v.id, 8)); }
    assert.equal(await t.inventario(), -16);
    return 'Se entregaron 8 L; el libro descuenta 16 L';
  });

  await caso('DEFECTO', 'R05', 'Con la respuesta del levantamiento perdida, el reintento no permite recuperarlo', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); const guardado = await ok(t.contar(v.id, 2));
    const r = await t.contar(v.id, 2);
    assert.equal(r.status, 409); assert.ok(!JSON.stringify(r.body).includes(`"${guardado.id}"`) && !('registroId' in r.body));
    const lista = await pedir('GET', `/clientes/${t.id}/visitas`);
    assert.ok([403, 404].includes(lista.status));
    return `Reintento idéntico → 409 sin el id del registro; GET /clientes/:id/visitas → ${lista.status}`;
  });

  await caso('DEFECTO', 'R06', 'Con la respuesta de una corrección perdida, el reintento es un conflicto sin salida', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); const a = await ok(t.contar(v.id, 2)); await ok(t.corregir(a.id, 4));
    const r = await t.corregir(a.id, 4);
    assert.equal(r.status, 409); assert.ok(!('registroId' in r.body));
    return 'Reintento idéntico → 409; la respuesta no dice cuál es la corrección vigente';
  });

  await caso('DEFECTO', 'R07', 'Un reintento atrasado de la entrega deshace una corrección posterior', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); await ok(t.contar(v.id, 2));
    await ok(t.entregar(v.id, 8)); await ok(t.entregar(v.id, 3)); await ok(t.entregar(v.id, 8));
    assert.equal(await t.inventario(), -8);
    return 'Entrega 8 → corrección 3 → llega tarde el reintento de 8: queda 8 vigente y el libro en −8 L (debía ser −3 L)';
  });

  await caso('DEFECTO', 'R08', 'Con dos visitas legítimas el mismo día se suman las dos capturas', async () => {
    const t = await escenario();
    const v1 = await ok(t.llegar()); await ok(t.contar(v1.id, 2)); await ok(t.entregar(v1.id, 8));
    const v2 = await ok(t.llegar()); await ok(t.contar(v2.id, 9));
    assert.deepEqual([await t.vigentes(), await t.producir()], [2, 9]);
    return 'Según la última captura falta 1 L; /produccion pide 9 L (8 de la primera + 1 de la segunda)';
  });

  await caso('DEFECTO', 'R09', 'Una visita abandonada deja sin venta estimada a la siguiente', async () => {
    const t = await escenario();
    const v1 = await ok(t.llegar()); await ok(t.contar(v1.id, 2)); await ok(t.entregar(v1.id, 8));
    await ok(t.llegar()); // recarga antes de capturar
    const v3 = await ok(t.llegar()); await ok(t.contar(v3.id, 6));
    const { visitas } = await ok(pedir('GET', `/admin/visitas?clienteId=${t.id}`), 200);
    assert.equal(visitas.length, 3); assert.equal(visitas.find((v) => v.id === v3.id).ventaDesdeVisitaAnterior, null);
    return 'Se vendieron 4 L (2 + 8 − 6), pero la venta sale «sin dato» y el historial muestra 3 visitas';
  });

  await caso('DEFECTO', 'R10', 'Un faltante todavía no surtido se vuelve a pedir al día siguiente', async () => {
    const t = await escenario();
    const v1 = await ok(t.llegar()); await ok(t.contar(v1.id, 2));
    const ayer = new Date(hoy.start.getTime() - 6 * 3_600_000);
    await t.mover(v1.id, ayer);
    await ok(t.contar((await ok(t.llegar())).id, 2));
    const fechaAyer = resolveBusinessDate(undefined, 'America/Mexico_City', ayer, 'today').fecha;
    assert.deepEqual([await t.producir(fechaAyer), await t.producir()], [8, 8]);
    return 'Ayer se pidieron 8 L; hoy, sin haberlos entregado, se piden otros 8 L. No existe el estado «procesado»';
  });

  await caso('DEFECTO', 'R11', 'Corregir un levantamiento de otro día cambia un pedido que producción ya consultó', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); const a = await ok(t.contar(v.id, 2));
    const antes = new Date(hoy.start.getTime() - 60 * 3_600_000);
    await t.mover(v.id, antes);
    const fecha = resolveBusinessDate(undefined, 'America/Mexico_City', antes, 'today').fecha;
    assert.equal(await t.producir(fecha), 8);
    await ok(t.corregir(a.id, 9));
    assert.equal(await t.producir(fecha), 1);
    return 'La API acepta la corrección días después: el pedido de esa fecha pasa de 8 L a 1 L';
  });

  await caso('DEFECTO', 'R12', 'Una visita que cruza la medianoche ya no puede registrar su entrega', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); await ok(t.contar(v.id, 2));
    await t.mover(v.id, new Date(hoy.start.getTime() - 600_000));
    const r = await t.entregar(v.id, 8);
    assert.equal(r.status, 409); assert.equal(await t.inventario(), 0);
    return 'Llegada 23:50, entrega después de las 00:00 → 409: lo entregado nunca se descuenta';
  });

  await caso('DEFECTO', 'R13', 'La base permite modificar levantamientos y pedidos históricos', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); const a = await ok(t.contar(v.id, 2));
    const existencias = await prisma.detalleExistencias.updateMany({ where: { registroExistenciasId: a.id }, data: { cantidad: 7 } });
    const pedido = await prisma.detallePedido.updateMany({ where: { pedidoProduccion: { registroExistenciasId: a.id } }, data: { cantidadSolicitada: 1 } });
    assert.deepEqual([existencias.count, pedido.count], [1, 1]);
    return 'UPDATE directo aceptado en DetalleExistencias y DetallePedido (las entregas sí tienen trigger)';
  });

  await caso('PROTEGIDO', 'P01', 'Una visita admite un solo levantamiento original', async () => {
    const t = await escenario();
    const v = await ok(t.llegar());
    const r = await Promise.all(Array.from({ length: 10 }, () => t.contar(v.id, 2)));
    assert.deepEqual([r.filter((x) => x.status === 201).length, r.filter((x) => x.status === 409).length, await t.vigentes()], [1, 9, 1]);
    return '10 solicitudes a la vez → 1 guardada, 9 conflictos, 1 pedido';
  });

  await caso('PROTEGIDO', 'P02', 'Reenviar la misma entrega de una visita no vuelve a descontar', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); await ok(t.contar(v.id, 2));
    const r = await Promise.all(Array.from({ length: 10 }, () => t.entregar(v.id, 8)));
    assert.ok(r.every((x) => x.status === 201));
    const versiones = await prisma.entregaVisita.count({ where: { visitaClienteId: v.id } });
    assert.deepEqual([await t.inventario(), versiones], [-8, 10]);
    return '10 solicitudes a la vez → −8 L exactos, aunque quedan 10 versiones de la entrega';
  });

  await caso('PROTEGIDO', 'P03', 'Una corrección de existencias deja un solo pedido vigente', async () => {
    const t = await escenario();
    const v = await ok(t.llegar()); const a = await ok(t.contar(v.id, 2)); await ok(t.corregir(a.id, 5));
    assert.deepEqual([await t.vigentes(), await t.producir()], [1, 5]);
    return 'El pedido anterior queda SUSTITUIDO y producción ve solo el nuevo';
  });

  await caso('PROTEGIDO', 'P04', 'Registrar existencias o pedidos no mueve inventario físico', async () => {
    const t = await escenario();
    await ok(t.contar((await ok(t.llegar())).id, 2));
    assert.equal(await t.inventario(), 0);
    return 'Llegada + levantamiento + pedido → 0 movimientos de inventario';
  });
} finally {
  await sesion?.close();
  await app.close();
}
const fallas = resultados.filter((r) => !r).length;
console.log(`\n${resultados.length - fallas} de ${resultados.length} casos coinciden con el comportamiento documentado.`);
if (fallas) process.exitCode = 1;
