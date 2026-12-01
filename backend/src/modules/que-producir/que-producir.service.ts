import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPedidoAnticipado, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { AbastecimientoSucursalesService } from '../abastecimiento-sucursales/abastecimiento-sucursales.service.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { ProduccionService } from '../produccion/produccion.service.js';

const CERO = new Prisma.Decimal(0);
const litros = (valor: Prisma.Decimal) => valor.toDecimalPlaces(3).toString();

export function sumarDias(fecha: string, dias: number) {
  const [y, m, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}

/** Secciones que la cuenta puede ver; YogurtBase usa siempre todas para su referencia. */
export type SeccionesQueProducir = { tiendas: boolean; sucursales: boolean; anticipados: boolean };
export const TODAS_LAS_SECCIONES: SeccionesQueProducir = { tiendas: true, sucursales: true, anticipados: true };

export function seccionesDe(permissions: string[]): SeccionesQueProducir {
  return {
    tiendas: permissions.includes('produccion:read'),
    sucursales: permissions.includes('abastecimiento:read'),
    anticipados: permissions.includes('pedidos-anticipados:read'),
  };
}

type FilaSabor = { saborId: number; sabor: string; tiendasLitro: number; tiendasMedioLitro: number; tiendasLitros: Prisma.Decimal; sucursalesLitros: Prisma.Decimal };

/**
 * Qué producir el día P (solo lectura, reutiliza las consultas de cada módulo):
 * pedidos vigentes de tiendas visitadas el día P − 1, abastecimiento aprobado de sucursales con
 * fecha P y pedidos anticipados que se entregan el día P + 1. El total por sabor suma tiendas
 * (litros equivalentes, conservando envases de 1 L y ½ L) y sucursales; los pedidos anticipados
 * van aparte porque se piden por producto (kilos de griego o natas, litros especiales).
 */
@Injectable()
export class QueProducirService {
  private readonly timezone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly produccion: ProduccionService,
    private readonly abastecimiento: AbastecimientoSucursalesService,
    config: ConfigService,
  ) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async calcular(fecha: string | undefined, secciones: SeccionesQueProducir, now = new Date()) {
    let dia;
    try {
      dia = resolveBusinessDate(fecha, this.timezone, now, 'today');
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Fecha inválida');
    }
    const fechaVisitasTiendas = sumarDias(dia.fecha, -1);
    const fechaEntregaAnticipados = sumarDias(dia.fecha, 1);
    // En serie: cada consulta de módulo abre su propia transacción interactiva y, en paralelo, dos de ellas
    // más las de quien llama (YogurtBase) pueden agotar el pool de conexiones.
    const tiendas = secciones.tiendas ? await this.produccion.get(fechaVisitasTiendas) : null;
    const sucursales = secciones.sucursales ? await this.abastecimiento.get(dia.fecha) : null;
    const [anticipados, presentaciones] = await Promise.all([
      secciones.anticipados ? this.prisma.pedidoAnticipado.findMany({
        where: { fechaEntrega: new Date(`${fechaEntregaAnticipados}T00:00:00.000Z`), estado: { in: [EstadoPedidoAnticipado.CONFIRMADO, EstadoPedidoAnticipado.PENDIENTE] } },
        select: { estado: true, detalles: { select: { nombreProducto: true, nombreSabor: true, cantidad: true } } },
      }) : null,
      this.prisma.presentacion.findMany({ select: { id: true, litrosEquivalentes: true } }),
    ]);

    const porSabor = new Map<number, FilaSabor>();
    const fila = (saborId: number, sabor: string) => {
      let actual = porSabor.get(saborId);
      if (!actual) {
        actual = { saborId, sabor, tiendasLitro: 0, tiendasMedioLitro: 0, tiendasLitros: CERO, sucursalesLitros: CERO };
        porSabor.set(saborId, actual);
      }
      return actual;
    };
    const litrosPorPresentacion = new Map(presentaciones.map((p) => [p.id, p.litrosEquivalentes]));
    let litrosTiendas = CERO;
    for (const linea of tiendas?.consolidado ?? []) {
      const equivalentes = litrosPorPresentacion.get(linea.presentacionId) ?? 0;
      const actual = fila(linea.saborId, linea.sabor);
      if (equivalentes === 1) actual.tiendasLitro += linea.cantidad;
      else if (equivalentes === 0.5) actual.tiendasMedioLitro += linea.cantidad;
      const suma = new Prisma.Decimal(equivalentes).times(linea.cantidad);
      actual.tiendasLitros = actual.tiendasLitros.plus(suma);
      litrosTiendas = litrosTiendas.plus(suma);
    }
    let litrosSucursales = CERO;
    for (const linea of sucursales?.consolidadoPorSabor ?? []) {
      const actual = fila(linea.saborId, linea.sabor);
      actual.sucursalesLitros = actual.sucursalesLitros.plus(linea.litrosDecididos);
      litrosSucursales = litrosSucursales.plus(linea.litrosDecididos);
    }
    const totalPorSabor = [...porSabor.values()]
      .sort((a, b) => a.sabor.localeCompare(b.sabor, 'es') || a.saborId - b.saborId)
      .map((f) => ({
        saborId: f.saborId, sabor: f.sabor, tiendasLitro: f.tiendasLitro, tiendasMedioLitro: f.tiendasMedioLitro,
        tiendasLitros: litros(f.tiendasLitros), sucursalesLitros: litros(f.sucursalesLitros), totalLitros: litros(f.tiendasLitros.plus(f.sucursalesLitros)),
      }));

    let resumenAnticipados = null;
    if (anticipados) {
      const productos = new Map<string, { producto: string; sabor: string | null; cantidad: number }>();
      const confirmados = anticipados.filter((p) => p.estado === EstadoPedidoAnticipado.CONFIRMADO);
      for (const detalle of confirmados.flatMap((p) => p.detalles)) {
        const clave = `${detalle.nombreProducto}\u0000${detalle.nombreSabor ?? ''}`;
        const actual = productos.get(clave);
        if (actual) actual.cantidad += detalle.cantidad;
        else productos.set(clave, { producto: detalle.nombreProducto, sabor: detalle.nombreSabor, cantidad: detalle.cantidad });
      }
      resumenAnticipados = {
        pedidos: confirmados.length,
        porConfirmar: anticipados.length - confirmados.length,
        productos: [...productos.values()].sort((a, b) => a.producto.localeCompare(b.producto, 'es') || (a.sabor ?? '').localeCompare(b.sabor ?? '', 'es')),
      };
    }

    return {
      fecha: dia.fecha, timezone: dia.timezone, fechaVisitasTiendas, fechaEntregaAnticipados,
      totalPorSabor, totalLitros: litros(litrosTiendas.plus(litrosSucursales)),
      tiendas: tiendas ? { tiendas: tiendas.tiendas.length, litros: litros(litrosTiendas) } : null,
      sucursales: sucursales ? { litros: litros(litrosSucursales), ...sucursales.conteos } : null,
      anticipados: resumenAnticipados,
      omitidos: (Object.keys(secciones) as (keyof SeccionesQueProducir)[]).filter((clave) => !secciones[clave]),
    };
  }
}
