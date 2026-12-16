// Verificador PostgreSQL del catálogo de promociones del POS: la migración siembra el 2x1 en hielitos, reglas por tipo
// (servicio y CHECK), nombres únicos, vigencia por día, fechas y sucursal, una sola promoción por unidad (la de menor
// descuento), varias promociones en un ticket, desglose guardado e inmutable y la venta sin internet que no coincide.
// Exige la base local aislada promociones_pos_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosPromocionesService } from '../dist/modules/pos/pos-promociones.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/promociones_pos_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado promociones_pos_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const promociones = new PosPromocionesService(prisma);
const ventas = new PosVentasService(prisma, new PosCajaService(prisma, auth, config));

// Día local del negocio (la venta usa la hora del servidor en estas pruebas).
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const diaHoy = new Date(`${hoy}T00:00:00Z`).getUTCDay();
const masDias = (n) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const TODOS = [0, 1, 2, 3, 4, 5, 6];

try {
  const [sembrada] = await promociones.listar();
  assert.deepEqual(
    [sembrada.id, sembrada.nombre, sembrada.tipo, sembrada.lleva, sembrada.paga, sembrada.dias, sembrada.activo, sembrada.categorias.map((c) => c.id), sembrada.sucursales],
    [1, '2x1 en hielitos', 'NXM', 2, 1, TODOS, true, [CATEGORIA.HIELITO], []],
    'La migración siembra el 2x1 en hielitos ligado a la categoría Hielitos',
  );

  const sabor = await prisma.sabor.create({ data: { nombre: `Promo ${s} Fresa` } });
  const [sucursal, otra] = await Promise.all(['Colibrí', 'Carranza'].map((n) => prisma.sucursal.create({ data: { nombre: `Promo ${s} ${n}` } })));
  await prisma.stockObjetivoSucursal.create({ data: { sucursalId: sucursal.id, saborId: sabor.id, litros: 10 } });
  const crear = (data) => catalogo.crearProducto({ requiereSabor: true, ...data, nombre: `Promo ${s} ${data.nombre}` });
  const vaso = await crear({ nombre: 'Vaso', categoriaId: CATEGORIA.VASO, precioBase: '52' });
  const hielito = await crear({ nombre: 'Hielito', categoriaId: CATEGORIA.HIELITO, esHielito: true, precioBase: '15' });
  const agua = await crear({ nombre: 'Agua', categoriaId: CATEGORIA.EXTRA, requiereSabor: false, precioBase: '20' });

  // Reglas del servicio.
  const base = { dias: TODOS, productoIds: [vaso.id] };
  const diez = await promociones.crear({ ...base, nombre: `  Vaso   10 % ${s} `, tipo: 'PORCENTAJE', porcentaje: 10, lleva: 3 });
  assert.deepEqual([diez.nombre, diez.porcentaje, diez.lleva, diez.productos.map((p) => p.id)], [`Vaso 10 % ${s}`, 10, null, [vaso.id]], 'Sin espacios de más y sin campos de otro tipo');
  await assert.rejects(promociones.crear({ ...base, nombre: `VASO 10 % ${s}`, tipo: 'PORCENTAJE', porcentaje: 5 }), /Ya existe una promoción/);
  await assert.rejects(promociones.crear({ ...base, nombre: `3x3 ${s}`, tipo: 'NXM', lleva: 3, paga: 3 }), /cuántas paga/);
  await assert.rejects(promociones.crear({ ...base, nombre: `Sin precio ${s}`, tipo: 'PRECIO_ESPECIAL' }), /precio especial/);
  await assert.rejects(promociones.crear({ dias: TODOS, nombre: `Vacía ${s}`, tipo: 'PORCENTAJE', porcentaje: 5 }), /al menos un producto o una categoría/);
  await assert.rejects(promociones.crear({ ...base, nombre: `Fechas ${s}`, tipo: 'PORCENTAJE', porcentaje: 5, desde: masDias(2), hasta: masDias(1) }), /posterior/);
  await assert.rejects(promociones.crear({ ...base, nombre: `Febrero ${s}`, tipo: 'PORCENTAJE', porcentaje: 5, desde: '2026-02-30' }), /Fecha inválida/);
  await assert.rejects(promociones.crear({ ...base, productoIds: [999999], nombre: `Fantasma ${s}`, tipo: 'PORCENTAJE', porcentaje: 5 }), /producto no existe/);
  await assert.rejects(promociones.actualizar(999999, { ...base, nombre: `X ${s}`, tipo: 'PORCENTAJE', porcentaje: 5 }), /no encontrada/);

  // CHECK en PostgreSQL.
  await assert.rejects(prisma.$executeRawUnsafe(`INSERT INTO "PromocionPos" (nombre, tipo, lleva, paga, porcentaje, dias, "updatedAt") VALUES ('Mal ${s}', 'NXM', 2, 1, 10, '{1}', now())`), /PromocionPos_tipo_check/);
  await assert.rejects(prisma.$executeRawUnsafe(`INSERT INTO "PromocionPos" (nombre, tipo, porcentaje, dias, "updatedAt") VALUES ('Mal ${s}', 'PORCENTAJE', 10, '{}', now())`), /PromocionPos_dias_check/);
  await assert.rejects(prisma.$executeRawUnsafe(`INSERT INTO "PromocionPos" (nombre, tipo, porcentaje, dias, "updatedAt") VALUES ('Mal ${s}', 'PORCENTAJE', 10, '{7}', now())`), /PromocionPos_dias_check/);

  // Otra promoción al mismo vaso: gana la de menor descuento (más ganancia). 10 % = 5.20; precio 45 = 7.00.
  const especial = await promociones.crear({ ...base, nombre: `Vaso a 45 ${s}`, tipo: 'PRECIO_ESPECIAL', precio: '45' });
  // Promociones que no aplican hoy: otra sucursal, otro día y vencida; la inactiva no llega a la tablet.
  const ajena = await promociones.crear({ ...base, productoIds: [agua.id], nombre: `Agua Carranza ${s}`, tipo: 'PORCENTAJE', porcentaje: 50, sucursalIds: [otra.id] });
  const manana = await promociones.crear({ ...base, productoIds: [agua.id], nombre: `Agua mañana ${s}`, tipo: 'PORCENTAJE', porcentaje: 40, dias: [(diaHoy + 1) % 7] });
  const vencida = await promociones.crear({ ...base, productoIds: [agua.id], nombre: `Agua vencida ${s}`, tipo: 'PORCENTAJE', porcentaje: 30, desde: masDias(-10), hasta: masDias(-1) });
  const apagada = await promociones.crear({ ...base, productoIds: [agua.id], nombre: `Agua apagada ${s}`, tipo: 'PORCENTAJE', porcentaje: 20 });
  assert.equal((await promociones.activar(apagada.id, false)).activo, false);

  const usuario = await prisma.usuarioInterno.create({ data: { nombre: `Ana ${s}`, username: `verif-promo-${s}`, passwordHash: 'x' } });
  const alta = await terminales.crear(sucursal.id, 'Caja promociones', usuario.id);
  const { token } = await terminales.emparejar(alta.codigo, '10.9.0.7');
  const terminal = await terminales.autenticarTerminal(token);
  const cat = await catalogo.catalogoTerminal(terminal);
  assert.deepEqual(cat.promociones.map((p) => p.id), [1, diez.id, especial.id, manana.id, vencida.id], 'Sin la de otra sucursal ni la inactiva');
  assert.ok(!cat.promociones.some((p) => p.id === ajena.id || p.id === apagada.id));
  const catEspecial = cat.promociones.find((p) => p.id === especial.id);
  assert.deepEqual([catEspecial.precio, catEspecial.productoIds, catEspecial.categoriaIds, 'sucursalIds' in catEspecial], ['45.00', [vaso.id], [], false]);
  assert.deepEqual(cat.promociones[0].categoriaIds, [CATEGORIA.HIELITO]);

  const cajera = { id: usuario.id, username: usuario.username, nombre: usuario.nombre, repartidorId: null, roles: ['CAPTURISTA_SUCURSAL'], permissions: ['pos:vender'] };
  await prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: alta.id, sucursalId: sucursal.id, usuarioId: usuario.id, fondoInicial: 0 } });
  let consecutivo = 0;
  const vender = (renglones, descuento, promos, total, opciones) => ventas.registrar(terminal, cajera, {
    uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version, renglones,
    ...(descuento ? { descuento, promociones: promos } : {}), pagos: [{ metodo: 'EFECTIVO', monto: total }],
  }, undefined, opciones);
  const V = (cantidad) => ({ productoId: vaso.id, saborId: sabor.id, cantidad, precioUnitario: '52.00', esRegalo: false });
  const H = (cantidad) => ({ productoId: hielito.id, saborId: sabor.id, cantidad, precioUnitario: '15.00', esRegalo: false });
  const A = { productoId: agua.id, cantidad: 1, precioUnitario: '20.00', esRegalo: false };

  // Ticket con dos promociones: 2 vasos al 10 % (10.40) y 3 hielitos 2x1 (15.00); el agua no lleva ninguna vigente.
  const ticket = await vender([V(2), H(3), A], '25.40', [{ promocionId: 1, unidades: 3, descuento: '15.00' }, { promocionId: diez.id, unidades: 2, descuento: '10.40' }], '143.60');
  assert.deepEqual([ticket.total, ticket.descuento, ticket.diferencias ?? []], ['143.60', '25.40', []]);
  const guardada = await prisma.descuentoPromocionVentaPos.findMany({ where: { ventaId: ticket.id }, orderBy: { promocionId: 'asc' } });
  assert.deepEqual(guardada.map((d) => [d.promocionId, d.nombrePromocion, d.unidades, d.descuento.toFixed(2)]),
    [[1, '2x1 en hielitos', 3, '15.00'], [diez.id, `Vaso 10 % ${s}`, 2, '10.40']]);
  await assert.rejects(prisma.descuentoPromocionVentaPos.update({ where: { id: guardada[0].id }, data: { unidades: 9 } }), /no se modifican/, 'El desglose es inmutable');

  // Pedir la promoción de mayor descuento se rechaza en línea.
  await assert.rejects(vender([V(1)], '7.00', [{ promocionId: especial.id, unidades: 1, descuento: '7.00' }], '45.00'), /promociones del ticket no coinciden/);
  await assert.rejects(vender([A], '8.00', [{ promocionId: manana.id, unidades: 1, descuento: '8.00' }], '12.00'), /promociones del ticket no coinciden/, 'Promoción de otro día');
  await assert.rejects(vender([V(1)], '5.20', [{ promocionId: diez.id, unidades: 1, descuento: '5.20' }, { promocionId: diez.id, unidades: 1, descuento: '0.00' }], '46.80'), /No repitas promociones/);

  // App anterior (descuento sin desglose): si coincide se guarda el desglose del servidor; si no, se rechaza en línea.
  const anterior = await ventas.registrar(terminal, cajera, { uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version,
    renglones: [H(2)], descuento: '15.00', pagos: [{ metodo: 'EFECTIVO', monto: '15.00' }] });
  assert.deepEqual((await prisma.descuentoPromocionVentaPos.findMany({ where: { ventaId: anterior.id } })).map((d) => [d.promocionId, d.unidades, d.descuento.toFixed(2)]), [[1, 2, '15.00']]);
  const anteriorMal = { uuid: randomUUID(), consecutivo: consecutivo + 1, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version,
    renglones: [H(1)], descuento: '15.00', pagos: [{ metodo: 'EFECTIVO', monto: '0.01' }] };
  await assert.rejects(ventas.registrar(terminal, cajera, { ...anteriorMal, renglones: [H(3)], pagos: [{ metodo: 'EFECTIVO', monto: '30.00' }], descuento: '20.00' }), /promociones del ticket no coinciden/);
  const anteriorSinRed = await ventas.registrar(terminal, cajera, { ...anteriorMal, consecutivo: ++consecutivo, renglones: [H(3)], pagos: [{ metodo: 'EFECTIVO', monto: '25.00' }], descuento: '20.00' }, undefined, { tolerante: true, sinConexion: true });
  assert.deepEqual([anteriorSinRed.descuento, anteriorSinRed.diferencias.map((d) => d.tipo)], ['20.00', ['PROMOCION']]);
  assert.equal(await prisma.descuentoPromocionVentaPos.count({ where: { ventaId: anteriorSinRed.id } }), 0);

  // Sin internet se guarda tal como se cobró, con la diferencia PROMOCION.
  const sinRed = await vender([V(1)], '7.00', [{ promocionId: especial.id, unidades: 1, descuento: '7.00' }], '45.00', { tolerante: true, sinConexion: true });
  assert.deepEqual([sinRed.total, sinRed.descuento, sinRed.diferencias.map((d) => d.tipo)], ['45.00', '7.00', ['PROMOCION']]);
  const desgloseSinRed = await prisma.descuentoPromocionVentaPos.findMany({ where: { ventaId: sinRed.id } });
  assert.deepEqual(desgloseSinRed.map((d) => [d.promocionId, d.descuento.toFixed(2)]), [[especial.id, '7.00']]);

  // Editar o desactivar no cambia lo registrado; la desactivada sale del catálogo de la tablet.
  await promociones.actualizar(diez.id, { ...base, nombre: `Vaso 15 % ${s}`, tipo: 'PORCENTAJE', porcentaje: 15 });
  await promociones.activar(especial.id, false);
  const despues = await catalogo.catalogoTerminal(terminal);
  assert.ok(!despues.promociones.some((p) => p.id === especial.id));
  assert.equal(despues.promociones.find((p) => p.id === diez.id).porcentaje, 15);
  assert.equal((await prisma.descuentoPromocionVentaPos.findFirstOrThrow({ where: { ventaId: ticket.id, promocionId: diez.id } })).nombrePromocion, `Vaso 10 % ${s}`);

  console.log('Verificación de promociones del POS: OK');
} finally {
  await prisma.$disconnect();
}
