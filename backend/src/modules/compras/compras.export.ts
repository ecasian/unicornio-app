import type { Writable } from 'node:stream';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { CompraReporte, ComprasService } from './compras.service.js';

type Reporte = Awaited<ReturnType<ComprasService['reporte']>>;

export const UNIDAD_LEGIBLE: Record<string, string> = { KILO: 'kg', GRAMO: 'g', PIEZA: 'pza', LITRO: 'L' };
/** El PDF incluye el detalle de compras solo hasta este número; con más, remite al Excel. */
export const COMPRAS_EN_PDF = 300;

const PESOS = '"$"#,##0.00';
const num = (valor: string) => Number(valor);
const cantidad = (valor: string) => Number(valor).toLocaleString('es-MX', { maximumFractionDigits: 3 });

function fechaHora(fecha: Date, timezone: string) {
  return new Intl.DateTimeFormat('es-MX', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(fecha);
}

function etiquetaPeriodo(periodo: string, agrupacion: 'DIA' | 'MES') {
  const fecha = new Date(`${periodo}T12:00:00Z`);
  return agrupacion === 'DIA'
    ? new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(fecha)
    : new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(fecha);
}

export const textoDescuento = (c: Pick<CompraReporte, 'descuentoTipo' | 'descuentoValor'>) =>
  c.descuentoTipo === 'PORCENTAJE' ? `${Number(c.descuentoValor)} %` : c.descuentoTipo === 'MONTO' ? 'Monto' : '';

export function nombreArchivo(reporte: Reporte, extension: 'xlsx' | 'pdf') {
  return `reporte-compras_${reporte.filtros.desde}_${reporte.filtros.hasta}.${extension}`;
}

function describirFiltros(reporte: Reporte) {
  const f = reporte.filtros;
  return [
    `Periodo: ${f.desde} al ${f.hasta} (${f.dias} ${f.dias === 1 ? 'día' : 'días'})`,
    ...(f.producto ? [`Producto: ${f.producto.nombre}`] : []),
    ...(f.proveedor ? [`Proveedor: ${f.proveedor}`] : []),
    ...(f.registro ? [`Registró: ${f.registro.nombre}`] : []),
  ];
}

/** Excel con una hoja por sección; montos y cantidades como números para poder sumar y filtrar. */
export async function escribirExcel(salida: Writable, reporte: Reporte, compras: CompraReporte[], generadoPor: string) {
  const libro = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: salida, useStyles: true });
  libro.creator = 'Unicornio ERP';
  const hoja = (nombre: string, columnas: { header: string; key: string; width: number; dinero?: boolean }[]) => {
    const h = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
    h.columns = columnas.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.dinero ? { numFmt: PESOS } : {} }));
    h.getRow(1).font = { bold: true };
    return h;
  };
  const tz = reporte.filtros.timezone;

  const resumen = hoja('Resumen', [{ header: 'Concepto', key: 'concepto', width: 30 }, { header: 'Valor', key: 'valor', width: 50 }]);
  for (const linea of describirFiltros(reporte)) {
    const [concepto, ...resto] = linea.split(': ');
    resumen.addRow({ concepto, valor: resto.join(': ') }).commit();
  }
  resumen.addRow({ concepto: 'Generado por', valor: generadoPor }).commit();
  resumen.addRow({ concepto: 'Compras', valor: reporte.resumen.compras }).commit();
  resumen.addRow({ concepto: 'Compras canceladas', valor: reporte.resumen.canceladas.compras }).commit();
  for (const [concepto, valor] of [['Total gastado', reporte.resumen.total], ['Descuentos', reporte.resumen.descuentos], ['Monto cancelado', reporte.resumen.canceladas.total]] as const) {
    const fila = resumen.addRow({ concepto, valor: num(valor) });
    fila.getCell('valor').numFmt = PESOS;
    fila.commit();
  }
  resumen.commit();

  const productos = hoja('Por producto', [
    { header: 'Producto', key: 'nombre', width: 30 }, { header: 'Tipo', key: 'tipo', width: 14 }, { header: 'Unidad', key: 'unidad', width: 8 },
    { header: 'Cantidad', key: 'cantidad', width: 12 }, { header: 'Compras', key: 'compras', width: 9 },
    { header: 'Precio promedio', key: 'precioPromedio', width: 16, dinero: true }, { header: 'Total', key: 'total', width: 16, dinero: true },
  ]);
  for (const p of reporte.porProducto) {
    productos.addRow({ ...p, tipo: p.tipo === 'INSUMO' ? 'Insumo' : 'Materia prima', unidad: UNIDAD_LEGIBLE[p.unidad], cantidad: num(p.cantidad), precioPromedio: num(p.precioPromedio), total: num(p.total) }).commit();
  }
  productos.commit();

  const proveedores = hoja('Por proveedor', [{ header: 'Proveedor', key: 'proveedor', width: 30 }, { header: 'Compras', key: 'compras', width: 9 }, { header: 'Total', key: 'total', width: 16, dinero: true }]);
  for (const p of reporte.porProveedor) proveedores.addRow({ ...p, total: num(p.total) }).commit();
  proveedores.commit();

  const periodos = hoja(reporte.filtros.agrupacion === 'DIA' ? 'Por día' : 'Por mes', [{ header: 'Periodo', key: 'etiqueta', width: 26 }, { header: 'Fecha', key: 'periodo', width: 12 }, { header: 'Compras', key: 'compras', width: 9 }, { header: 'Total', key: 'total', width: 16, dinero: true }]);
  for (const p of reporte.porPeriodo) periodos.addRow({ etiqueta: etiquetaPeriodo(p.periodo, reporte.filtros.agrupacion), periodo: p.periodo, compras: p.compras, total: num(p.total) }).commit();
  periodos.commit();

  const detalle = hoja('Compras', [
    { header: 'Folio', key: 'id', width: 8 }, { header: 'Fecha', key: 'fecha', width: 12 }, { header: 'Proveedor', key: 'proveedor', width: 24 },
    { header: 'Producto', key: 'producto', width: 26 }, { header: 'Cantidad', key: 'cantidad', width: 11 }, { header: 'Unidad', key: 'unidad', width: 8 },
    { header: 'Precio unitario', key: 'precioUnitario', width: 15, dinero: true }, { header: 'Subtotal', key: 'subtotal', width: 14, dinero: true },
    { header: 'Descuento', key: 'tipoDescuento', width: 11 }, { header: 'Monto descuento', key: 'descuento', width: 15, dinero: true },
    { header: 'Total', key: 'total', width: 14, dinero: true }, { header: 'Nota', key: 'nota', width: 30 }, { header: 'Registró', key: 'registro', width: 20 },
    { header: 'Registrada', key: 'registradaAt', width: 18 }, { header: 'Estado', key: 'estado', width: 11 }, { header: 'Motivo de cancelación', key: 'motivo', width: 30 },
  ]);
  for (const c of compras) {
    detalle.addRow({
      id: c.id, fecha: c.fecha, proveedor: c.proveedor, producto: c.producto, cantidad: num(c.cantidad), unidad: UNIDAD_LEGIBLE[c.unidad],
      precioUnitario: num(c.precioUnitario), subtotal: num(c.subtotal), tipoDescuento: textoDescuento(c), descuento: num(c.descuento), total: num(c.total),
      nota: c.nota ?? '', registro: c.registro, registradaAt: fechaHora(c.registradaAt, tz), estado: c.cancelacion ? 'Cancelada' : 'Vigente', motivo: c.cancelacion?.motivo ?? '',
    }).commit();
  }
  detalle.commit();

  await libro.commit();
}

/** PDF tamaño carta con el resumen, los desgloses y el detalle de compras si es corto. */
export async function escribirPdf(salida: Writable, reporte: Reporte, compras: CompraReporte[], generadoPor: string) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 40, info: { Title: 'Reporte de compras', Author: 'Unicornio ERP' } });
  doc.pipe(salida);
  const tz = reporte.filtros.timezone;
  const pesos = (valor: string | number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(valor));
  const ancho = doc.page.width - 80;
  const finPagina = () => doc.page.height - 50;

  const titulo = (texto: string) => {
    if (doc.y > finPagina() - 80) doc.addPage();
    doc.moveDown(0.8).font('Helvetica-Bold').fontSize(12).fillColor('#701a75').text(texto, 40).fillColor('black').moveDown(0.3);
  };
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

  doc.font('Helvetica-Bold').fontSize(18).text('Reporte de compras', 40, 40);
  doc.font('Helvetica').fontSize(9).fillColor('#475569');
  for (const linea of describirFiltros(reporte)) doc.text(linea);
  doc.text(`Generado por ${generadoPor} el ${fechaHora(new Date(), tz)}`).fillColor('black');

  titulo('Resumen');
  tabla([{ titulo: 'Concepto', ancho: 3 }, { titulo: 'Valor', ancho: 2, derecha: true }], [
    ['Total gastado', pesos(reporte.resumen.total)], ['Compras', String(reporte.resumen.compras)], ['Descuentos', pesos(reporte.resumen.descuentos)],
    ['Compras canceladas', `${reporte.resumen.canceladas.compras} · ${pesos(reporte.resumen.canceladas.total)}`],
  ]);

  titulo('Por producto');
  tabla([{ titulo: 'Producto', ancho: 3 }, { titulo: 'Cantidad', ancho: 1.4, derecha: true }, { titulo: 'Compras', ancho: 1, derecha: true }, { titulo: 'Precio promedio', ancho: 1.6, derecha: true }, { titulo: 'Total', ancho: 1.6, derecha: true }],
    reporte.porProducto.map((p) => [`${p.nombre}${p.tipo === 'INSUMO' ? ' (insumo)' : ''}`, `${cantidad(p.cantidad)} ${UNIDAD_LEGIBLE[p.unidad]}`, String(p.compras), `${pesos(p.precioPromedio)}/${UNIDAD_LEGIBLE[p.unidad]}`, pesos(p.total)]));

  titulo('Por proveedor');
  tabla([{ titulo: 'Proveedor', ancho: 4 }, { titulo: 'Compras', ancho: 1, derecha: true }, { titulo: 'Total', ancho: 2, derecha: true }],
    reporte.porProveedor.map((p) => [p.proveedor, String(p.compras), pesos(p.total)]));

  titulo(reporte.filtros.agrupacion === 'DIA' ? 'Por día' : 'Por mes');
  tabla([{ titulo: 'Periodo', ancho: 3 }, { titulo: 'Compras', ancho: 1, derecha: true }, { titulo: 'Total', ancho: 2, derecha: true }],
    reporte.porPeriodo.map((p) => [etiquetaPeriodo(p.periodo, reporte.filtros.agrupacion), String(p.compras), pesos(p.total)]));

  titulo('Detalle de compras');
  if (compras.length > COMPRAS_EN_PDF) {
    doc.font('Helvetica').fontSize(9).text(`El periodo tiene ${compras.length} compras; el detalle completo está en la descarga de Excel (hoja «Compras»).`, 40);
  } else {
    tabla([{ titulo: 'Fecha', ancho: 1.1 }, { titulo: 'Proveedor', ancho: 1.6 }, { titulo: 'Producto', ancho: 2 }, { titulo: 'Cantidad', ancho: 1.2, derecha: true }, { titulo: 'Precio', ancho: 1.2, derecha: true }, { titulo: 'Descuento', ancho: 1.2, derecha: true }, { titulo: 'Total', ancho: 1.3, derecha: true }],
      compras.map((c) => [
        c.fecha, c.proveedor, `${c.producto}${c.nota ? `\n${c.nota}` : ''}`, `${cantidad(c.cantidad)} ${UNIDAD_LEGIBLE[c.unidad]}`, pesos(c.precioUnitario),
        Number(c.descuento) > 0 ? `-${pesos(c.descuento)}${c.descuentoTipo === 'PORCENTAJE' ? `\n(${Number(c.descuentoValor)} %)` : ''}` : '',
        `${pesos(c.total)}${c.cancelacion ? `\nCANCELADA: ${c.cancelacion.motivo}` : ''}`,
      ]));
  }

  const fin = new Promise<void>((resolve, reject) => { salida.on('finish', resolve); salida.on('error', reject); });
  doc.end();
  await fin;
}
