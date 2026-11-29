import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TipoMovimientoCaja } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { registrarCancelacion } from '../inventario-sucursales/inventario-vivo.ledger.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { AuthService } from '../autenticacion/auth.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { burnPasswordCheck, verifyPassword } from '../autenticacion/password-hasher.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import type { AutorizacionAdminDto } from './dto.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';
import { formatoFolio } from './folio.js';

const D = (valor: string | number) => new Prisma.Decimal(valor);
const PERMISO_AUTORIZAR = 'pos:autorizar';
const MARGEN_FUTURO_MS = 5 * 60 * 1000;
const ANTIGUEDAD_DIFERIDA_MS = 7 * 24 * 60 * 60 * 1000;

/** Hora de un evento hecho en la tablet (sin internet): no futura ni de hace más de 7 días. */
export function momentoDiferido(valor: string | Date | undefined, etiqueta: string): Date | undefined {
  if (valor === undefined) return undefined;
  const fecha = new Date(valor);
  const ahora = Date.now();
  if (Number.isNaN(fecha.getTime()) || fecha.getTime() > ahora + MARGEN_FUTURO_MS || fecha.getTime() < ahora - ANTIGUEDAD_DIFERIDA_MS) {
    throw new BadRequestException(`La hora de ${etiqueta} no es válida; revisa la hora de la tablet`);
  }
  return fecha;
}

export type OpcionesDiferidas = { ocurridoAt?: Date; sinConexion?: boolean; turnoUuid?: string };
type Tx = Prisma.TransactionClient;

export type ResumenTurno = {
  ventas: number;
  totalVentas: string;
  porMetodo: Record<'EFECTIVO' | 'TARJETA_CREDITO' | 'TARJETA_DEBITO' | 'TRANSFERENCIA', string>;
  cancelaciones: number;
  totalCancelado: string;
  efectivoCancelado: string;
  entradas: string;
  retiros: string;
  aperturasCajon: number;
  fondoInicial: string;
  efectivoEsperado: string;
};

/**
 * Caja de la terminal: turnos por cajera con corte Z a ciegas, movimientos de
 * efectivo y cancelaciones autorizadas por un administrador con su contraseña.
 */
@Injectable()
export class PosCajaService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  // ---- Autorización de administrador en la tablet ----------------------------

  /** Valida usuario y contraseña de un administrador con permiso pos:autorizar. */
  async autorizar(terminal: TerminalAutenticada, autorizacion: AutorizacionAdminDto | undefined, accion: string, requestId?: string): Promise<AuthenticatedUser> {
    if (!autorizacion) throw new UnauthorizedException('Esta operación requiere la autorización de un administrador');
    const username = autorizacion.username.trim().toLowerCase();
    const usuario = await this.prisma.usuarioInterno.findUnique({ where: { username }, select: { id: true, activo: true, eliminadoAt: true, passwordHash: true } });
    await this.auth.consumeRateLimit(`pos-admin-terminal\0${terminal.id}`, 20);
    await this.auth.consumeRateLimit(`pos-admin-user\0${usuario ? usuario.id : username}`, 10);
    const puede = usuario && usuario.activo && !usuario.eliminadoAt && usuario.passwordHash && autorizacion.password.length >= 12;
    const coincide = puede ? await verifyPassword(autorizacion.password, usuario.passwordHash) : (await burnPasswordCheck(autorizacion.password), false);
    const admin = usuario && coincide ? await this.auth.loadActiveUser(usuario.id).catch(() => null) : null;
    if (!admin || !admin.permissions.includes(PERMISO_AUTORIZAR)) {
      await this.prisma.eventoAuditoria.create({ data: {
        actorUsuarioId: admin?.id ?? null, accion: 'POS_ADMIN_AUTH_FAILED', ruta: '/api/pos/terminal', metodo: 'POST', resultado: 'DENIED', requestId,
        metadata: { terminalId: terminal.id, accion },
      } });
      throw new UnauthorizedException('La autorización del administrador no es válida');
    }
    return admin;
  }

  // ---- Turno -----------------------------------------------------------------

  private async turnoAbierto(terminalId: number, tx: Tx | PrismaService = this.prisma) {
    return tx.turnoCaja.findFirst({
      where: { terminalId, estado: 'ABIERTO' },
      select: { id: true, uuid: true, usuarioId: true, fondoInicial: true, abiertoAt: true, usuario: { select: { id: true, nombre: true } } },
    });
  }

  private vistaTurno(turno: NonNullable<Awaited<ReturnType<PosCajaService['turnoAbierto']>>>, cajeraId: number) {
    return {
      id: turno.id, uuid: turno.uuid, cajera: turno.usuario, fondoInicial: turno.fondoInicial.toFixed(2), abiertoAt: turno.abiertoAt,
      propio: turno.usuarioId === cajeraId,
    };
  }

  /** Turno abierto de la terminal, sin el efectivo esperado (el corte es a ciegas). */
  async consultarTurno(terminal: TerminalAutenticada, cajera: AuthenticatedUser) {
    const turno = await this.turnoAbierto(terminal.id);
    return { turno: turno ? this.vistaTurno(turno, cajera.id) : null };
  }

  async abrir(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: { uuid: string; fondoInicial: string }, requestId?: string, opciones: OpcionesDiferidas = {}) {
    const previo = await this.prisma.turnoCaja.findUnique({
      where: { uuid: data.uuid },
      select: { id: true, uuid: true, terminalId: true, usuarioId: true, fondoInicial: true, abiertoAt: true, usuario: { select: { id: true, nombre: true } } },
    });
    if (previo) {
      if (previo.terminalId !== terminal.id) throw new ConflictException('El identificador del turno ya existe en otra terminal');
      // Reenvío de la misma apertura (la tablet reintenta su cola): se responde la ya registrada.
      return { turno: this.vistaTurno(previo, cajera.id), duplicado: true };
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const turno = await tx.turnoCaja.create({
          data: {
            uuid: data.uuid, terminalId: terminal.id, sucursalId: terminal.sucursal.id, usuarioId: cajera.id, fondoInicial: D(data.fondoInicial),
            ...(opciones.ocurridoAt ? { abiertoAt: opciones.ocurridoAt } : {}), abiertoSinConexion: Boolean(opciones.sinConexion),
          },
          select: { id: true },
        });
        await tx.eventoAuditoria.create({ data: {
          actorUsuarioId: cajera.id, accion: 'POS_SHIFT_OPENED', ruta: '/api/pos/terminal/turnos', metodo: 'POST', resultado: 'SUCCESS', requestId,
          metadata: { turnoId: turno.id, terminalId: terminal.id },
        } });
        await recordMutationSucceededInTransaction(tx);
        return { turno: this.vistaTurno((await this.turnoAbierto(terminal.id, tx))!, cajera.id), duplicado: false };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const actual = await this.turnoAbierto(terminal.id);
        throw new ConflictException(actual ? `Ya hay un turno abierto de ${actual.usuario.nombre}` : 'Ya hay un turno abierto en esta caja');
      }
      throw error;
    }
  }

  /** Turno abierto de la cajera en esta terminal, bloqueado para la transacción. */
  async turnoPropioBloqueado(tx: Tx, terminalId: number, cajeraId: number) {
    const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "TurnoCaja" WHERE "terminalId" = ${terminalId} AND "estado" = 'ABIERTO' FOR UPDATE`;
    if (!filas.length) throw new ConflictException('Abre tu turno de caja antes de operar');
    const turno = await tx.turnoCaja.findUniqueOrThrow({ where: { id: filas[0].id }, select: { id: true, usuarioId: true, usuario: { select: { nombre: true } } } });
    if (turno.usuarioId !== cajeraId) throw new ConflictException(`La caja tiene abierto el turno de ${turno.usuario.nombre}; primero hay que hacer su corte`);
    return turno;
  }

  /** Turno indicado por su uuid (operación diferida): debe ser de esta terminal, estar abierto y ser de la cajera. */
  async turnoPorUuidBloqueado(tx: Tx, terminalId: number, uuid: string, cajeraId: number) {
    const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "TurnoCaja" WHERE "uuid" = ${uuid}::uuid AND "terminalId" = ${terminalId} FOR UPDATE`;
    if (!filas.length) throw new ConflictException('El turno de la operación no existe en esta caja');
    const turno = await tx.turnoCaja.findUniqueOrThrow({ where: { id: filas[0].id }, select: { id: true, usuarioId: true, estado: true, usuario: { select: { nombre: true } } } });
    if (turno.estado !== 'ABIERTO') throw new ConflictException('El turno de la operación ya se cerró');
    if (turno.usuarioId !== cajeraId) throw new ConflictException(`El turno de la operación es de ${turno.usuario.nombre}`);
    return turno;
  }

  async resumen(turnoId: number, tx: Tx | PrismaService = this.prisma): Promise<ResumenTurno> {
    const turno = await tx.turnoCaja.findUniqueOrThrow({ where: { id: turnoId }, select: { fondoInicial: true } });
    const [ventas, canceladas, pagosVigentes, pagosCancelados, movimientos] = await Promise.all([
      tx.ventaPos.aggregate({ where: { turnoId, cancelacion: null }, _count: { _all: true }, _sum: { total: true } }),
      tx.ventaPos.aggregate({ where: { turnoId, cancelacion: { isNot: null } }, _count: { _all: true }, _sum: { total: true } }),
      tx.pagoVentaPos.groupBy({ by: ['metodo'], where: { venta: { turnoId, cancelacion: null } }, _sum: { monto: true } }),
      tx.pagoVentaPos.aggregate({ where: { metodo: 'EFECTIVO', venta: { turnoId, cancelacion: { isNot: null } } }, _sum: { monto: true } }),
      tx.movimientoCaja.groupBy({ by: ['tipo'], where: { turnoId }, _sum: { monto: true }, _count: { _all: true } }),
    ]);
    const porMetodo = { EFECTIVO: D(0), TARJETA_CREDITO: D(0), TARJETA_DEBITO: D(0), TRANSFERENCIA: D(0) };
    for (const fila of pagosVigentes) porMetodo[fila.metodo] = fila._sum.monto ?? D(0);
    const mov = (tipo: TipoMovimientoCaja) => movimientos.find((fila) => fila.tipo === tipo);
    const entradas = mov('ENTRADA')?._sum.monto ?? D(0);
    const retiros = mov('RETIRO')?._sum.monto ?? D(0);
    const esperado = turno.fondoInicial.add(porMetodo.EFECTIVO).add(entradas).sub(retiros);
    return {
      ventas: ventas._count._all, totalVentas: (ventas._sum.total ?? D(0)).toFixed(2),
      porMetodo: Object.fromEntries(Object.entries(porMetodo).map(([metodo, monto]) => [metodo, monto.toFixed(2)])) as ResumenTurno['porMetodo'],
      cancelaciones: canceladas._count._all, totalCancelado: (canceladas._sum.total ?? D(0)).toFixed(2),
      efectivoCancelado: (pagosCancelados._sum.monto ?? D(0)).toFixed(2),
      entradas: entradas.toFixed(2), retiros: retiros.toFixed(2), aperturasCajon: mov('APERTURA_CAJON')?._count._all ?? 0,
      fondoInicial: turno.fondoInicial.toFixed(2), efectivoEsperado: esperado.toFixed(2),
    };
  }

  async registrarMovimiento(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: { uuid: string; tipo: TipoMovimientoCaja; monto: string; motivo: string }, requestId?: string, opciones: OpcionesDiferidas = {}) {
    const previo = await this.prisma.movimientoCaja.findUnique({ where: { uuid: data.uuid }, include: { turno: { select: { terminalId: true } } } });
    if (previo) {
      if (previo.turno.terminalId !== terminal.id) throw new ConflictException('El identificador del movimiento ya existe en otra terminal');
      return { id: previo.id, tipo: previo.tipo, monto: previo.monto.toFixed(2), motivo: previo.motivo, createdAt: previo.createdAt, duplicado: true };
    }
    const monto = data.tipo === 'APERTURA_CAJON' ? D(0) : D(data.monto);
    if (data.tipo !== 'APERTURA_CAJON' && monto.lte(0)) throw new BadRequestException('El monto debe ser mayor a cero');
    return this.prisma.$transaction(async (tx) => {
      const turno = opciones.turnoUuid
        ? await this.turnoPorUuidBloqueado(tx, terminal.id, opciones.turnoUuid, cajera.id)
        : await this.turnoPropioBloqueado(tx, terminal.id, cajera.id);
      if (data.tipo === 'RETIRO') {
        const esperado = D((await this.resumen(turno.id, tx)).efectivoEsperado);
        if (monto.gt(esperado)) throw new BadRequestException('El retiro es mayor al efectivo que debería haber en la caja');
      }
      const movimiento = await tx.movimientoCaja.create({
        data: {
          uuid: data.uuid, turnoId: turno.id, usuarioId: cajera.id, tipo: data.tipo, monto, motivo: data.motivo.trim(),
          sinConexion: Boolean(opciones.sinConexion), ...(opciones.ocurridoAt ? { createdAt: opciones.ocurridoAt } : {}),
        },
      });
      await tx.eventoAuditoria.create({ data: {
        actorUsuarioId: cajera.id, accion: data.tipo === 'APERTURA_CAJON' ? 'POS_DRAWER_OPENED' : 'POS_CASH_MOVEMENT', ruta: '/api/pos/terminal/turno/movimientos', metodo: 'POST',
        resultado: 'SUCCESS', requestId, metadata: { movimientoId: movimiento.id, turnoId: turno.id, tipo: data.tipo },
      } });
      await recordMutationSucceededInTransaction(tx);
      return { id: movimiento.id, tipo: movimiento.tipo, monto: movimiento.monto.toFixed(2), motivo: movimiento.motivo, createdAt: movimiento.createdAt, duplicado: false };
    });
  }

  /** Corte X: resumen del turno abierto sin cerrarlo. Requiere administrador (el corte es a ciegas). */
  async corteX(terminal: TerminalAutenticada, cajera: AuthenticatedUser, autorizacion: AutorizacionAdminDto | undefined, requestId?: string) {
    const turno = await this.turnoAbierto(terminal.id);
    if (!turno) throw new NotFoundException('No hay turno abierto en esta caja');
    const admin = await this.autorizar(terminal, autorizacion, 'corte-x', requestId);
    await this.prisma.eventoAuditoria.create({ data: {
      actorUsuarioId: cajera.id, accion: 'POS_SHIFT_X_REPORT', ruta: '/api/pos/terminal/turno/corte-x', metodo: 'POST', resultado: 'SUCCESS', requestId,
      metadata: { turnoId: turno.id, autorizadoPorId: admin.id },
    } });
    return { turno: this.vistaTurno(turno, cajera.id), resumen: await this.resumen(turno.id), autorizadoPor: admin.nombre };
  }

  /**
   * Corte Z: la cajera captura el efectivo contado sin ver el esperado; el sistema
   * calcula la diferencia y cierra el turno. Cortar el turno de otra persona
   * requiere autorización de administrador.
   */
  async corteZ(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: { efectivoContado: string; nota?: string; autorizacion?: AutorizacionAdminDto }, requestId?: string) {
    const abierto = await this.turnoAbierto(terminal.id);
    if (!abierto) throw new NotFoundException('No hay turno abierto en esta caja');
    const admin = abierto.usuarioId !== cajera.id ? await this.autorizar(terminal, data.autorizacion, 'corte-z-ajeno', requestId) : null;
    return this.cerrarTurno(terminal, cajera, abierto, D(data.efectivoContado), data.nota, admin, {}, requestId);
  }

  /**
   * Corte Z que viene de la cola de la tablet (posiblemente hecho sin internet):
   * identifica el turno por su uuid y es idempotente. Si el turno ya se cerró con
   * el mismo conteo, devuelve ese corte. Solo la dueña del turno lo puede cerrar así.
   */
  async corteZDiferido(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: { turnoUuid: string; efectivoContado: string; nota?: string }, requestId: string | undefined, opciones: OpcionesDiferidas) {
    const turno = await this.prisma.turnoCaja.findUnique({
      where: { uuid: data.turnoUuid },
      select: { id: true, uuid: true, terminalId: true, estado: true, usuarioId: true, fondoInicial: true, abiertoAt: true, efectivoContado: true, usuario: { select: { id: true, nombre: true } } },
    });
    if (!turno || turno.terminalId !== terminal.id) throw new ConflictException('El turno del corte no existe en esta caja');
    const contado = D(data.efectivoContado);
    if (turno.estado === 'CERRADO') {
      if (turno.efectivoContado?.equals(contado)) return { ...(await this.reporteCerrado(turno.id)), duplicado: true };
      throw new ConflictException('El turno ya se cerró con otro conteo');
    }
    if (turno.usuarioId !== cajera.id) throw new ConflictException(`El turno es de ${turno.usuario.nombre}; su corte requiere internet y autorización`);
    return this.cerrarTurno(terminal, cajera, turno, contado, data.nota, null, opciones, requestId);
  }

  private async reporteCerrado(turnoId: number) {
    const turno = await this.prisma.turnoCaja.findUniqueOrThrow({
      where: { id: turnoId },
      select: {
        id: true, abiertoAt: true, cerradoAt: true, efectivoContado: true, diferencia: true,
        usuario: { select: { id: true, nombre: true } }, cerradoPor: { select: { id: true, nombre: true } }, cierreAutorizadoPor: { select: { nombre: true } },
      },
    });
    return {
      turno: { id: turno.id, cajera: turno.usuario, abiertoAt: turno.abiertoAt, cerradoAt: turno.cerradoAt!, cerradoPor: turno.cerradoPor! },
      resumen: await this.resumen(turno.id), efectivoContado: turno.efectivoContado!.toFixed(2), diferencia: turno.diferencia!.toFixed(2),
      autorizadoPor: turno.cierreAutorizadoPor?.nombre ?? null,
    };
  }

  private async cerrarTurno(
    terminal: TerminalAutenticada, cajera: AuthenticatedUser, abierto: { id: number; abiertoAt: Date; usuario: { id: number; nombre: string } },
    contado: Prisma.Decimal, nota: string | undefined, admin: AuthenticatedUser | null, opciones: OpcionesDiferidas, requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "TurnoCaja" WHERE id = ${abierto.id} AND "estado" = 'ABIERTO' FOR UPDATE`;
      if (!filas.length) throw new ConflictException('El turno ya se cerró');
      const resumen = await this.resumen(abierto.id, tx);
      const esperado = D(resumen.efectivoEsperado);
      const cerradoAt = opciones.ocurridoAt && opciones.ocurridoAt > abierto.abiertoAt ? opciones.ocurridoAt : new Date();
      await tx.turnoCaja.update({
        where: { id: abierto.id },
        data: {
          estado: 'CERRADO', cerradoAt, cerradoPorId: cajera.id, cierreAutorizadoPorId: admin?.id ?? null, cerradoSinConexion: Boolean(opciones.sinConexion),
          efectivoEsperado: esperado, efectivoContado: contado, diferencia: contado.sub(esperado), notaCierre: nota?.trim() || null,
        },
      });
      await tx.eventoAuditoria.create({ data: {
        actorUsuarioId: cajera.id, accion: 'POS_SHIFT_CLOSED', ruta: '/api/pos/terminal/turno/corte-z', metodo: 'POST', resultado: 'SUCCESS', requestId,
        metadata: { turnoId: abierto.id, terminalId: terminal.id, ...(admin ? { autorizadoPorId: admin.id } : {}) },
      } });
      await recordMutationSucceededInTransaction(tx);
      return {
        turno: { id: abierto.id, cajera: abierto.usuario, abiertoAt: abierto.abiertoAt, cerradoAt, cerradoPor: { id: cajera.id, nombre: cajera.nombre } },
        resumen, efectivoContado: contado.toFixed(2), diferencia: contado.sub(esperado).toFixed(2), autorizadoPor: admin?.nombre ?? null, duplicado: false,
      };
    });
  }

  // ---- Ventas del turno y cancelaciones --------------------------------------

  async ventasDelTurno(terminal: TerminalAutenticada) {
    const turno = await this.turnoAbierto(terminal.id);
    if (!turno) return { ventas: [] };
    const ventas = await this.prisma.ventaPos.findMany({
      where: { turnoId: turno.id },
      select: { id: true, consecutivo: true, total: true, vendidaAt: true, pagos: { select: { metodo: true, monto: true } }, cancelacion: { select: { motivo: true, createdAt: true } }, _count: { select: { detalles: true } } },
      orderBy: { consecutivo: 'desc' },
      take: 200,
    });
    return {
      ventas: ventas.map((venta) => ({
        id: venta.id, folio: formatoFolio(terminal.id, venta.consecutivo), total: venta.total.toFixed(2), vendidaAt: venta.vendidaAt, renglones: venta._count.detalles,
        pagos: venta.pagos.map((pago) => ({ metodo: pago.metodo, monto: pago.monto.toFixed(2) })), cancelada: Boolean(venta.cancelacion),
      })),
    };
  }

  async cancelarVenta(terminal: TerminalAutenticada, cajera: AuthenticatedUser, ventaId: number, data: { motivo: string; autorizacion: AutorizacionAdminDto }, requestId?: string) {
    const venta = await this.prisma.ventaPos.findUnique({
      where: { id: ventaId },
      select: { id: true, terminalId: true, turnoId: true, consecutivo: true, total: true, cancelacion: { select: { id: true } }, pagos: { select: { metodo: true, monto: true } } },
    });
    if (!venta || venta.terminalId !== terminal.id) throw new NotFoundException('Venta no encontrada en esta caja');
    if (venta.cancelacion) throw new ConflictException('La venta ya está cancelada');
    const abierto = await this.turnoAbierto(terminal.id);
    if (!abierto || venta.turnoId !== abierto.id) throw new ConflictException('Solo se cancelan ventas del turno abierto');
    const admin = await this.autorizar(terminal, data.autorizacion, 'cancelacion', requestId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.turnoPropioBloqueado(tx, terminal.id, abierto.usuarioId);
        const cancelacion = await tx.cancelacionVentaPos.create({
          data: { ventaId: venta.id, turnoId: abierto.id, solicitadaPorId: cajera.id, autorizadaPorId: admin.id, motivo: data.motivo.trim() },
        });
        // La cancelación regresa al inventario de la sucursal los litros que la venta había descontado.
        await registrarCancelacion(tx, cancelacion, terminal.sucursal.id);
        await tx.eventoAuditoria.create({ data: {
          actorUsuarioId: cajera.id, accion: 'POS_SALE_CANCELLED', ruta: `/api/pos/terminal/ventas/${venta.id}/cancelacion`, metodo: 'POST', resultado: 'SUCCESS', requestId,
          metadata: { ventaId: venta.id, cancelacionId: cancelacion.id, autorizadoPorId: admin.id },
        } });
        await recordMutationSucceededInTransaction(tx);
        const efectivo = venta.pagos.find((pago) => pago.metodo === 'EFECTIVO')?.monto ?? D(0);
        return {
          id: cancelacion.id, ventaId: venta.id, folio: formatoFolio(terminal.id, venta.consecutivo), total: venta.total.toFixed(2),
          efectivoDevuelto: efectivo.toFixed(2), pagos: venta.pagos.map((pago) => ({ metodo: pago.metodo, monto: pago.monto.toFixed(2) })),
          motivo: cancelacion.motivo, autorizadoPor: admin.nombre, createdAt: cancelacion.createdAt,
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('La venta ya está cancelada');
      throw error;
    }
  }

  // ---- Consulta para el ERP --------------------------------------------------

  /** Cortes de caja de un día local (por apertura del turno), para los dueños. */
  async cortes(fecha: string | undefined, sucursalId?: number) {
    let ventana;
    try { ventana = resolveBusinessDate(fecha, this.timezone, new Date(), 'today'); } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Fecha inválida');
    }
    const turnos = await this.prisma.turnoCaja.findMany({
      where: { abiertoAt: { gte: ventana.start, lt: ventana.end }, ...(sucursalId ? { sucursalId } : {}) },
      select: {
        id: true, estado: true, abiertoAt: true, cerradoAt: true, efectivoEsperado: true, efectivoContado: true, diferencia: true, notaCierre: true,
        abiertoSinConexion: true, cerradoSinConexion: true,
        sucursal: { select: { id: true, nombre: true } }, terminal: { select: { id: true, nombre: true } },
        usuario: { select: { id: true, nombre: true } }, cerradoPor: { select: { id: true, nombre: true } }, cierreAutorizadoPor: { select: { id: true, nombre: true } },
      },
      orderBy: [{ sucursal: { nombre: 'asc' } }, { abiertoAt: 'asc' }],
    });
    const filas = [];
    for (const turno of turnos) {
      const resumen = await this.resumen(turno.id);
      const [ventasSinConexion, conDiferencias] = await Promise.all([
        this.prisma.ventaPos.count({ where: { turnoId: turno.id, sinConexion: true } }),
        this.prisma.ventaPos.findMany({ where: { turnoId: turno.id, NOT: { diferencias: { equals: Prisma.DbNull } } }, select: { consecutivo: true, terminalId: true, diferencias: true }, orderBy: { consecutivo: 'asc' } }),
      ]);
      filas.push({
        abiertoSinConexion: turno.abiertoSinConexion, cerradoSinConexion: turno.cerradoSinConexion, ventasSinConexion,
        ventasConDiferencias: conDiferencias.map((venta) => ({ folio: formatoFolio(venta.terminalId, venta.consecutivo), diferencias: venta.diferencias })),
        id: turno.id, estado: turno.estado, sucursal: turno.sucursal, terminal: turno.terminal, cajera: turno.usuario,
        abiertoAt: turno.abiertoAt, cerradoAt: turno.cerradoAt, cerradoPor: turno.cerradoPor, cierreAutorizadoPor: turno.cierreAutorizadoPor,
        resumen, efectivoContado: turno.efectivoContado?.toFixed(2) ?? null, diferencia: turno.diferencia?.toFixed(2) ?? null, notaCierre: turno.notaCierre,
      });
    }
    return { fecha: ventana.fecha, timezone: ventana.timezone, turnos: filas };
  }
}
