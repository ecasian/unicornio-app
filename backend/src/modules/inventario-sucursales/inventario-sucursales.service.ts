import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoInventarioSucursal, Prisma, TurnoInventarioSucursal } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { GuardarInventarioDto } from './dto.js';
import { horarioSucursal } from './turnos.js';

const reportInclude = {
  confirmadoPor: { select: { id: true, nombre: true } },
  sucursal: { select: { id: true, nombre: true, activo: true } },
  detalles: { include: { sabor: { select: { id: true, nombre: true } } }, orderBy: { saborId: 'asc' as const } },
};

@Injectable()
export class InventarioSucursalesService {
  private readonly timezone: string;
  private readonly demoDate?: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
    const origin = config.get<string>('PUBLIC_ORIGIN') ?? '';
    const database = config.get<string>('DATABASE_URL') ?? '';
    const override = config.get<string>('LOCAL_DEMO_DATE');
    if (override && config.get<string>('NODE_ENV') !== 'production' && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)
      && /\/auth_rbac_audit_test(?:\?|$)/.test(database)) this.demoDate = override;
  }

  private businessDate(fecha?: string) {
    try { return resolveBusinessDate(fecha ?? this.demoDate, this.timezone, new Date(), 'today'); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Fecha o zona horaria inválida'); }
  }

  private day(fecha: string) {
    this.businessDate(fecha);
    return new Date(`${fecha}T00:00:00.000Z`);
  }

  private assertBranch(sucursalId: number, assignedBranchId?: number): void {
    if (assignedBranchId !== undefined && sucursalId !== assignedBranchId) {
      throw new ForbiddenException('Solo puedes consultar o capturar el inventario de tu sucursal');
    }
  }

  private async assertClosure(user: AuthenticatedUser | undefined, sessionId: string | undefined, sucursalId: number, fecha: string, turno: TurnoInventarioSucursal, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    if (!user?.roles.includes('CAPTURISTA_SUCURSAL')) return;
    if (!sessionId) throw new ForbiddenException('Escanea el QR para abrir el cierre');
    const session = await tx.sesion.findUnique({ where: { id: sessionId }, select: { usuarioId: true, equipoPersonalId: true, expiresAt: true, cierreSucursalId: true, cierreFecha: true, cierreTurno: true, revokedAt: true } });
    if (!session || session.usuarioId !== user.id || !session.equipoPersonalId || session.revokedAt || session.expiresAt <= new Date()
      || session.cierreSucursalId !== sucursalId || session.cierreFecha?.toISOString().slice(0, 10) !== fecha || session.cierreTurno !== turno) {
      throw new ForbiddenException('El reporte no corresponde al cierre abierto con el QR');
    }
  }

  async abrirCierre(sucursalId: number, turno: TurnoInventarioSucursal, user: AuthenticatedUser, sessionId?: string) {
    if (!user.roles.includes('CAPTURISTA_SUCURSAL') || !sessionId) throw new ForbiddenException('Este acceso es para empleadas de sucursal');
    if (!Object.values(TurnoInventarioSucursal).includes(turno)) throw new BadRequestException('Turno inválido');
    const branch = await this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { id: true, nombre: true, activo: true } });
    if (!branch?.activo) throw new NotFoundException('Sucursal activa no encontrada');
    const fecha = this.businessDate().fecha;
    const updated = await this.prisma.sesion.updateMany({ where: { id: sessionId, usuarioId: user.id, revokedAt: null, expiresAt: { gt: new Date() }, equipoPersonalId: { not: null } }, data: { cierreSucursalId: sucursalId, cierreFecha: this.day(fecha), cierreTurno: turno } });
    if (!updated.count) throw new ForbiddenException('La sesión personal ya no está autorizada');
    return { sucursalId, sucursal: branch.nombre, fecha, turno, timezone: this.timezone };
  }

  async captura(assignedBranchId?: number, user?: AuthenticatedUser, sessionId?: string) {
    const window = this.businessDate();
    if (user?.roles.includes('CAPTURISTA_SUCURSAL')) {
      const context = sessionId ? await this.prisma.sesion.findUnique({ where: { id: sessionId }, select: { cierreSucursalId: true, cierreFecha: true, cierreTurno: true } }) : null;
      if (!context?.cierreSucursalId || !context.cierreFecha || !context.cierreTurno) throw new ForbiddenException('Escanea el QR para abrir el cierre');
      assignedBranchId = context.cierreSucursalId;
      window.fecha = context.cierreFecha.toISOString().slice(0, 10);
    }
    const [sucursales, sabores] = await Promise.all([
      this.prisma.sucursal.findMany({ where: { activo: true, id: assignedBranchId }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } }),
      this.prisma.sabor.findMany({ where: { activo: true }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } }),
    ]);
    return { fecha: window.fecha, timezone: window.timezone, sucursales: sucursales.map((sucursal) => ({ ...sucursal, horarios: horarioSucursal(sucursal.nombre) })), sabores };
  }

  async reporte(sucursalId: number, fecha: string, turno: TurnoInventarioSucursal, assignedBranchId?: number, user?: AuthenticatedUser, sessionId?: string) {
    this.assertBranch(sucursalId, assignedBranchId);
    await this.assertClosure(user, sessionId, sucursalId, fecha, turno);
    const report = await this.prisma.reporteInventarioSucursal.findUnique({
      where: { sucursalId_fecha_turno: { sucursalId, fecha: this.day(fecha), turno } }, include: reportInclude,
    });
    return { fecha, turno, reporte: report ? this.serializeReport(report) : null };
  }

  private validateDetails(details: GuardarInventarioDto['detalles']) {
    if (!Array.isArray(details)) throw new BadRequestException('detalles debe ser una lista');
    const ids = new Set<number>();
    for (const detail of details) {
      if (!Number.isInteger(detail.saborId) || detail.saborId < 1 || typeof detail.litros !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(detail.litros)) {
        throw new BadRequestException('Cada renglón requiere un sabor y litros decimales no negativos de hasta tres posiciones');
      }
      if (ids.has(detail.saborId)) throw new BadRequestException('No repitas sabores en el reporte');
      ids.add(detail.saborId);
    }
    return [...ids];
  }

  async guardar(data: GuardarInventarioDto, assignedBranchId?: number, user?: AuthenticatedUser, sessionId?: string) {
    this.assertBranch(data.sucursalId, assignedBranchId);
    const fecha = this.day(data.fecha);
    if (!Object.values(TurnoInventarioSucursal).includes(data.turno)) throw new BadRequestException('turno debe ser MATUTINO o VESPERTINO');
    const saborIds = this.validateDetails(data.detalles);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertClosure(user, sessionId, data.sucursalId, data.fecha, data.turno, tx);
        const sucursal = await tx.sucursal.findUnique({ where: { id: data.sucursalId } });
        if (!sucursal || !sucursal.activo) throw new NotFoundException('Sucursal activa no encontrada');
        const sabores = await tx.sabor.findMany({ where: { id: { in: saborIds }, activo: true }, select: { id: true } });
        if (sabores.length !== saborIds.length) throw new BadRequestException('Todos los sabores deben existir y estar activos');

        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "ReporteInventarioSucursal" WHERE "fecha" = ${fecha} AND "sucursalId" = ${data.sucursalId} AND "turno" = CAST(${data.turno} AS "TurnoInventarioSucursal") FOR UPDATE`);
        const key = { sucursalId_fecha_turno: { fecha, sucursalId: data.sucursalId, turno: data.turno } };
        const existing = await tx.reporteInventarioSucursal.findUnique({ where: key });
        if (existing?.estado === EstadoInventarioSucursal.CONFIRMADO) throw new ConflictException('El inventario de esta sucursal y turno ya está confirmado para la fecha');
        const report = existing
          ? await tx.reporteInventarioSucursal.update({ where: { id: existing.id }, data: { updatedAt: new Date() } })
          : await tx.reporteInventarioSucursal.create({ data: { fecha, sucursalId: data.sucursalId, turno: data.turno } });
        await tx.detalleInventarioSucursal.deleteMany({ where: { reporteId: report.id } });
        if (data.detalles.length) {
          await tx.detalleInventarioSucursal.createMany({ data: data.detalles.map((detail) => ({ reporteId: report.id, saborId: detail.saborId, litros: new Prisma.Decimal(detail.litros) })) });
        }
        const result = this.serializeReport(await tx.reporteInventarioSucursal.findUniqueOrThrow({ where: { id: report.id }, include: reportInclude }));
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        throw new ConflictException('El reporte cambió durante la operación; vuelve a cargarlo e intenta de nuevo');
      }
      throw error;
    }
  }

  async confirmar(id: number, actor?: AuthenticatedUser, sessionId?: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "ReporteInventarioSucursal" WHERE "id" = ${id} FOR UPDATE`);
        if (!rows.length) throw new NotFoundException('Reporte de inventario no encontrado');
        const report = await tx.reporteInventarioSucursal.findUniqueOrThrow({ where: { id } });
        this.assertBranch(report.sucursalId, actor?.sucursalId);
        if (actor?.roles.includes('CAPTURISTA_SUCURSAL') && !report.turno) throw new ForbiddenException('El reporte no corresponde al cierre abierto con el QR');
        if (report.turno) await this.assertClosure(actor, sessionId, report.sucursalId, report.fecha.toISOString().slice(0, 10), report.turno, tx);
        if (report.estado === EstadoInventarioSucursal.CONFIRMADO) throw new ConflictException('Este turno ya fue confirmado');
        const detalleCount = await tx.detalleInventarioSucursal.count({ where: { reporteId: id } });
        if (detalleCount === 0) throw new BadRequestException('Agrega al menos un sabor con litros explícitos, incluso cero, antes de confirmar');
        const result = this.serializeReport(await tx.reporteInventarioSucursal.update({
          where: { id }, data: { estado: EstadoInventarioSucursal.CONFIRMADO, confirmadoAt: new Date(), ...(actor ? { confirmadoPorId: actor.id } : {}) }, include: reportInclude,
        }));
        if (actor?.roles.includes('CAPTURISTA_SUCURSAL') && sessionId) {
          await tx.sesion.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
        }
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('El reporte cambió durante la operación; vuelve a cargarlo e intenta de nuevo');
      }
      throw error;
    }
  }

  async consultar(fecha: string | undefined, turno: TurnoInventarioSucursal, assignedBranchId?: number) {
    const window = this.businessDate(fecha);
    const date = this.day(window.fecha);
    if (!Object.values(TurnoInventarioSucursal).includes(turno)) throw new BadRequestException('turno debe ser MATUTINO o VESPERTINO');
    const [branches, currentReports, latestGroups, legacyGroups] = await Promise.all([
      this.prisma.sucursal.findMany({ ...(assignedBranchId ? { where: { id: assignedBranchId } } : {}), select: { id: true, nombre: true, activo: true }, orderBy: { id: 'asc' } }),
      this.prisma.reporteInventarioSucursal.findMany({
        where: { fecha: date, turno, sucursalId: assignedBranchId }, include: reportInclude,
        orderBy: { sucursalId: 'asc' },
      }),
      this.prisma.reporteInventarioSucursal.groupBy({
        by: ['sucursalId'], where: { fecha: { lte: date }, turno, ...(assignedBranchId ? { sucursalId: assignedBranchId } : {}), estado: EstadoInventarioSucursal.CONFIRMADO }, _max: { fecha: true },
      }),
      this.prisma.reporteInventarioSucursal.groupBy({
        by: ['sucursalId'], where: { fecha: { lte: date }, turno: null, ...(assignedBranchId ? { sucursalId: assignedBranchId } : {}), estado: EstadoInventarioSucursal.CONFIRMADO }, _max: { fecha: true },
      }),
    ]);
    const [latestReports, legacyReports] = await Promise.all([
      latestGroups.length ? this.prisma.reporteInventarioSucursal.findMany({
        where: { OR: latestGroups.flatMap(({ sucursalId, _max }) => _max.fecha ? [{ sucursalId, fecha: _max.fecha, turno, estado: EstadoInventarioSucursal.CONFIRMADO }] : []) },
        include: reportInclude,
      }) : Promise.resolve([]),
      legacyGroups.length ? this.prisma.reporteInventarioSucursal.findMany({
        where: { OR: legacyGroups.flatMap(({ sucursalId, _max }) => _max.fecha ? [{ sucursalId, fecha: _max.fecha, turno: null, estado: EstadoInventarioSucursal.CONFIRMADO }] : []) },
        include: reportInclude,
      }) : Promise.resolve([]),
    ]);
    const reports = currentReports.filter(({ estado }) => estado === EstadoInventarioSucursal.CONFIRMADO);
    const drafts = currentReports.filter(({ estado }) => estado === EstadoInventarioSucursal.BORRADOR);
    const totals = new Map<number, { saborId: number; sabor: string; litros: Prisma.Decimal }>();
    for (const report of reports) for (const detail of report.detalles) {
      const total = totals.get(detail.saborId) ?? { saborId: detail.saborId, sabor: detail.sabor.nombre, litros: new Prisma.Decimal(0) };
      total.litros = total.litros.plus(detail.litros);
      totals.set(detail.saborId, total);
    }
    const confirmedBranchIds = new Set(reports.map((report) => report.sucursalId));
    const draftBranchIds = new Set(drafts.map((draft) => draft.sucursalId));
    const latestByBranch = new Map(latestReports.map((report) => [report.sucursalId, this.serializeReport(report)]));
    const legacyByBranch = new Map(legacyReports.map((report) => [report.sucursalId, this.serializeReport(report)]));
    return {
      fecha: window.fecha,
      turno,
      timezone: window.timezone,
      sucursalesPendientes: branches.filter(({ id }) => !confirmedBranchIds.has(id)),
      sucursalesEnBorrador: branches.filter(({ id }) => draftBranchIds.has(id)),
      sucursales: reports.map((report) => this.serializeReport(report)),
      consolidado: [...totals.values()].sort((a, b) => a.sabor.localeCompare(b.sabor)).map(({ saborId, sabor, litros }) => ({ saborId, sabor, litros: litros.toString() })),
      ultimoInventarioConfirmadoPorSucursal: branches.map((sucursal) => ({ sucursalId: sucursal.id, sucursal: sucursal.nombre, activo: sucursal.activo, reporte: latestByBranch.get(sucursal.id) ?? null })),
      historicosAnterioresSinTurno: branches.flatMap((sucursal) => {
        const reporte = legacyByBranch.get(sucursal.id);
        return reporte ? [{ sucursalId: sucursal.id, sucursal: sucursal.nombre, reporte }] : [];
      }),
    };
  }

  private serializeReport(report: {
    id: number; sucursalId: number; fecha: Date; turno: TurnoInventarioSucursal | null; estado: EstadoInventarioSucursal; confirmadoAt: Date | null; createdAt: Date; updatedAt: Date;
    confirmadoPor?: { id: number; nombre: string } | null;
    sucursal?: { id: number; nombre: string; activo: boolean };
    detalles: { saborId: number; litros: Prisma.Decimal; sabor: { id: number; nombre: string } }[];
  }) {
    return {
      id: report.id,
      sucursalId: report.sucursalId,
      turno: report.turno,
      ...(report.sucursal ? { sucursal: report.sucursal.nombre, sucursalActiva: report.sucursal.activo } : {}),
      fecha: report.fecha.toISOString().slice(0, 10),
      estado: report.estado,
      confirmadoAt: report.confirmadoAt,
      ...(report.confirmadoPor ? { confirmadoPor: report.confirmadoPor } : {}),
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
      detalles: report.detalles.map((detail) => ({ saborId: detail.saborId, sabor: detail.sabor.nombre, litros: detail.litros.toString() })),
    };
  }
}
