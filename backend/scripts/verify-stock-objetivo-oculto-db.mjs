// Verificador PostgreSQL del stock objetivo de tiendas externas que el administrador no ve ni edita: guardar conserva
// los objetivos de sabores inactivos y los de 1/2 litro de una tienda que no lo maneja, los deja fuera del surtido
// operativo, las existencias y los pedidos, y vuelven a operar sin recapturarlos. Lo operable que se desmarca sí se
// elimina. Exige la base local aislada y vacía stock_objetivo_oculto_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { ExistenciasService } from '../dist/modules/existencias/existencias.service.js';
import { StockObjetivoService } from '../dist/modules/stock-objetivo/stock-objetivo.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/stock_objetivo_oculto_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado stock_objetivo_oculto_test');
}

const prisma = new PrismaClient();
const stock = new StockObjetivoService(prisma);
const existencias = new ExistenciasService(prisma, stock, { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) });
const fallas = [];
// Corre todos los casos aunque uno falle, para informar cada comportamiento por separado.
async function caso(nombre, prueba) {
  try { await prueba(); console.log(`✓ ${nombre}`); }
  catch (error) { fallas.push(nombre); console.log(`✗ ${nombre}\n  ${String(error.message).split('\n').join('\n  ')}`); }
}

try {
  assert.equal(await prisma.stockObjetivo.count(), 0, 'La base debe estar vacía de objetivos');
  const s = randomUUID().slice(0, 6);
  const litro = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 1 } });
  const medio = await prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: 0.5 } });
  // En orden de id: Fresa, Nuez, Ciruela.
  const fresa = await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } });
  const nuez = await prisma.sabor.create({ data: { nombre: `Nuez ${s}` } });
  const ciruela = await prisma.sabor.create({ data: { nombre: `Ciruela ${s}` } });
  const repartidor = await prisma.repartidor.create({ data: { nombre: `Repartidor ${s}` } });
  const fila = (sabor, presentacion, cantidad) => ({ saborId: sabor.id, presentacionId: presentacion.id, cantidad });
  const INICIAL = [fila(fresa, litro, 10), fila(fresa, medio, 4), fila(nuez, litro, 6), fila(nuez, medio, 0), fila(ciruela, litro, 3)];
  // Cada caso usa su propia tienda y arranca con Ciruela inactiva.
  const tienda = async (combinaciones = INICIAL) => {
    await prisma.sabor.updateMany({ data: { activo: true } });
    const cliente = await prisma.cliente.create({ data: { nombre: `Tienda ${randomUUID().slice(0, 6)}`, direccion: 'Calle 1', manejaMedioLitro: true } });
    await stock.replace(cliente.id, { combinaciones });
    await prisma.sabor.update({ where: { id: ciruela.id }, data: { activo: false } });
    return cliente.id;
  };
  const nombres = new Map([[fresa.id, 'fresa'], [nuez.id, 'nuez'], [ciruela.id, 'ciruela']]);
  const legible = (filas) => filas.map((f) => `${nombres.get(f.saborId)} ${f.presentacionId === litro.id ? '1L' : '½L'} = ${f.cantidad}`);
  const guardado = async (clienteId) => legible(await prisma.stockObjetivo.findMany({ where: { clienteId }, orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }] }));
  const operativo = async (clienteId) => legible(await stock.getOperativo(clienteId));
  const maneja = (clienteId, manejaMedioLitro) => prisma.cliente.update({ where: { id: clienteId }, data: { manejaMedioLitro } });

  await caso('Editar sabores activos conserva el objetivo del sabor inactivo, que se recupera al reactivarlo', async () => {
    const id = await tienda();
    const antes = await prisma.stockObjetivo.findFirstOrThrow({ where: { clienteId: id, saborId: ciruela.id } });
    const respuesta = await stock.replace(id, { combinaciones: [fila(fresa, litro, 12), fila(fresa, medio, 4), fila(nuez, litro, 6), fila(nuez, medio, 0)] });
    const esperado = ['fresa 1L = 12', 'fresa ½L = 4', 'nuez 1L = 6', 'nuez ½L = 0', 'ciruela 1L = 3'];
    assert.deepEqual(await guardado(id), esperado);
    assert.deepEqual(legible(respuesta), esperado, 'La respuesta coincide con lo guardado');
    assert.deepEqual(await prisma.stockObjetivo.findFirstOrThrow({ where: { clienteId: id, saborId: ciruela.id } }), antes, 'La fila oculta no se toca');
    assert.deepEqual(await operativo(id), esperado.slice(0, 4), 'Inactivo: fuera del surtido operativo');
    await prisma.sabor.update({ where: { id: ciruela.id }, data: { activo: true } });
    assert.deepEqual(await operativo(id), esperado, 'Reactivado: vuelve sin recapturarlo');
  });

  await caso('Desmarcar una combinación operable la elimina y la incluida en cero permanece', async () => {
    const id = await tienda();
    await stock.replace(id, { combinaciones: [fila(fresa, litro, 10), fila(nuez, medio, 0)] });
    assert.deepEqual(await guardado(id), ['fresa 1L = 10', 'nuez ½L = 0', 'ciruela 1L = 3']);
    assert.deepEqual(await operativo(id), ['fresa 1L = 10', 'nuez ½L = 0'], 'El cero sigue en el surtido');
  });

  await caso('Una selección vacía elimina lo operable y conserva lo inhabilitado', async () => {
    const id = await tienda();
    await maneja(id, false);
    await stock.replace(id, { combinaciones: [] });
    assert.deepEqual(await guardado(id), ['fresa ½L = 4', 'nuez ½L = 0', 'ciruela 1L = 3']);
    assert.deepEqual(await operativo(id), []);
  });

  await caso('1/2 litro: se conserva mientras la tienda no lo maneja y se elimina si se desmarca al manejarlo', async () => {
    const id = await tienda();
    await maneja(id, false);
    await stock.replace(id, { combinaciones: [fila(fresa, litro, 11), fila(nuez, litro, 6)] });
    assert.deepEqual(await operativo(id), ['fresa 1L = 11', 'nuez 1L = 6']);
    await assert.rejects(stock.replace(id, { combinaciones: [fila(fresa, medio, 1)] }), /no maneja 1\/2 litro/, 'Sigue sin poder editarse');
    await maneja(id, true);
    assert.deepEqual(await operativo(id), ['fresa 1L = 11', 'fresa ½L = 4', 'nuez 1L = 6', 'nuez ½L = 0']);
    await stock.replace(id, { combinaciones: [fila(fresa, litro, 11), fila(nuez, litro, 6)] });
    assert.deepEqual(await guardado(id), ['fresa 1L = 11', 'nuez 1L = 6', 'ciruela 1L = 3']);
  });

  await caso('Guardar una tienda no cambia los objetivos de otra', async () => {
    const [una, otra] = [await tienda(), await tienda()];
    const antes = await prisma.stockObjetivo.findMany({ where: { clienteId: otra } });
    await prisma.sabor.update({ where: { id: ciruela.id }, data: { activo: false } });
    await stock.replace(una, { combinaciones: [] });
    assert.deepEqual(await guardado(una), ['ciruela 1L = 3']);
    assert.deepEqual(await prisma.stockObjetivo.findMany({ where: { clienteId: otra } }), antes);
  });

  await caso('Lo inhabilitado no aparece en existencias, reposición ni pedidos, y al reactivarlo sí', async () => {
    const id = await tienda();
    await maneja(id, false);
    await stock.replace(id, { combinaciones: [fila(fresa, litro, 10), fila(nuez, litro, 6)] });
    const levantar = async (filas) => {
      const visita = await prisma.visitaCliente.create({ data: { clienteId: id, repartidorId: repartidor.id } });
      const registro = await existencias.create(id, { visitaClienteId: visita.id, repartidorId: repartidor.id, existencias: filas });
      const pedido = await prisma.pedidoProduccion.findFirstOrThrow({ where: { registroExistenciasId: registro.id }, include: { detalles: { orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }] } } });
      const contado = await prisma.detalleExistencias.findMany({ where: { registroExistenciasId: registro.id }, orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }] });
      return { contado: legible(contado), pedido: legible(pedido.detalles.map((d) => ({ ...d, cantidad: d.cantidadSolicitada }))) };
    };
    const operable = [fila(fresa, litro, 2), fila(nuez, litro, 6)];
    await assert.rejects(levantar([...operable, fila(ciruela, litro, 0)]), /surtido operativo cambió/, 'No admite contar el sabor inactivo');
    assert.deepEqual(await levantar(operable), { contado: ['fresa 1L = 2', 'nuez 1L = 6'], pedido: ['fresa 1L = 8'] });
    await prisma.sabor.update({ where: { id: ciruela.id }, data: { activo: true } });
    assert.deepEqual(await levantar([...operable, fila(ciruela, litro, 1)]), { contado: ['fresa 1L = 2', 'nuez 1L = 6', 'ciruela 1L = 1'], pedido: ['fresa 1L = 8', 'ciruela 1L = 2'] });
  });

  await caso('Un fallo de escritura revierte todo: ni borrados ni cambios parciales', async () => {
    const id = await tienda();
    const antes = await prisma.stockObjetivo.findMany({ where: { clienteId: id } });
    // Se omite la validación HTTP para que el CHECK de la base falle después de borrar y de escribir la primera fila.
    await assert.rejects(stock.replace(id, { combinaciones: [fila(fresa, litro, 99), fila(nuez, litro, -1)] }));
    assert.deepEqual(await prisma.stockObjetivo.findMany({ where: { clienteId: id } }), antes);
  });

  await caso('Dos guardados simultáneos dejan un solo surtido completo más lo inhabilitado', async () => {
    const id = await tienda();
    await Promise.all([stock.replace(id, { combinaciones: [fila(fresa, litro, 1)] }), new StockObjetivoService(prisma).replace(id, { combinaciones: [fila(nuez, litro, 2)] })]);
    const final = await guardado(id);
    assert.ok([['fresa 1L = 1', 'ciruela 1L = 3'], ['nuez 1L = 2', 'ciruela 1L = 3']].some((posible) => JSON.stringify(posible) === JSON.stringify(final)), `Resultado inesperado: ${final.join(', ')}`);
  });

  if (fallas.length) {
    console.log(`\n${fallas.length} caso(s) fallaron.`);
    process.exitCode = 1;
  } else {
    console.log('Objetivos ocultos de tiendas externas verificados en PostgreSQL real.');
  }
} finally {
  await prisma.$disconnect();
}
