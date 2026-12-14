import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TipoMovimientoInsumoSucursal, TipoMovimientoSucursal } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { inicioInventario } from './inventario-vivo.ledger.js';
import { formatoFolio } from '../pos/folio.js';
import { sucursalesEnMinimo } from './minimos.js';

const CERO = new Prisma.Decimal(0);
const litros = (valor: Prisma.Decimal | null | undefined) => (valor ?? CERO).toFixed(3);
const MOVIMIENTOS_RECIENTES = 100;

/** Consulta de solo lectura del inventario de yogurt en tiempo real de cada sucursal (fase 5 del POS). */
@Injectable()
export class InventarioVivoService {
  constructor(private readonly prisma: PrismaService) {}

  /** Resumen de todas las sucursales activas: saldo por sabor y sabores en negativo. */
  async resumen() {
    const sucursales = await this.prisma.sucursal.findMany({ where: { activo: true }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } });
    const [saldos, inicios, sabores, minimos] = await Promise.all([
      this.prisma.movimientoInventarioSucursal.groupBy({ by: ['sucursalId', 'saborId'], _sum: { litros: true } }),
      this.prisma.movimientoInventarioSucursal.findMany({ where: { tipo: TipoMovimientoSucursal.CONTEO_INICIAL }, distinct: ['sucursalId'], select: { sucursalId: true, ocurridoAt: true } }),
      this.prisma.sabor.findMany({ select: { id: true, nombre: true } }),
      sucursalesEnMinimo(this.prisma),
    ]);
    const enMinimo = new Map(minimos.map((m) => [m.sucursalId, m]));
    const nombreSabor = new Map(sabores.map((s) => [s.id, s.nombre]));
    const inicio = new Map(inicios.map((i) => [i.sucursalId, i.ocurridoAt]));
    return {
      sucursales: sucursales.map((sucursal) => {
        const propios = saldos.filter((fila) => fila.sucursalId === sucursal.id)
          .map((fila) => ({ saborId: fila.saborId, sabor: nombreSabor.get(fila.saborId) ?? '', saldo: fila._sum.litros ?? CERO }))
          .sort((a, b) => a.sabor.localeCompare(b.sabor, 'es'));
        return {
          id: sucursal.id, nombre: sucursal.nombre, iniciado: inicio.has(sucursal.id), inicioAt: inicio.get(sucursal.id) ?? null,
          totalLitros: litros(propios.reduce((suma, fila) => suma.plus(fila.saldo), CERO)),
          negativos: propios.filter((fila) => fila.saldo.isNegative()).length,
          // Fase C: sabores e insumos en su mínimo o debajo.
          enMinimo: (enMinimo.get(sucursal.id)?.sabores.length ?? 0) + (enMinimo.get(sucursal.id)?.insumos.length ?? 0),
          sabores: propios.map((fila) => ({ saborId: fila.saborId, sabor: fila.sabor, saldo: litros(fila.saldo), negativo: fila.saldo.isNegative() })),
        };
      }),
    };
  }

  /**
   * Detalle de una sucursal: por sabor, lo contado en su último cierre, lo que entró, salió o regresó después
   * y el saldo; además los movimientos más recientes con su origen.
   */
  async detalle(sucursalId: number) {
    const sucursal = await this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { id: true, nombre: true, activo: true } });
    if (!sucursal) throw new NotFoundException('Sucursal no encontrada');
    const inicio = await inicioInventario(this.prisma, sucursalId);
    const insumos = await this.insumos(sucursalId);
    if (!inicio) return { sucursal, iniciado: false, inicioAt: null, sabores: [], movimientos: [], insumos };

    const movimientos = await this.prisma.movimientoInventarioSucursal.findMany({
      where: { sucursalId }, orderBy: [{ ocurridoAt: 'asc' }, { id: 'asc' }],
      select: { id: true, saborId: true, tipo: true, litros: true, ocurridoAt: true, reporteId: true, ventaId: true },
    });
    type Fila = { saborId: number; saldo: Prisma.Decimal; contado: Prisma.Decimal | null; conteoAt: Date | null; recibido: Prisma.Decimal; vendido: Prisma.Decimal; cancelado: Prisma.Decimal; ajusteUltimoConteo: Prisma.Decimal };
    const porSabor = new Map<number, Fila>();
    const fila = (saborId: number) => {
      let actual = porSabor.get(saborId);
      if (!actual) {
        actual = { saborId, saldo: CERO, contado: null, conteoAt: null, recibido: CERO, vendido: CERO, cancelado: CERO, ajusteUltimoConteo: CERO };
        porSabor.set(saborId, actual);
      }
      return actual;
    };
    for (const mov of movimientos) {
      const actual = fila(mov.saborId);
      actual.saldo = actual.saldo.plus(mov.litros);
      const esConteo = mov.tipo === TipoMovimientoSucursal.CONTEO_INICIAL || mov.tipo === TipoMovimientoSucursal.AJUSTE_CONTEO;
      if (esConteo && mov.ventaId === null) {
        // Un conteo nuevo (o la corrección de uno) reinicia lo acumulado desde el conteo.
        if (!actual.conteoAt || mov.ocurridoAt > actual.conteoAt) {
          actual.recibido = CERO; actual.vendido = CERO; actual.cancelado = CERO; actual.ajusteUltimoConteo = CERO;
          actual.conteoAt = mov.ocurridoAt;
        }
        if (mov.tipo === TipoMovimientoSucursal.AJUSTE_CONTEO) actual.ajusteUltimoConteo = actual.ajusteUltimoConteo.plus(mov.litros);
        actual.contado = actual.saldo;
      } else if (mov.tipo === TipoMovimientoSucursal.TRASPASO_RECIBIDO) actual.recibido = actual.recibido.plus(mov.litros);
      else if (mov.tipo === TipoMovimientoSucursal.VENTA) actual.vendido = actual.vendido.plus(mov.litros.negated());
      else if (mov.tipo === TipoMovimientoSucursal.CANCELACION_VENTA) actual.cancelado = actual.cancelado.plus(mov.litros);
      else if (mov.tipo === TipoMovimientoSucursal.AJUSTE_CONTEO && actual.conteoAt && mov.ocurridoAt.getTime() === actual.conteoAt.getTime()) {
        // Compensación de una venta que llegó después del último cierre.
        actual.ajusteUltimoConteo = actual.ajusteUltimoConteo.plus(mov.litros);
        actual.contado = (actual.contado ?? CERO).plus(mov.litros);
      }
    }
    // "contado" es el saldo justo después del conteo: lo contado físicamente.
    const sabores = await this.prisma.sabor.findMany({ where: { id: { in: [...porSabor.keys()] } }, select: { id: true, nombre: true } });
    const minimoSabor = new Map((await this.prisma.stockObjetivoSucursal.findMany({ where: { sucursalId, minimoLitros: { not: null } }, select: { saborId: true, minimoLitros: true } })).map((o) => [o.saborId, o.minimoLitros!]));
    const nombreSabor = new Map(sabores.map((s) => [s.id, s.nombre]));
    const recientes = await this.prisma.movimientoInventarioSucursal.findMany({
      where: { sucursalId }, orderBy: [{ ocurridoAt: 'desc' }, { id: 'desc' }], take: MOVIMIENTOS_RECIENTES,
      select: {
        id: true, tipo: true, litros: true, ocurridoAt: true, createdAt: true, traspasoId: true,
        sabor: { select: { id: true, nombre: true } },
        reporte: { select: { id: true, fecha: true, turno: true } },
        venta: { select: { id: true, terminalId: true, consecutivo: true, sinConexion: true } },
      },
    });
    return {
      sucursal, iniciado: true, inicioAt: inicio.at, insumos,
      sabores: [...porSabor.values()]
        .map((actual) => ({
          saborId: actual.saborId, sabor: nombreSabor.get(actual.saborId) ?? '', conteoAt: actual.conteoAt,
          contado: actual.contado === null ? null : litros(actual.contado), ajusteUltimoConteo: litros(actual.ajusteUltimoConteo),
          recibido: litros(actual.recibido), vendido: litros(actual.vendido), cancelado: litros(actual.cancelado),
          saldo: litros(actual.saldo), negativo: actual.saldo.isNegative(),
          minimoLitros: minimoSabor.has(actual.saborId) ? litros(minimoSabor.get(actual.saborId)) : null,
          enMinimo: minimoSabor.has(actual.saborId) && actual.saldo.lte(minimoSabor.get(actual.saborId)!),
        }))
        .sort((a, b) => a.sabor.localeCompare(b.sabor, 'es')),
      movimientos: recientes.map((mov) => ({
        id: mov.id, tipo: mov.tipo, litros: litros(mov.litros), ocurridoAt: mov.ocurridoAt, registradoAt: mov.createdAt, sabor: mov.sabor,
        reporte: mov.reporte ? { id: mov.reporte.id, fecha: mov.reporte.fecha.toISOString().slice(0, 10), turno: mov.reporte.turno } : null,
        traspasoId: mov.traspasoId,
        venta: mov.venta ? { id: mov.venta.id, folio: formatoFolio(mov.venta.terminalId, mov.venta.consecutivo), sinConexion: mov.venta.sinConexion } : null,
      })),
    };
  }

  /**
   * Insumos de la sucursal en piezas (fase B), con hielitos, cereales y extras (ordenados por clase): por insumo, lo contado en su último cierre, lo vendido y regresado
   * por cancelaciones después, el saldo y su mínimo y máximo. Incluye los que lleva la sucursal aunque no tengan
   * movimientos.
   */
  private async insumos(sucursalId: number) {
    const [movimientos, objetivos] = await Promise.all([
      this.prisma.movimientoInsumoSucursal.findMany({
        where: { sucursalId }, orderBy: [{ ocurridoAt: 'asc' }, { id: 'asc' }],
        select: { insumoId: true, tipo: true, piezas: true, ocurridoAt: true, ventaId: true },
      }),
      this.prisma.stockObjetivoInsumoSucursal.findMany({ where: { sucursalId }, select: { insumoId: true, minimo: true, maximo: true, insumo: { select: { activo: true } } } }),
    ]);
    const inicio = movimientos.find((m) => m.tipo === TipoMovimientoInsumoSucursal.CONTEO_INICIAL)?.ocurridoAt ?? null;
    type Fila = { saldo: number; contado: number | null; conteoAt: Date | null; recibido: number; vendido: number; cancelado: number; ajusteUltimoConteo: number };
    const porInsumo = new Map<number, Fila>();
    const fila = (id: number) => {
      let actual = porInsumo.get(id);
      if (!actual) { actual = { saldo: 0, contado: null, conteoAt: null, recibido: 0, vendido: 0, cancelado: 0, ajusteUltimoConteo: 0 }; porInsumo.set(id, actual); }
      return actual;
    };
    for (const o of objetivos) if (o.insumo.activo) fila(o.insumoId);
    for (const mov of movimientos) {
      const actual = fila(mov.insumoId);
      actual.saldo += mov.piezas;
      const esConteo = mov.tipo === TipoMovimientoInsumoSucursal.CONTEO_INICIAL || mov.tipo === TipoMovimientoInsumoSucursal.AJUSTE_CONTEO;
      if (esConteo && mov.ventaId === null) {
        if (!actual.conteoAt || mov.ocurridoAt > actual.conteoAt) { actual.recibido = 0; actual.vendido = 0; actual.cancelado = 0; actual.ajusteUltimoConteo = 0; actual.conteoAt = mov.ocurridoAt; }
        if (mov.tipo === TipoMovimientoInsumoSucursal.AJUSTE_CONTEO) actual.ajusteUltimoConteo += mov.piezas;
        actual.contado = actual.saldo;
      } else if (mov.tipo === TipoMovimientoInsumoSucursal.TRASPASO_RECIBIDO) actual.recibido += mov.piezas;
      else if (mov.tipo === TipoMovimientoInsumoSucursal.VENTA) actual.vendido -= mov.piezas;
      else if (mov.tipo === TipoMovimientoInsumoSucursal.CANCELACION_VENTA) actual.cancelado += mov.piezas;
      else if (mov.tipo === TipoMovimientoInsumoSucursal.AJUSTE_CONTEO && actual.conteoAt && mov.ocurridoAt.getTime() === actual.conteoAt.getTime()) {
        // Compensación de una venta sin internet que llegó después del último cierre.
        actual.ajusteUltimoConteo += mov.piezas;
        actual.contado = (actual.contado ?? 0) + mov.piezas;
      }
    }
    const datos = new Map((await this.prisma.insumo.findMany({ where: { id: { in: [...porInsumo.keys()] } }, select: { id: true, nombre: true, clase: true } })).map((i) => [i.id, i]));
    const orden = { INSUMO: 0, HIELITO: 1, CEREAL: 2, EXTRA: 3 } as const;
    const objetivo = new Map(objetivos.map((o) => [o.insumoId, o]));
    return {
      iniciado: inicio !== null, inicioAt: inicio,
      lista: [...porInsumo].map(([insumoId, a]) => {
        const o = objetivo.get(insumoId);
        return {
          insumoId, insumo: datos.get(insumoId)?.nombre ?? '', clase: datos.get(insumoId)?.clase ?? 'INSUMO', conteoAt: a.conteoAt, contado: a.contado, ajusteUltimoConteo: a.ajusteUltimoConteo,
          recibido: a.recibido, vendido: a.vendido, cancelado: a.cancelado, saldo: a.saldo, negativo: a.saldo < 0,
          minimo: o?.minimo ?? null, maximo: o?.maximo ?? null, bajoMinimo: inicio !== null && o !== undefined && a.saldo <= o.minimo,
        };
      }).sort((x, y) => orden[x.clase] - orden[y.clase] || x.insumo.localeCompare(y.insumo, 'es')),
    };
  }
}
