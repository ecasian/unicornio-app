import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { AdminVisitasQueryDto } from './dto/admin-visitas-query.dto.js';

const visitaSelect = {
  id: true,
  llegadaAt: true,
  cliente: { select: { id: true, nombre: true } },
  repartidor: { select: { id: true, nombre: true } },
} satisfies Prisma.VisitaClienteSelect;

@Injectable()
export class AdminVisitasService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: this.timezone });
    } catch {
      throw new Error(`BUSINESS_TIMEZONE no es una zona horaria válida: ${this.timezone}`);
    }
  }

  async get(query: AdminVisitasQueryDto) {
    let window;
    try {
      window = resolveBusinessDate(query.fecha, this.timezone, new Date(), 'today');
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Fecha o zona horaria inválida');
    }

    const visitas = await this.prisma.visitaCliente.findMany({
      where: {
        llegadaAt: { gte: window.start, lt: window.end },
        ...(query.clienteId === undefined ? {} : { clienteId: query.clienteId }),
        ...(query.repartidorId === undefined ? {} : { repartidorId: query.repartidorId }),
      },
      select: visitaSelect,
      orderBy: [{ llegadaAt: 'desc' }, { id: 'desc' }],
    });

    return {
      fecha: window.fecha,
      timezone: window.timezone,
      filtros: { clienteId: query.clienteId ?? null, repartidorId: query.repartidorId ?? null },
      visitas: await this.conEntregaYVenta(visitas),
    };
  }

  /**
   * A cada visita le agrega su entrega y merma vigentes (en envases y litros equivalentes) y la venta estimada de la
   * tienda desde su visita anterior: existencia anterior − merma anterior + entregado anterior − existencia actual,
   * por combinación. Sin levantamiento o entrega en alguna de las dos visitas, la venta queda en null.
   */
  private async conEntregaYVenta(visitas: Prisma.VisitaClienteGetPayload<{ select: typeof visitaSelect }>[]) {
    if (!visitas.length) return [];
    const clientes = [...new Set(visitas.map((v) => v.cliente.id))];
    const hasta = new Date(Math.max(...visitas.map((v) => v.llegadaAt.getTime())));
    // La visita anterior se busca hasta 60 días antes; más lejos no se estima la venta.
    const desde = new Date(Math.min(...visitas.map((v) => v.llegadaAt.getTime())) - 60 * 86_400_000);
    // Visitas recientes de esas tiendas hasta la más reciente consultada, para encontrar la anterior de cada una.
    const historia = await this.prisma.visitaCliente.findMany({
      where: { clienteId: { in: clientes }, llegadaAt: { gte: desde, lte: hasta } },
      orderBy: [{ llegadaAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, clienteId: true, llegadaAt: true,
        registrosExistencias: { where: { corregidoPor: null }, select: { detalles: { select: { saborId: true, presentacionId: true, cantidad: true } } } },
        entregas: { where: { corregidaPor: null }, select: { detalles: { select: { saborId: true, presentacionId: true, entregado: true, merma: true } } } },
      },
    });
    const litros = new Map((await this.prisma.presentacion.findMany({ select: { id: true, litrosEquivalentes: true } })).map((p) => [p.id, p.litrosEquivalentes]));
    const clave = (d: { saborId: number; presentacionId: number }) => `${d.saborId}:${d.presentacionId}`;
    const enLitros = (filas: Array<{ presentacionId: number; cantidad: number }>) => Math.round(filas.reduce((s, f) => s + f.cantidad * (litros.get(f.presentacionId) ?? 0), 0) * 1000) / 1000;
    const anteriorDe = new Map<number, (typeof historia)[number] | undefined>();
    const ultima = new Map<number, (typeof historia)[number]>();
    for (const v of historia) { anteriorDe.set(v.id, ultima.get(v.clienteId)); ultima.set(v.clienteId, v); }
    const porId = new Map(historia.map((v) => [v.id, v]));
    return visitas.map((visita) => {
      const v = porId.get(visita.id);
      const levantamiento = v?.registrosExistencias[0];
      const entrega = v?.entregas[0];
      const prev = anteriorDe.get(visita.id);
      const prevLev = prev?.registrosExistencias[0];
      const prevEnt = prev?.entregas[0];
      let venta: { litros: number; desde: Date } | null = null;
      if (levantamiento && prevLev && prevEnt && prev) {
        const actual = new Map(levantamiento.detalles.map((d) => [clave(d), d.cantidad]));
        const entregado = new Map(prevEnt.detalles.map((d) => [clave(d), d]));
        const filas = prevLev.detalles.filter((d) => actual.has(clave(d))).map((d) => {
          const e = entregado.get(clave(d));
          return { presentacionId: d.presentacionId, cantidad: d.cantidad - (e?.merma ?? 0) + (e?.entregado ?? 0) - actual.get(clave(d))! };
        });
        venta = { litros: enLitros(filas), desde: prev.llegadaAt };
      }
      return {
        ...visita,
        levantamiento: Boolean(levantamiento),
        agotados: levantamiento ? levantamiento.detalles.filter((d) => d.cantidad === 0).length : null,
        entrega: entrega ? {
          entregadoLitros: enLitros(entrega.detalles.map((d) => ({ presentacionId: d.presentacionId, cantidad: d.entregado }))),
          mermaLitros: enLitros(entrega.detalles.map((d) => ({ presentacionId: d.presentacionId, cantidad: d.merma }))),
        } : null,
        ventaDesdeVisitaAnterior: venta,
      };
    });
  }
}
