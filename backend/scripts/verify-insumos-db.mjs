// Verificador PostgreSQL de insumos, fase A: catálogo en piezas, inventario de insumos de producción (conteo
// inicial, entradas por Compras y conteos con presencia física en producción salvo ADMIN_GENERAL), aviso de
// mínimo en los pendientes, historial inmutable, mínimo y máximo de insumos por sucursal y mínimo de yogurt.
// Exige la base local aislada y vacía insumos_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { ComprasService } from '../dist/modules/compras/compras.service.js';
import { InicioService } from '../dist/modules/inicio/inicio.service.js';
import { InsumosService } from '../dist/modules/insumos/insumos.service.js';
import { StockObjetivoSucursalesService } from '../dist/modules/stock-objetivo-sucursales/stock-objetivo-sucursales.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/insumos_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado insumos_test');
}

const prisma = new PrismaClient();
const config = { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const insumos = new InsumosService(prisma);
const inicio = new InicioService(prisma, config);
const compras = new ComprasService(prisma, config);
const hoy = compras.hoy();
const compraDe = (insumoId, piezas, nota) => ({ fecha: hoy, proveedor: 'Envases del Centro', nota, insumoId, cantidad: piezas, unidad: 'PIEZA', precioUnitario: 2.5 });
const objetivosYogurt = new StockObjetivoSucursalesService(prisma, config);
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);

try {
  assert.equal(await prisma.insumo.count(), 0, 'La base debe estar vacía de insumos');
  const s = randomUUID().slice(0, 8);
  const admin = await prisma.usuarioInterno.create({ data: { nombre: 'Dueña', username: `insumos-admin-${s}`, passwordHash: 'x' } });
  const actor = { id: admin.id, username: admin.username, nombre: admin.nombre, repartidorId: null, roles: ['ADMIN_GENERAL'], permissions: ['insumos:read', 'insumos:manage'] };
  // La presencia se comprueba con alguien que no es administrador general (la regla es la misma del yogurt).
  const operador = { ...actor, roles: ['OPERADOR_PRODUCCION'] };
  // Producción en el Zócalo, radio 30 m. Dentro: a ~10 m. Fuera: a ~1 km.
  await prisma.ubicacionProduccion.upsert({ where: { id: 1 }, create: { id: 1, latitud: '19.432600', longitud: '-99.133200', radioMetros: 30 }, update: { latitud: '19.432600', longitud: '-99.133200', radioMetros: 30 } });
  const dentro = { latitud: 19.43269, longitud: -99.1332, precision: 8 };
  const fuera = { latitud: 19.4416, longitud: -99.1332, precision: 8 };

  // Catálogo.
  const envase = await insumos.crear({ nombre: ' Envase de litro ', piezasPorPaquete: 30, minimoProduccion: 100 });
  const vaso = await insumos.crear({ nombre: 'Vaso grande', piezasPorPaquete: 50, minimoProduccion: 50 });
  const servilleta = await insumos.crear({ nombre: 'Servilletas' });
  const viejo = await insumos.crear({ nombre: 'Tapa vieja' });
  assert.deepEqual([envase.nombre, envase.piezasPorPaquete, envase.minimoProduccion, servilleta.piezasPorPaquete], ['Envase de litro', 30, 100, null]);
  await rechaza(insumos.crear({ nombre: 'Vaso grande' }), /Ya existe un insumo/, 'Nombre repetido');
  await rechaza(prisma.insumo.create({ data: { nombre: 'Malo', piezasPorPaquete: 0 } }), /Insumo_piezas_check/, 'Paquete de 0 piezas');
  await insumos.actualizar(viejo.id, { activo: false });
  assert.deepEqual((await insumos.listar()).map((i) => i.nombre), ['Envase de litro', 'Servilletas', 'Vaso grande', 'Tapa vieja'], 'Activos primero');

  // Entradas y conteos exigen estar en producción salvo al administrador general; las entradas, el conteo inicial.
  await rechaza(insumos.registrarConteo({ detalles: [{ insumoId: envase.id, piezas: 1 }] }, operador), /Necesitamos tu ubicación/, 'Sin ubicación');
  await rechaza(insumos.registrarConteo({ detalles: [{ insumoId: envase.id, piezas: 1 }], ubicacion: fuera }, operador), /Estás a \d+ m de producción/, 'Fuera del radio');
  await rechaza(compras.registrar(compraDe(envase.id, 30), actor), /Primero registra el conteo inicial/, 'Compra antes del conteo inicial');
  assert.deepEqual((await inicio.pendientes(actor)).pendientes, [], 'Sin conteo inicial no hay avisos de mínimo');

  // El administrador general registra sin ubicación.
  const inicial = await insumos.registrarConteo({ detalles: [{ insumoId: envase.id, piezas: 90 }, { insumoId: vaso.id, piezas: 200 }, { insumoId: servilleta.id, piezas: 0 }] }, actor);
  assert.deepEqual(inicial.detalles.map((d) => [d.piezasSistema, d.piezasContadas, d.diferencia]), [[0, 90, 90], [0, 200, 200], [0, 0, 0]]);
  await rechaza(insumos.registrarConteo({ detalles: [{ insumoId: viejo.id, piezas: 3 }], ubicacion: dentro }, actor), /deben existir y estar activos/, 'Insumo inactivo');

  // Aviso: envases 90 < 100.
  let inv = await insumos.inventario();
  assert.deepEqual(inv.saldos.map((x) => [x.insumo, x.piezas, x.bajoMinimo]), [['Envase de litro', 90, true], ['Servilletas', 0, false], ['Vaso grande', 200, false]]);
  assert.deepEqual((await inicio.pendientes(actor)).pendientes, [{ tipo: 'INSUMOS_BAJO_MINIMO', cantidad: 1 }]);
  const sinPermiso = { ...actor, permissions: ['auth:session'] };
  assert.deepEqual((await inicio.pendientes(sinPermiso)).pendientes, [], 'Solo lo ve quien administra insumos');

  // Compra de 2 paquetes de 30 (entra por Compras): 150 piezas, ya no está bajo el mínimo.
  const entrada = await compras.registrar(compraDe(envase.id, 60, ' Factura 123 '), actor);
  assert.deepEqual([entrada.cantidad, entrada.nota, entrada.total], ['60', 'Factura 123', '150.00']);
  await rechaza(compras.registrar(compraDe(viejo.id, 1), actor), /inactivo/, 'Compra de insumo inactivo');
  assert.deepEqual((await inicio.pendientes(actor)).pendientes, []);

  // Conteo posterior: registra la diferencia; lo no contado no cambia.
  const segundo = await insumos.registrarConteo({ detalles: [{ insumoId: vaso.id, piezas: 180 }], ubicacion: dentro }, operador);
  assert.deepEqual(segundo.detalles[0], { insumoId: vaso.id, piezasSistema: 200, piezasContadas: 180, diferencia: -20 });
  inv = await insumos.inventario();
  assert.deepEqual(inv.saldos.map((x) => [x.insumo, x.piezas]), [['Envase de litro', 150], ['Servilletas', 0], ['Vaso grande', 180]]);
  assert.deepEqual(inv.movimientos.slice(0, 2).map((m) => [m.tipo, m.insumo, m.piezas, m.nota]), [['CONTEO', 'Vaso grande', -20, null], ['COMPRA', 'Envase de litro', 60, 'Compra a Envases del Centro']]);
  const conPresencia = await prisma.movimientoInsumoProduccion.findFirstOrThrow({ where: { tipo: 'CONTEO' }, orderBy: { id: 'desc' } });
  assert.ok(conPresencia.distanciaM !== null && conPresencia.distanciaM <= 30, 'Se guarda la distancia, no las coordenadas');
  assert.equal((await prisma.movimientoInsumoProduccion.findFirstOrThrow({ where: { tipo: 'CONTEO' }, orderBy: { id: 'asc' } })).distanciaM, null, 'El administrador general no registra distancia');

  // Historial inmutable.
  await rechaza(prisma.movimientoInsumoProduccion.update({ where: { id: conPresencia.id }, data: { piezas: 999 } }), /no se modifica/, 'Modificar movimiento');
  await rechaza(prisma.movimientoInsumoProduccion.delete({ where: { id: conPresencia.id } }), /no se modifica/, 'Borrar movimiento');
  await rechaza(prisma.movimientoInsumoProduccion.create({ data: { insumoId: envase.id, tipo: 'ENTRADA', piezas: -5, actorUsuarioId: admin.id } }), /MovimientoInsumoProduccion_piezas_check/, 'Entrada negativa');

  // Mínimo y máximo de insumos por sucursal.
  const colibri = await prisma.sucursal.create({ data: { nombre: `Colibrí ${s}` } });
  const cerrada = await prisma.sucursal.create({ data: { nombre: `Cerrada ${s}`, activo: false } });
  await prisma.stockObjetivoInsumoSucursal.create({ data: { sucursalId: colibri.id, insumoId: viejo.id, minimo: 5, maximo: 10 } });
  const objetivos = await insumos.reemplazarObjetivos(colibri.id, { objetivos: [{ insumoId: envase.id, minimo: 10, maximo: 40 }, { insumoId: vaso.id, minimo: 0, maximo: 100 }, { insumoId: viejo.id, minimo: 5, maximo: 10 }] });
  assert.deepEqual(objetivos.objetivos.map((o) => [o.insumo, o.minimo, o.maximo]), [['Envase de litro', 10, 40], ['Tapa vieja', 5, 10], ['Vaso grande', 0, 100]]);
  await rechaza(insumos.reemplazarObjetivos(colibri.id, { objetivos: [{ insumoId: envase.id, minimo: 50, maximo: 40 }] }), /mínimo no puede ser mayor/, 'Mínimo mayor que máximo');
  await rechaza(insumos.reemplazarObjetivos(colibri.id, { objetivos: [{ insumoId: viejo.id, minimo: 1, maximo: 10 }] }), /inactivos no se cambian/, 'Cambiar insumo inactivo');
  await rechaza(insumos.reemplazarObjetivos(cerrada.id, { objetivos: [] }), /sucursal inactiva/, 'Sucursal inactiva');
  // Quitar el vaso: deja de tener objetivo; el inactivo se conserva aunque no venga.
  const sinVaso = await insumos.reemplazarObjetivos(colibri.id, { objetivos: [{ insumoId: envase.id, minimo: 10, maximo: 40 }] });
  assert.deepEqual(sinVaso.objetivos.map((o) => o.insumo), ['Envase de litro', 'Tapa vieja']);
  await rechaza(prisma.stockObjetivoInsumoSucursal.update({ where: { sucursalId_insumoId: { sucursalId: colibri.id, insumoId: envase.id } }, data: { minimo: 41 } }), /StockObjetivoInsumoSucursal_rango_check/, 'Rango en la base');

  // Mínimo de yogurt en el stock objetivo de la sucursal.
  const nuez = await prisma.sabor.create({ data: { nombre: `Nuez ${s}` } });
  const fresa = await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } });
  const yogurt = await objetivosYogurt.replace(colibri.id, { objetivos: [{ saborId: nuez.id, litros: '20', minimoLitros: '4' }, { saborId: fresa.id, litros: '10' }] });
  assert.deepEqual(yogurt.objetivos.map((o) => [o.litros, o.minimoLitros]), [['20', '4'], ['10', null]]);
  await rechaza(objetivosYogurt.replace(colibri.id, { objetivos: [{ saborId: nuez.id, litros: '3', minimoLitros: '4' }] }), /mínimo no puede ser mayor/, 'Mínimo de yogurt mayor que el máximo');
  await rechaza(prisma.stockObjetivoSucursal.update({ where: { sucursalId_saborId: { sucursalId: colibri.id, saborId: nuez.id } }, data: { minimoLitros: '25' } }), /StockObjetivoSucursal_minimo_check/, 'Mínimo de yogurt en la base');
  // Un sabor desactivado conserva su mínimo y no se puede cambiar.
  await prisma.sabor.update({ where: { id: nuez.id }, data: { activo: false } });
  await rechaza(objetivosYogurt.replace(colibri.id, { objetivos: [{ saborId: nuez.id, litros: '20', minimoLitros: '5' }, { saborId: fresa.id, litros: '10' }] }), /sabor inactivo/, 'Cambiar mínimo de sabor inactivo');
  const conservado = await objetivosYogurt.replace(colibri.id, { objetivos: [{ saborId: nuez.id, litros: '20', minimoLitros: '4.000' }, { saborId: fresa.id, litros: '10', minimoLitros: '2' }] });
  assert.deepEqual(conservado.objetivos.map((o) => [o.litros, o.minimoLitros]), [['20', '4'], ['10', '2']]);

  console.log('Insumos fase A verificados en PostgreSQL: catálogo, conteo inicial, entradas por Compras, conteos con presencia (el administrador general opera desde cualquier lugar), aviso de mínimo, historial inmutable, objetivos de insumos y mínimo de yogurt.');
} finally {
  await prisma.$disconnect();
}
