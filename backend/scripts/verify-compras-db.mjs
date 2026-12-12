// Verificador PostgreSQL de compras: catálogo de materias primas, registro de compras con descuento por
// porcentaje o monto, compras de insumos que suman al inventario de producción, cancelación con motivo (sin
// borrar ni modificar), reglas de la base, permisos y reporte con descarga en Excel y PDF.
// Exige la base local aislada y vacía compras_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/db/prisma.service.js';
import { createVerifierSession } from './verifier-session.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/compras_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado compras_test');
}

const app = await NestFactory.create(AppModule, { logger: ['error'] });
const prisma = app.get(PrismaService);
const { fetch } = globalThis;
let verifier;

try {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  assert.equal(await prisma.compra.count(), 0, 'La base debe estar vacía de compras');
  assert.equal(await prisma.insumo.count(), 0, 'La base debe estar vacía de insumos');
  verifier = await createVerifierSession(prisma, 'compras');
  const json = (metodo, ruta, cuerpo) => verifier.fetch(`${api}${ruta}`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  const ok = async (respuesta, estado = 200) => {
    const cuerpo = await respuesta.json();
    assert.equal(respuesta.status, estado, JSON.stringify(cuerpo));
    return cuerpo;
  };

  // Catálogo de materias primas: nombre único, se desactiva (no se borra).
  const leche = await ok(await json('POST', '/materias-primas', { nombre: ' Leche ', unidad: 'LITRO' }), 201);
  const azucar = await ok(await json('POST', '/materias-primas', { nombre: 'Azúcar', unidad: 'KILO' }), 201);
  const fresa = await ok(await json('POST', '/materias-primas', { nombre: 'Fresa', unidad: 'KILO' }), 201);
  assert.equal(leche.nombre, 'Leche');
  assert.equal((await json('POST', '/materias-primas', { nombre: 'Leche', unidad: 'LITRO' })).status, 409, 'Nombre repetido');
  assert.equal((await json('POST', '/materias-primas', { nombre: 'Caja', unidad: 'CAJA' })).status, 400, 'Unidad fuera de la lista');
  await ok(await json('PATCH', `/materias-primas/${fresa.id}`, { activo: false }));
  assert.equal((await json('DELETE', `/materias-primas/${fresa.id}`)).status >= 400, true, 'No se borran');

  const opciones = await ok(await json('GET', '/compras/opciones'));
  const hoy = opciones.hoy;
  const dia = (offset) => new Date(Date.parse(`${hoy}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual(opciones.productos.map((p) => [p.clave, p.unidad, p.activo]), [[`materia-${azucar.id}`, 'KILO', true], [`materia-${fresa.id}`, 'KILO', false], [`materia-${leche.id}`, 'LITRO', true]]);

  // Compras de materia prima: precio por unidad, descuento por porcentaje o por monto.
  const base = { fecha: hoy, proveedor: ' Lala ', materiaPrimaId: leche.id, cantidad: 40, unidad: 'LITRO', precioUnitario: 21.5 };
  const c1 = await ok(await json('POST', '/compras', { ...base, nota: ' Factura A-1 ' }), 201);
  assert.deepEqual([c1.proveedor, c1.producto, c1.subtotal, c1.descuento, c1.total, c1.nota], ['Lala', 'Leche', '860.00', '0.00', '860.00', 'Factura A-1']);
  const c2 = await ok(await json('POST', '/compras', { fecha: dia(-1), proveedor: 'Central de Abastos', materiaPrimaId: azucar.id, cantidad: 50, unidad: 'KILO', precioUnitario: 25, descuentoTipo: 'PORCENTAJE', descuentoValor: 10 }), 201);
  assert.deepEqual([c2.subtotal, c2.descuento, c2.total, c2.descuentoValor], ['1250.00', '125.00', '1125.00', '10']);
  const c3 = await ok(await json('POST', '/compras', { fecha: dia(-1), proveedor: 'central de abastos', materiaPrimaId: azucar.id, cantidad: 500, unidad: 'GRAMO', precioUnitario: 0.03, descuentoTipo: 'MONTO', descuentoValor: 1.5 }), 201);
  assert.deepEqual([c3.subtotal, c3.descuento, c3.total], ['15.00', '1.50', '13.50']);

  // Validaciones.
  const rechazo = async (cuerpo, estado, patron, etiqueta) => {
    const r = await json('POST', '/compras', cuerpo);
    const texto = JSON.stringify(await r.json());
    assert.equal(r.status, estado, `${etiqueta}: ${texto}`);
    if (patron) assert.match(texto, patron, etiqueta);
  };
  await rechazo({ ...base, fecha: dia(1) }, 400, /futura/, 'Fecha futura');
  await rechazo({ ...base, fecha: dia(-400) }, 400, /más de un año/, 'Fecha de hace más de un año');
  await rechazo({ ...base, fecha: '2026-02-30' }, 400, /no existe/, 'Fecha inexistente');
  await rechazo({ ...base, proveedor: '   ' }, 400, null, 'Proveedor vacío');
  await rechazo({ ...base, materiaPrimaId: undefined }, 400, /Elige un producto/, 'Sin producto');
  await rechazo({ ...base, materiaPrimaId: fresa.id }, 400, /inactiva/, 'Materia prima inactiva');
  await rechazo({ ...base, descuentoTipo: 'MONTO', descuentoValor: 900 }, 400, /mayor al importe/, 'Descuento mayor al importe');
  await rechazo({ ...base, descuentoTipo: 'PORCENTAJE' }, 400, /tipo y el valor/, 'Descuento incompleto');
  await rechazo({ ...base, total: 1 }, 400, null, 'Campos de más');
  await rechazo({ ...base, unidad: 'KILO' }, 400, /se lleva en litros/, 'Leche en kilos');

  // Inventario de materias primas: arranca en cero, cada compra suma en la unidad de la materia prima (gramos a kilos).
  const inventario = async () => Object.fromEntries((await ok(await json('GET', '/materias-primas/inventario'))).saldos.map((s) => [s.materiaPrima, s.cantidad]));
  assert.deepEqual(await inventario(), { Azúcar: 50.5, Leche: 40 }, 'Las compras suman (500 g = 0.5 kg); Fresa inactiva sin saldo no aparece');
  assert.equal((await json('PATCH', `/materias-primas/${azucar.id}`, { unidad: 'GRAMO' })).status, 409, 'Unidad fija con inventario');
  const conteo = await ok(await json('POST', '/materias-primas/conteos', { detalles: [{ materiaPrimaId: azucar.id, cantidad: 48.25 }, { materiaPrimaId: leche.id, cantidad: 40 }], nota: 'Conteo semanal' }), 201);
  assert.deepEqual(conteo.detalles.map((d) => [d.contado, d.sistema, d.diferencia]), [[48.25, 50.5, -2.25], [40, 40, 0]]);
  assert.deepEqual(await inventario(), { Azúcar: 48.25, Leche: 40 }, 'El conteo ajusta la diferencia');
  assert.equal((await json('POST', '/materias-primas/conteos', { detalles: [] })).status, 400, 'Conteo vacío');

  // Receta fija de saborizado por sabor.
  const sabor = await prisma.sabor.create({ data: { nombre: `Fresa ${randomUUID().slice(0, 6)}` } });
  await ok(await json('PUT', `/materias-primas/recetas/${sabor.id}`, { renglones: [{ materiaPrimaId: azucar.id, cantidadPorLitro: 0.12 }] }));
  assert.equal((await json('PUT', `/materias-primas/recetas/${sabor.id}`, { renglones: [{ materiaPrimaId: fresa.id, cantidadPorLitro: 0.3 }] })).status, 400, 'Materia prima inactiva en la receta');
  const recetas = await ok(await json('GET', '/materias-primas/recetas'));
  assert.deepEqual(recetas.sabores.find((r) => r.saborId === sabor.id).renglones.map((r) => [r.materiaPrima, r.cantidadPorLitro]), [['Azúcar', 0.12]]);
  await assert.rejects(prisma.movimientoMateriaPrima.updateMany({ where: { materiaPrimaId: azucar.id }, data: { cantidad: 1 } }), /no se modifica/, 'Libro append-only');

  // Insumos: solo en piezas, exigen el conteo inicial y suman al inventario de producción.
  const envase = await prisma.insumo.create({ data: { nombre: `Envase ${randomUUID().slice(0, 6)}` } });
  const insumoBase = { fecha: hoy, proveedor: 'Envases del Centro', insumoId: envase.id, cantidad: 300, unidad: 'PIEZA', precioUnitario: 1.8 };
  await rechazo(insumoBase, 409, /conteo inicial/, 'Compra de insumo antes del conteo inicial');
  await ok(await json('POST', '/inventario-insumos/conteos', { detalles: [{ insumoId: envase.id, piezas: 100 }] }), 201);
  await rechazo({ ...insumoBase, unidad: 'KILO' }, 400, /piezas enteras/, 'Insumo en kilos');
  await rechazo({ ...insumoBase, cantidad: 2.5 }, 400, /piezas enteras/, 'Piezas con decimales');
  await rechazo({ ...insumoBase, materiaPrimaId: leche.id }, 400, /Elige un producto/, 'Dos productos');
  const c4 = await ok(await json('POST', '/compras', insumoBase), 201);
  assert.deepEqual([c4.tipo, c4.total], ['INSUMO', '540.00']);
  const saldo = async () => (await ok(await json('GET', '/inventario-insumos'))).saldos.find((s) => s.insumoId === envase.id).piezas;
  assert.equal(await saldo(), 400, 'La compra suma al inventario de insumos');
  assert.ok([403, 404].includes((await json('POST', '/inventario-insumos/entradas', { insumoId: envase.id, piezas: 5 })).status), 'La entrada del proveedor se retiró');

  // Cancelación: con motivo, una sola vez; la del insumo regresa las piezas si siguen en producción.
  assert.equal((await json('POST', `/compras/${c1.id}/cancelacion`, { motivo: 'x' })).status, 400, 'Motivo muy corto');
  const cancelada = await ok(await json('POST', `/compras/${c1.id}/cancelacion`, { motivo: ' Se capturó dos veces ' }), 201);
  assert.equal(cancelada.cancelacion.motivo, 'Se capturó dos veces');
  assert.equal((await inventario()).Leche, 0, 'Cancelar la compra de una materia prima resta lo que sumó');
  assert.equal((await json('POST', `/compras/${c1.id}/cancelacion`, { motivo: 'Otra vez' })).status, 409, 'Ya cancelada');
  assert.equal((await json('POST', '/compras/999999/cancelacion', { motivo: 'No existe' })).status, 404);
  await ok(await json('POST', '/inventario-insumos/conteos', { detalles: [{ insumoId: envase.id, piezas: 250 }] }), 201);
  assert.match(JSON.stringify(await (await json('POST', `/compras/${c4.id}/cancelacion`, { motivo: 'Proveedor equivocado' })).json()), /inventario negativo/, 'No deja el inventario negativo');
  await ok(await json('POST', '/inventario-insumos/conteos', { detalles: [{ insumoId: envase.id, piezas: 320 }] }), 201);
  await ok(await json('POST', `/compras/${c4.id}/cancelacion`, { motivo: 'Proveedor equivocado' }), 201);
  assert.equal(await saldo(), 20, 'La cancelación regresa las piezas');
  const movimientos = await prisma.movimientoInsumoProduccion.findMany({ where: { compraId: c4.id }, orderBy: { id: 'asc' }, select: { tipo: true, piezas: true } });
  assert.deepEqual(movimientos, [{ tipo: 'COMPRA', piezas: 300 }, { tipo: 'CANCELACION_COMPRA', piezas: -300 }]);

  // Reglas de la base: append-only y montos coherentes.
  await assert.rejects(prisma.compra.update({ where: { id: c2.id }, data: { proveedor: 'Otro' } }), /no se modifica/, 'Modificar compra');
  await assert.rejects(prisma.compra.delete({ where: { id: c2.id } }), /no se modifica/, 'Borrar compra');
  await assert.rejects(prisma.cancelacionCompra.deleteMany({ where: { compraId: c1.id } }), /no se modifica/, 'Borrar cancelación');
  const fila = { fecha: new Date(`${hoy}T00:00:00Z`), proveedor: 'X', nombreProducto: 'Leche', cantidad: 1, unidad: 'LITRO', precioUnitario: 10, subtotal: 10, total: 10, actorUsuarioId: (await prisma.compra.findUniqueOrThrow({ where: { id: c2.id } })).actorUsuarioId };
  await assert.rejects(prisma.compra.create({ data: { ...fila, unidad: 'PIEZA', materiaPrimaId: leche.id, insumoId: envase.id } }), /Compra_producto_check/, 'Dos productos en la base');
  await assert.rejects(prisma.compra.create({ data: { ...fila, materiaPrimaId: leche.id, total: 9 } }), /Compra_montos_check/, 'Total incoherente');
  await assert.rejects(prisma.compra.create({ data: { ...fila, insumoId: envase.id } }), /Compra_insumo_piezas_check/, 'Insumo en litros');
  await assert.rejects(prisma.movimientoInsumoProduccion.create({ data: { insumoId: envase.id, tipo: 'COMPRA', piezas: 5, actorUsuarioId: fila.actorUsuarioId } }), /MovimientoInsumoProduccion_piezas_check/, 'Compra sin su compra');

  // Reporte: las canceladas van aparte; por producto y unidad, por proveedor (sin distinguir mayúsculas) y por día.
  const consulta = (extra = '') => `/compras?desde=${dia(-6)}&hasta=${hoy}${extra}`;
  const reporte = await ok(await json('GET', consulta()));
  assert.deepEqual(reporte.resumen, { total: '1138.50', compras: 2, descuentos: '126.50', canceladas: { compras: 2, total: '1400.00' } });
  assert.deepEqual(reporte.porProducto.map((p) => [p.nombre, p.unidad, p.cantidad, p.total, p.precioPromedio]), [['Azúcar', 'KILO', '50', '1125.00', '22.5'], ['Azúcar', 'GRAMO', '500', '13.50', '0.027']]);
  assert.deepEqual(reporte.porProveedor.map((p) => [p.proveedor, p.compras, p.total]), [['Central de Abastos', 2, '1138.50']]);
  assert.equal(reporte.porPeriodo.length, 7);
  assert.deepEqual(reporte.porPeriodo.find((p) => p.periodo === dia(-1)), { periodo: dia(-1), compras: 2, total: '1138.50' });
  assert.equal(reporte.compras.lista.length, 4, 'La lista incluye las canceladas');
  assert.equal((await ok(await json('GET', consulta(`&producto=materia-${leche.id}`)))).compras.total, 1);
  assert.equal((await ok(await json('GET', consulta('&proveedor=CENTRAL%20DE%20ABASTOS')))).resumen.compras, 2);
  assert.equal((await json('GET', `/compras?desde=${dia(-400)}&hasta=${hoy}`)).status, 400, 'Más de un año');

  const excel = await verifier.fetch(`${api}/compras/excel?desde=${dia(-6)}&hasta=${hoy}`);
  assert.equal(excel.status, 200);
  assert.match(excel.headers.get('content-disposition') ?? '', /reporte-compras_.*\.xlsx/);
  assert.equal(Buffer.from(await excel.arrayBuffer()).subarray(0, 2).toString(), 'PK', 'Excel válido');
  const pdf = await verifier.fetch(`${api}/compras/pdf?desde=${dia(-6)}&hasta=${hoy}`);
  assert.equal(pdf.status, 200);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF', 'PDF válido');

  // Permisos: sin sesión, 401; las escrituras exigen CSRF.
  assert.equal((await fetch(`${api}/compras/opciones`)).status, 401);
  assert.ok([401, 403].includes((await fetch(`${api}/compras`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(base) })).status), 'Escritura sin sesión ni CSRF');

  console.log('Compras verificadas en PostgreSQL: materias primas con inventario (compras, conteos, cancelación, recetas), descuentos por porcentaje y monto, insumos que suman al inventario, cancelación con motivo, historial inmutable, permisos y reporte con Excel y PDF.');
} finally {
  await verifier?.close();
  await app.close();
}
