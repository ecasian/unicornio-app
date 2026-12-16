import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoSolicitudDescuento, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import type { SolicitarDescuentoDto } from './dto.js';
import { formatoFolio } from './folio.js';
import { PosCajaService } from './pos-caja.service.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';
import { calcularDescuentoManual, huellaRenglones } from './descuento-manual.js';

type Tx = Prisma.TransactionClient;
const D = (valor: string | number) => new Prisma.Decimal(valor);

const selectSolicitud = {
  id: true, uuid: true, estado: true, tipo: true, valor: true, subtotal: true, descuento: true, motivo: true, motivoRechazo: true, renglones: true,
  createdAt: true, respondidaAt: true, terminalId: true, turnoId: true,
  solicitadaPor: { select: { id: true, nombre: true } }, respondidaPor: { select: { id: true, nombre: true } },
  sucursal: { select: { id: true, nombre: true } }, terminal: { select: { id: true, nombre: true } },
  venta: { select: { id: true, consecutivo: true, terminalId: true } },
} satisfies Prisma.SolicitudDescuentoPosSelect;

type SolicitudLeida = Prisma.SolicitudDescuentoPosGetPayload<{ select: typeof selectSolicitud }>;

function serializar(s: SolicitudLeida) {
  return {
    id: s.id, uuid: s.uuid, estado: s.estado, tipo: s.tipo, valor: s.tipo === 'PORCENTAJE' ? s.valor.toFixed(0) : s.valor.toFixed(2),
    subtotal: s.subtotal.toFixed(2), descuento: s.descuento.toFixed(2), total: s.subtotal.sub(s.descuento).toFixed(2),
    motivo: s.motivo, motivoRechazo: s.motivoRechazo, createdAt: s.createdAt, respondidaAt: s.respondidaAt,
    solicitadaPor: s.solicitadaPor, respondidaPor: s.respondidaPor, sucursal: s.sucursal, terminal: s.terminal,
    renglones: s.renglones as { producto: string; sabor: string | null; sabor2: string | null; cantidad: number; precioUnitario: string; esRegalo: boolean }[],
    /** Folio de la venta que usó el descuento (null si aún no se usa). */
    folio: s.venta ? formatoFolio(s.venta.terminalId, s.venta.consecutivo) : null,
  };
}

/**
 * Descuento manual (autorizado por el desarrollador): la cajera lo pide en la tablet para el ticket armado (requiere
 * internet) y un administrador general lo aprueba o lo rechaza en el ERP. Lo usa una sola venta del mismo turno con los
 * mismos renglones, y reemplaza las promociones. Una solicitud nueva retira la pendiente anterior del turno; la que sigue
 * pendiente al cortar el turno vence.
 */
@Injectable()
export class PosDescuentosService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, private readonly caja: PosCajaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  // ---- Tablet ----------------------------------------------------------------------------------

  async solicitar(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: SolicitarDescuentoDto, requestId?: string) {
    const previa = await this.prisma.solicitudDescuentoPos.findUnique({ where: { uuid: data.uuid }, select: selectSolicitud });
    if (previa) {
      if (previa.terminalId !== terminal.id) throw new ConflictException('El identificador de la solicitud ya se usó');
      return serializar(previa);
    }
    const productoIds = [...new Set(data.renglones.map((r) => r.productoId))];
    const saborIds = [...new Set(data.renglones.flatMap((r) => [r.saborId, r.saborId2]).filter((id): id is number => id !== undefined))];
    const [productos, sabores] = await Promise.all([
      this.prisma.productoPos.findMany({ where: { id: { in: productoIds } }, select: { id: true, nombre: true } }),
      saborIds.length ? this.prisma.sabor.findMany({ where: { id: { in: saborIds } }, select: { id: true, nombre: true } }) : [],
    ]);
    const producto = new Map(productos.map((p) => [p.id, p.nombre]));
    const sabor = new Map(sabores.map((s) => [s.id, s.nombre]));
    let subtotal = 0;
    const renglones = data.renglones.map((r) => {
      if (!producto.has(r.productoId)) throw new BadRequestException(`El producto ${r.productoId} no existe`);
      if ((r.saborId && !sabor.has(r.saborId)) || (r.saborId2 && !sabor.has(r.saborId2))) throw new BadRequestException('Un sabor del ticket no existe');
      subtotal += r.cantidad * Math.round(Number(r.precioUnitario) * 100);
      return {
        producto: producto.get(r.productoId)!, sabor: r.saborId ? sabor.get(r.saborId)! : null, sabor2: r.saborId2 ? sabor.get(r.saborId2)! : null,
        cantidad: r.cantidad, precioUnitario: D(r.precioUnitario).toFixed(2), esRegalo: r.esRegalo,
      };
    });
    if (subtotal <= 0) throw new BadRequestException('El ticket no tiene importe');
    const descuento = calcularDescuentoManual(data.tipo, data.valor, subtotal);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const turno = await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
        const ahora = new Date();
        // Una sola pendiente por turno: la nueva reemplaza a la anterior (la cajera cambió el ticket).
        await tx.solicitudDescuentoPos.updateMany({ where: { turnoId: turno.id, estado: EstadoSolicitudDescuento.PENDIENTE }, data: { estado: EstadoSolicitudDescuento.RETIRADA, respondidaAt: ahora } });
        const solicitud = await tx.solicitudDescuentoPos.create({
          data: {
            uuid: data.uuid, turnoId: turno.id, terminalId: terminal.id, sucursalId: terminal.sucursal.id, solicitadaPorId: cajera.id, motivo: data.motivo.trim(),
            tipo: data.tipo, valor: data.tipo === 'PORCENTAJE' ? D(data.valor) : D(descuento).div(100), subtotal: D(subtotal).div(100), descuento: D(descuento).div(100),
            huella: huellaRenglones(data.renglones), renglones,
          },
          select: selectSolicitud,
        });
        await tx.eventoAuditoria.create({ data: {
          actorUsuarioId: cajera.id, accion: 'POS_DISCOUNT_REQUESTED', ruta: '/api/pos/terminal/descuentos', metodo: 'POST', resultado: 'SUCCESS', requestId,
          metadata: { solicitudId: solicitud.id, terminalId: terminal.id },
        } });
        return serializar(solicitud);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const repetida = await this.prisma.solicitudDescuentoPos.findUnique({ where: { uuid: data.uuid }, select: selectSolicitud });
        if (repetida?.terminalId === terminal.id) return serializar(repetida);
      }
      throw error;
    }
  }

  /** La cajera retira su solicitud pendiente (cambió el ticket o ya no la necesita). */
  async retirar(terminal: TerminalAutenticada, uuid: string) {
    return this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "SolicitudDescuentoPos" WHERE "uuid" = ${uuid}::uuid AND "terminalId" = ${terminal.id} FOR UPDATE`;
      if (!filas.length) throw new NotFoundException('Solicitud no encontrada en esta caja');
      const actual = await tx.solicitudDescuentoPos.findUniqueOrThrow({ where: { id: filas[0].id }, select: selectSolicitud });
      if (actual.estado !== EstadoSolicitudDescuento.PENDIENTE) return serializar(actual);
      const retirada = await tx.solicitudDescuentoPos.update({ where: { id: actual.id }, data: { estado: EstadoSolicitudDescuento.RETIRADA, respondidaAt: new Date() }, select: selectSolicitud });
      return serializar(retirada);
    });
  }

  /** Solicitudes del turno abierto de la terminal (la tablet las consulta para saber si ya respondieron). */
  async delTurno(terminal: TerminalAutenticada) {
    const turno = await this.prisma.turnoCaja.findFirst({ where: { terminalId: terminal.id, estado: 'ABIERTO' }, select: { id: true } });
    if (!turno) return { solicitudes: [] };
    const filas = await this.prisma.solicitudDescuentoPos.findMany({ where: { turnoId: turno.id }, select: selectSolicitud, orderBy: { id: 'desc' }, take: 20 });
    return { solicitudes: filas.map(serializar) };
  }

  // ---- ERP -------------------------------------------------------------------------------------

  /** Pendientes (las más antiguas primero) y las respondidas hoy. */
  async listar(now = new Date()) {
    const hoy = resolveBusinessDate(undefined, this.timezone, now, 'today');
    const [pendientes, respondidas] = await Promise.all([
      this.prisma.solicitudDescuentoPos.findMany({ where: { estado: EstadoSolicitudDescuento.PENDIENTE }, select: selectSolicitud, orderBy: { createdAt: 'asc' } }),
      this.prisma.solicitudDescuentoPos.findMany({
        where: { estado: { in: [EstadoSolicitudDescuento.APROBADA, EstadoSolicitudDescuento.RECHAZADA] }, respondidaAt: { gte: hoy.start, lt: hoy.end } },
        select: selectSolicitud, orderBy: { respondidaAt: 'desc' },
      }),
    ]);
    return { fecha: hoy.fecha, timezone: hoy.timezone, pendientes: pendientes.map(serializar), respondidas: respondidas.map(serializar) };
  }

  async aprobar(id: number, admin: AuthenticatedUser) {
    const resultado = await this.prisma.$transaction(async (tx) => {
      // Mismo orden de candados que el corte Z: primero el turno, después la solicitud.
      const base = await tx.solicitudDescuentoPos.findUnique({ where: { id }, select: { turnoId: true } });
      if (!base) throw new NotFoundException('Solicitud no encontrada');
      const abierto = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "TurnoCaja" WHERE id = ${base.turnoId} AND "estado" = 'ABIERTO' FOR UPDATE`;
      await this.pendienteBloqueada(tx, id);
      if (!abierto.length) {
        await tx.solicitudDescuentoPos.update({ where: { id }, data: { estado: EstadoSolicitudDescuento.VENCIDA, respondidaAt: new Date() } });
        await recordMutationSucceededInTransaction(tx);
        return { vencida: true } as const;
      }
      const actualizada = await tx.solicitudDescuentoPos.update({
        where: { id }, data: { estado: EstadoSolicitudDescuento.APROBADA, respondidaPorId: admin.id, respondidaAt: new Date() }, select: selectSolicitud,
      });
      await recordMutationSucceededInTransaction(tx);
      return { solicitud: serializar(actualizada) } as const;
    });
    if ('vencida' in resultado) throw new ConflictException('El turno ya se cerró; la solicitud venció');
    return resultado.solicitud;
  }

  async rechazar(id: number, admin: AuthenticatedUser, motivo: string) {
    const limpio = motivo.trim();
    if (limpio.length < 3 || limpio.length > 200) throw new BadRequestException('Explica por qué se rechaza (3 a 200 caracteres)');
    return this.prisma.$transaction(async (tx) => {
      await this.pendienteBloqueada(tx, id);
      const actualizada = await tx.solicitudDescuentoPos.update({
        where: { id }, data: { estado: EstadoSolicitudDescuento.RECHAZADA, respondidaPorId: admin.id, respondidaAt: new Date(), motivoRechazo: limpio }, select: selectSolicitud,
      });
      await recordMutationSucceededInTransaction(tx);
      return serializar(actualizada);
    });
  }

  private async pendienteBloqueada(tx: Tx, id: number) {
    const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "SolicitudDescuentoPos" WHERE id = ${id} FOR UPDATE`;
    if (!filas.length) throw new NotFoundException('Solicitud no encontrada');
    const solicitud = await tx.solicitudDescuentoPos.findUniqueOrThrow({ where: { id }, select: { estado: true } });
    if (solicitud.estado !== EstadoSolicitudDescuento.PENDIENTE) throw new ConflictException('Esta solicitud ya fue respondida, se retiró o venció');
  }
}
