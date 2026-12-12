import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TipoMovimientoMateriaPrima, TipoMovimientoProduccion, UnidadCompra } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { lockInventarioProduccion } from '../inventario-produccion/inventario-produccion.ledger.js';
import { businessCalendarDaysBetween, DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { consumoReceta, lockMateriasPrimas } from '../compras/materias-primas.ledger.js';
import { DIAS_MAXIMOS_REPORTE, diasEntre } from '../reportes/reporte-ventas.service.js';
import { QueProducirService, TODAS_LAS_SECCIONES } from '../que-producir/que-producir.service.js';
import { AcondicionarDto, CrearLoteDto } from './dto.js';

const loteInclude = { lecheMateriaPrima: { select: { nombre: true } }, acondicionamientos: { include: { sabor: { select: { id: true, nombre: true } } }, orderBy: { createdAt: 'asc' as const } } };
const decimalNumber = (value: Prisma.Decimal) => Number(value.toString());
const decimalONulo = (value: Prisma.Decimal | null) => (value === null ? null : decimalNumber(value));
/** Litros de YogurtBase por cada 100 litros de leche, con un decimal. */
export const rendimientoPorcentaje = (yogurt: number, leche: number | null) => (leche ? Math.round((yogurt / leche) * 1000) / 10 : null);

export type EstadoTemporalLote = 'PROCESADO' | 'PROCESAMIENTO_NORMAL' | 'PROCESAMIENTO_OBLIGATORIO' | 'LIMITE_EXCEDIDO_REQUIERE_REVISION';

export function clasificarEstadoTemporalLote(ageDays: number, litrosRestantes: number): EstadoTemporalLote {
  if (litrosRestantes <= 0) return 'PROCESADO';
  if (ageDays >= 3) return 'LIMITE_EXCEDIDO_REQUIERE_REVISION';
  if (ageDays === 2) return 'PROCESAMIENTO_OBLIGATORIO';
  return 'PROCESAMIENTO_NORMAL';
}

@Injectable()
export class YogurtBaseService {
  private readonly timezone: string;
  constructor(private readonly prisma: PrismaService, config: ConfigService, private readonly queProducir: QueProducirService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  private businessDate(fecha?: string) {
    try { return resolveBusinessDate(fecha, this.timezone, new Date(), 'today'); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Fecha inválida'); }
  }

  async list(fecha?: string) {
    const window = this.businessDate(fecha);
    const lots = await this.prisma.loteYogurtBase.findMany({
      where: { fechaElaboracion: { lt: window.end } }, include: loteInclude,
      orderBy: [{ fechaElaboracion: 'asc' }, { id: 'asc' }],
    });
    const lotes = lots.map((lot) => {
      const consumidos = lot.acondicionamientos.reduce((sum, row) => sum + decimalNumber(row.litrosConsumidos), 0);
      const preparados = lot.acondicionamientos.reduce((sum, row) => sum + decimalNumber(row.litrosObtenidos), 0);
      const litrosReales = decimalNumber(lot.litrosReales);
      const remaining = Math.max(0, Number((litrosReales - consumidos).toFixed(3)));
      const ageDays = businessCalendarDaysBetween(lot.fechaElaboracion.toISOString().slice(0, 10), window.fecha);
      const estadoTemporal = clasificarEstadoTemporalLote(ageDays, remaining);
      return {
        id: lot.id, fechaElaboracion: lot.fechaElaboracion.toISOString().slice(0, 10),
        cubetas: { '10L': lot.cubetas10L, '6L': lot.cubetas6L, '4L': lot.cubetas4L },
        litrosEquivalentes: lot.cubetas10L * 10 + lot.cubetas6L * 6 + lot.cubetas4L * 4,
        litrosReales, lecheMateriaPrima: lot.lecheMateriaPrima?.nombre ?? null, litrosLeche: decimalONulo(lot.litrosLeche), natasKg: decimalONulo(lot.natasKg),
        rendimientoPorcentaje: rendimientoPorcentaje(litrosReales, decimalONulo(lot.litrosLeche)), litrosConsumidos: Number(consumidos.toFixed(3)), litrosRestantes: remaining,
        litrosObtenidos: Number(preparados.toFixed(3)), edadCalendarioDias: ageDays, estadoTemporal,
        alertaPrioritaria: remaining > 0 && ageDays === 2,
        requiereRevisionPorLimite: remaining > 0 && ageDays >= 3,
        acondicionamientos: lot.acondicionamientos.map((row) => ({ id: row.id, saborId: row.saborId, sabor: row.sabor.nombre, litrosConsumidos: decimalNumber(row.litrosConsumidos), litrosObtenidos: decimalNumber(row.litrosObtenidos), diferenciaRendimiento: Number((decimalNumber(row.litrosObtenidos) - decimalNumber(row.litrosConsumidos)).toFixed(3)), createdAt: row.createdAt })),
      };
    });
    const [sabores, referencia, opcionesLeche] = await Promise.all([
      this.prisma.sabor.findMany({ where: { activo: true }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } }).then((items) => items.filter((item) => item.nombre.trim().toLocaleLowerCase('es') !== 'natural')),
      // Referencia: el total por sabor de «Qué producir» de ese día (tiendas + sucursales); no descuenta nada.
      this.queProducir.calcular(window.fecha, TODAS_LAS_SECCIONES),
      // La leche del lote se elige entre las materias primas activas que se llevan en litros.
      this.prisma.materiaPrima.findMany({ where: { activo: true, unidad: UnidadCompra.LITRO }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } }),
    ]);
    const referenciaQueProducir = { totalLitros: referencia.totalLitros, totalPorSabor: referencia.totalPorSabor.map(({ saborId, sabor, totalLitros }) => ({ saborId, sabor, totalLitros })) };
    return { fecha: window.fecha, timezone: window.timezone, reglasPendientes: ['El rendimiento esperado y la precisión del instrumento de medición requieren confirmación; se conservan litros con precisión de 0.001 L y no se aplica merma automática.'], lotes, resumen: { litrosBaseDisponibles: Number(lotes.reduce((sum, lot) => sum + lot.litrosRestantes, 0).toFixed(3)), litrosBaseProcesados: Number(lotes.reduce((sum, lot) => sum + lot.litrosConsumidos, 0).toFixed(3)), litrosAcondicionadosObtenidos: Number(lotes.reduce((sum, lot) => sum + lot.litrosObtenidos, 0).toFixed(3)) }, saboresDestino: sabores, opcionesLeche, referenciaQueProducir };
  }

  async createLot(data: CrearLoteDto, actor?: AuthenticatedUser) {
    const date = this.parseDate(data.fechaElaboracion);
    if (data.cubetas10L + data.cubetas6L + data.cubetas4L < 1) throw new BadRequestException('Registra al menos una cubeta de 10, 6 o 4 litros');
    return this.prisma.$transaction(async (tx) => {
      await lockMateriasPrimas(tx);
      const leche = await tx.materiaPrima.findUnique({ where: { id: data.lecheMateriaPrimaId }, select: { activo: true, unidad: true } });
      if (!leche?.activo || leche.unidad !== UnidadCompra.LITRO) throw new BadRequestException('Elige la leche usada: una materia prima activa que se lleve en litros');
      const lot = await tx.loteYogurtBase.create({ data: {
        fechaElaboracion: date, cubetas10L: data.cubetas10L, cubetas6L: data.cubetas6L, cubetas4L: data.cubetas4L, litrosReales: new Prisma.Decimal(data.litrosReales),
        lecheMateriaPrimaId: data.lecheMateriaPrimaId, litrosLeche: new Prisma.Decimal(data.litrosLeche), natasKg: new Prisma.Decimal(data.natasKg),
      } });
      // La leche sale del inventario de materias primas; el saldo puede quedar negativo (no bloquea la producción).
      await tx.movimientoMateriaPrima.create({ data: {
        materiaPrimaId: data.lecheMateriaPrimaId, tipo: TipoMovimientoMateriaPrima.LOTE_YOGURT_BASE, cantidad: new Prisma.Decimal(data.litrosLeche).neg(),
        loteId: lot.id, nota: `Lote de YogurtBase del ${data.fechaElaboracion}`, actorUsuarioId: actor?.id ?? null,
      } });
      await recordMutationSucceededInTransaction(tx);
      return lot;
    });
  }

  async condition(data: AcondicionarDto, actor?: AuthenticatedUser) {
    const prior = await this.prisma.acondicionamientoYogurtBase.findUnique({ where: { claveSolicitud: data.claveSolicitud } });
    if (prior) return this.idempotentResponse(prior, data);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "LoteYogurtBase" WHERE "id" = ${data.loteId} FOR UPDATE`);
        if (!locked.length) throw new NotFoundException('Lote de YogurtBase no encontrado');
        const [lot, sabor, existing] = await Promise.all([
          tx.loteYogurtBase.findUniqueOrThrow({ where: { id: data.loteId } }),
          tx.sabor.findUnique({ where: { id: data.saborId } }),
          tx.acondicionamientoYogurtBase.findUnique({ where: { claveSolicitud: data.claveSolicitud } }),
        ]);
        if (existing) return this.idempotentResponse(existing, data);
        if (!sabor || !sabor.activo || sabor.nombre.trim().toLocaleLowerCase('es') === 'natural') throw new BadRequestException('Selecciona un sabor destino activo distinto de Natural');
        const totals = await tx.acondicionamientoYogurtBase.aggregate({ where: { loteId: lot.id }, _sum: { litrosConsumidos: true } });
        const available = Number(lot.litrosReales.minus(totals._sum.litrosConsumidos ?? new Prisma.Decimal(0)).toFixed(3));
        if (data.litrosConsumidos > available) throw new ConflictException(`Volumen excede la base disponible (${available} L)`);
        const movement = await tx.acondicionamientoYogurtBase.create({ data: { loteId: lot.id, saborId: sabor.id, claveSolicitud: data.claveSolicitud, litrosConsumidos: new Prisma.Decimal(data.litrosConsumidos), litrosObtenidos: new Prisma.Decimal(data.litrosObtenidos) } });
        // Lo obtenido del saborizado entra al inventario de producto terminado de producción.
        await lockInventarioProduccion(tx);
        if (!movement.litrosObtenidos.isZero()) await tx.movimientoInventarioProduccion.create({ data: {
          saborId: sabor.id, tipo: TipoMovimientoProduccion.SABORIZADO, litros: movement.litrosObtenidos,
          acondicionamientoId: movement.id, actorUsuarioId: actor?.id ?? null,
        } });
        // Receta fija: descuenta de materias primas lo que lleva cada litro saborizado obtenido.
        const receta = await tx.recetaSaborizado.findMany({ where: { saborId: sabor.id }, select: { materiaPrimaId: true, cantidadPorLitro: true } });
        const consumos = receta.map((r) => ({ materiaPrimaId: r.materiaPrimaId, cantidad: consumoReceta(r.cantidadPorLitro, movement.litrosObtenidos) })).filter((r) => r.cantidad.gt(0));
        if (consumos.length) {
          await lockMateriasPrimas(tx);
          await tx.movimientoMateriaPrima.createMany({ data: consumos.map((r) => ({
            materiaPrimaId: r.materiaPrimaId, tipo: TipoMovimientoMateriaPrima.SABORIZADO, cantidad: r.cantidad.neg(), acondicionamientoId: movement.id,
            nota: `Saborizado de ${sabor.nombre}`, actorUsuarioId: actor?.id ?? null,
          })) });
        }
        const result = this.movementResponse(movement);
        await recordMutationSucceededInTransaction(tx);
        return result;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const prior = await this.prisma.acondicionamientoYogurtBase.findUnique({ where: { claveSolicitud: data.claveSolicitud } });
        if (prior) return this.idempotentResponse(prior, data);
        throw new ConflictException('El movimiento ya fue procesado; recarga los lotes');
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('El lote cambió durante la operación; recarga e intenta de nuevo');
      throw error;
    }
  }

  /** Leche usada, YogurtBase y natas obtenidos por día de elaboración (solo lotes con leche registrada). */
  async rendimiento(desde: string, hasta: string) {
    const dias = diasEntre(desde, hasta);
    if (Number.isNaN(dias) || dias < 1) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final');
    if (dias > DIAS_MAXIMOS_REPORTE) throw new BadRequestException('El rendimiento abarca máximo un año (366 días)');
    const lotes = await this.prisma.loteYogurtBase.findMany({
      where: { fechaElaboracion: { gte: this.parseDate(desde), lte: this.parseDate(hasta) }, litrosLeche: { not: null } },
      select: { fechaElaboracion: true, litrosReales: true, litrosLeche: true, natasKg: true }, orderBy: { fechaElaboracion: 'asc' },
    });
    const porDia = new Map<string, { fecha: string; lotes: number; litrosLeche: Prisma.Decimal; litrosYogurtBase: Prisma.Decimal; natasKg: Prisma.Decimal }>();
    const cero = new Prisma.Decimal(0);
    for (const l of lotes) {
      const fecha = l.fechaElaboracion.toISOString().slice(0, 10);
      const fila = porDia.get(fecha) ?? { fecha, lotes: 0, litrosLeche: cero, litrosYogurtBase: cero, natasKg: cero };
      fila.lotes += 1; fila.litrosLeche = fila.litrosLeche.add(l.litrosLeche!); fila.litrosYogurtBase = fila.litrosYogurtBase.add(l.litrosReales); fila.natasKg = fila.natasKg.add(l.natasKg ?? cero);
      porDia.set(fecha, fila);
    }
    const fila = (f: { lotes: number; litrosLeche: Prisma.Decimal; litrosYogurtBase: Prisma.Decimal; natasKg: Prisma.Decimal }) => ({
      lotes: f.lotes, litrosLeche: decimalNumber(f.litrosLeche), litrosYogurtBase: decimalNumber(f.litrosYogurtBase), natasKg: decimalNumber(f.natasKg),
      rendimientoPorcentaje: rendimientoPorcentaje(decimalNumber(f.litrosYogurtBase), decimalNumber(f.litrosLeche)),
    });
    const filas = [...porDia.values()];
    const total = filas.reduce((acc, d) => ({ lotes: acc.lotes + d.lotes, litrosLeche: acc.litrosLeche.add(d.litrosLeche), litrosYogurtBase: acc.litrosYogurtBase.add(d.litrosYogurtBase), natasKg: acc.natasKg.add(d.natasKg) }), { lotes: 0, litrosLeche: cero, litrosYogurtBase: cero, natasKg: cero });
    return { desde, hasta, dias: filas.map((d) => ({ fecha: d.fecha, ...fila(d) })), total: fila(total) };
  }

  private movementResponse(row: { id: number; loteId: number; saborId: number; litrosConsumidos: Prisma.Decimal; litrosObtenidos: Prisma.Decimal; createdAt: Date }) {
    return { id: row.id, loteId: row.loteId, saborId: row.saborId, litrosConsumidos: decimalNumber(row.litrosConsumidos), litrosObtenidos: decimalNumber(row.litrosObtenidos), diferenciaRendimiento: Number((decimalNumber(row.litrosObtenidos) - decimalNumber(row.litrosConsumidos)).toFixed(3)), createdAt: row.createdAt };
  }

  private idempotentResponse(row: { id: number; loteId: number; saborId: number; litrosConsumidos: Prisma.Decimal; litrosObtenidos: Prisma.Decimal; createdAt: Date }, data: AcondicionarDto) {
    if (row.loteId !== data.loteId || row.saborId !== data.saborId || !row.litrosConsumidos.equals(new Prisma.Decimal(data.litrosConsumidos)) || !row.litrosObtenidos.equals(new Prisma.Decimal(data.litrosObtenidos))) {
      throw new ConflictException('La clave de solicitud ya se usó con otros datos');
    }
    return this.movementResponse(row);
  }

  private parseDate(value: string) {
    try { this.businessDate(value); return new Date(`${value}T00:00:00.000Z`); }
    catch (error) { throw error instanceof BadRequestException ? error : new BadRequestException('Fecha inválida'); }
  }
}
