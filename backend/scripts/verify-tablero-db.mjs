// Verificador PostgreSQL del tablero de indicadores del inicio (solo lectura sobre datos sembrados).
// Ventas sin cancelar por día local de la tablet, sucursal y cajera, sabor más vendido en litros (mitad y
// mitad reparte la mitad), reposición de tiendas con pedidos vigentes de visitas del periodo, candidatas en
// cero y pedidos anticipados por entregar. Exige la base local aislada y vacía tablero_indicadores_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { TableroService, inicioDelPeriodo } from '../dist/modules/inicio/tablero.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/tablero_indicadores_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado tablero_indicadores_test');
}

const prisma = new PrismaClient();
const TZ = 'America/Mexico_City';
const tablero = new TableroService(prisma, { get: (key) => (key === 'BUSINESS_TIMEZONE' ? TZ : undefined) });
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const dia = (n) => new Date(new Date(`${hoy}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
// Mediodía local de ese día (UTC-6 en Ciudad de México sin horario de verano).
const mediodia = (fecha) => new Date(`${fecha}T18:00:00.000Z`);

try {
  assert.equal(await prisma.ventaPos.count(), 0, 'La base debe estar vacía de ventas para comparar totales exactos');
  const [nuez, fresa, ciruela] = await Promise.all(['Nuez', 'Fresa', 'Ciruela'].map((nombre) => prisma.sabor.create({ data: { nombre } })));
  const colibri = await prisma.sucursal.create({ data: { nombre: 'Colibrí' } });
  const carranza = await prisma.sucursal.create({ data: { nombre: 'Carranza' } });
  const sinCaja = await prisma.sucursal.create({ data: { nombre: 'Sin caja' } });
  await prisma.sucursal.create({ data: { nombre: 'Inactiva', activo: false } });
  // Caja vigente = emparejada (con token) y no revocada.
  const caja = (sucursalId, nombre, extra = {}) => prisma.terminalPos.create({ data: { sucursalId, nombre, tokenHash: randomUUID(), emparejadaAt: new Date(), ...extra } });
  const tColibri = await caja(colibri.id, 'Caja Colibrí');
  const tCarranza = await caja(carranza.id, 'Caja Carranza');
  // Sucursales sin caja vigente: no compiten por «menos venta» aunque tengan un registro de terminal.
  const revocada = await prisma.sucursal.create({ data: { nombre: 'Con caja revocada' } });
  await caja(revocada.id, 'Caja revocada', { revocadaAt: new Date(), tokenHash: null, emparejadaAt: null }); // revocar borra el token
  const sinEmparejar = await prisma.sucursal.create({ data: { nombre: 'Con caja sin emparejar' } });
  await caja(sinEmparejar.id, 'Caja sin emparejar', { tokenHash: null, emparejadaAt: null, codigoHash: randomUUID(), codigoVenceAt: new Date(Date.now() + 900_000) });
  const usuario = (nombre) => prisma.usuarioInterno.create({ data: { nombre, username: `tablero-${randomUUID().slice(0, 8)}`, passwordHash: 'x' } });
  const [ana, rosa, duena] = [await usuario('Ana'), await usuario('Rosa'), await usuario('Dueña')];
  const litro = await prisma.productoPos.create({ data: { nombre: 'Litro', categoriaId: CATEGORIA.LITRO, requiereSabor: true, precioBase: 100, litrosYogurt: '1' } });
  const vaso = await prisma.productoPos.create({ data: { nombre: 'Vaso chico', categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: 40, litrosYogurt: '0.290' } });
  const turno = async (terminal, usuarioId) => prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: terminal.id, sucursalId: terminal.sucursalId, usuarioId, fondoInicial: 0 } });
  const turnoColibri = await turno(tColibri, ana.id);
  const turnoCarranza = await turno(tCarranza, rosa.id);
  let consecutivo = 0;
  const venta = async (terminal, turnoId, usuarioId, fecha, renglones) => {
    const total = renglones.reduce((s, r) => s + r.cantidad * r.precio, 0);
    return prisma.ventaPos.create({ data: {
      uuid: randomUUID(), terminalId: terminal.id, sucursalId: terminal.sucursalId, usuarioId, consecutivo: ++consecutivo, vendidaAt: mediodia(fecha),
      total, versionCatalogo: 'v', turnoId,
      detalles: { create: renglones.map((r, i) => ({ renglon: i + 1, productoId: r.producto.id, nombreProducto: r.producto.nombre, saborId: r.sabor?.id ?? null, nombreSabor: r.sabor?.nombre ?? null, saborId2: r.sabor2?.id ?? null, nombreSabor2: r.sabor2?.nombre ?? null, cantidad: r.cantidad, precioUnitario: r.precio, importe: r.cantidad * r.precio })) },
    } });
  };
  // Hoy: Colibrí 300 (Ana), Carranza 100 (Rosa) + una venta cancelada de 1000 que no cuenta.
  await venta(tColibri, turnoColibri.id, ana.id, hoy, [{ producto: litro, sabor: nuez, cantidad: 2, precio: 100 }, { producto: litro, sabor: fresa, sabor2: ciruela, cantidad: 1, precio: 100 }]);
  await venta(tCarranza, turnoCarranza.id, rosa.id, hoy, [{ producto: vaso, sabor: fresa, cantidad: 2, precio: 50 }]);
  const cancelada = await venta(tCarranza, turnoCarranza.id, rosa.id, hoy, [{ producto: litro, sabor: ciruela, cantidad: 10, precio: 100 }]);
  await prisma.cancelacionVentaPos.create({ data: { ventaId: cancelada.id, turnoId: turnoCarranza.id, solicitadaPorId: rosa.id, autorizadaPorId: duena.id, motivo: 'Prueba del tablero' } });
  // Hace 3 días (dentro de 7 días): Carranza 500 de ciruela.
  await venta(tCarranza, turnoCarranza.id, rosa.id, dia(-3), [{ producto: litro, sabor: ciruela, cantidad: 5, precio: 100 }]);
  // Hace 400 días: fuera de cualquier periodo.
  await venta(tColibri, turnoColibri.id, ana.id, dia(-400), [{ producto: litro, sabor: nuez, cantidad: 50, precio: 100 }]);

  // Reposición de tiendas: pedidos vigentes de visitas de hoy; una sustituida y una visitada sin pedido.
  const [presLitro, presMedio] = await Promise.all([1, 0.5].map((litros) => prisma.presentacion.findFirstOrThrow({ where: { litrosEquivalentes: litros } })));
  const repartidor = await prisma.repartidor.create({ data: { nombre: 'Jonathan' } });
  const tienda = (nombre) => prisma.cliente.create({ data: { nombre, celular: '5512345678', direccion: 'Calle 1', manejaMedioLitro: true } });
  const [abarrotes, miscelanea, oxxo] = [await tienda('Abarrotes Luz'), await tienda('Miscelánea Sol'), await tienda('Tienda Mar')];
  const pedido = async (cliente, fecha, detalles, estado = 'VIGENTE') => {
    const visita = await prisma.visitaCliente.create({ data: { clienteId: cliente.id, repartidorId: repartidor.id, llegadaAt: mediodia(fecha) } });
    const registro = await prisma.registroExistencias.create({ data: { clienteId: cliente.id, repartidorId: repartidor.id, visitaClienteId: visita.id } });
    if (!detalles.length) return;
    await prisma.pedidoProduccion.create({ data: { clienteId: cliente.id, repartidorId: repartidor.id, registroExistenciasId: registro.id, estado,
      detalles: { create: detalles.map(([sabor, presentacion, cantidad]) => ({ saborId: sabor.id, presentacionId: presentacion.id, cantidadSugerida: cantidad, cantidadSolicitada: cantidad })) } } });
  };
  await pedido(abarrotes, hoy, [[nuez, presLitro, 4], [fresa, presMedio, 3]]); // 5.5 L
  await pedido(miscelanea, hoy, [[nuez, presLitro, 1]]); // 1 L
  await pedido(miscelanea, hoy, [[nuez, presLitro, 30]], 'SUSTITUIDO'); // no cuenta
  await pedido(oxxo, hoy, []); // visitada sin faltantes: 0 L
  await pedido(abarrotes, dia(-400), [[nuez, presLitro, 99]]);

  // Pedidos anticipados: dos por entregar (uno hoy), uno pendiente y uno entregado que no cuentan.
  const anticipado = (estado, fecha) => prisma.pedidoAnticipado.create({ data: { uuid: randomUUID(), sucursalId: colibri.id, terminalId: tColibri.id, turnoCajaId: turnoColibri.id, creadoPorId: ana.id, clienteNombre: 'Cliente', clienteCelular: '5512345678', fechaEntrega: new Date(`${fecha}T00:00:00Z`), total: 200, anticipo: 100, estado } });
  await anticipado('CONFIRMADO', hoy);
  await anticipado('EN_SUCURSAL', dia(2));
  await anticipado('PENDIENTE', hoy);
  await anticipado('ENTREGADO', hoy);

  const r = await tablero.indicadores('HOY');
  assert.equal(r.desde, hoy); assert.equal(r.hasta, hoy); assert.equal(r.timezone, TZ);
  assert.equal(r.ventaTotal, '400.00'); assert.equal(r.ventas, 2);
  assert.deepEqual(r.sucursalMasVenta, { id: colibri.id, nombre: 'Colibrí', valor: '300.00' });
  assert.deepEqual(r.sucursalMenosVenta, { id: carranza.id, nombre: 'Carranza', valor: '100.00' });
  for (const excluida of [sinCaja, revocada, sinEmparejar]) {
    assert.equal([r.sucursalMasVenta, r.sucursalMenosVenta].some((s) => s.id === excluida.id), false, `${excluida.nombre} no compite`);
  }
  assert.deepEqual(r.cajeraMasVenta, { id: ana.id, nombre: 'Ana', valor: '300.00' });
  // Nuez 2 L; Fresa 0.5 (mitad) + 0.58 (2 vasos) = 1.08 L; Ciruela 0.5 L (la cancelada no cuenta).
  assert.deepEqual(r.saborMasVendido, { id: nuez.id, nombre: 'Nuez', valor: '2.0' });
  assert.deepEqual(r.tiendaMasReposicion, { id: abarrotes.id, nombre: 'Abarrotes Luz', valor: '5.5' });
  assert.deepEqual(r.tiendaMenosReposicion, { id: oxxo.id, nombre: 'Tienda Mar', valor: '0.0' });
  assert.deepEqual(r.pedidosPorEntregar, { total: 2, paraHoy: 1 });

  const semana = await tablero.indicadores('SIETE_DIAS');
  assert.equal(semana.desde, dia(-6));
  assert.equal(semana.ventaTotal, '900.00');
  assert.deepEqual(semana.sucursalMasVenta, { id: carranza.id, nombre: 'Carranza', valor: '600.00' });
  assert.deepEqual(semana.saborMasVendido, { id: ciruela.id, nombre: 'Ciruela', valor: '5.5' });
  assert.deepEqual(semana.cajeraMasVenta, { id: rosa.id, nombre: 'Rosa', valor: '600.00' });

  for (const periodo of ['MES', 'ANIO']) {
    const resultado = await tablero.indicadores(periodo);
    assert.equal(resultado.desde, inicioDelPeriodo(periodo, hoy));
    const incluyeHace3 = resultado.desde <= dia(-3);
    assert.equal(resultado.ventaTotal, incluyeHace3 ? '900.00' : '400.00', `${periodo}: nunca incluye la venta de hace 400 días`);
  }
  console.log('Tablero de indicadores verificado en PostgreSQL.');
} finally {
  await prisma.$disconnect();
}
