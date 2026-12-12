import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPropuestaAbastecimiento, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { loadPropuestaSources, propuestaObsoleta } from './propuesta-abastecimiento.source.js';

const includeProposal = { sucursal: { select: { id: true, nombre: true, activo: true } }, fuenteReporte: { select: { id: true, fecha: true, turno: true, confirmadoAt: true } }, detalles: { include: { sabor: { select: { id: true, nombre: true, activo: true } } }, orderBy: { saborId: 'asc' as const } }, insumos: { include: { insumo: { select: { id: true, nombre: true, activo: true } } }, orderBy: { insumoId: 'asc' as const } } };

@Injectable()
export class PropuestaAbastecimientoService {
  private readonly timezone: string;
  constructor(private readonly prisma: PrismaService, config: ConfigService) { this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE; }

  private date(value: string) {
    try { return resolveBusinessDate(value, this.timezone, new Date(), 'today'); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Fecha inválida'); }
  }

  private async serialize(tx: Prisma.TransactionClient | PrismaService, id: number) {
    const proposal = await tx.propuestaAbastecimiento.findUnique({ where: { id }, include: includeProposal });
    if (!proposal) throw new NotFoundException('Propuesta no encontrada');
    const sourceNow = (await loadPropuestaSources(tx as Prisma.TransactionClient, [proposal.sucursalId], proposal.fecha.toISOString().slice(0, 10))).get(proposal.sucursalId)!;
    const obsoleta = propuestaObsoleta(proposal, sourceNow);
    return {
      id: proposal.id, sucursalId: proposal.sucursalId, sucursal: proposal.sucursal,
      fecha: proposal.fecha.toISOString().slice(0, 10), timezone: this.timezone, version: proposal.version,
      estado: proposal.estado, obsoleta,
      fuente: { reporteId: proposal.fuenteReporteId, fecha: proposal.fuenteFecha?.toISOString().slice(0, 10) ?? null, turno: proposal.fuenteTurno, confirmadoAt: proposal.fuenteConfirmadoAt },
      creadaAt: proposal.creadaAt, confirmadaAt: proposal.confirmadaAt,
      detalles: proposal.detalles.map((item) => ({ saborId: item.saborId, sabor: item.sabor.nombre, saborActivo: item.sabor.activo,
        estadoReferencia: item.estadoReferencia, objetivoLitros: item.objetivoLitros?.toString() ?? null, objetivoActualizadoAt: item.objetivoActualizadoAt,
        minimoLitros: item.minimoLitros?.toString() ?? null, existenciaLitros: item.existenciaLitros?.toString() ?? null, sugerenciaLitros: item.sugerenciaLitros?.toString() ?? null,
        opcional: item.opcional, decisionLitros: item.decisionLitros?.toString() ?? null })),
      insumos: proposal.insumos.map((item) => ({ insumoId: item.insumoId, insumo: item.insumo.nombre, insumoActivo: item.insumo.activo,
        estadoReferencia: item.estadoReferencia, minimo: item.minimo, maximo: item.maximo, piezasPorPaquete: item.piezasPorPaquete,
        existenciaPiezas: item.existenciaPiezas, sugerenciaPiezas: item.sugerenciaPiezas, opcional: item.opcional, decisionPiezas: item.decisionPiezas })),
    };
  }

  async listar(fecha: string) {
    const normalized = this.date(fecha).fecha;
    const proposals = await this.prisma.propuestaAbastecimiento.findMany({ where: { fecha: new Date(`${normalized}T00:00:00.000Z`) }, orderBy: [{ fecha: 'desc' }, { sucursalId: 'asc' }, { version: 'desc' }], select: { id: true, sucursalId: true, fecha: true } });
    const latest = new Map<string, number>();
    for (const proposal of proposals) {
      const key = `${proposal.sucursalId}:${proposal.fecha.toISOString().slice(0, 10)}`;
      if (!latest.has(key)) latest.set(key, proposal.id);
    }
    const rows = await Promise.all([...latest.values()].map((id) => this.get(id)));
    return { timezone: this.timezone, propuestas: rows };
  }

  async get(id: number) { return this.serialize(this.prisma, id); }

  async crear(sucursalId: number, fechaValue: string) {
    const fecha = this.date(fechaValue).fecha;
    const day = new Date(`${fecha}T00:00:00.000Z`);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "Sucursal" WHERE "id" = ${sucursalId} FOR UPDATE`);
        if (!locked.length) throw new NotFoundException('Sucursal no encontrada');
        const branch = await tx.sucursal.findUniqueOrThrow({ where: { id: sucursalId } });
        if (!branch.activo) throw new BadRequestException('No se pueden crear propuestas para una sucursal inactiva');
        const latest = await tx.propuestaAbastecimiento.findFirst({ where: { sucursalId, fecha: day }, orderBy: { version: 'desc' } });
        if (latest?.estado === EstadoPropuestaAbastecimiento.BORRADOR) throw new ConflictException('Ya existe un borrador; edítalo o recalcula su fuente');
        const next = (await loadPropuestaSources(tx, [sucursalId], fecha)).get(sucursalId)!;
        const proposal = await tx.propuestaAbastecimiento.create({ data: { sucursalId, fecha: day, version: (latest?.version ?? 0) + 1, fuenteReporteId: next.report?.id ?? null, fuenteFecha: next.report?.fecha ?? null, fuenteTurno: next.report?.turno ?? null, fuenteConfirmadoAt: next.report?.confirmadoAt ?? null, detalles: { create: next.details }, insumos: { create: next.insumos } } });
        const result = await this.serialize(tx, proposal.id);
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) { this.translateConflict(error); }
  }

  async decidir(id: number, decisions: { saborId: number; decisionLitros: string | null }[], insumoDecisions: { insumoId: number; decisionPiezas: number | null }[] = []) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const proposal = await tx.propuestaAbastecimiento.findUnique({ where: { id }, select: { sucursalId: true, estado: true } });
        if (!proposal) throw new NotFoundException('Propuesta no encontrada');
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Sucursal" WHERE "id" = ${proposal.sucursalId} FOR UPDATE`);
        const locked = await tx.propuestaAbastecimiento.findUniqueOrThrow({ where: { id } });
        if (locked.estado !== EstadoPropuestaAbastecimiento.BORRADOR) throw new ConflictException('La propuesta confirmada es inmutable');
        const latest = await tx.propuestaAbastecimiento.findFirst({ where: { sucursalId: proposal.sucursalId, fecha: locked.fecha }, orderBy: { version: 'desc' } });
        if (latest?.id !== id) throw new ConflictException('Existe una versión posterior de esta propuesta');
        const stale = await this.serialize(tx, id) as { obsoleta: boolean };
        if (stale.obsoleta) throw new ConflictException('La fuente cambió; recalcula la propuesta antes de editarla');
        const details = await tx.detallePropuestaAbastecimiento.findMany({ where: { propuestaId: id }, include: { sabor: { select: { activo: true } } } });
        const byFlavor = new Map(details.map((item) => [item.saborId, item]));
        for (const item of decisions) {
          const detail = byFlavor.get(item.saborId);
          if (!detail) throw new NotFoundException('Sabor no incluido en la propuesta');
          if (!detail.sabor.activo) throw new BadRequestException('No se pueden cambiar decisiones de sabores inactivos');
        }
        const insumos = await tx.detallePropuestaInsumo.findMany({ where: { propuestaId: id }, include: { insumo: { select: { activo: true } } } });
        const byInsumo = new Map(insumos.map((item) => [item.insumoId, item]));
        for (const item of insumoDecisions) {
          const detail = byInsumo.get(item.insumoId);
          if (!detail) throw new NotFoundException('Insumo no incluido en la propuesta');
          if (!detail.insumo.activo) throw new BadRequestException('No se pueden cambiar decisiones de insumos inactivos');
        }
        for (const item of insumoDecisions) await tx.detallePropuestaInsumo.update({ where: { propuestaId_insumoId: { propuestaId: id, insumoId: item.insumoId } }, data: { decisionPiezas: item.decisionPiezas } });
        for (const item of decisions) await tx.detallePropuestaAbastecimiento.update({ where: { propuestaId_saborId: { propuestaId: id, saborId: item.saborId } }, data: { decisionLitros: item.decisionLitros === null ? null : new Prisma.Decimal(item.decisionLitros) } });
        const result = await this.serialize(tx, id);
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) { this.translateConflict(error); }
  }

  async recalcular(id: number) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const proposal = await tx.propuestaAbastecimiento.findUnique({ where: { id } });
        if (!proposal) throw new NotFoundException('Propuesta no encontrada');
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Sucursal" WHERE "id" = ${proposal.sucursalId} FOR UPDATE`);
        if (proposal.estado !== EstadoPropuestaAbastecimiento.BORRADOR) throw new ConflictException('Solo un borrador puede recalcularse');
        const latest = await tx.propuestaAbastecimiento.findFirst({ where: { sucursalId: proposal.sucursalId, fecha: proposal.fecha }, orderBy: { version: 'desc' } });
        if (!latest || latest.id !== id) throw new ConflictException('Solo la versión más reciente puede recalcularse');
        const stale = await this.serialize(tx, id) as { obsoleta: boolean };
        if (!stale.obsoleta) throw new ConflictException('La fuente no cambió; no es necesario recalcular');
        const source = (await loadPropuestaSources(tx, [proposal.sucursalId], proposal.fecha.toISOString().slice(0, 10))).get(proposal.sucursalId)!;
        const next = await tx.propuestaAbastecimiento.create({ data: { sucursalId: proposal.sucursalId, fecha: proposal.fecha, version: proposal.version + 1, fuenteReporteId: source.report?.id ?? null, fuenteFecha: source.report?.fecha ?? null, fuenteTurno: source.report?.turno ?? null, fuenteConfirmadoAt: source.report?.confirmadoAt ?? null, detalles: { create: source.details }, insumos: { create: source.insumos } } });
        const result = await this.serialize(tx, next.id);
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) { this.translateConflict(error); }
  }

  async confirmar(id: number) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const proposal = await tx.propuestaAbastecimiento.findUnique({ where: { id } });
        if (!proposal) throw new NotFoundException('Propuesta no encontrada');
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Sucursal" WHERE "id" = ${proposal.sucursalId} FOR UPDATE`);
        const locked = await tx.propuestaAbastecimiento.findUniqueOrThrow({ where: { id } });
        if (locked.estado !== EstadoPropuestaAbastecimiento.BORRADOR) throw new ConflictException('La propuesta ya está confirmada y es inmutable');
        const latest = await tx.propuestaAbastecimiento.findFirst({ where: { sucursalId: proposal.sucursalId, fecha: proposal.fecha }, orderBy: { version: 'desc' } });
        if (!latest || latest.id !== id) throw new ConflictException('Existe una versión posterior de esta propuesta');
        const snapshot = await this.serialize(tx, id) as { obsoleta: boolean };
        if (snapshot.obsoleta) throw new ConflictException('La fuente cambió; revisa y recalcula la propuesta antes de confirmar');
        const details = await tx.detallePropuestaAbastecimiento.findMany({ where: { propuestaId: id }, include: { sabor: { select: { activo: true } } } });
        if (!details.length || details.some((item) => item.sabor.activo && item.decisionLitros === null)) throw new BadRequestException('Define explícitamente una cantidad para cada sabor activo antes de confirmar');
        const insumos = await tx.detallePropuestaInsumo.findMany({ where: { propuestaId: id }, include: { insumo: { select: { activo: true } } } });
        if (insumos.some((item) => item.insumo.activo && item.decisionPiezas === null)) throw new BadRequestException('Define explícitamente las piezas de cada insumo antes de confirmar (sin conteo de insumos, captura cuántas enviar o 0)');
        await tx.propuestaAbastecimiento.update({ where: { id }, data: { estado: EstadoPropuestaAbastecimiento.CONFIRMADA, confirmadaAt: new Date() } });
        const result = await this.serialize(tx, id);
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) { this.translateConflict(error); }
  }

  /**
   * Lo aprobado para una sucursal y fecha (última versión confirmada y vigente), para precargar el traspaso:
   * litros por sabor y piezas por insumo mayores a cero. Sin propuesta aprobada devuelve null.
   */
  async aprobada(sucursalId: number, fechaValue: string) {
    const fecha = this.date(fechaValue).fecha;
    const latest = await this.prisma.propuestaAbastecimiento.findFirst({ where: { sucursalId, fecha: new Date(`${fecha}T00:00:00.000Z`) }, orderBy: { version: 'desc' }, select: { id: true } });
    if (!latest) return null;
    const propuesta = await this.serialize(this.prisma, latest.id);
    if (propuesta.estado !== EstadoPropuestaAbastecimiento.CONFIRMADA || propuesta.obsoleta) return null;
    return {
      propuestaId: propuesta.id, version: propuesta.version, fecha: propuesta.fecha,
      sabores: propuesta.detalles.filter((d) => d.saborActivo && Number(d.decisionLitros ?? 0) > 0).map((d) => ({ saborId: d.saborId, sabor: d.sabor, litros: d.decisionLitros! })),
      insumos: propuesta.insumos.filter((i) => i.insumoActivo && (i.decisionPiezas ?? 0) > 0).map((i) => ({ insumoId: i.insumoId, insumo: i.insumo, piezas: i.decisionPiezas! })),
    };
  }

  private translateConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) throw new ConflictException('La propuesta cambió durante la operación; vuelve a cargarla');
    throw error;
  }
}
