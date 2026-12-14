import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoSolicitudCancelacion, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { aplicarCancelacion } from './cancelacion-venta.js';
import { formatoFolio } from './folio.js';
import { PosCajaService } from './pos-caja.service.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';

type Tx = Prisma.TransactionClient;

const selectSolicitud = {
  id: true, uuid: true, estado: true, motivo: true, motivoRechazo: true, createdAt: true, respondidaAt: true, terminalId: true,
  solicitadaPor: { select: { id: true, nombre: true } }, respondidaPor: { select: { id: true, nombre: true } },
  sucursal: { select: { id: true, nombre: true } }, terminal: { select: { id: true, nombre: true } },
  venta: {
    select: {
      id: true, consecutivo: true, total: true, descuento: true, vendidaAt: true,
      pagos: { select: { metodo: true, monto: true } },
      detalles: { select: { renglon: true, nombreProducto: true, nombreSabor: true, nombreSabor2: true, cantidad: true, importe: true, esRegalo: true }, orderBy: { renglon: 'asc' as const } },
    },
  },
  cancelacion: { select: { id: true, createdAt: true } },
} satisfies Prisma.SolicitudCancelacionVentaPosSelect;

type SolicitudLeida = Prisma.SolicitudCancelacionVentaPosGetPayload<{ select: typeof selectSolicitud }>;

function serializar(s: SolicitudLeida) {
  const efectivo = s.venta.pagos.find((p) => p.metodo === 'EFECTIVO')?.monto;
  return {
    id: s.id, uuid: s.uuid, estado: s.estado, motivo: s.motivo, motivoRechazo: s.motivoRechazo, createdAt: s.createdAt, respondidaAt: s.respondidaAt,
    solicitadaPor: s.solicitadaPor, respondidaPor: s.respondidaPor, sucursal: s.sucursal, terminal: s.terminal,
    venta: {
      id: s.venta.id, folio: formatoFolio(s.terminalId, s.venta.consecutivo), total: s.venta.total.toFixed(2), descuento: s.venta.descuento.toFixed(2), vendidaAt: s.venta.vendidaAt,
      pagos: s.venta.pagos.map((p) => ({ metodo: p.metodo, monto: p.monto.toFixed(2) })),
      renglones: s.venta.detalles.map((d) => ({ producto: d.nombreProducto, sabor: d.nombreSabor, sabor2: d.nombreSabor2, cantidad: d.cantidad, importe: d.importe.toFixed(2), esRegalo: d.esRegalo })),
    },
    /** Efectivo que la cajera devuelve al aprobarse (cero si la venta no tuvo efectivo). */
    efectivoDevuelto: (efectivo ?? new Prisma.Decimal(0)).toFixed(2),
    cancelacionId: s.cancelacion?.id ?? null,
  };
}

/**
 * Cancelaciones a distancia: la cajera pide en la tablet cancelar una venta de su turno abierto (requiere internet) y un
 * administrador general la aprueba o la rechaza en el ERP. Aprobar tiene el mismo efecto que autorizar con contraseña en
 * la tablet. La solicitud vence si el turno se cierra sin respuesta o la venta se cancela antes con contraseña.
 */
@Injectable()
export class PosCancelacionesRemotasService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, private readonly caja: PosCajaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  // ---- Tablet ----------------------------------------------------------------------------------

  async solicitar(terminal: TerminalAutenticada, cajera: AuthenticatedUser, ventaId: number, data: { uuid: string; motivo: string }, requestId?: string) {
    const previa = await this.prisma.solicitudCancelacionVentaPos.findUnique({ where: { uuid: data.uuid }, select: selectSolicitud });
    if (previa) {
      if (previa.terminalId !== terminal.id || previa.venta.id !== ventaId) throw new ConflictException('El identificador de la solicitud ya se usó');
      return serializar(previa);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const turno = await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
        const venta = await tx.ventaPos.findUnique({ where: { id: ventaId }, select: { terminalId: true, turnoId: true, cancelacion: { select: { id: true } } } });
        if (!venta || venta.terminalId !== terminal.id) throw new NotFoundException('Venta no encontrada en esta caja');
        if (venta.cancelacion) throw new ConflictException('La venta ya está cancelada');
        if (venta.turnoId !== turno.id) throw new ConflictException('Solo se cancelan ventas del turno abierto');
        const solicitud = await tx.solicitudCancelacionVentaPos.create({
          data: { uuid: data.uuid, ventaId, turnoId: turno.id, terminalId: terminal.id, sucursalId: terminal.sucursal.id, solicitadaPorId: cajera.id, motivo: data.motivo.trim() },
          select: selectSolicitud,
        });
        await tx.eventoAuditoria.create({ data: {
          actorUsuarioId: cajera.id, accion: 'POS_CANCELLATION_REQUESTED', ruta: `/api/pos/terminal/ventas/${ventaId}/solicitud-cancelacion`, metodo: 'POST', resultado: 'SUCCESS', requestId,
          metadata: { ventaId, solicitudId: solicitud.id, terminalId: terminal.id },
        } });
        return serializar(solicitud);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Esta venta ya tiene una cancelación pedida esperando respuesta');
      throw error;
    }
  }

  /** Solicitudes del turno abierto de la terminal (la tablet las consulta para saber si ya respondieron). */
  async delTurno(terminal: TerminalAutenticada) {
    const turno = await this.prisma.turnoCaja.findFirst({ where: { terminalId: terminal.id, estado: 'ABIERTO' }, select: { id: true } });
    if (!turno) return { solicitudes: [] };
    const filas = await this.prisma.solicitudCancelacionVentaPos.findMany({ where: { turnoId: turno.id }, select: selectSolicitud, orderBy: { id: 'desc' } });
    return { solicitudes: filas.map(serializar) };
  }

  // ---- ERP -------------------------------------------------------------------------------------

  /** Pendientes (las más antiguas primero) y las respondidas hoy. */
  async listar(now = new Date()) {
    const hoy = resolveBusinessDate(undefined, this.timezone, now, 'today');
    const [pendientes, respondidas] = await Promise.all([
      this.prisma.solicitudCancelacionVentaPos.findMany({ where: { estado: EstadoSolicitudCancelacion.PENDIENTE }, select: selectSolicitud, orderBy: { createdAt: 'asc' } }),
      this.prisma.solicitudCancelacionVentaPos.findMany({
        where: { estado: { not: EstadoSolicitudCancelacion.PENDIENTE }, respondidaAt: { gte: hoy.start, lt: hoy.end } }, select: selectSolicitud, orderBy: { respondidaAt: 'desc' },
      }),
    ]);
    return { fecha: hoy.fecha, timezone: hoy.timezone, pendientes: pendientes.map(serializar), respondidas: respondidas.map(serializar) };
  }

  async aprobar(id: number, admin: AuthenticatedUser) {
    const resultado = await this.prisma.$transaction(async (tx) => {
      // Mismo orden de candados que el corte Z: primero el turno, después la solicitud.
      const base = await tx.solicitudCancelacionVentaPos.findUnique({ where: { id }, select: { turnoId: true } });
      if (!base) throw new NotFoundException('Solicitud no encontrada');
      const abierto = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "TurnoCaja" WHERE id = ${base.turnoId} AND "estado" = 'ABIERTO' FOR UPDATE`;
      const solicitud = await this.pendienteBloqueada(tx, id);
      const venta = await tx.ventaPos.findUniqueOrThrow({ where: { id: solicitud.ventaId }, select: { cancelacion: { select: { id: true } } } });
      if (!abierto.length || venta.cancelacion) {
        await tx.solicitudCancelacionVentaPos.update({ where: { id }, data: { estado: EstadoSolicitudCancelacion.VENCIDA, respondidaAt: new Date() } });
        await recordMutationSucceededInTransaction(tx);
        return { vencida: venta.cancelacion ? 'La venta ya se canceló en la tablet; la solicitud venció' : 'El turno ya se cerró; la solicitud venció y la venta no se canceló' } as const;
      }
      const cancelacion = await aplicarCancelacion(tx, {
        ventaId: solicitud.ventaId, turnoId: solicitud.turnoId, sucursalId: solicitud.sucursalId, solicitadaPorId: solicitud.solicitadaPorId, autorizadaPorId: admin.id, motivo: solicitud.motivo,
      });
      const actualizada = await tx.solicitudCancelacionVentaPos.update({
        where: { id }, data: { estado: EstadoSolicitudCancelacion.APROBADA, respondidaPorId: admin.id, respondidaAt: cancelacion.createdAt, cancelacionId: cancelacion.id }, select: selectSolicitud,
      });
      await recordMutationSucceededInTransaction(tx);
      return { solicitud: serializar(actualizada) } as const;
    });
    if ('vencida' in resultado) throw new ConflictException(resultado.vencida);
    return resultado.solicitud;
  }

  async rechazar(id: number, admin: AuthenticatedUser, motivo: string) {
    const limpio = motivo.trim();
    if (limpio.length < 3 || limpio.length > 200) throw new BadRequestException('Explica por qué se rechaza (3 a 200 caracteres)');
    return this.prisma.$transaction(async (tx) => {
      await this.pendienteBloqueada(tx, id);
      const actualizada = await tx.solicitudCancelacionVentaPos.update({
        where: { id }, data: { estado: EstadoSolicitudCancelacion.RECHAZADA, respondidaPorId: admin.id, respondidaAt: new Date(), motivoRechazo: limpio }, select: selectSolicitud,
      });
      await recordMutationSucceededInTransaction(tx);
      return serializar(actualizada);
    });
  }

  private async pendienteBloqueada(tx: Tx, id: number) {
    const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "SolicitudCancelacionVentaPos" WHERE id = ${id} FOR UPDATE`;
    if (!filas.length) throw new NotFoundException('Solicitud no encontrada');
    const solicitud = await tx.solicitudCancelacionVentaPos.findUniqueOrThrow({
      where: { id }, select: { estado: true, ventaId: true, turnoId: true, sucursalId: true, solicitadaPorId: true, motivo: true },
    });
    if (solicitud.estado !== EstadoSolicitudCancelacion.PENDIENTE) throw new ConflictException('Esta solicitud ya fue respondida o venció');
    return solicitud;
  }
}
