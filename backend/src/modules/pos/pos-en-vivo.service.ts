import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPedidoAnticipado, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { sucursalesEnMinimo } from '../inventario-sucursales/minimos.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { formatoFolio } from './folio.js';
import { PosCajaService } from './pos-caja.service.js';

const D = (valor: string | number) => new Prisma.Decimal(valor);
const METODOS = ['EFECTIVO', 'TARJETA_CREDITO', 'TARJETA_DEBITO', 'TRANSFERENCIA'] as const;
const POR_ENTREGAR = [EstadoPedidoAnticipado.CONFIRMADO, EstadoPedidoAnticipado.EN_CAMINO, EstadoPedidoAnticipado.EN_SUCURSAL];
/** La tablet en la caja consulta el servidor al menos cada 2 minutos y su último uso se guarda cada minuto. */
export const EN_LINEA_MS = 5 * 60 * 1000;
const ULTIMOS_TICKETS = 10;

/**
 * Vista remota de los dueños (solo lectura): por sucursal activa, lo que pasa ahora mismo. Estado de la tablet y de la
 * caja abierta (con el efectivo que debería haber, como el corte X, sin avisar en la tablet), venta del día por la hora
 * de la tablet, sabores e insumos en el mínimo, cancelaciones por aprobar y pedidos anticipados. No registra nada.
 */
@Injectable()
export class PosEnVivoService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, private readonly caja: PosCajaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async resumen(now = new Date()) {
    const hoy = resolveBusinessDate(undefined, this.timezone, now, 'today');
    const sucursales = await this.prisma.sucursal.findMany({ where: { activo: true }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } });
    const ids = sucursales.map((s) => s.id);
    const ventana = { gte: hoy.start, lt: hoy.end };
    const diaEntrega = new Date(`${hoy.fecha}T00:00:00.000Z`);
    const [terminales, turnos, vigentes, canceladas, pagos, ultimas, enMinimo, cancelaciones, porConfirmar, entregaHoy] = await Promise.all([
      this.prisma.terminalPos.findMany({ where: { sucursalId: { in: ids }, revocadaAt: null, tokenHash: { not: null } }, select: { id: true, nombre: true, sucursalId: true, ultimoUsoAt: true }, orderBy: { id: 'desc' } }),
      this.prisma.turnoCaja.findMany({
        where: { sucursalId: { in: ids }, estado: 'ABIERTO' },
        select: { id: true, sucursalId: true, abiertoAt: true, turnoSucursal: true, cierreProgramadoAt: true, usuario: { select: { id: true, nombre: true } } },
      }),
      this.prisma.ventaPos.groupBy({ by: ['sucursalId'], where: { sucursalId: { in: ids }, vendidaAt: ventana, cancelacion: null }, _sum: { total: true }, _count: { _all: true }, _max: { vendidaAt: true } }),
      this.prisma.ventaPos.groupBy({ by: ['sucursalId'], where: { sucursalId: { in: ids }, vendidaAt: ventana, cancelacion: { isNot: null } }, _sum: { total: true }, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ sucursalId: number; metodo: string; monto: Prisma.Decimal }>>`
        SELECT v."sucursalId", p."metodo"::text AS metodo, SUM(p."monto") AS monto
        FROM "PagoVentaPos" p JOIN "VentaPos" v ON v."id" = p."ventaId"
        WHERE v."vendidaAt" >= ${hoy.start} AND v."vendidaAt" < ${hoy.end}
          AND NOT EXISTS (SELECT 1 FROM "CancelacionVentaPos" c WHERE c."ventaId" = v."id")
        GROUP BY v."sucursalId", p."metodo"`,
      this.prisma.ventaPos.findMany({ where: { sucursalId: { in: ids } }, distinct: ['sucursalId'], orderBy: { vendidaAt: 'desc' }, select: { sucursalId: true, vendidaAt: true } }),
      sucursalesEnMinimo(this.prisma),
      this.prisma.solicitudCancelacionVentaPos.groupBy({ by: ['sucursalId'], where: { estado: 'PENDIENTE' }, _count: { _all: true } }),
      this.prisma.pedidoAnticipado.groupBy({ by: ['sucursalId'], where: { estado: EstadoPedidoAnticipado.PENDIENTE }, _count: { _all: true } }),
      this.prisma.pedidoAnticipado.groupBy({ by: ['sucursalId'], where: { estado: { in: POR_ENTREGAR }, fechaEntrega: diaEntrega }, _count: { _all: true } }),
    ]);
    const resumenes = new Map(await Promise.all(turnos.map(async (t) => [t.id, await this.caja.resumen(t.id)] as const)));
    const cuenta = (filas: Array<{ sucursalId: number; _count: { _all: number } }>, id: number) => filas.find((f) => f.sucursalId === id)?._count._all ?? 0;

    return {
      fecha: hoy.fecha, timezone: hoy.timezone, actualizadoAt: now,
      sucursales: sucursales.map((sucursal) => {
        const terminal = terminales.find((t) => t.sucursalId === sucursal.id) ?? null;
        const turno = turnos.find((t) => t.sucursalId === sucursal.id) ?? null;
        const resumenTurno = turno ? resumenes.get(turno.id)! : null;
        const venta = vigentes.find((v) => v.sucursalId === sucursal.id);
        const cancelada = canceladas.find((v) => v.sucursalId === sucursal.id);
        const minimo = enMinimo.find((m) => m.sucursalId === sucursal.id);
        const porMetodo = Object.fromEntries(METODOS.map((m) => [m, (pagos.find((p) => p.sucursalId === sucursal.id && p.metodo === m)?.monto ?? D(0)).toFixed(2)]));
        return {
          sucursal,
          tablet: terminal && {
            id: terminal.id, nombre: terminal.nombre, ultimoUsoAt: terminal.ultimoUsoAt,
            enLinea: Boolean(terminal.ultimoUsoAt && now.getTime() - terminal.ultimoUsoAt.getTime() <= EN_LINEA_MS),
          },
          caja: turno && resumenTurno && {
            turnoId: turno.id, cajera: turno.usuario, abiertoAt: turno.abiertoAt, turnoSucursal: turno.turnoSucursal, cierreProgramadoAt: turno.cierreProgramadoAt,
            fondoInicial: resumenTurno.fondoInicial, ventas: resumenTurno.ventas, totalVentas: resumenTurno.totalVentas,
            entradas: resumenTurno.entradas, retiros: resumenTurno.retiros, efectivoEsperado: resumenTurno.efectivoEsperado,
          },
          hoy: {
            ventaNeta: (venta?._sum.total ?? D(0)).toFixed(2), tickets: venta?._count._all ?? 0, porMetodo,
            canceladas: cancelada?._count._all ?? 0, totalCancelado: (cancelada?._sum.total ?? D(0)).toFixed(2),
            ultimaVentaAt: ultimas.find((u) => u.sucursalId === sucursal.id)?.vendidaAt ?? null,
          },
          enMinimo: { sabores: minimo?.sabores.length ?? 0, insumos: minimo?.insumos.length ?? 0 },
          cancelacionesPorAprobar: cuenta(cancelaciones, sucursal.id),
          pedidos: { porConfirmar: cuenta(porConfirmar, sucursal.id), entreganHoy: cuenta(entregaHoy, sucursal.id) },
        };
      }),
    };
  }

  /** Detalle de una sucursal: lo mismo del resumen más sus últimos tickets del día y lo que está en el mínimo. */
  async detalle(sucursalId: number, now = new Date()) {
    const general = await this.resumen(now);
    const fila = general.sucursales.find((s) => s.sucursal.id === sucursalId);
    if (!fila) throw new NotFoundException('Sucursal no encontrada o inactiva');
    const hoy = resolveBusinessDate(undefined, this.timezone, now, 'today');
    const [tickets, minimo] = await Promise.all([
      this.prisma.ventaPos.findMany({
        where: { sucursalId, vendidaAt: { gte: hoy.start, lt: hoy.end } }, orderBy: { vendidaAt: 'desc' }, take: ULTIMOS_TICKETS,
        select: {
          id: true, terminalId: true, consecutivo: true, vendidaAt: true, total: true, descuento: true, sinConexion: true,
          usuario: { select: { nombre: true } }, pagos: { select: { metodo: true, monto: true } }, cancelacion: { select: { motivo: true } },
          detalles: { select: { nombreProducto: true, nombreSabor: true, nombreSabor2: true, cantidad: true, importe: true, esRegalo: true }, orderBy: { renglon: 'asc' } },
        },
      }),
      sucursalesEnMinimo(this.prisma).then((todas) => todas.find((m) => m.sucursalId === sucursalId)),
    ]);
    const [sabores, insumos] = await Promise.all([
      this.prisma.sabor.findMany({ where: { id: { in: minimo?.sabores.map((s) => s.saborId) ?? [] } }, select: { id: true, nombre: true } }),
      this.prisma.insumo.findMany({ where: { id: { in: minimo?.insumos.map((i) => i.insumoId) ?? [] } }, select: { id: true, nombre: true } }),
    ]);
    return {
      fecha: general.fecha, timezone: general.timezone, actualizadoAt: general.actualizadoAt, ...fila,
      ultimosTickets: tickets.map((t) => ({
        id: t.id, folio: formatoFolio(t.terminalId, t.consecutivo), vendidaAt: t.vendidaAt, cajera: t.usuario.nombre, total: t.total.toFixed(2), descuento: t.descuento.toFixed(2),
        sinConexion: t.sinConexion, cancelada: Boolean(t.cancelacion), motivoCancelacion: t.cancelacion?.motivo ?? null,
        pagos: t.pagos.map((p) => ({ metodo: p.metodo, monto: p.monto.toFixed(2) })),
        renglones: t.detalles.map((d) => ({ producto: d.nombreProducto, sabor: d.nombreSabor, sabor2: d.nombreSabor2, cantidad: d.cantidad, importe: d.importe.toFixed(2), esRegalo: d.esRegalo })),
      })),
      minimos: {
        sabores: (minimo?.sabores ?? []).map((s) => ({ sabor: sabores.find((x) => x.id === s.saborId)?.nombre ?? '', saldo: s.saldo.toFixed(3), minimo: s.minimo.toFixed(3) })),
        insumos: (minimo?.insumos ?? []).map((i) => ({ insumo: insumos.find((x) => x.id === i.insumoId)?.nombre ?? '', saldo: i.saldo, minimo: i.minimo })),
      },
    };
  }
}
