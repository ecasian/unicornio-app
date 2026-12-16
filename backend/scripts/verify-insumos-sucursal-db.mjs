// Verificador PostgreSQL de insumos, fase B1: recetas por producto, insumos en el catálogo de la tablet,
// conteo de insumos a ciegas en el cierre (completo en línea, tolerante sin internet), libro de insumos de la
// sucursal (conteo inicial, ventas por receta, cancelaciones y ajuste del conteo), consulta en vivo e historial
// inmutable. Exige la base local aislada insumos_sucursal_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { InventarioVivoService } from '../dist/modules/inventario-sucursales/inventario-vivo.service.js';
import { renglonesConteoInsumos } from '../dist/modules/insumos/insumos-sucursal.ledger.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/insumos_sucursal_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado insumos_sucursal_test');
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
const CLAVE_ADMIN = 'clave-admin-segura-123';
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);

try {
  assert.equal(await prisma.movimientoInsumoSucursal.count(), 0, 'La base debe estar vacía de movimientos de insumos');
  const fresa = await prisma.sabor.create({ data: { nombre: `Insumos ${s} Fresa` } });
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Insumos ${s} Colibrí` } });
  await prisma.stockObjetivoSucursal.create({ data: { sucursalId: sucursal.id, saborId: fresa.id, litros: 10 } });
  await prisma.horarioTurnoSucursal.createMany({ data: [{ sucursalId: sucursal.id, turno: 'MATUTINO', inicioMinutos: 0, finMinutos: 1438 }, { sucursalId: sucursal.id, turno: 'VESPERTINO', inicioMinutos: 1438, finMinutos: 1440 }] });
  const conteo = [{ saborId: fresa.id, litros: '10' }];
  const yaEsHora = () => prisma.turnoCaja.updateMany({ where: { sucursalId: sucursal.id, estado: 'ABIERTO' }, data: { cierreProgramadoAt: new Date(Date.now() - 60_000) } });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto) => {
    const u = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${s}`, username: `verif-insumos-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] } } });
    return { id: u.id, username: u.username, nombre: u.nombre, repartidorId: null, roles: [codigo], permissions: ['pos:vender'] };
  };
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915');
  const admin = await usuario('Admin', 'ADMIN_GENERAL', CLAVE_ADMIN);

  // Insumos: vaso, tapa y cuchara los lleva la sucursal; la servilleta no tiene objetivo; uno inactivo.
  const insumo = (nombre, activo = true) => prisma.insumo.create({ data: { nombre: `${nombre} ${s}`, activo } });
  const [vasoChico, tapa, cuchara, servilleta, viejo] = [await insumo('Vaso chico'), await insumo('Tapa chica'), await insumo('Cuchara'), await insumo('Servilleta'), await insumo('Viejo', false)];
  await prisma.stockObjetivoInsumoSucursal.createMany({ data: [vasoChico, tapa, cuchara].map((i) => ({ sucursalId: sucursal.id, insumoId: i.id, minimo: 10, maximo: 100 })) });

  // Recetas.
  const vaso = await catalogo.crearProducto({ nombre: `Insumos ${s} Vaso chico`, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '40', toppingsIncluidos: 0, orden: 0, litrosYogurt: '0.290' });
  const conReceta = await catalogo.reemplazarReceta(vaso.id, [{ insumoId: vasoChico.id, piezas: 1 }, { insumoId: tapa.id, piezas: 1 }, { insumoId: cuchara.id, piezas: 2 }]);
  assert.deepEqual(conReceta.receta.map((r) => [r.insumo.replace(` ${s}`, ''), r.piezas]), [['Cuchara', 2], ['Tapa chica', 1], ['Vaso chico', 1]]);
  await rechaza(catalogo.reemplazarReceta(vaso.id, [{ insumoId: tapa.id, piezas: 1 }, { insumoId: tapa.id, piezas: 2 }]), /No repitas insumos/, 'Insumo repetido');
  await rechaza(catalogo.reemplazarReceta(vaso.id, [{ insumoId: viejo.id, piezas: 1 }]), /insumo inactivo/, 'Agregar insumo inactivo');
  await rechaza(catalogo.reemplazarReceta(vaso.id, [{ insumoId: 999999, piezas: 1 }]), /no existe/, 'Insumo inexistente');
  await rechaza(prisma.recetaInsumoProducto.update({ where: { productoId_insumoId: { productoId: vaso.id, insumoId: tapa.id } }, data: { piezas: 0 } }), /RecetaInsumoProducto_piezas_check/, 'Receta de cero piezas');
  // Se cambia la cuchara a 1 por vaso: la receta vigente es la que descuenta.
  await catalogo.reemplazarReceta(vaso.id, [{ insumoId: vasoChico.id, piezas: 1 }, { insumoId: tapa.id, piezas: 1 }, { insumoId: cuchara.id, piezas: 1 }]);
  assert.equal((await catalogo.listarProductos()).find((p) => p.id === vaso.id).receta.length, 3);

  const alta = await terminales.crear(sucursal.id, 'Caja insumos', admin.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.8.0.9')).token);
  const cat = await catalogo.catalogoTerminal(terminal);
  assert.deepEqual(cat.insumos.map((i) => i.nombre.replace(` ${s}`, '')), ['Cuchara', 'Tapa chica', 'Vaso chico'], 'La tablet cuenta solo lo que lleva la sucursal');
  let consecutivo = 0;
  const vender = (cantidad, extra = {}, opciones = undefined) => ventas.registrar(terminal, ana, {
    uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version,
    renglones: [{ productoId: vaso.id, saborId: fresa.id, cantidad, precioUnitario: '40.00', esRegalo: false }], pagos: [{ metodo: 'EFECTIVO', monto: String(40 * cantidad) }], ...extra,
  }, undefined, opciones);
  const piezas = (lista) => lista.map(([i, p]) => ({ insumoId: i.id, piezas: p }));

  // Turno 1: la venta ocurre antes de que arranque el libro de insumos, así que no se registra.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '0', conteo });
  await vender(1);
  await yaEsHora();
  await rechaza(caja.corteZ(terminal, ana, { efectivoContado: '40', conteo }), /Faltan: Cuchara/, 'Cierre sin conteo de insumos');
  await rechaza(caja.corteZ(terminal, ana, { efectivoContado: '40', conteo, conteoInsumos: piezas([[vasoChico, 50], [tapa, 50], [cuchara, 50], [servilleta, 9]]) }), /no lleva/, 'Insumo que la sucursal no lleva');
  await rechaza(caja.corteZ(terminal, ana, { efectivoContado: '40', conteo, conteoInsumos: [{ insumoId: vasoChico.id, piezas: -1 }] }), /no negativas/, 'Piezas negativas');
  await caja.corteZ(terminal, ana, { efectivoContado: '40', conteo, conteoInsumos: piezas([[vasoChico, 50], [tapa, 40], [cuchara, 30]]) });
  const saldo = async () => Object.fromEntries((await prisma.movimientoInsumoSucursal.groupBy({ by: ['insumoId'], where: { sucursalId: sucursal.id }, _sum: { piezas: true } }))
    .map((f) => [f.insumoId, f._sum.piezas]));
  assert.deepEqual(await saldo(), { [vasoChico.id]: 50, [tapa.id]: 40, [cuchara.id]: 30 }, 'El primer conteo fija el saldo inicial');
  assert.equal(await prisma.movimientoInsumoSucursal.count({ where: { tipo: 'VENTA' } }), 0);

  // Turno 2: 3 vasos y 2 vasos; se cancela la de 2; el cierre ajusta contra el saldo teórico.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '0', conteo });
  await vender(3);
  const deDos = await vender(2);
  assert.deepEqual(await saldo(), { [vasoChico.id]: 45, [tapa.id]: 35, [cuchara.id]: 25 });
  await caja.cancelarVenta(terminal, ana, deDos.id, { motivo: 'Se capturó dos veces', autorizacion: { username: admin.username, password: CLAVE_ADMIN } });
  assert.deepEqual(await saldo(), { [vasoChico.id]: 47, [tapa.id]: 37, [cuchara.id]: 27 }, 'La cancelación regresa las piezas');
  await yaEsHora();
  // Se contaron 46 vasos (uno se rompió), 37 tapas y 20 cucharas (se regalan de más).
  await caja.corteZ(terminal, ana, { efectivoContado: '120', conteo, conteoInsumos: piezas([[vasoChico, 46], [tapa, 37], [cuchara, 20]]) });
  assert.deepEqual(await saldo(), { [vasoChico.id]: 46, [tapa.id]: 37, [cuchara.id]: 20 }, 'Después del cierre el saldo es lo contado');
  const ajustes = await prisma.movimientoInsumoSucursal.findMany({ where: { tipo: 'AJUSTE_CONTEO', ventaId: null }, orderBy: { insumoId: 'asc' }, select: { insumoId: true, piezas: true } });
  assert.deepEqual(ajustes.map((a) => a.piezas), [-1, 0, -7], 'Ajuste también en cero');
  const conteoTurno2 = await prisma.conteoInsumoSucursal.findFirstOrThrow({ orderBy: { id: 'desc' } });

  // Sin internet, el conteo de insumos acepta lo que la tablet contó con su catálogo.
  const tolerante = await prisma.$transaction((tx) => renglonesConteoInsumos(tx, sucursal.id, piezas([[vasoChico, 1], [viejo, 3]]), true));
  assert.deepEqual(tolerante, piezas([[vasoChico, 1]]), 'Ignora inactivos y no exige los faltantes');
  assert.deepEqual(await prisma.$transaction((tx) => renglonesConteoInsumos(tx, sucursal.id, undefined, true)), []);

  // Consulta en vivo.
  const detalle = await vivo.detalle(sucursal.id);
  const fila = (i) => detalle.insumos.lista.find((x) => x.insumoId === i.id);
  assert.equal(detalle.insumos.iniciado, true);
  assert.deepEqual([fila(cuchara).contado, fila(cuchara).saldo, fila(cuchara).minimo, fila(cuchara).maximo, fila(cuchara).bajoMinimo], [20, 20, 10, 100, false]);
  assert.deepEqual([fila(vasoChico).ajusteUltimoConteo, fila(vasoChico).vendido], [-1, 0], 'Ajuste del último conteo; lo vendido se cuenta desde él');

  // Historial inmutable.
  const mov = await prisma.movimientoInsumoSucursal.findFirstOrThrow();
  await rechaza(prisma.movimientoInsumoSucursal.update({ where: { id: mov.id }, data: { piezas: 1 } }), /no se modifica/, 'Modificar movimiento');
  await rechaza(prisma.conteoInsumoSucursal.delete({ where: { id: conteoTurno2.id } }), /no se modifica/, 'Borrar conteo');

  console.log('Insumos fase B1 verificados en PostgreSQL: recetas, catálogo de la tablet, conteo en el cierre, libro de la sucursal con ventas, cancelaciones y ajustes, consulta en vivo e historial inmutable.');
} finally {
  await prisma.$disconnect();
}
