import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { litrosDeRenglones } from '../inventario-sucursales/inventario-vivo.ledger.js';
import { formatoFolio } from '../pos/folio.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';

export const DIAS_MAXIMOS_REPORTE = 366;
/** Hasta este número de días el reporte agrupa por día; con más, por mes. */
export const DIAS_AGRUPACION_DIARIA = 62;
export const TICKETS_POR_PAGINA = 50;
/** Tope de filas de cancelaciones y pedidos en pantalla y PDF (el Excel los incluye todos). */
export const TOPE_LISTA = 500;

export type FiltrosReporte = { desde: string; hasta: string; sucursalIds: number[]; cajeraId?: number; productoId?: number };
type Rango = { desde: string; hasta: string; dias: number; inicio: Date; fin: Date; timezone: string; agrupacion: 'DIA' | 'MES' };

const CERO = new Prisma.Decimal(0);
const dinero = (valor: Prisma.Decimal | null | undefined) => (valor ?? CERO).toFixed(2);

export function diasEntre(desde: string, hasta: string) {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1;
}

function siguientePeriodo(periodo: string, agrupacion: 'DIA' | 'MES') {
  const [y, m, d] = periodo.split('-').map(Number);
  const siguiente = agrupacion === 'DIA' ? new Date(Date.UTC(y, m - 1, d + 1)) : new Date(Date.UTC(y, m, 1));
  return siguiente.toISOString().slice(0, 10);
}

/** Periodos del rango sin huecos (días o primeros de mes), para que la tabla muestre también los ceros. */
export function periodosDelRango(desde: string, hasta: string, agrupacion: 'DIA' | 'MES') {
  const periodos: string[] = [];
  for (let p = agrupacion === 'DIA' ? desde : `${desde.slice(0, 8)}01`; p <= hasta; p = siguientePeriodo(p, agrupacion)) periodos.push(p);
  return periodos;
}

const textoProductos = (detalles: { cantidad: number; nombreProducto: string; nombreSabor: string | null; nombreSabor2: string | null }[]) =>
  detalles.map((d) => `${d.cantidad}× ${d.nombreProducto}${d.nombreSabor ? ` (${d.nombreSabor2 ? `½ ${d.nombreSabor} + ½ ${d.nombreSabor2}` : d.nombreSabor})` : ''}`).join(', ');

const selectTicket = {
  id: true, terminalId: true, consecutivo: true, vendidaAt: true, total: true, descuento: true, sinConexion: true,
  sucursal: { select: { nombre: true } }, usuario: { select: { nombre: true } },
  pagos: { select: { metodo: true, monto: true } },
  detalles: { select: { cantidad: true, nombreProducto: true, nombreSabor: true, nombreSabor2: true }, orderBy: { renglon: 'asc' as const } },
  cancelacion: { select: { motivo: true } },
  descuentosPromocion: { select: { nombrePromocion: true, descuento: true }, orderBy: { promocionId: 'asc' as const } },
  solicitudDescuento: { select: { motivo: true, respondidaPor: { select: { nombre: true } } } },
} satisfies Prisma.VentaPosSelect;

type TicketFila = Prisma.VentaPosGetPayload<{ select: typeof selectTicket }>;

/**
 * Reporte de ventas del POS para los administradores (solo lectura). Las ventas válidas (sin
 * cancelar) forman la venta neta; las canceladas y los pedidos anticipados van aparte. Los días
 * son de BUSINESS_TIMEZONE y la hora de cada venta es la de la tablet.
 */
@Injectable()
export class ReporteVentasService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  /** Datos para armar los filtros: hoy, sucursales, personas que han cobrado y productos. */
  async opciones(now = new Date()) {
    const hoy = resolveBusinessDate(undefined, this.timezone, now, 'today');
    const [sucursales, vendedoras, productos] = await Promise.all([
      this.prisma.sucursal.findMany({ select: { id: true, nombre: true, activo: true }, orderBy: { nombre: 'asc' } }),
      this.prisma.ventaPos.groupBy({ by: ['usuarioId'] }),
      this.prisma.productoPos.findMany({ select: { id: true, nombre: true, categoria: { select: { nombre: true } }, activo: true }, orderBy: [{ orden: 'asc' }, { nombre: 'asc' }] }),
    ]);
    const cajeras = vendedoras.length
      ? await this.prisma.usuarioInterno.findMany({ where: { id: { in: vendedoras.map((v) => v.usuarioId) } }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } })
      : [];
    return { hoy: hoy.fecha, timezone: hoy.timezone, sucursales, cajeras, productos: productos.map(({ categoria, ...p }) => ({ ...p, categoria: categoria.nombre })) };
  }

  rango(filtros: Pick<FiltrosReporte, 'desde' | 'hasta'>): Rango {
    const { desde, hasta } = filtros;
    if (Number.isNaN(Date.parse(`${desde}T00:00:00Z`)) || new Date(`${desde}T00:00:00Z`).toISOString().slice(0, 10) !== desde) throw new BadRequestException('La fecha inicial no existe');
    if (Number.isNaN(Date.parse(`${hasta}T00:00:00Z`)) || new Date(`${hasta}T00:00:00Z`).toISOString().slice(0, 10) !== hasta) throw new BadRequestException('La fecha final no existe');
    const dias = diasEntre(desde, hasta);
    if (dias < 1) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final');
    if (dias > DIAS_MAXIMOS_REPORTE) throw new BadRequestException('El reporte abarca máximo un año (366 días)');
    return {
      desde, hasta, dias, timezone: this.timezone, agrupacion: dias <= DIAS_AGRUPACION_DIARIA ? 'DIA' : 'MES',
      inicio: resolveBusinessDate(desde, this.timezone).start, fin: resolveBusinessDate(hasta, this.timezone).end,
    };
  }

  whereVentas(f: FiltrosReporte, r: Rango): Prisma.VentaPosWhereInput {
    return {
      vendidaAt: { gte: r.inicio, lt: r.fin }, sucursalId: { in: f.sucursalIds },
      ...(f.cajeraId ? { usuarioId: f.cajeraId } : {}),
      ...(f.productoId ? { detalles: { some: { productoId: f.productoId } } } : {}),
    };
  }

  private wherePagosPedido(f: FiltrosReporte, r: Rango): Prisma.PagoPedidoAnticipadoWhereInput {
    return {
      createdAt: { gte: r.inicio, lt: r.fin }, pedido: { sucursalId: { in: f.sucursalIds }, ...(f.productoId ? { detalles: { some: { productoId: f.productoId } } } : {}) },
      ...(f.cajeraId ? { usuarioId: f.cajeraId } : {}),
    };
  }

  async reporte(f: FiltrosReporte) {
    const r = this.rango(f);
    const base = this.whereVentas(f, r);
    const validas: Prisma.VentaPosWhereInput = { ...base, cancelacion: { is: null } };
    const canceladas: Prisma.VentaPosWhereInput = { ...base, cancelacion: { isNot: null } };
    const renglonesValidos: Prisma.DetalleVentaPosWhereInput = { venta: validas, ...(f.productoId ? { productoId: f.productoId } : {}) };
    // En serie: un reporte anual hace consultas pesadas y no debe acaparar el pool de conexiones.
    const resumen = await this.prisma.ventaPos.aggregate({ where: validas, _sum: { total: true, descuento: true }, _count: { _all: true } });
    const resumenCanceladas = await this.prisma.ventaPos.aggregate({ where: canceladas, _sum: { total: true }, _count: { _all: true } });
    const porSucursal = await this.prisma.ventaPos.groupBy({ by: ['sucursalId'], where: validas, _sum: { total: true, descuento: true }, _count: { _all: true } });
    // Descuentos autorizados en el ERP (descuento manual): van aparte de los de promociones.
    const conAutorizado: Prisma.VentaPosWhereInput = { ...validas, solicitudDescuentoId: { not: null } };
    const resumenAutorizados = await this.prisma.ventaPos.aggregate({ where: conAutorizado, _sum: { descuento: true }, _count: { _all: true } });
    const autorizadosPorSucursal = await this.prisma.ventaPos.groupBy({ by: ['sucursalId'], where: conAutorizado, _sum: { descuento: true } });
    const porCajera = await this.prisma.ventaPos.groupBy({ by: ['usuarioId'], where: validas, _sum: { total: true }, _count: { _all: true } });
    const porProducto = await this.prisma.detalleVentaPos.groupBy({ by: ['productoId'], where: renglonesValidos, _sum: { cantidad: true, importe: true } });
    const porSaborRenglones = await this.prisma.detalleVentaPos.groupBy({ by: ['productoId', 'saborId', 'saborId2'], where: renglonesValidos, _sum: { cantidad: true } });
    const porMetodo = await this.prisma.pagoVentaPos.groupBy({ by: ['metodo'], where: { venta: validas }, _sum: { monto: true } });
    const porPromocion = await this.prisma.descuentoPromocionVentaPos.groupBy({ by: ['promocionId'], where: { venta: validas }, _sum: { descuento: true, unidades: true }, _count: { _all: true } });
    const promociones = porPromocion.length
      ? await this.prisma.promocionPos.findMany({ where: { id: { in: porPromocion.map((p) => p.promocionId) } }, select: { id: true, nombre: true } })
      : [];
    const porPeriodo = await this.porPeriodo(f, r);
    const cancelaciones = await this.cancelaciones(f, r, TOPE_LISTA);
    const pedidos = await this.pedidos(f, r, TOPE_LISTA);

    const nombres = await this.nombres({
      sucursales: [...f.sucursalIds, ...porSucursal.map((s) => s.sucursalId)],
      usuarios: [...porCajera.map((c) => c.usuarioId), ...(f.cajeraId ? [f.cajeraId] : [])],
      productos: [...porProducto.map((p) => p.productoId), ...porSaborRenglones.map((p) => p.productoId), ...(f.productoId ? [f.productoId] : [])],
    });
    const litros = litrosDeRenglones(
      porSaborRenglones.map((p) => ({ productoId: p.productoId, saborId: p.saborId, saborId2: p.saborId2, cantidad: p._sum.cantidad ?? 0 })),
      nombres.litrosPorProducto,
    );
    const sabores = litros.size ? await this.prisma.sabor.findMany({ where: { id: { in: [...litros.keys()] } }, select: { id: true, nombre: true } }) : [];
    const tickets = resumen._count._all;
    const ventaNeta = resumen._sum.total ?? CERO;
    const porSucursalMapa = new Map(porSucursal.map((s) => [s.sucursalId, s]));

    return {
      filtros: {
        desde: r.desde, hasta: r.hasta, dias: r.dias, timezone: r.timezone, agrupacion: r.agrupacion,
        sucursales: f.sucursalIds.map((id) => ({ id, nombre: nombres.sucursal(id) })),
        cajera: f.cajeraId ? { id: f.cajeraId, nombre: nombres.usuario(f.cajeraId) } : null,
        producto: f.productoId ? { id: f.productoId, nombre: nombres.producto(f.productoId) } : null,
      },
      resumen: {
        ventaNeta: dinero(ventaNeta), tickets, ticketPromedio: tickets ? ventaNeta.div(tickets).toFixed(2) : '0.00',
        descuentos: dinero((resumen._sum.descuento ?? CERO).minus(resumenAutorizados._sum.descuento ?? CERO)),
        descuentosAutorizados: { tickets: resumenAutorizados._count._all, total: dinero(resumenAutorizados._sum.descuento) },
        canceladas: { tickets: resumenCanceladas._count._all, total: dinero(resumenCanceladas._sum.total) },
      },
      porSucursal: f.sucursalIds.map((id) => {
        const fila = porSucursalMapa.get(id);
        const autorizado = autorizadosPorSucursal.find((a) => a.sucursalId === id)?._sum.descuento ?? CERO;
        return {
          id, nombre: nombres.sucursal(id), tickets: fila?._count._all ?? 0, venta: dinero(fila?._sum.total),
          descuentos: dinero((fila?._sum.descuento ?? CERO).minus(autorizado)), descuentosAutorizados: dinero(autorizado),
        };
      }).sort((a, b) => Number(b.venta) - Number(a.venta) || a.nombre.localeCompare(b.nombre, 'es')),
      porPeriodo,
      porProducto: porProducto.map((p) => ({ id: p.productoId, nombre: nombres.producto(p.productoId), unidades: p._sum.cantidad ?? 0, importe: dinero(p._sum.importe) }))
        .sort((a, b) => Number(b.importe) - Number(a.importe) || b.unidades - a.unidades || a.nombre.localeCompare(b.nombre, 'es')),
      porSabor: sabores.map((s) => ({ id: s.id, nombre: s.nombre, litros: (litros.get(s.id) ?? CERO).toFixed(3) }))
        .sort((a, b) => Number(b.litros) - Number(a.litros) || a.nombre.localeCompare(b.nombre, 'es')),
      // Descuentos de promociones por promoción (nombre vigente), de las ventas no canceladas.
      porPromocion: porPromocion.map((p) => ({
        id: p.promocionId, nombre: promociones.find((x) => x.id === p.promocionId)?.nombre ?? `Promoción ${p.promocionId}`,
        tickets: p._count._all, unidades: p._sum.unidades ?? 0, descuento: dinero(p._sum.descuento),
      })).sort((a, b) => Number(b.descuento) - Number(a.descuento) || a.nombre.localeCompare(b.nombre, 'es')),
      porMetodo: porMetodo.map((m) => ({ metodo: m.metodo, monto: dinero(m._sum.monto) })).sort((a, b) => Number(b.monto) - Number(a.monto)),
      porCajera: porCajera.map((c) => ({ id: c.usuarioId, nombre: nombres.usuario(c.usuarioId), tickets: c._count._all, venta: dinero(c._sum.total) }))
        .sort((a, b) => Number(b.venta) - Number(a.venta) || a.nombre.localeCompare(b.nombre, 'es')),
      cancelaciones,
      pedidos,
    };
  }

  /** Venta neta por día (o por mes en rangos largos), con los periodos sin venta en cero. */
  private async porPeriodo(f: FiltrosReporte, r: Rango) {
    const unidad = r.agrupacion === 'DIA' ? 'day' : 'month';
    const filas = await this.prisma.$queryRaw<{ periodo: string; tickets: bigint; venta: Prisma.Decimal | null }[]>`
      SELECT to_char(date_trunc(${unidad}, (v."vendidaAt" AT TIME ZONE 'UTC') AT TIME ZONE ${r.timezone}), 'YYYY-MM-DD') AS periodo,
             count(*)::bigint AS tickets, sum(v."total") AS venta
      FROM "VentaPos" v
      WHERE v."vendidaAt" >= ${r.inicio} AND v."vendidaAt" < ${r.fin} AND v."sucursalId" = ANY(${f.sucursalIds}::int[])
        AND NOT EXISTS (SELECT 1 FROM "CancelacionVentaPos" c WHERE c."ventaId" = v."id")
        ${f.cajeraId ? Prisma.sql`AND v."usuarioId" = ${f.cajeraId}` : Prisma.empty}
        ${f.productoId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "DetalleVentaPos" d WHERE d."ventaId" = v."id" AND d."productoId" = ${f.productoId})` : Prisma.empty}
      GROUP BY 1 ORDER BY 1`;
    const porClave = new Map(filas.map((fila) => [fila.periodo, fila]));
    return periodosDelRango(r.desde, r.hasta, r.agrupacion).map((periodo) => {
      const fila = porClave.get(periodo);
      return { periodo, tickets: Number(fila?.tickets ?? 0), venta: dinero(fila?.venta) };
    });
  }

  async cancelaciones(f: FiltrosReporte, r: Rango, tope?: number) {
    const where: Prisma.VentaPosWhereInput = { ...this.whereVentas(f, r), cancelacion: { isNot: null } };
    const total = await this.prisma.ventaPos.count({ where });
    const filas = await this.prisma.ventaPos.findMany({
      where, orderBy: [{ vendidaAt: 'asc' }, { id: 'asc' }], ...(tope ? { take: tope } : {}),
      select: {
        id: true, terminalId: true, consecutivo: true, vendidaAt: true, total: true,
        sucursal: { select: { nombre: true } }, usuario: { select: { nombre: true } },
        detalles: { select: { cantidad: true, nombreProducto: true, nombreSabor: true, nombreSabor2: true }, orderBy: { renglon: 'asc' } },
        cancelacion: { select: { motivo: true, createdAt: true, solicitadaPor: { select: { nombre: true } }, autorizadaPor: { select: { nombre: true } } } },
      },
    });
    return {
      tickets: total, truncado: Boolean(tope && total > filas.length),
      lista: filas.map((v) => ({
        id: v.id, folio: formatoFolio(v.terminalId, v.consecutivo), vendidaAt: v.vendidaAt, canceladaAt: v.cancelacion!.createdAt,
        sucursal: v.sucursal.nombre, cajera: v.usuario.nombre, solicito: v.cancelacion!.solicitadaPor.nombre, autorizo: v.cancelacion!.autorizadaPor.nombre,
        motivo: v.cancelacion!.motivo, total: dinero(v.total), productos: textoProductos(v.detalles),
      })),
    };
  }

  /** Pedidos anticipados con pagos en el periodo: anticipos, liquidaciones y devoluciones, aparte de la venta de mostrador. */
  async pedidos(f: FiltrosReporte, r: Rango, tope?: number) {
    const wherePagos = this.wherePagosPedido(f, r);
    const porTipo = await this.prisma.pagoPedidoAnticipado.groupBy({ by: ['tipo'], where: wherePagos, _sum: { monto: true }, _count: { _all: true } });
    const where: Prisma.PedidoAnticipadoWhereInput = { pagos: { some: wherePagos } };
    const total = await this.prisma.pedidoAnticipado.count({ where });
    const filas = await this.prisma.pedidoAnticipado.findMany({
      where, orderBy: { id: 'asc' }, ...(tope ? { take: tope } : {}),
      select: {
        id: true, clienteNombre: true, fechaEntrega: true, estado: true, total: true, createdAt: true,
        sucursal: { select: { nombre: true } }, creadoPor: { select: { nombre: true } },
        detalles: { select: { cantidad: true, nombreProducto: true, nombreSabor: true }, orderBy: { id: 'asc' } },
        pagos: { where: wherePagos, select: { tipo: true, metodo: true, monto: true, createdAt: true } },
      },
    });
    const tipo = (t: 'ANTICIPO' | 'LIQUIDACION' | 'DEVOLUCION') => {
      const fila = porTipo.find((p) => p.tipo === t);
      return { pagos: fila?._count._all ?? 0, monto: fila?._sum.monto ?? CERO };
    };
    const [anticipos, liquidaciones, devoluciones] = [tipo('ANTICIPO'), tipo('LIQUIDACION'), tipo('DEVOLUCION')];
    const neto = anticipos.monto.plus(liquidaciones.monto).minus(devoluciones.monto);
    const firmar = (t: string, monto: Prisma.Decimal) => (t === 'DEVOLUCION' ? monto.neg() : monto);
    return {
      pedidos: total, truncado: Boolean(tope && total > filas.length),
      anticipos: { pagos: anticipos.pagos, monto: dinero(anticipos.monto) },
      liquidaciones: { pagos: liquidaciones.pagos, monto: dinero(liquidaciones.monto) },
      devoluciones: { pagos: devoluciones.pagos, monto: dinero(devoluciones.monto) },
      neto: dinero(neto),
      lista: filas.map((p) => ({
        id: p.id, sucursal: p.sucursal.nombre, capturo: p.creadoPor.nombre, cliente: p.clienteNombre, capturadoAt: p.createdAt,
        fechaEntrega: p.fechaEntrega.toISOString().slice(0, 10), estado: p.estado, total: dinero(p.total),
        productos: textoProductos(p.detalles.map((d) => ({ ...d, nombreSabor2: null }))),
        cobradoEnPeriodo: dinero(p.pagos.reduce((s, pago) => s.plus(firmar(pago.tipo, pago.monto)), CERO)),
      })),
    };
  }

  private vistaTicket(v: TicketFila) {
    return {
      id: v.id, folio: formatoFolio(v.terminalId, v.consecutivo), vendidaAt: v.vendidaAt, sucursal: v.sucursal.nombre, cajera: v.usuario.nombre,
      total: dinero(v.total), descuento: dinero(v.descuento), sinConexion: v.sinConexion, cancelada: Boolean(v.cancelacion),
      pagos: v.pagos.map((p) => ({ metodo: p.metodo, monto: dinero(p.monto) })), productos: textoProductos(v.detalles),
      promociones: v.descuentosPromocion.map((p) => ({ nombre: p.nombrePromocion, descuento: dinero(p.descuento) })),
      descuentoAutorizado: v.solicitudDescuento ? { motivo: v.solicitudDescuento.motivo, autorizo: v.solicitudDescuento.respondidaPor?.nombre ?? null } : null,
    };
  }

  /** Tickets del periodo (válidos y cancelados, marcados), del más reciente al más antiguo, por páginas. */
  async tickets(f: FiltrosReporte, pagina = 1) {
    const r = this.rango(f);
    const where = this.whereVentas(f, r);
    const total = await this.prisma.ventaPos.count({ where });
    const paginas = Math.max(1, Math.ceil(total / TICKETS_POR_PAGINA));
    const actual = Math.min(pagina, paginas);
    const filas = await this.prisma.ventaPos.findMany({ where, select: selectTicket, orderBy: [{ vendidaAt: 'desc' }, { id: 'desc' }], skip: (actual - 1) * TICKETS_POR_PAGINA, take: TICKETS_POR_PAGINA });
    return { total, pagina: actual, paginas, porPagina: TICKETS_POR_PAGINA, tickets: filas.map((v) => this.vistaTicket(v)) };
  }

  /** Recorre todos los tickets del periodo en orden cronológico por bloques, con sus renglones (para el Excel y el PDF). */
  async *ticketsCompletos(f: FiltrosReporte, bloque = 1000) {
    const r = this.rango(f);
    const where = this.whereVentas(f, r);
    for (let salto = 0; ; salto += bloque) {
      const filas = await this.prisma.ventaPos.findMany({
        where, orderBy: [{ vendidaAt: 'asc' }, { id: 'asc' }], skip: salto, take: bloque,
        select: {
          ...selectTicket,
          detalles: { select: { cantidad: true, nombreProducto: true, nombreSabor: true, nombreSabor2: true, precioUnitario: true, importe: true, esRegalo: true }, orderBy: { renglon: 'asc' } },
        },
      });
      if (!filas.length) return;
      yield* filas;
      if (filas.length < bloque) return;
    }
  }

  /** Un ticket con sus renglones, pagos y cancelación. */
  async ticket(id: number) {
    const v = await this.prisma.ventaPos.findUnique({
      where: { id },
      select: {
        id: true, terminalId: true, consecutivo: true, vendidaAt: true, total: true, descuento: true, efectivoRecibido: true, cambio: true, sinConexion: true, diferencias: true,
        sucursal: { select: { id: true, nombre: true } }, usuario: { select: { nombre: true } },
        detalles: { orderBy: { renglon: 'asc' }, select: { renglon: true, nombreProducto: true, nombreSabor: true, nombreSabor2: true, cantidad: true, precioUnitario: true, importe: true, esRegalo: true } },
        pagos: { select: { metodo: true, monto: true } },
        descuentosPromocion: { select: { nombrePromocion: true, unidades: true, descuento: true }, orderBy: { promocionId: 'asc' } },
        solicitudDescuento: { select: { motivo: true, respondidaPor: { select: { nombre: true } } } },
        cancelacion: { select: { motivo: true, createdAt: true, solicitadaPor: { select: { nombre: true } }, autorizadaPor: { select: { nombre: true } } } },
      },
    });
    if (!v) throw new NotFoundException('La venta no existe');
    return {
      id: v.id, folio: formatoFolio(v.terminalId, v.consecutivo), vendidaAt: v.vendidaAt, sucursal: v.sucursal, cajera: v.usuario.nombre,
      subtotal: dinero(v.total.plus(v.descuento)), descuento: dinero(v.descuento), total: dinero(v.total),
      efectivoRecibido: v.efectivoRecibido ? dinero(v.efectivoRecibido) : null, cambio: dinero(v.cambio), sinConexion: v.sinConexion, diferencias: v.diferencias,
      renglones: v.detalles.map((d) => ({ renglon: d.renglon, producto: d.nombreProducto, sabor: d.nombreSabor, sabor2: d.nombreSabor2, cantidad: d.cantidad, precioUnitario: dinero(d.precioUnitario), importe: dinero(d.importe), esRegalo: d.esRegalo })),
      pagos: v.pagos.map((p) => ({ metodo: p.metodo, monto: dinero(p.monto) })),
      promociones: v.descuentosPromocion.map((p) => ({ nombre: p.nombrePromocion, unidades: p.unidades, descuento: dinero(p.descuento) })),
      descuentoAutorizado: v.solicitudDescuento ? { motivo: v.solicitudDescuento.motivo, autorizo: v.solicitudDescuento.respondidaPor?.nombre ?? null } : null,
      cancelacion: v.cancelacion ? { motivo: v.cancelacion.motivo, canceladaAt: v.cancelacion.createdAt, solicito: v.cancelacion.solicitadaPor.nombre, autorizo: v.cancelacion.autorizadaPor.nombre } : null,
    };
  }

  private async nombres(ids: { sucursales: number[]; usuarios: number[]; productos: number[] }) {
    const unicos = (lista: number[]) => [...new Set(lista)];
    const [sucursales, usuarios, productos] = await Promise.all([
      this.prisma.sucursal.findMany({ where: { id: { in: unicos(ids.sucursales) } }, select: { id: true, nombre: true } }),
      this.prisma.usuarioInterno.findMany({ where: { id: { in: unicos(ids.usuarios) } }, select: { id: true, nombre: true } }),
      this.prisma.productoPos.findMany({ where: { id: { in: unicos(ids.productos) } }, select: { id: true, nombre: true, litrosYogurt: true } }),
    ]);
    const s = new Map(sucursales.map((x) => [x.id, x.nombre]));
    const u = new Map(usuarios.map((x) => [x.id, x.nombre]));
    const p = new Map(productos.map((x) => [x.id, x.nombre]));
    return {
      sucursal: (id: number) => s.get(id) ?? `Sucursal ${id}`,
      usuario: (id: number) => u.get(id) ?? `Usuario ${id}`,
      producto: (id: number) => p.get(id) ?? `Producto ${id}`,
      litrosPorProducto: new Map(productos.map((x) => [x.id, x.litrosYogurt])),
    };
  }
}
