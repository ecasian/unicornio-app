// Verificador PostgreSQL de «Qué producir» y de la referencia de YogurtBase (solo lectura sobre datos sembrados).
// Día P: pedidos vigentes de tiendas visitadas el día P − 1 (1 L y ½ L por separado y en litros equivalentes),
// abastecimiento aprobado de sucursales con fecha P (los borradores no cuentan) y pedidos anticipados
// confirmados que se entregan el día P + 1, aparte y por producto. Exige la base local aislada y vacía
// que_producir_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { Prisma, PrismaClient } from '@prisma/client';
import { AbastecimientoSucursalesService } from '../dist/modules/abastecimiento-sucursales/abastecimiento-sucursales.service.js';
import { ProduccionService } from '../dist/modules/produccion/produccion.service.js';
import { loadPropuestaSources } from '../dist/modules/propuesta-abastecimiento/propuesta-abastecimiento.source.js';
import { QueProducirService, TODAS_LAS_SECCIONES, seccionesDe } from '../dist/modules/que-producir/que-producir.service.js';
import { YogurtBaseService } from '../dist/modules/yogurt-base/yogurt-base.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/que_producir_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado que_producir_test');
}

const prisma = new PrismaClient();
const config = { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const queProducir = new QueProducirService(prisma, new ProduccionService(prisma, config), new AbastecimientoSucursalesService(prisma, config), config);
const yogurt = new YogurtBaseService(prisma, config, queProducir);
const P = '2100-03-01';
const ANTERIOR = '2100-02-28';
const SIGUIENTE = '2100-03-02';
const mediodia = (fecha) => new Date(`${fecha}T18:00:00.000Z`);
const dia = (fecha) => new Date(`${fecha}T00:00:00.000Z`);

try {
  assert.equal(await prisma.pedidoProduccion.count(), 0, 'La base debe estar vacía para comparar totales exactos');
  const [nuez, fresa, ciruela] = await Promise.all(['Nuez', 'Fresa', 'Ciruela'].map((nombre) => prisma.sabor.create({ data: { nombre } })));
  const [presLitro, presMedio] = await Promise.all([1, 0.5].map((litros) => prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: litros } })));

  // Tiendas: visita del día anterior con pedido vigente; una sustituida y una del mismo día P no cuentan.
  const repartidor = await prisma.repartidor.create({ data: { nombre: 'Jonathan' } });
  const tienda = await prisma.cliente.create({ data: { nombre: 'Abarrotes Luz', celular: '5512345678', direccion: 'Calle 1', manejaMedioLitro: true } });
  const pedido = async (fecha, detalles, estado = 'VIGENTE') => {
    const visita = await prisma.visitaCliente.create({ data: { clienteId: tienda.id, repartidorId: repartidor.id, llegadaAt: mediodia(fecha) } });
    const registro = await prisma.registroExistencias.create({ data: { clienteId: tienda.id, repartidorId: repartidor.id, visitaClienteId: visita.id } });
    await prisma.pedidoProduccion.create({ data: { clienteId: tienda.id, repartidorId: repartidor.id, registroExistenciasId: registro.id, estado,
      detalles: { create: detalles.map(([sabor, presentacion, cantidad]) => ({ saborId: sabor.id, presentacionId: presentacion.id, cantidadSugerida: cantidad, cantidadSolicitada: cantidad })) } } });
  };
  await pedido(ANTERIOR, [[nuez, presLitro, 4], [fresa, presMedio, 3]]);
  await pedido(ANTERIOR, [[nuez, presLitro, 40]], 'SUSTITUIDO');
  await pedido(P, [[ciruela, presLitro, 50]]);

  // Sucursales: una propuesta aprobada para P; un borrador y una aprobada de otro día no cuentan.
  const propuesta = async (nombre, fecha, estado, decisiones) => {
    const sucursal = await prisma.sucursal.create({ data: { nombre } });
    for (const saborId of Object.keys(decisiones)) await prisma.stockObjetivoSucursal.create({ data: { sucursalId: sucursal.id, saborId: Number(saborId), litros: 20 } });
    const fuente = (await prisma.$transaction((tx) => loadPropuestaSources(tx, [sucursal.id], fecha))).get(sucursal.id);
    await prisma.propuestaAbastecimiento.create({ data: {
      sucursalId: sucursal.id, fecha: dia(fecha), version: 1, estado, confirmadaAt: estado === 'CONFIRMADA' ? new Date() : null,
      detalles: { create: fuente.details.map((item) => ({ ...item, decisionLitros: new Prisma.Decimal(decisiones[item.saborId] ?? '0') })) },
    } });
    return sucursal;
  };
  const colibri = await propuesta('Colibrí', P, 'CONFIRMADA', { [nuez.id]: '12.250', [ciruela.id]: '6' });
  await propuesta('Carranza', P, 'BORRADOR', { [nuez.id]: '99' });
  await propuesta('San Fernando', SIGUIENTE, 'CONFIRMADA', { [nuez.id]: '77' });

  // Pedidos anticipados que se entregan el día P + 1.
  const usuario = await prisma.usuarioInterno.create({ data: { nombre: 'Ana', username: `que-producir-${randomUUID().slice(0, 8)}`, passwordHash: 'x' } });
  const terminal = await prisma.terminalPos.create({ data: { sucursalId: colibri.id, nombre: 'Caja' } });
  const turno = await prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: terminal.id, sucursalId: colibri.id, usuarioId: usuario.id, fondoInicial: 0 } });
  // La migración de pedidos anticipados ya siembra estos productos; si no existen, se crean.
  const producto = async (nombre, requiereSabor, precioBase) => (await prisma.productoPos.findFirst({ where: { nombre } }))
    ?? prisma.productoPos.create({ data: { nombre, categoriaId: CATEGORIA.PEDIDO_ANTICIPADO, requiereSabor, precioBase } });
  const griego = await producto('Griego 1 kg', true, 230);
  const natas = await producto('Natas 1 kg', false, 240);
  const anticipado = (estado, fecha, detalles) => prisma.pedidoAnticipado.create({ data: {
    uuid: randomUUID(), sucursalId: colibri.id, terminalId: terminal.id, turnoCajaId: turno.id, creadoPorId: usuario.id, clienteNombre: 'Cliente',
    clienteCelular: '5512345678', fechaEntrega: dia(fecha), total: 460, anticipo: 230, estado,
    detalles: { create: detalles.map(([producto, sabor, cantidad]) => ({ productoId: producto.id, saborId: sabor?.id ?? null, nombreProducto: producto.nombre, nombreSabor: sabor?.nombre ?? null, cantidad, precioUnitario: producto.precioBase })) },
  } });
  await anticipado('CONFIRMADO', SIGUIENTE, [[griego, fresa, 2], [natas, null, 1]]);
  await anticipado('CONFIRMADO', SIGUIENTE, [[griego, fresa, 1]]);
  await anticipado('PENDIENTE', SIGUIENTE, [[natas, null, 5]]);
  await anticipado('CONFIRMADO', P, [[griego, nuez, 9]]);

  const r = await queProducir.calcular(P, TODAS_LAS_SECCIONES);
  assert.equal(r.fecha, P); assert.equal(r.fechaVisitasTiendas, ANTERIOR); assert.equal(r.fechaEntregaAnticipados, SIGUIENTE);
  assert.deepEqual(r.totalPorSabor, [
    { saborId: ciruela.id, sabor: 'Ciruela', tiendasLitro: 0, tiendasMedioLitro: 0, tiendasLitros: '0', sucursalesLitros: '6', totalLitros: '6' },
    { saborId: fresa.id, sabor: 'Fresa', tiendasLitro: 0, tiendasMedioLitro: 3, tiendasLitros: '1.5', sucursalesLitros: '0', totalLitros: '1.5' },
    { saborId: nuez.id, sabor: 'Nuez', tiendasLitro: 4, tiendasMedioLitro: 0, tiendasLitros: '4', sucursalesLitros: '12.25', totalLitros: '16.25' },
  ]);
  assert.equal(r.totalLitros, '23.75');
  assert.deepEqual(r.tiendas, { tiendas: 1, litros: '5.5' });
  assert.deepEqual(r.sucursales, { litros: '18.25', aprobadas: 1, pendientes: 1, requiereRevision: 0, sinPropuesta: 1 });
  assert.deepEqual(r.anticipados, { pedidos: 2, porConfirmar: 1, productos: [{ producto: 'Griego 1 kg', sabor: 'Fresa', cantidad: 3 }, { producto: 'Natas 1 kg', sabor: null, cantidad: 1 }] });
  assert.deepEqual(r.omitidos, []);

  const soloTiendas = await queProducir.calcular(P, seccionesDe(['produccion:read']));
  assert.deepEqual([soloTiendas.totalLitros, soloTiendas.sucursales, soloTiendas.anticipados, soloTiendas.omitidos], ['5.5', null, null, ['sucursales', 'anticipados']]);

  // YogurtBase toma como referencia el total por sabor del mismo día (tiendas + sucursales), sin anticipados.
  const base = await yogurt.list(P);
  assert.equal('necesidadesSucursalReferencia' in base, false, 'La referencia de necesidades manuales se retiró');
  assert.deepEqual(base.referenciaQueProducir, { totalLitros: '23.75', totalPorSabor: [
    { saborId: ciruela.id, sabor: 'Ciruela', totalLitros: '6' }, { saborId: fresa.id, sabor: 'Fresa', totalLitros: '1.5' }, { saborId: nuez.id, sabor: 'Nuez', totalLitros: '16.25' },
  ] });
  console.log('Qué producir y la referencia de YogurtBase verificados en PostgreSQL.');
} finally {
  await prisma.$disconnect();
}
