import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoInventarioSucursal, Prisma, TipoMovimientoSucursal, TurnoInventarioSucursal } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { CorregirInventarioDto } from './dto.js';
import { CIERRE_DE_TURNO, cierresDeTurno } from './cierre-turno.js';
import { registrarCorreccion } from './inventario-vivo.ledger.js';
import { assertSurtidoCompleto, surtido, validarRenglones } from './surtido.js';

const reportInclude = {
  confirmadoPor: { select: { id: true, nombre: true } },
  sucursal: { select: { id: true, nombre: true, activo: true } },
  corregidoPor: { select: { id: true } },
  detalles: { include: { sabor: { select: { id: true, nombre: true } } }, orderBy: { saborId: 'asc' as const } },
} satisfies Prisma.ReporteInventarioSucursalInclude;

type ReporteConDetalle = Prisma.ReporteInventarioSucursalGetPayload<{ include: typeof reportInclude }>;

/**
 * Inventario de las sucursales. Desde la fase 6 los conteos se hacen en la tablet al abrir y cerrar cada turno
 * de caja (ver conteo-caja.ts); aquí quedan la consulta por fecha y turno y la corrección versionada que hace
 * un administrador.
 */
@Injectable()
export class InventarioSucursalesService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  private businessDate(fecha?: string) {
    try { return resolveBusinessDate(fecha, this.timezone, new Date(), 'today'); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Fecha o zona horaria inválida'); }
  }

  /**
   * Corrección versionada de un conteo confirmado: el original pasa a SUSTITUIDO sin cambiar sus detalles ni
   * quién lo confirmó, y se crea una nueva versión CONFIRMADA con el actor, el motivo y el surtido completo.
   * Una corrección de un conteo de la tablet conserva su turno de caja y su momento.
   */
  async corregir(id: number, data: CorregirInventarioDto, actor: AuthenticatedUser) {
    const saborIds = validarRenglones(data.detalles);
    const motivo = typeof data.motivo === 'string' ? data.motivo.trim() : '';
    if (motivo.length < 3 || motivo.length > 500) throw new BadRequestException('Indica el motivo de la corrección (3 a 500 caracteres)');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "ReporteInventarioSucursal" WHERE "id" = ${id} FOR UPDATE`);
        if (!rows.length) throw new NotFoundException('Reporte de inventario no encontrado');
        const original = await tx.reporteInventarioSucursal.findUniqueOrThrow({ where: { id }, include: { detalles: { select: { saborId: true, litros: true } } } });
        if (original.estado === EstadoInventarioSucursal.SUSTITUIDO) throw new ConflictException('Este conteo ya fue corregido; corrige la versión vigente');
        if (original.estado !== EstadoInventarioSucursal.CONFIRMADO) throw new ConflictException('Solo se corrigen conteos confirmados');
        if (!original.turno) throw new ConflictException('Los históricos sin turno son de solo lectura');
        assertSurtidoCompleto(await surtido(tx, original.sucursalId), saborIds);
        await tx.reporteInventarioSucursal.update({ where: { id }, data: { estado: EstadoInventarioSucursal.SUSTITUIDO } });
        const created = await tx.reporteInventarioSucursal.create({ data: {
          sucursalId: original.sucursalId, fecha: original.fecha, turno: original.turno,
          estado: EstadoInventarioSucursal.CONFIRMADO, confirmadoAt: new Date(), confirmadoPorId: actor.id,
          corrigeReporteId: original.id, motivoCorreccion: motivo, turnoCajaId: original.turnoCajaId, momento: original.momento,
          detalles: { createMany: { data: data.detalles.map((detail) => ({ saborId: detail.saborId, litros: new Prisma.Decimal(detail.litros) })) } },
        } });
        await registrarCorreccion(tx, original.sucursalId, original.id, created.id, original.detalles,
          data.detalles.map((detail) => ({ saborId: detail.saborId, litros: new Prisma.Decimal(detail.litros) })));
        const result = this.serializeReport(await tx.reporteInventarioSucursal.findUniqueOrThrow({ where: { id: created.id }, include: reportInclude }));
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        throw new ConflictException('El conteo cambió durante la corrección; vuelve a cargarlo e intenta de nuevo');
      }
      throw error;
    }
  }

  /**
   * Consulta de una fecha y un turno de sucursal: el inventario del turno de cada sucursal (el conteo de cierre
   * de su último turno de caja), el consolidado, las sucursales pendientes y cada conteo de la tablet con la
   * persona que lo hizo y su diferencia contra el saldo esperado.
   */
  async consultar(fecha: string | undefined, turno: TurnoInventarioSucursal) {
    const window = this.businessDate(fecha);
    const date = new Date(`${window.fecha}T00:00:00.000Z`);
    if (!Object.values(TurnoInventarioSucursal).includes(turno)) throw new BadRequestException('turno debe ser MATUTINO o VESPERTINO');
    const [branches, cierres, conteos, latestGroups, legacyGroups] = await Promise.all([
      this.prisma.sucursal.findMany({ select: { id: true, nombre: true, activo: true }, orderBy: { id: 'asc' } }),
      cierresDeTurno(this.prisma, { fecha: date, turno }, reportInclude),
      this.prisma.reporteInventarioSucursal.findMany({
        where: { fecha: date, turno, turnoCajaId: { not: null }, estado: EstadoInventarioSucursal.CONFIRMADO },
        include: { ...reportInclude, turnoCaja: { select: { id: true, usuario: { select: { id: true, nombre: true } } } } },
        orderBy: [{ sucursalId: 'asc' }, { confirmadoAt: 'asc' }],
      }),
      this.prisma.reporteInventarioSucursal.groupBy({ by: ['sucursalId'], where: { ...CIERRE_DE_TURNO, fecha: { lte: date }, turno }, _max: { fecha: true } }),
      this.prisma.reporteInventarioSucursal.groupBy({ by: ['sucursalId'], where: { fecha: { lte: date }, turno: null, estado: EstadoInventarioSucursal.CONFIRMADO }, _max: { fecha: true } }),
    ]);
    const ultimos = new Map<number, ReporteConDetalle>();
    for (const { sucursalId, _max } of latestGroups) {
      if (!_max.fecha) continue;
      const reporte = (await cierresDeTurno(this.prisma, { sucursalIds: [sucursalId], fecha: _max.fecha, turno }, reportInclude)).get(sucursalId);
      if (reporte) ultimos.set(sucursalId, reporte);
    }
    const legacyReports = legacyGroups.length ? await this.prisma.reporteInventarioSucursal.findMany({
      where: { OR: legacyGroups.flatMap(({ sucursalId, _max }) => _max.fecha ? [{ sucursalId, fecha: _max.fecha, turno: null, estado: EstadoInventarioSucursal.CONFIRMADO }] : []) },
      include: reportInclude,
    }) : [];
    const ajustes = conteos.length ? await this.prisma.movimientoInventarioSucursal.groupBy({
      by: ['reporteId', 'saborId'],
      where: { reporteId: { in: conteos.map(({ id }) => id) }, tipo: { in: [TipoMovimientoSucursal.AJUSTE_CONTEO, TipoMovimientoSucursal.CONTEO_INICIAL] }, ventaId: null },
      _sum: { litros: true }, _count: { _all: true },
    }) : [];
    const tipoInicial = conteos.length ? await this.prisma.movimientoInventarioSucursal.findMany({
      where: { reporteId: { in: conteos.map(({ id }) => id) }, tipo: TipoMovimientoSucursal.CONTEO_INICIAL }, select: { reporteId: true }, distinct: ['reporteId'],
    }) : [];
    const iniciales = new Set(tipoInicial.map(({ reporteId }) => reporteId));
    const ajustePorReporte = new Map<number, Map<number, Prisma.Decimal>>();
    for (const fila of ajustes) {
      const mapa = ajustePorReporte.get(fila.reporteId!) ?? new Map<number, Prisma.Decimal>();
      mapa.set(fila.saborId, fila._sum.litros ?? new Prisma.Decimal(0));
      ajustePorReporte.set(fila.reporteId!, mapa);
    }

    const reports = [...cierres.values()].sort((a, b) => a.sucursalId - b.sucursalId);
    const totals = new Map<number, { saborId: number; sabor: string; litros: Prisma.Decimal }>();
    for (const report of reports) for (const detail of report.detalles) {
      const total = totals.get(detail.saborId) ?? { saborId: detail.saborId, sabor: detail.sabor.nombre, litros: new Prisma.Decimal(0) };
      total.litros = total.litros.plus(detail.litros);
      totals.set(detail.saborId, total);
    }
    const legacyByBranch = new Map(legacyReports.map((report) => [report.sucursalId, this.serializeReport(report)]));
    return {
      fecha: window.fecha,
      turno,
      timezone: window.timezone,
      sucursalesPendientes: branches.filter(({ id }) => !cierres.has(id)),
      sucursales: reports.map((report) => this.serializeReport(report)),
      conteos: conteos.map((conteo) => {
        const ajuste = ajustePorReporte.get(conteo.id);
        const inicial = iniciales.has(conteo.id);
        return {
          ...this.serializeReport(conteo), cajera: conteo.turnoCaja?.usuario ?? null, inicial,
          diferenciaLitros: inicial || !ajuste ? null : [...ajuste.values()].reduce((suma, litros) => suma.plus(litros), new Prisma.Decimal(0)).toFixed(3),
          diferencias: inicial || !ajuste ? [] : conteo.detalles.map((detail) => ({ saborId: detail.saborId, sabor: detail.sabor.nombre, litros: (ajuste.get(detail.saborId) ?? new Prisma.Decimal(0)).toFixed(3) })),
        };
      }),
      consolidado: [...totals.values()].sort((a, b) => a.sabor.localeCompare(b.sabor)).map(({ saborId, sabor, litros }) => ({ saborId, sabor, litros: litros.toString() })),
      ultimoInventarioConfirmadoPorSucursal: branches.map((sucursal) => {
        const reporte = ultimos.get(sucursal.id);
        return { sucursalId: sucursal.id, sucursal: sucursal.nombre, activo: sucursal.activo, reporte: reporte ? this.serializeReport(reporte) : null };
      }),
      historicosAnterioresSinTurno: branches.flatMap((sucursal) => {
        const reporte = legacyByBranch.get(sucursal.id);
        return reporte ? [{ sucursalId: sucursal.id, sucursal: sucursal.nombre, reporte }] : [];
      }),
    };
  }

  private serializeReport(report: ReporteConDetalle) {
    return {
      id: report.id,
      sucursalId: report.sucursalId,
      turno: report.turno,
      sucursal: report.sucursal.nombre,
      sucursalActiva: report.sucursal.activo,
      fecha: report.fecha.toISOString().slice(0, 10),
      estado: report.estado,
      momento: report.momento,
      turnoCajaId: report.turnoCajaId,
      sinConexion: report.sinConexion,
      confirmadoAt: report.confirmadoAt,
      ...(report.confirmadoPor ? { confirmadoPor: report.confirmadoPor } : {}),
      corrigeReporteId: report.corrigeReporteId ?? null,
      motivoCorreccion: report.motivoCorreccion ?? null,
      corregidoPorReporteId: report.corregidoPor?.id ?? null,
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
      detalles: report.detalles.map((detail) => ({ saborId: detail.saborId, sabor: detail.sabor.nombre, litros: detail.litros.toString() })),
    };
  }
}
