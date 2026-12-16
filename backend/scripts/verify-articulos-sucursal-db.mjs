// Verificador PostgreSQL de hielitos, cereales y extras en el inventario de sucursal: clases del catálogo de insumos
// (hielito por sabor), sin inventario en producción (conteos, compras, libro y recetas de hielito rechazados), venta
// que descuenta el hielito del sabor y el cereal por receta, cancelación, catálogo de la tablet ordenado por clase,
// traspasos de artículos sin tocar producción (envío, recepción con diferencia, resolución y cancelación) e inventario
// en vivo. Exige la base local aislada articulos_sucursal_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { ComprasService } from '../dist/modules/compras/compras.service.js';
import { InventarioVivoService } from '../dist/modules/inventario-sucursales/inventario-vivo.service.js';
import { InsumosService } from '../dist/modules/insumos/insumos.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { TraspasosService } from '../dist/modules/traspasos/traspasos.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/articulos_sucursal_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado articulos_sucursal_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const caja = new PosCajaService(prisma, auth, config);
const ventas = new PosVentasService(prisma, caja);
const vivo = new InventarioVivoService(prisma);
const insumos = new InsumosService(prisma);
const traspasos = new TraspasosService(prisma, config);
const compras = new ComprasService(prisma, config);
const CLAVE_ADMIN = 'clave-admin-segura-123';
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);
const sinSufijo = (nombre) => nombre.replace(` ${s}`, '');

try {
  assert.equal(await prisma.movimientoInsumoSucursal.count(), 0, 'La base debe estar vacía de movimientos de insumos');
  const [fresa, nuez, mango] = [await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } }), await prisma.sabor.create({ data: { nombre: `Nuez ${s}` } }), await prisma.sabor.create({ data: { nombre: `Mango ${s}` } })];
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Artículos ${s} Colibrí` } });
  await prisma.stockObjetivoSucursal.createMany({ data: [fresa, nuez].map((sabor) => ({ sucursalId: sucursal.id, saborId: sabor.id, litros: 10 })) });
  await prisma.horarioTurnoSucursal.createMany({ data: [{ sucursalId: sucursal.id, turno: 'MATUTINO', inicioMinutos: 0, finMinutos: 1438 }, { sucursalId: sucursal.id, turno: 'VESPERTINO', inicioMinutos: 1438, finMinutos: 1440 }] });
  const conteo = [{ saborId: fresa.id, litros: '10' }, { saborId: nuez.id, litros: '10' }];
  const yaEsHora = () => prisma.turnoCaja.updateMany({ where: { sucursalId: sucursal.id, estado: 'ABIERTO' }, data: { cierreProgramadoAt: new Date(Date.now() - 60_000) } });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto) => {
    const u = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${s}`, username: `verif-articulos-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] } } });
    return { id: u.id, username: u.username, nombre: u.nombre, repartidorId: null, roles: [codigo], permissions: ['pos:vender'] };
  };
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915');
  const admin = await usuario('Admin', 'ADMIN_GENERAL', CLAVE_ADMIN);

  // Catálogo: un hielito por sabor; solo los hielitos llevan sabor y solo los insumos mínimo de producción.
  const hFresa = await insumos.crear({ nombre: `Hielito fresa ${s}`, clase: 'HIELITO', saborId: fresa.id });
  const hNuez = await insumos.crear({ nombre: `Hielito nuez ${s}`, clase: 'HIELITO', saborId: nuez.id, piezasPorPaquete: 12 });
  assert.deepEqual([hFresa.clase, hFresa.sabor], ['HIELITO', `Fresa ${s}`]);
  await rechaza(insumos.crear({ nombre: `Otro hielito ${s}`, clase: 'HIELITO', saborId: fresa.id }), /Ya existe el hielito de ese sabor/, 'Hielito repetido');
  await rechaza(insumos.crear({ nombre: `Hielito sin sabor ${s}`, clase: 'HIELITO' }), /Elige el sabor/, 'Hielito sin sabor');
  await rechaza(insumos.crear({ nombre: `Granola con sabor ${s}`, clase: 'CEREAL', saborId: mango.id }), /solo los hielitos llevan sabor/, 'Cereal con sabor');
  await rechaza(insumos.crear({ nombre: `Agua con mínimo ${s}`, clase: 'EXTRA', minimoProduccion: 5 }), /Solo los insumos llevan mínimo de producción/, 'Mínimo de producción en un extra');
  const granola = await insumos.crear({ nombre: `Granola chica ${s}`, clase: 'CEREAL' });
  const agua = await insumos.crear({ nombre: `Botella de agua ${s}`, clase: 'EXTRA', piezasPorPaquete: 24 });
  const vaso = await insumos.crear({ nombre: `Vaso chico ${s}` });
  await rechaza(insumos.actualizar(granola.id, { minimoProduccion: 3 }), /Solo los insumos llevan mínimo de producción/, 'Mínimo de producción al editar');
  await rechaza(prisma.insumo.update({ where: { id: granola.id }, data: { clase: 'EXTRA' } }), /no cambian/, 'La clase no cambia');
  await rechaza(prisma.insumo.update({ where: { id: hFresa.id }, data: { saborId: mango.id } }), /no cambian/, 'El sabor no cambia');
  await rechaza(prisma.insumo.create({ data: { nombre: `Hielito crudo ${s}`, clase: 'HIELITO' } }), /Insumo_clase_check/, 'Regla de datos: hielito sin sabor');

  // Producción: no cuenta ni compra artículos y su libro los rechaza.
  await rechaza(insumos.registrarConteo({ detalles: [{ insumoId: granola.id, piezas: 4 }] }, admin), /llevar inventario en producción/, 'Conteo de producción con un cereal');
  await rechaza(prisma.movimientoInsumoProduccion.create({ data: { insumoId: agua.id, tipo: 'CONTEO', piezas: 1, actorUsuarioId: admin.id } }), /no lleva inventario en producción/, 'Regla de datos: libro de producción');
  const opciones = await compras.opciones();
  assert.deepEqual(opciones.productos.filter((i) => i.tipo === 'INSUMO' && i.nombre.endsWith(s)).map((i) => sinSufijo(i.nombre)), ['Vaso chico'], 'Compras solo ofrece insumos');
  const inventarioProduccion = await insumos.inventario();
  assert.deepEqual(inventarioProduccion.saldos.filter((i) => i.insumo.endsWith(s)).map((i) => sinSufijo(i.insumo)), ['Vaso chico'], 'Producción solo lleva insumos');
  assert.deepEqual(inventarioProduccion.articulos.filter((i) => i.insumo.endsWith(s)).map((i) => [sinSufijo(i.insumo), i.clase]),
    [['Hielito fresa', 'HIELITO'], ['Hielito nuez', 'HIELITO'], ['Granola chica', 'CEREAL'], ['Botella de agua', 'EXTRA']], 'Artículos para los traspasos');

  // Productos: el hielito descuenta por sabor (no va en receta); la granola por receta.
  const hielito = await catalogo.crearProducto({ nombre: `Hielito ${s}`, categoriaId: CATEGORIA.HIELITO, esHielito: true, requiereSabor: true, precioBase: '18', toppingsIncluidos: 0, orden: 0 });
  const granolaPos = await catalogo.crearProducto({ nombre: `Granola chica ${s}`, categoriaId: CATEGORIA.CEREAL, requiereSabor: false, precioBase: '30', toppingsIncluidos: 0, orden: 0 });
  await rechaza(catalogo.reemplazarReceta(hielito.id, [{ insumoId: hFresa.id, piezas: 1 }]), /Los hielitos no van en receta/, 'Hielito en receta');
  await rechaza(prisma.recetaInsumoProducto.create({ data: { productoId: hielito.id, insumoId: hNuez.id, piezas: 1 } }), /no van en receta/, 'Regla de datos: receta de hielito');
  await catalogo.reemplazarReceta(granolaPos.id, [{ insumoId: granola.id, piezas: 1 }]);

  // La sucursal lleva los artículos; la tablet los cuenta ordenados por clase.
  await insumos.reemplazarObjetivos(sucursal.id, { objetivos: [vaso, hFresa, hNuez, granola, agua].map((i) => ({ insumoId: i.id, minimo: 5, maximo: 40 })) });
  const objetivos = await insumos.objetivosSucursal(sucursal.id);
  assert.equal(objetivos.objetivos.find((o) => o.insumoId === agua.id).clase, 'EXTRA');
  const alta = await terminales.crear(sucursal.id, 'Caja artículos', admin.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.8.0.10')).token);
  const cat = await catalogo.catalogoTerminal(terminal);
  assert.deepEqual(cat.insumos.map((i) => [sinSufijo(i.nombre), i.clase]),
    [['Vaso chico', 'INSUMO'], ['Hielito fresa', 'HIELITO'], ['Hielito nuez', 'HIELITO'], ['Granola chica', 'CEREAL'], ['Botella de agua', 'EXTRA']]);
  const piezas = (lista) => lista.map(([i, p]) => ({ insumoId: i.id, piezas: p }));
  const saldo = async () => Object.fromEntries((await prisma.movimientoInsumoSucursal.groupBy({ by: ['insumoId'], where: { sucursalId: sucursal.id }, _sum: { piezas: true } }))
    .map((f) => [f.insumoId, f._sum.piezas]));
  let consecutivo = 0;
  const vender = (renglones, total) => ventas.registrar(terminal, ana, {
    uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version,
    renglones, pagos: [{ metodo: 'EFECTIVO', monto: total }], ...(renglones.some((r) => r.productoId === hielito.id && r.cantidad >= 2) ? { descuento: '18.00', promociones: [{ promocionId: 1, unidades: 2, descuento: '18.00' }] } : {}),
  });

  // Turno 1: el conteo de cierre arranca el libro con los artículos.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '0', conteo });
  await yaEsHora();
  await rechaza(caja.corteZ(terminal, ana, { efectivoContado: '0', conteo, conteoInsumos: piezas([[vaso, 50], [hFresa, 20]]) }), /Faltan: Hielito nuez/, 'El cierre exige los artículos');
  await caja.corteZ(terminal, ana, { efectivoContado: '0', conteo, conteoInsumos: piezas([[vaso, 50], [hFresa, 20], [hNuez, 10], [granola, 8], [agua, 12]]) });
  assert.deepEqual(await saldo(), { [vaso.id]: 50, [hFresa.id]: 20, [hNuez.id]: 10, [granola.id]: 8, [agua.id]: 12 });

  // Turno 2: hielitos de fresa (3, con 2x1) y de nuez (1) y dos granolas; se cancela la de nuez.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '0', conteo });
  await vender([{ productoId: hielito.id, saborId: fresa.id, cantidad: 3, precioUnitario: '18.00', esRegalo: false }, { productoId: granolaPos.id, cantidad: 2, precioUnitario: '30.00', esRegalo: false }], '96.00');
  const deNuez = await vender([{ productoId: hielito.id, saborId: nuez.id, cantidad: 1, precioUnitario: '18.00', esRegalo: false }], '18.00');
  assert.deepEqual(await saldo(), { [vaso.id]: 50, [hFresa.id]: 17, [hNuez.id]: 9, [granola.id]: 6, [agua.id]: 12 }, 'Hielito por sabor y granola por receta');
  await caja.cancelarVenta(terminal, ana, deNuez.id, { motivo: 'Se cobró dos veces', autorizacion: { username: admin.username, password: CLAVE_ADMIN } });
  assert.equal((await saldo())[hNuez.id], 10, 'La cancelación regresa el hielito');

  // Traspaso solo de artículos: no exige conteos de producción ni la descuenta.
  const movProduccion = () => prisma.movimientoInsumoProduccion.count();
  const antes = await movProduccion();
  const t1 = await traspasos.enviar({ sucursalId: sucursal.id, detalles: [], insumos: [{ insumoId: hNuez.id, piezas: 24 }, { insumoId: agua.id, piezas: 24 }] }, admin);
  assert.deepEqual(t1.insumos.map((i) => [i.clase, i.piezasEnviadas]), [['HIELITO', 24], ['EXTRA', 24]]);
  // Llegan 22 aguas: queda con diferencia y solo se acredita lo recibido.
  const r1 = await traspasos.recibir(t1.id, { detalles: [], insumos: [{ insumoId: hNuez.id, piezasRecibidas: 24 }, { insumoId: agua.id, piezasRecibidas: 22 }], nota: 'Dos botellas rotas' }, ana, sucursal.id);
  assert.equal(r1.estado, 'CON_DIFERENCIA');
  await traspasos.resolver(t1.id, { resolucion: 'AJUSTAR_PRODUCCION', nota: 'Se quedaron en producción' }, admin);
  const t2 = await traspasos.enviar({ sucursalId: sucursal.id, detalles: [], insumos: [{ insumoId: granola.id, piezas: 10 }] }, admin);
  await traspasos.cancelar(t2.id, { motivo: 'Se envió a la sucursal equivocada' }, admin);
  assert.equal(await movProduccion(), antes, 'Producción no registra movimientos de artículos');
  // Un traspaso mixto con un insumo sí exige el conteo inicial de insumos de producción.
  await rechaza(traspasos.enviar({ sucursalId: sucursal.id, detalles: [], insumos: [{ insumoId: vaso.id, piezas: 1 }, { insumoId: agua.id, piezas: 1 }] }, admin), /conteo inicial de insumos/, 'Insumo sin conteo inicial');

  // Inventario en vivo: los artículos por clase, con lo recibido y lo vendido.
  const detalle = await vivo.detalle(sucursal.id);
  const fila = (i) => detalle.insumos.lista.find((x) => x.insumoId === i.id);
  assert.deepEqual(detalle.insumos.lista.map((x) => x.clase), ['INSUMO', 'HIELITO', 'HIELITO', 'CEREAL', 'EXTRA']);
  assert.deepEqual([fila(hFresa).vendido, fila(hFresa).saldo], [3, 17]);
  assert.deepEqual([fila(hNuez).recibido, fila(hNuez).vendido, fila(hNuez).cancelado, fila(hNuez).saldo], [24, 1, 1, 34]);
  assert.deepEqual([fila(agua).recibido, fila(agua).saldo], [22, 34]);

  console.log('Hielitos, cereales y extras verificados en PostgreSQL: catálogo por clase, sin inventario en producción, venta por sabor y por receta, cancelación, conteo en el cierre, traspasos sin tocar producción e inventario en vivo.');
} finally {
  await prisma.$disconnect();
}
