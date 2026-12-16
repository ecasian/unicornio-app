// Verificador PostgreSQL del reporte de ventas (solo lectura sobre datos sembrados): venta neta sin canceladas,
// días locales de BUSINESS_TIMEZONE (una venta de las 23:30 queda en su día), filtros por sucursal, cajera y
// producto, 2x1, mitad y mitad en litros, métodos de pago, tickets por página y su detalle, cancelaciones con
// motivo, pedidos anticipados aparte y descargas en Excel y PDF. Exige la base local aislada y vacía
// reporte_ventas_test.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { PassThrough } from 'node:stream';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { ReporteVentasService } from '../dist/modules/reportes/reporte-ventas.service.js';
import { escribirExcel, escribirPdf } from '../dist/modules/reportes/reporte-ventas.export.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/reporte_ventas_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado reporte_ventas_test');
}

const prisma = new PrismaClient();
const servicio = new ReporteVentasService(prisma, { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) });
// Ciudad de México es UTC-6 todo el año: mediodía local = 18:00 UTC.
const local = (fecha, hora = '12:00') => {
  const [h, m] = hora.split(':').map(Number);
  return new Date(Date.parse(`${fecha}T00:00:00Z`) + ((h + 6) * 60 + m) * 60_000);
};
const descargar = async (escribir, reporte, filtros) => {
  const salida = new PassThrough();
  const partes = [];
  salida.on('data', (parte) => partes.push(parte));
  await escribir(salida, reporte, servicio, filtros, 'Verificador');
  return Buffer.concat(partes);
};

try {
  assert.equal(await prisma.ventaPos.count(), 0, 'La base debe estar vacía de ventas para comparar totales exactos');
  const [nuez, fresa] = await Promise.all(['Nuez', 'Fresa'].map((nombre) => prisma.sabor.create({ data: { nombre } })));
  const [colibri, carranza, otra] = await Promise.all(['Colibrí', 'Carranza', 'No marcada'].map((nombre) => prisma.sucursal.create({ data: { nombre } })));
  const usuario = (nombre) => prisma.usuarioInterno.create({ data: { nombre, username: `reporte-${randomUUID().slice(0, 8)}`, passwordHash: 'x' } });
  const [ana, rosa, duena] = [await usuario('Ana'), await usuario('Rosa'), await usuario('Dueña')];
  const caja = (sucursal) => prisma.terminalPos.create({ data: { sucursalId: sucursal.id, nombre: `Caja ${sucursal.nombre}` } });
  const [tColibri, tCarranza, tOtra] = [await caja(colibri), await caja(carranza), await caja(otra)];
  const producto = (nombre, categoria, precioBase, litrosYogurt = null, extra = {}) => prisma.productoPos.create({ data: { nombre, categoriaId: CATEGORIA[categoria], esHielito: categoria === 'HIELITO', requiereSabor: true, precioBase, litrosYogurt, ...extra } });
  const litro = await producto('Litro', 'LITRO', 100, '1');
  const vaso = await producto('Vaso chico', 'VASO', 40, '0.290');
  const hielito = await producto('Hielito', 'HIELITO', 15);
  const griego = await producto('Griego 1 kg', 'PEDIDO_ANTICIPADO', 230, null, { pedidoAnticipado: true, ventaMostrador: false });
  const turno = (terminal, usuarioId) => prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: terminal.id, sucursalId: terminal.sucursalId, usuarioId, fondoInicial: 0 } });
  const [turnoColibri, turnoCarranza, turnoOtra] = [await turno(tColibri, ana.id), await turno(tCarranza, rosa.id), await turno(tOtra, ana.id)];
  let consecutivo = 0;
  const venta = (terminal, turnoId, usuarioId, vendidaAt, renglones, pagos, descuento = 0) => {
    const total = renglones.reduce((s, r) => s + r.cantidad * r.precio, 0) - descuento;
    return prisma.ventaPos.create({ data: {
      uuid: randomUUID(), terminalId: terminal.id, sucursalId: terminal.sucursalId, usuarioId, consecutivo: ++consecutivo, vendidaAt, total, descuento, versionCatalogo: 'v', turnoId,
      detalles: { create: renglones.map((r, i) => ({ renglon: i + 1, productoId: r.producto.id, nombreProducto: r.producto.nombre, saborId: r.sabor?.id ?? null, nombreSabor: r.sabor?.nombre ?? null, saborId2: r.sabor2?.id ?? null, nombreSabor2: r.sabor2?.nombre ?? null, cantidad: r.cantidad, precioUnitario: r.precio, importe: r.cantidad * r.precio })) },
      pagos: { create: pagos.map(([metodo, monto]) => ({ metodo, monto })) },
      // Promoción 1: el 2x1 en hielitos que siembra la migración.
      ...(descuento ? { descuentosPromocion: { create: [{ promocionId: 1, nombrePromocion: '2x1 en hielitos', unidades: 2, descuento }] } } : {}),
    } });
  };

  // Lunes 2 de noviembre: Colibrí 300 con litros (uno mitad y mitad) en efectivo; 2x1 de hielitos con tarjeta;
  // a las 23:30 locales (5:30 UTC del día 3) un vaso de Rosa en Carranza, que sigue siendo del lunes.
  await venta(tColibri, turnoColibri.id, ana.id, local('2026-11-02', '10:15'), [{ producto: litro, sabor: nuez, cantidad: 2, precio: 100 }, { producto: litro, sabor: fresa, sabor2: nuez, cantidad: 1, precio: 100 }], [['EFECTIVO', 300]]);
  await venta(tColibri, turnoColibri.id, ana.id, local('2026-11-02', '13:00'), [{ producto: hielito, sabor: fresa, cantidad: 2, precio: 15 }], [['TARJETA_DEBITO', 15]], 15);
  await venta(tCarranza, turnoCarranza.id, rosa.id, local('2026-11-02', '23:30'), [{ producto: vaso, sabor: fresa, cantidad: 1, precio: 40 }], [['TRANSFERENCIA', 40]]);
  // Martes 3: una venta cancelada de 1000 que no suma y una de 100 mixta.
  const cancelada = await venta(tCarranza, turnoCarranza.id, rosa.id, local('2026-11-03'), [{ producto: litro, sabor: nuez, cantidad: 10, precio: 100 }], [['EFECTIVO', 1000]]);
  await prisma.cancelacionVentaPos.create({ data: { ventaId: cancelada.id, turnoId: turnoCarranza.id, solicitadaPorId: rosa.id, autorizadaPorId: duena.id, motivo: 'Se capturó dos veces' } });
  await venta(tCarranza, turnoCarranza.id, rosa.id, local('2026-11-03', '17:45'), [{ producto: litro, sabor: fresa, cantidad: 1, precio: 100 }], [['EFECTIVO', 60], ['TARJETA_CREDITO', 40]]);
  // Fuera del reporte: sucursal no marcada y una venta del domingo 1 a las 23:59.
  await venta(tOtra, turnoOtra.id, ana.id, local('2026-11-02'), [{ producto: litro, sabor: nuez, cantidad: 9, precio: 100 }], [['EFECTIVO', 900]]);
  await venta(tColibri, turnoColibri.id, ana.id, local('2026-11-01', '23:59'), [{ producto: litro, sabor: nuez, cantidad: 7, precio: 100 }], [['EFECTIVO', 700]]);

  // Pedido anticipado de griego en Colibrí: anticipo el lunes y liquidación el martes; otro de una sucursal no marcada.
  const pedido = (sucursal, terminal, turnoId) => prisma.pedidoAnticipado.create({ data: {
    uuid: randomUUID(), sucursalId: sucursal.id, terminalId: terminal.id, turnoCajaId: turnoId, creadoPorId: ana.id, clienteNombre: 'María', clienteCelular: '5512345678',
    fechaEntrega: new Date('2026-11-04T00:00:00Z'), total: 230, anticipo: 115, estado: 'ENTREGADO',
    detalles: { create: [{ productoId: griego.id, saborId: fresa.id, nombreProducto: griego.nombre, nombreSabor: fresa.nombre, cantidad: 1, precioUnitario: 230 }] },
  } });
  const pColibri = await pedido(colibri, tColibri, turnoColibri.id);
  const pOtra = await pedido(otra, tOtra, turnoOtra.id);
  const pago = (pedidoId, turnoCajaId, tipo, monto, createdAt) => prisma.pagoPedidoAnticipado.create({ data: { pedidoId, turnoCajaId, usuarioId: ana.id, tipo, metodo: 'EFECTIVO', monto, createdAt } });
  await pago(pColibri.id, turnoColibri.id, 'ANTICIPO', 115, local('2026-11-02', '11:00'));
  await pago(pColibri.id, turnoColibri.id, 'LIQUIDACION', 115, local('2026-11-03', '11:00'));
  await pago(pOtra.id, turnoOtra.id, 'ANTICIPO', 115, local('2026-11-02', '11:00'));

  const filtros = { desde: '2026-11-02', hasta: '2026-11-03', sucursalIds: [colibri.id, carranza.id] };
  const r = await servicio.reporte(filtros);
  assert.deepEqual(r.resumen, { ventaNeta: '455.00', tickets: 4, ticketPromedio: '113.75', descuentos: '15.00', descuentosAutorizados: { tickets: 0, total: '0.00' }, canceladas: { tickets: 1, total: '1000.00' } });
  assert.deepEqual(r.porPromocion, [{ id: 1, nombre: '2x1 en hielitos', tickets: 1, unidades: 2, descuento: '15.00' }]);
  assert.deepEqual(r.porSucursal.map((s) => [s.nombre, s.tickets, s.venta, s.descuentos]), [['Colibrí', 2, '315.00', '15.00'], ['Carranza', 2, '140.00', '0.00']]);
  assert.deepEqual(r.porPeriodo, [{ periodo: '2026-11-02', tickets: 3, venta: '355.00' }, { periodo: '2026-11-03', tickets: 1, venta: '100.00' }], 'La venta de las 23:30 queda en su día local');
  assert.deepEqual(r.porProducto.map((p) => [p.nombre, p.unidades, p.importe]), [['Litro', 4, '400.00'], ['Vaso chico', 1, '40.00'], ['Hielito', 2, '30.00']]);
  // Nuez 2 + 0.5 (mitad) = 2.5; Fresa 0.5 + 1 + 0.29 = 1.79 (la cancelada no cuenta).
  assert.deepEqual(r.porSabor.map((s) => [s.nombre, s.litros]), [['Nuez', '2.500'], ['Fresa', '1.790']]);
  assert.deepEqual(r.porMetodo.map((m) => [m.metodo, m.monto]), [['EFECTIVO', '360.00'], ['TARJETA_CREDITO', '40.00'], ['TRANSFERENCIA', '40.00'], ['TARJETA_DEBITO', '15.00']]);
  assert.deepEqual(r.porCajera.map((c) => [c.nombre, c.tickets, c.venta]), [['Ana', 2, '315.00'], ['Rosa', 2, '140.00']]);
  assert.equal(r.cancelaciones.tickets, 1);
  assert.deepEqual([r.cancelaciones.lista[0].motivo, r.cancelaciones.lista[0].autorizo, r.cancelaciones.lista[0].solicito, r.cancelaciones.lista[0].total], ['Se capturó dos veces', 'Dueña', 'Rosa', '1000.00']);
  assert.match(r.cancelaciones.lista[0].productos, /10× Litro \(Nuez\)/);
  assert.deepEqual([r.pedidos.pedidos, r.pedidos.anticipos, r.pedidos.liquidaciones, r.pedidos.neto], [1, { pagos: 1, monto: '115.00' }, { pagos: 1, monto: '115.00' }, '230.00'], 'Pedidos aparte y solo de sucursales marcadas');
  assert.equal(r.pedidos.lista[0].cobradoEnPeriodo, '230.00');

  // Filtros: una sucursal, una cajera, un producto (tickets que lo incluyen; por producto solo ese producto).
  const soloCarranza = await servicio.reporte({ ...filtros, sucursalIds: [carranza.id] });
  assert.deepEqual([soloCarranza.resumen.ventaNeta, soloCarranza.resumen.tickets, soloCarranza.pedidos.pedidos], ['140.00', 2, 0]);
  const soloAna = await servicio.reporte({ ...filtros, cajeraId: ana.id });
  assert.deepEqual([soloAna.resumen.ventaNeta, soloAna.resumen.canceladas.tickets, soloAna.filtros.cajera.nombre], ['315.00', 0, 'Ana']);
  const soloHielito = await servicio.reporte({ ...filtros, productoId: hielito.id });
  assert.deepEqual([soloHielito.resumen.ventaNeta, soloHielito.porProducto.map((p) => p.nombre), soloHielito.pedidos.pedidos], ['15.00', ['Hielito'], 0]);
  const soloGriego = await servicio.reporte({ ...filtros, productoId: griego.id });
  assert.deepEqual([soloGriego.resumen.tickets, soloGriego.pedidos.pedidos, soloGriego.pedidos.neto], [0, 1, '230.00'], 'El filtro de griego encuentra sus pedidos');
  // Rango largo agrupa por mes.
  const anual = await servicio.reporte({ ...filtros, desde: '2026-01-01', hasta: '2026-11-30' });
  assert.equal(anual.filtros.agrupacion, 'MES');
  assert.equal(anual.porPeriodo.length, 11);
  assert.deepEqual(anual.porPeriodo.at(-1), { periodo: '2026-11-01', tickets: 5, venta: '1155.00' }, 'Noviembre incluye la venta del domingo 1');
  await assert.rejects(servicio.reporte({ ...filtros, desde: '2025-01-01', hasta: '2026-01-05' }), /máximo un año/);

  // Tickets por página y detalle de un ticket.
  const lista = await servicio.tickets(filtros, 1);
  assert.deepEqual([lista.total, lista.paginas, lista.tickets.length], [5, 1, 5]);
  assert.equal(lista.tickets[0].productos, '1× Litro (Fresa)', 'Del más reciente al más antiguo');
  assert.equal(lista.tickets.filter((t) => t.cancelada).length, 1);
  const conMitad = lista.tickets.find((t) => t.productos.includes('½'));
  const detalle = await servicio.ticket(conMitad.id);
  assert.deepEqual([detalle.sucursal.nombre, detalle.cajera, detalle.total, detalle.renglones.length, detalle.renglones[1].sabor2], ['Colibrí', 'Ana', '300.00', 2, 'Nuez']);
  const dosPorUno = await servicio.ticket(lista.tickets.find((t) => t.descuento === '15.00').id);
  assert.deepEqual([dosPorUno.subtotal, dosPorUno.descuento, dosPorUno.total], ['30.00', '15.00', '15.00']);
  assert.deepEqual(dosPorUno.promociones, [{ nombre: '2x1 en hielitos', unidades: 2, descuento: '15.00' }]);
  const canceladaDetalle = await servicio.ticket(cancelada.id);
  assert.equal(canceladaDetalle.cancelacion.motivo, 'Se capturó dos veces');
  await assert.rejects(servicio.ticket(999999), /no existe/);

  // Descargas: Excel con sus hojas y un renglón por producto vendido; PDF válido.
  const excel = await descargar(escribirExcel, r, filtros);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(excel);
  assert.deepEqual(libro.worksheets.map((h) => h.name), ['Resumen', 'Por sucursal', 'Por día', 'Por producto', 'Por sabor', 'Por promoción', 'Métodos de pago', 'Por cajera', 'Tickets', 'Cancelaciones', 'Pedidos anticipados']);
  const hojaTickets = libro.getWorksheet('Tickets');
  assert.equal(hojaTickets.rowCount, 1 + 6, 'Un renglón por producto de los 5 tickets (uno con dos productos)');
  assert.equal(typeof hojaTickets.getRow(2).getCell(9).value, 'number', 'Los importes van como números');
  assert.equal(libro.getWorksheet('Por sucursal').getRow(2).getCell(3).value, 315);
  assert.deepEqual(libro.getWorksheet('Por promoción').getRow(2).values.slice(1), ['2x1 en hielitos', 1, 2, 15]);
  const conPromocion = [...Array(hojaTickets.rowCount - 1).keys()].map((i) => hojaTickets.getRow(i + 2)).find((fila) => fila.getCell(12).value);
  assert.equal(conPromocion.getCell(12).value, '2x1 en hielitos -15.00', 'Cada renglón lleva las promociones de su ticket');
  const pdf = await descargar(escribirPdf, r, filtros);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 2000, 'El PDF trae contenido');

  console.log('Reporte de ventas verificado en PostgreSQL: venta neta, días locales, filtros, descuentos por promoción, litros por sabor, pagos, tickets, cancelaciones, pedidos aparte, Excel y PDF.');
} finally {
  await prisma.$disconnect();
}
