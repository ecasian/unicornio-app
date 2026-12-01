import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPedidoAnticipado, EstadoPedidoProduccion, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { litrosDeRenglones } from '../inventario-sucursales/inventario-vivo.ledger.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';

export const PERIODOS_TABLERO = ['HOY', 'SIETE_DIAS', 'MES', 'ANIO'] as const;
export type PeriodoTablero = (typeof PERIODOS_TABLERO)[number];

type Lider = { id: number; nombre: string; valor: string };
const CERO = new Prisma.Decimal(0);
const POR_ENTREGAR = [EstadoPedidoAnticipado.CONFIRMADO, EstadoPedidoAnticipado.EN_CAMINO, EstadoPedidoAnticipado.EN_SUCURSAL];

function sumarDias(fecha: string, dias: number) {
  const [y, m, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}

/** Primer día local del periodo; todos terminan hoy (incluido). */
export function inicioDelPeriodo(periodo: PeriodoTablero, hoy: string) {
  if (periodo === 'SIETE_DIAS') return sumarDias(hoy, -6);
  if (periodo === 'MES') return `${hoy.slice(0, 8)}01`;
  if (periodo === 'ANIO') return `${hoy.slice(0, 5)}01-01`;
  return hoy;
}

/**
 * Ordena candidatos por valor (empate: nombre) y devuelve el mayor y el menor.
 * El menor solo existe con dos o más candidatos, para no repetir al mismo.
 */
export function extremos(candidatos: { id: number; nombre: string; valor: Prisma.Decimal }[], decimales: number) {
  const orden = [...candidatos].sort((a, b) => b.valor.comparedTo(a.valor) || a.nombre.localeCompare(b.nombre, 'es'));
  const formato = (c: (typeof orden)[number] | undefined): Lider | null => (c ? { id: c.id, nombre: c.nombre, valor: c.valor.toFixed(decimales) } : null);
  const mayor = orden[0];
  const menor = orden.length > 1 ? [...orden].sort((a, b) => a.valor.comparedTo(b.valor) || a.nombre.localeCompare(b.nombre, 'es'))[0] : undefined;
  return { mayor: formato(mayor), menor: formato(menor) };
}

/**
 * Tablero del inicio (solo ADMIN_GENERAL). Solo lee: ventas del POS sin cancelar por hora de la
 * tablet, reposición de tiendas por los pedidos vigentes de visitas del periodo y pedidos
 * anticipados por entregar. Los días son de BUSINESS_TIMEZONE.
 */
@Injectable()
export class TableroService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async indicadores(periodo: PeriodoTablero, now = new Date()) {
    const hoy = resolveBusinessDate(undefined, this.timezone, now, 'today');
    const desde = inicioDelPeriodo(periodo, hoy.fecha);
    const ventana = { gte: resolveBusinessDate(desde, this.timezone, now).start, lt: hoy.end };
    const ventasValidas: Prisma.VentaPosWhereInput = { vendidaAt: ventana, cancelacion: { is: null } };

    const [porSucursal, porCajera, renglones, sucursales, reposicion, visitadas, porEntregar, paraHoy] = await Promise.all([
      this.prisma.ventaPos.groupBy({ by: ['sucursalId'], where: ventasValidas, _sum: { total: true }, _count: { _all: true } }),
      this.prisma.ventaPos.groupBy({ by: ['usuarioId'], where: ventasValidas, _sum: { total: true } }),
      this.prisma.detalleVentaPos.groupBy({ by: ['productoId', 'saborId', 'saborId2'], where: { venta: ventasValidas }, _sum: { cantidad: true } }),
      // Candidatas a «menos venta»: sucursales activas con una caja vigente (emparejada y no revocada), aunque
      // vendan cero. Una sucursal que vendió en el periodo compite aunque después le revoquen la terminal.
      this.prisma.sucursal.findMany({ where: { activo: true, terminalesPos: { some: { revocadaAt: null, tokenHash: { not: null } } } }, select: { id: true, nombre: true } }),
      this.prisma.detallePedido.findMany({
        where: { pedidoProduccion: { estado: EstadoPedidoProduccion.VIGENTE, registroExistencias: { visitaCliente: { llegadaAt: ventana } } } },
        select: { cantidadSolicitada: true, presentacion: { select: { litrosEquivalentes: true } }, pedidoProduccion: { select: { clienteId: true } } },
      }),
      // Candidatas a «menos reposición»: tiendas activas visitadas en el periodo, aunque no necesitaran nada.
      this.prisma.visitaCliente.findMany({ where: { llegadaAt: ventana, cliente: { activo: true } }, distinct: ['clienteId'], select: { cliente: { select: { id: true, nombre: true } } } }),
      this.prisma.pedidoAnticipado.count({ where: { estado: { in: POR_ENTREGAR } } }),
      this.prisma.pedidoAnticipado.count({ where: { estado: { in: POR_ENTREGAR }, fechaEntrega: new Date(`${hoy.fecha}T00:00:00.000Z`) } }),
    ]);

    const totalPorSucursal = new Map(porSucursal.map((fila) => [fila.sucursalId, fila._sum.total ?? CERO]));
    const ventaTotal = porSucursal.reduce((suma, fila) => suma.plus(fila._sum.total ?? CERO), CERO);
    const ventas = porSucursal.reduce((suma, fila) => suma + fila._count._all, 0);
    const nombresSucursal = new Map(sucursales.map((s) => [s.id, s.nombre]));
    const faltantes = porSucursal.map((f) => f.sucursalId).filter((id) => !nombresSucursal.has(id));
    for (const s of faltantes.length ? await this.prisma.sucursal.findMany({ where: { id: { in: faltantes } }, select: { id: true, nombre: true } }) : []) nombresSucursal.set(s.id, s.nombre);
    const sucursal = extremos([...nombresSucursal].map(([id, nombre]) => ({ id, nombre, valor: totalPorSucursal.get(id) ?? CERO })), 2);

    const cajeras = porCajera.length ? await this.prisma.usuarioInterno.findMany({ where: { id: { in: porCajera.map((f) => f.usuarioId) } }, select: { id: true, nombre: true } }) : [];
    const nombreCajera = new Map(cajeras.map((u) => [u.id, u.nombre]));
    const cajera = extremos(porCajera.map((f) => ({ id: f.usuarioId, nombre: nombreCajera.get(f.usuarioId) ?? `Usuario ${f.usuarioId}`, valor: f._sum.total ?? CERO })), 2).mayor;

    const sabor = await this.saborMasVendido(renglones.map((r) => ({ productoId: r.productoId, saborId: r.saborId, saborId2: r.saborId2, cantidad: r._sum.cantidad ?? 0 })));

    const litrosPorTienda = new Map<number, Prisma.Decimal>();
    for (const d of reposicion) {
      const id = d.pedidoProduccion.clienteId;
      litrosPorTienda.set(id, (litrosPorTienda.get(id) ?? CERO).plus(new Prisma.Decimal(d.presentacion.litrosEquivalentes).times(d.cantidadSolicitada)));
    }
    const tienda = extremos(visitadas.map(({ cliente }) => ({ id: cliente.id, nombre: cliente.nombre, valor: litrosPorTienda.get(cliente.id) ?? CERO })), 1);

    return {
      periodo, desde, hasta: hoy.fecha, timezone: hoy.timezone,
      ventaTotal: ventaTotal.toFixed(2), ventas,
      sucursalMasVenta: sucursal.mayor, sucursalMenosVenta: sucursal.menor,
      cajeraMasVenta: cajera,
      saborMasVendido: sabor,
      tiendaMasReposicion: tienda.mayor, tiendaMenosReposicion: tienda.menor,
      pedidosPorEntregar: { total: porEntregar, paraHoy },
    };
  }

  /** Litros por sabor con los litros por unidad del producto; mitad y mitad reparte la mitad a cada sabor. */
  private async saborMasVendido(renglones: { productoId: number; saborId: number | null; saborId2: number | null; cantidad: number }[]) {
    if (!renglones.length) return null;
    const productos = await this.prisma.productoPos.findMany({ where: { id: { in: [...new Set(renglones.map((r) => r.productoId))] } }, select: { id: true, litrosYogurt: true } });
    const litros = litrosDeRenglones(renglones, new Map(productos.map((p) => [p.id, p.litrosYogurt])));
    if (!litros.size) return null;
    const sabores = await this.prisma.sabor.findMany({ where: { id: { in: [...litros.keys()] } }, select: { id: true, nombre: true } });
    return extremos(sabores.map((s) => ({ id: s.id, nombre: s.nombre, valor: litros.get(s.id) ?? CERO })), 1).mayor;
  }
}
