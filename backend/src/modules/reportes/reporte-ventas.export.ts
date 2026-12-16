import type { Writable } from 'node:stream';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { formatoFolio } from '../pos/folio.js';
import type { FiltrosReporte, ReporteVentasService } from './reporte-ventas.service.js';

type Reporte = Awaited<ReturnType<ReporteVentasService['reporte']>>;

export const METODO_LEGIBLE: Record<string, string> = {
  EFECTIVO: 'Efectivo', TARJETA_CREDITO: 'Tarjeta de crédito', TARJETA_DEBITO: 'Tarjeta de débito', TRANSFERENCIA: 'Transferencia',
};
const TIPO_PAGO: Record<string, string> = { ANTICIPO: 'Anticipo', LIQUIDACION: 'Liquidación', DEVOLUCION: 'Devolución' };
const ESTADO_PEDIDO: Record<string, string> = {
  PENDIENTE: 'Por confirmar', CONFIRMADO: 'Confirmado', RECHAZADO: 'Rechazado', EN_CAMINO: 'En camino', EN_SUCURSAL: 'En sucursal', ENTREGADO: 'Entregado', CANCELADO: 'Cancelado',
};
/** El PDF incluye el detalle de tickets solo hasta este número; con más, remite al Excel. */
export const TICKETS_EN_PDF = 300;

const PESOS = '"$"#,##0.00';
const num = (valor: string) => Number(valor);

function fechaHora(fecha: Date, timezone: string) {
  return new Intl.DateTimeFormat('es-MX', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(fecha);
}

function etiquetaPeriodo(periodo: string, agrupacion: 'DIA' | 'MES') {
  const fecha = new Date(`${periodo}T12:00:00Z`);
  return agrupacion === 'DIA'
    ? new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(fecha)
    : new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(fecha);
}

export function nombreArchivo(reporte: Reporte, extension: 'xlsx' | 'pdf') {
  return `reporte-ventas_${reporte.filtros.desde}_${reporte.filtros.hasta}.${extension}`;
}

function describirFiltros(reporte: Reporte) {
  const f = reporte.filtros;
  return [
    `Periodo: ${f.desde} al ${f.hasta} (${f.dias} ${f.dias === 1 ? 'día' : 'días'}, hora de ${f.timezone})`,
    `Sucursales: ${f.sucursales.map((s) => s.nombre).join(', ')}`,
    ...(f.cajera ? [`Cajera: ${f.cajera.nombre}`] : []),
    ...(f.producto ? [`Producto: ${f.producto.nombre} (tickets que lo incluyen)`] : []),
  ];
}

/** Excel con una hoja por sección; los montos van como números para que se puedan sumar y filtrar. */
export async function escribirExcel(salida: Writable, reporte: Reporte, servicio: ReporteVentasService, filtros: FiltrosReporte, generadoPor: string) {
  const libro = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: salida, useStyles: true });
  libro.creator = 'Unicornio ERP';
  const hoja = (nombre: string, columnas: { header: string; key: string; width: number; dinero?: boolean }[]) => {
    const h = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
    h.columns = columnas.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.dinero ? { numFmt: PESOS } : {} }));
    h.getRow(1).font = { bold: true };
    return h;
  };
  const tz = reporte.filtros.timezone;

  const resumen = hoja('Resumen', [{ header: 'Concepto', key: 'concepto', width: 34 }, { header: 'Valor', key: 'valor', width: 60 }]);
  for (const linea of describirFiltros(reporte)) {
    const [concepto, ...resto] = linea.split(': ');
    resumen.addRow({ concepto, valor: resto.join(': ') }).commit();
  }
  resumen.addRow({ concepto: 'Generado por', valor: generadoPor }).commit();
  const montos: [string, number][] = [
    ['Venta neta', num(reporte.resumen.ventaNeta)], ['Ticket promedio', num(reporte.resumen.ticketPromedio)], ['Descuentos por promociones', num(reporte.resumen.descuentos)],
    ['Descuentos autorizados', num(reporte.resumen.descuentosAutorizados.total)],
    ['Monto cancelado', num(reporte.resumen.canceladas.total)], ['Pedidos anticipados: cobrado neto', num(reporte.pedidos.neto)],
  ];
  resumen.addRow({ concepto: 'Tickets', valor: reporte.resumen.tickets }).commit();
  resumen.addRow({ concepto: 'Tickets cancelados', valor: reporte.resumen.canceladas.tickets }).commit();
  for (const [concepto, valor] of montos) {
    const fila = resumen.addRow({ concepto, valor });
    fila.getCell('valor').numFmt = PESOS;
    fila.commit();
  }
  resumen.commit();

  const sucursales = hoja('Por sucursal', [{ header: 'Sucursal', key: 'nombre', width: 28 }, { header: 'Tickets', key: 'tickets', width: 10 }, { header: 'Venta neta', key: 'venta', width: 16, dinero: true }, { header: 'Descuentos por promociones', key: 'descuentos', width: 16, dinero: true }, { header: 'Descuentos autorizados', key: 'descuentosAutorizados', width: 16, dinero: true }]);
  for (const s of reporte.porSucursal) sucursales.addRow({ ...s, venta: num(s.venta), descuentos: num(s.descuentos), descuentosAutorizados: num(s.descuentosAutorizados) }).commit();
  sucursales.commit();

  const periodos = hoja(reporte.filtros.agrupacion === 'DIA' ? 'Por día' : 'Por mes', [{ header: 'Periodo', key: 'etiqueta', width: 26 }, { header: 'Fecha', key: 'periodo', width: 12 }, { header: 'Tickets', key: 'tickets', width: 10 }, { header: 'Venta neta', key: 'venta', width: 16, dinero: true }]);
  for (const p of reporte.porPeriodo) periodos.addRow({ etiqueta: etiquetaPeriodo(p.periodo, reporte.filtros.agrupacion), periodo: p.periodo, tickets: p.tickets, venta: num(p.venta) }).commit();
  periodos.commit();

  const productos = hoja('Por producto', [{ header: 'Producto', key: 'nombre', width: 34 }, { header: 'Unidades', key: 'unidades', width: 10 }, { header: 'Importe', key: 'importe', width: 16, dinero: true }]);
  for (const p of reporte.porProducto) productos.addRow({ ...p, importe: num(p.importe) }).commit();
  productos.commit();

  const sabores = hoja('Por sabor', [{ header: 'Sabor', key: 'nombre', width: 28 }, { header: 'Litros', key: 'litros', width: 12 }]);
  for (const s of reporte.porSabor) sabores.addRow({ nombre: s.nombre, litros: num(s.litros) }).commit();
  sabores.commit();

  const promociones = hoja('Por promoción', [{ header: 'Promoción', key: 'nombre', width: 30 }, { header: 'Tickets', key: 'tickets', width: 10 }, { header: 'Unidades', key: 'unidades', width: 10 }, { header: 'Descuento', key: 'descuento', width: 16, dinero: true }]);
  for (const p of reporte.porPromocion) promociones.addRow({ ...p, descuento: num(p.descuento) }).commit();
  promociones.commit();

  const metodos = hoja('Métodos de pago', [{ header: 'Método', key: 'metodo', width: 22 }, { header: 'Monto', key: 'monto', width: 16, dinero: true }]);
  for (const m of reporte.porMetodo) metodos.addRow({ metodo: METODO_LEGIBLE[m.metodo] ?? m.metodo, monto: num(m.monto) }).commit();
  metodos.commit();

  const cajeras = hoja('Por cajera', [{ header: 'Cajera', key: 'nombre', width: 28 }, { header: 'Tickets', key: 'tickets', width: 10 }, { header: 'Venta neta', key: 'venta', width: 16, dinero: true }]);
  for (const c of reporte.porCajera) cajeras.addRow({ ...c, venta: num(c.venta) }).commit();
  cajeras.commit();

  // Detalle: un renglón por producto vendido, con los datos del ticket repetidos para poder filtrar.
  const detalle = hoja('Tickets', [
    { header: 'Folio', key: 'folio', width: 14 }, { header: 'Fecha y hora', key: 'fecha', width: 18 }, { header: 'Sucursal', key: 'sucursal', width: 20 },
    { header: 'Cajera', key: 'cajera', width: 22 }, { header: 'Producto', key: 'producto', width: 28 }, { header: 'Sabor', key: 'sabor', width: 24 },
    { header: 'Cantidad', key: 'cantidad', width: 10 }, { header: 'Precio', key: 'precio', width: 12, dinero: true }, { header: 'Importe', key: 'importe', width: 12, dinero: true },
    { header: 'Regalo', key: 'regalo', width: 8 }, { header: 'Descuento del ticket', key: 'descuento', width: 14, dinero: true }, { header: 'Promociones', key: 'promociones', width: 30 }, { header: 'Total del ticket', key: 'total', width: 14, dinero: true },
    { header: 'Pagos', key: 'pagos', width: 34 }, { header: 'Cancelada', key: 'cancelada', width: 10 }, { header: 'Sin internet', key: 'sinConexion', width: 11 },
  ]);
  for await (const v of servicio.ticketsCompletos(filtros)) {
    const comunes = {
      folio: formatoFolio(v.terminalId, v.consecutivo), fecha: fechaHora(v.vendidaAt, tz), sucursal: v.sucursal.nombre, cajera: v.usuario.nombre,
      descuento: Number(v.descuento), promociones: v.solicitudDescuento ? `Descuento autorizado -${v.descuento.toFixed(2)}` : v.descuentosPromocion.map((p) => `${p.nombrePromocion} -${p.descuento.toFixed(2)}`).join(' · '), total: Number(v.total), pagos: v.pagos.map((p) => `${METODO_LEGIBLE[p.metodo] ?? p.metodo} ${p.monto.toFixed(2)}`).join(' · '),
      cancelada: v.cancelacion ? 'Sí' : '', sinConexion: v.sinConexion ? 'Sí' : '',
    };
    for (const d of v.detalles) {
      detalle.addRow({
        ...comunes, producto: d.nombreProducto, sabor: d.nombreSabor ? (d.nombreSabor2 ? `½ ${d.nombreSabor} + ½ ${d.nombreSabor2}` : d.nombreSabor) : '',
        cantidad: d.cantidad, precio: Number(d.precioUnitario), importe: Number(d.importe), regalo: d.esRegalo ? 'Sí' : '',
      }).commit();
    }
  }
  detalle.commit();

  const cancelaciones = await servicio.cancelaciones(filtros, servicio.rango(filtros));
  const hojaCanceladas = hoja('Cancelaciones', [
    { header: 'Folio', key: 'folio', width: 14 }, { header: 'Vendida', key: 'vendida', width: 18 }, { header: 'Cancelada', key: 'canceladaAt', width: 18 },
    { header: 'Sucursal', key: 'sucursal', width: 20 }, { header: 'Cajera', key: 'cajera', width: 22 }, { header: 'Autorizó', key: 'autorizo', width: 22 },
    { header: 'Motivo', key: 'motivo', width: 36 }, { header: 'Productos', key: 'productos', width: 44 }, { header: 'Total', key: 'total', width: 12, dinero: true },
  ]);
  for (const c of cancelaciones.lista) {
    hojaCanceladas.addRow({ ...c, vendida: fechaHora(c.vendidaAt, tz), canceladaAt: fechaHora(c.canceladaAt, tz), total: num(c.total) }).commit();
  }
  hojaCanceladas.commit();

  const pedidos = await servicio.pedidos(filtros, servicio.rango(filtros));
  const hojaPedidos = hoja('Pedidos anticipados', [
    { header: 'Pedido', key: 'id', width: 9 }, { header: 'Sucursal', key: 'sucursal', width: 20 }, { header: 'Capturó', key: 'capturo', width: 22 },
    { header: 'Cliente', key: 'cliente', width: 24 }, { header: 'Entrega', key: 'fechaEntrega', width: 12 }, { header: 'Estado', key: 'estado', width: 14 },
    { header: 'Productos', key: 'productos', width: 44 }, { header: 'Total del pedido', key: 'total', width: 14, dinero: true }, { header: 'Cobrado en el periodo', key: 'cobrado', width: 16, dinero: true },
  ]);
  for (const p of pedidos.lista) hojaPedidos.addRow({ ...p, estado: ESTADO_PEDIDO[p.estado] ?? p.estado, total: num(p.total), cobrado: num(p.cobradoEnPeriodo) }).commit();
  hojaPedidos.addRow({}).commit();
  for (const [tipo, fila] of [['ANTICIPO', pedidos.anticipos], ['LIQUIDACION', pedidos.liquidaciones], ['DEVOLUCION', pedidos.devoluciones]] as const) {
    const r = hojaPedidos.addRow({ productos: `${TIPO_PAGO[tipo]}s (${fila.pagos})`, cobrado: tipo === 'DEVOLUCION' ? -num(fila.monto) : num(fila.monto) });
    r.commit();
  }
  const neto = hojaPedidos.addRow({ productos: 'Cobrado neto', cobrado: num(pedidos.neto) });
  neto.font = { bold: true };
  neto.commit();
  hojaPedidos.commit();

  await libro.commit();
}

/** PDF tamaño carta con el resumen y las secciones; el detalle de tickets solo si es corto. */
export async function escribirPdf(salida: Writable, reporte: Reporte, servicio: ReporteVentasService, filtros: FiltrosReporte, generadoPor: string) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 40, info: { Title: 'Reporte de ventas', Author: 'Unicornio ERP' } });
  doc.pipe(salida);
  const tz = reporte.filtros.timezone;
  const pesos = (valor: string | number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(valor));
  const ancho = doc.page.width - 80;
  const finPagina = () => doc.page.height - 50;

  const titulo = (texto: string) => {
    if (doc.y > finPagina() - 80) doc.addPage();
    doc.moveDown(0.8).font('Helvetica-Bold').fontSize(12).fillColor('#701a75').text(texto, 40).fillColor('black').moveDown(0.3);
  };
  /** Tabla simple: columnas con ancho relativo y alineación; repite el encabezado al cambiar de página. */
  const tabla = (columnas: { titulo: string; ancho: number; derecha?: boolean }[], filas: string[][]) => {
    const total = columnas.reduce((s, c) => s + c.ancho, 0);
    const anchos = columnas.map((c) => (c.ancho / total) * ancho);
    const fila = (celdas: string[], negrita: boolean) => {
      doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      const alto = Math.max(...celdas.map((t, i) => doc.heightOfString(t, { width: anchos[i] - 4 }))) + 4;
      if (doc.y + alto > finPagina()) { doc.addPage(); if (!negrita) fila(columnas.map((c) => c.titulo), true); doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5); }
      const y = doc.y;
      let x = 40;
      celdas.forEach((t, i) => { doc.text(t, x + 2, y + 2, { width: anchos[i] - 4, align: columnas[i].derecha ? 'right' : 'left' }); x += anchos[i]; });
      doc.y = y + alto;
      doc.moveTo(40, doc.y).lineTo(40 + ancho, doc.y).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    };
    fila(columnas.map((c) => c.titulo), true);
    if (!filas.length) { doc.font('Helvetica-Oblique').fontSize(8.5).text('Sin datos en el periodo.', 42, doc.y + 3); doc.moveDown(0.3); return; }
    for (const celdas of filas) fila(celdas, false);
    doc.x = 40;
  };

  doc.font('Helvetica-Bold').fontSize(18).text('Reporte de ventas', 40, 40);
  doc.font('Helvetica').fontSize(9).fillColor('#475569');
  for (const linea of describirFiltros(reporte)) doc.text(linea);
  doc.text(`Generado por ${generadoPor} el ${fechaHora(new Date(), tz)}`).fillColor('black');

  titulo('Resumen');
  tabla([{ titulo: 'Concepto', ancho: 3 }, { titulo: 'Valor', ancho: 2, derecha: true }], [
    ['Venta neta', pesos(reporte.resumen.ventaNeta)], ['Tickets', String(reporte.resumen.tickets)], ['Ticket promedio', pesos(reporte.resumen.ticketPromedio)],
    ['Descuentos por promociones', pesos(reporte.resumen.descuentos)],
    ['Descuentos autorizados', `${reporte.resumen.descuentosAutorizados.tickets} · ${pesos(reporte.resumen.descuentosAutorizados.total)}`], ['Tickets cancelados', `${reporte.resumen.canceladas.tickets} · ${pesos(reporte.resumen.canceladas.total)}`],
    ['Pedidos anticipados: cobrado neto (aparte)', pesos(reporte.pedidos.neto)],
  ]);

  titulo('Por sucursal');
  tabla([{ titulo: 'Sucursal', ancho: 3 }, { titulo: 'Tickets', ancho: 1, derecha: true }, { titulo: 'Venta neta', ancho: 2, derecha: true }, { titulo: 'Promociones', ancho: 2, derecha: true }, { titulo: 'Autorizados', ancho: 2, derecha: true }],
    reporte.porSucursal.map((s) => [s.nombre, String(s.tickets), pesos(s.venta), pesos(s.descuentos), pesos(s.descuentosAutorizados)]));

  titulo(reporte.filtros.agrupacion === 'DIA' ? 'Por día' : 'Por mes');
  tabla([{ titulo: 'Periodo', ancho: 3 }, { titulo: 'Tickets', ancho: 1, derecha: true }, { titulo: 'Venta neta', ancho: 2, derecha: true }],
    reporte.porPeriodo.map((p) => [etiquetaPeriodo(p.periodo, reporte.filtros.agrupacion), String(p.tickets), pesos(p.venta)]));

  titulo('Por producto');
  tabla([{ titulo: 'Producto', ancho: 4 }, { titulo: 'Unidades', ancho: 1, derecha: true }, { titulo: 'Importe', ancho: 2, derecha: true }],
    reporte.porProducto.map((p) => [p.nombre, String(p.unidades), pesos(p.importe)]));

  titulo('Por sabor (litros)');
  tabla([{ titulo: 'Sabor', ancho: 4 }, { titulo: 'Litros', ancho: 2, derecha: true }], reporte.porSabor.map((s) => [s.nombre, Number(s.litros).toFixed(3)]));

  titulo('Por promoción');
  tabla([{ titulo: 'Promoción', ancho: 3 }, { titulo: 'Tickets', ancho: 1, derecha: true }, { titulo: 'Unidades', ancho: 1, derecha: true }, { titulo: 'Descuento', ancho: 2, derecha: true }],
    reporte.porPromocion.map((p) => [p.nombre, String(p.tickets), String(p.unidades), pesos(p.descuento)]));

  titulo('Métodos de pago');
  tabla([{ titulo: 'Método', ancho: 4 }, { titulo: 'Monto', ancho: 2, derecha: true }], reporte.porMetodo.map((m) => [METODO_LEGIBLE[m.metodo] ?? m.metodo, pesos(m.monto)]));

  titulo('Por cajera');
  tabla([{ titulo: 'Cajera', ancho: 3 }, { titulo: 'Tickets', ancho: 1, derecha: true }, { titulo: 'Venta neta', ancho: 2, derecha: true }],
    reporte.porCajera.map((c) => [c.nombre, String(c.tickets), pesos(c.venta)]));

  titulo(`Cancelaciones (${reporte.cancelaciones.tickets})`);
  tabla([{ titulo: 'Folio', ancho: 1.3 }, { titulo: 'Cancelada', ancho: 1.4 }, { titulo: 'Sucursal / cajera', ancho: 2 }, { titulo: 'Autorizó', ancho: 1.5 }, { titulo: 'Motivo', ancho: 2.5 }, { titulo: 'Total', ancho: 1.2, derecha: true }],
    reporte.cancelaciones.lista.map((c) => [c.folio, fechaHora(c.canceladaAt, tz), `${c.sucursal} · ${c.cajera}`, c.autorizo, c.motivo, pesos(c.total)]));
  if (reporte.cancelaciones.truncado) doc.font('Helvetica-Oblique').fontSize(8).text('Lista recortada; el Excel incluye todas las cancelaciones.', 40);

  titulo(`Pedidos anticipados (aparte de la venta de mostrador)`);
  tabla([{ titulo: 'Concepto', ancho: 3 }, { titulo: 'Pagos', ancho: 1, derecha: true }, { titulo: 'Monto', ancho: 2, derecha: true }], [
    ['Anticipos', String(reporte.pedidos.anticipos.pagos), pesos(reporte.pedidos.anticipos.monto)],
    ['Liquidaciones', String(reporte.pedidos.liquidaciones.pagos), pesos(reporte.pedidos.liquidaciones.monto)],
    ['Devoluciones', String(reporte.pedidos.devoluciones.pagos), Number(reporte.pedidos.devoluciones.monto) > 0 ? `-${pesos(reporte.pedidos.devoluciones.monto)}` : pesos(0)],
    ['Cobrado neto', '', pesos(reporte.pedidos.neto)],
  ]);
  doc.moveDown(0.4);
  tabla([{ titulo: 'Pedido', ancho: 0.8 }, { titulo: 'Sucursal', ancho: 1.5 }, { titulo: 'Entrega', ancho: 1.1 }, { titulo: 'Estado', ancho: 1.1 }, { titulo: 'Productos', ancho: 3 }, { titulo: 'Cobrado', ancho: 1.2, derecha: true }],
    reporte.pedidos.lista.map((p) => [`#${p.id}`, p.sucursal, p.fechaEntrega, ESTADO_PEDIDO[p.estado] ?? p.estado, p.productos, pesos(p.cobradoEnPeriodo)]));
  if (reporte.pedidos.truncado) doc.font('Helvetica-Oblique').fontSize(8).text('Lista recortada; el Excel incluye todos los pedidos.', 40);

  const totalTickets = reporte.resumen.tickets + reporte.resumen.canceladas.tickets;
  titulo('Detalle de tickets');
  if (totalTickets > TICKETS_EN_PDF) {
    doc.font('Helvetica').fontSize(9).text(`El periodo tiene ${totalTickets} tickets; el detalle completo está en la descarga de Excel (hoja «Tickets»).`, 40);
  } else {
    const filas: string[][] = [];
    for await (const v of servicio.ticketsCompletos(filtros)) {
      const productos = v.detalles.map((d) => `${d.cantidad}× ${d.nombreProducto}${d.nombreSabor ? ` (${d.nombreSabor2 ? `½ ${d.nombreSabor} + ½ ${d.nombreSabor2}` : d.nombreSabor})` : ''} ${pesos(d.importe.toFixed(2))}`).join('\n');
      const descuento = v.solicitudDescuento
        ? `\nDescuento autorizado: -${pesos(v.descuento.toFixed(2))}`
        : v.descuentosPromocion.map((p) => `\n${p.nombrePromocion}: -${pesos(p.descuento.toFixed(2))}`).join('');
      filas.push([formatoFolio(v.terminalId, v.consecutivo), fechaHora(v.vendidaAt, tz), `${v.sucursal.nombre}\n${v.usuario.nombre}`, productos + descuento,
        v.pagos.map((p) => METODO_LEGIBLE[p.metodo] ?? p.metodo).join(', '), `${pesos(v.total.toFixed(2))}${v.cancelacion ? '\nCANCELADA' : ''}`]);
    }
    tabla([{ titulo: 'Folio', ancho: 1.2 }, { titulo: 'Fecha', ancho: 1.3 }, { titulo: 'Sucursal / cajera', ancho: 1.6 }, { titulo: 'Productos', ancho: 4 }, { titulo: 'Pago', ancho: 1.3 }, { titulo: 'Total', ancho: 1.2, derecha: true }], filas);
  }

  const fin = new Promise<void>((resolve, reject) => { salida.on('finish', resolve); salida.on('error', reject); });
  doc.end();
  await fin;
}
