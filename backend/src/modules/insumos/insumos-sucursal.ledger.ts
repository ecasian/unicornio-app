import { BadRequestException, ConflictException } from '@nestjs/common';
import { ClaseInsumo, Prisma, TipoMovimientoInsumoSucursal } from '@prisma/client';
import { lockInventarioSucursal } from '../inventario-sucursales/inventario-vivo.ledger.js';

/**
 * Libro de insumos de cada sucursal (fase B), en piezas por insumo. Sigue las reglas del libro de yogurt:
 *
 * - El saldo de un insumo es la suma de sus movimientos.
 * - Arranca con el primer conteo de insumos de un cierre de turno (CONTEO_INICIAL); lo anterior no se registra.
 * - Cada conteo posterior registra AJUSTE_CONTEO = contado − saldo teórico al momento del conteo (también cero).
 * - Cada venta descuenta las piezas de la receta de sus productos (VENTA) con la hora de la tablet. Una venta
 *   sin internet que llega después de un conteo con hora posterior se compensa en ese conteo.
 * - Una cancelación regresa lo que la venta descontó (CANCELACION_VENTA).
 * - Se permite saldo negativo: nunca se bloquea una venta por insumos.
 *
 * Usa el mismo candado por sucursal que el libro de yogurt.
 */
type Tx = Prisma.TransactionClient;
export type RenglonConteoInsumo = { insumoId: number; piezas: number };
type Receta = Map<number, Array<{ insumoId: number; piezas: number }>>;

const TIPOS_CONTEO: TipoMovimientoInsumoSucursal[] = [TipoMovimientoInsumoSucursal.CONTEO_INICIAL, TipoMovimientoInsumoSucursal.AJUSTE_CONTEO];

/** Orden en que la tablet cuenta: insumos, hielitos, cereales y extras. */
const ORDEN_CLASE: Readonly<Record<ClaseInsumo, number>> = { INSUMO: 0, HIELITO: 1, CEREAL: 2, EXTRA: 3 };

/** Insumos (y hielitos, cereales y extras) que lleva cada sucursal: activos con mínimo y máximo configurados. */
export async function surtidoInsumos(tx: Pick<Tx, 'stockObjetivoInsumoSucursal'>, sucursalId: number) {
  const filas = await tx.stockObjetivoInsumoSucursal.findMany({
    where: { sucursalId, insumo: { activo: true } }, select: { insumo: { select: { id: true, nombre: true, clase: true } } },
  });
  return filas.map((f) => f.insumo).sort((a, b) => ORDEN_CLASE[a.clase] - ORDEN_CLASE[b.clase] || a.nombre.localeCompare(b.nombre, 'es'));
}

export async function inicioInsumos(tx: Pick<Tx, 'movimientoInsumoSucursal'>, sucursalId: number): Promise<Date | null> {
  const fila = await tx.movimientoInsumoSucursal.findFirst({ where: { sucursalId, tipo: TipoMovimientoInsumoSucursal.CONTEO_INICIAL }, select: { ocurridoAt: true } });
  return fila?.ocurridoAt ?? null;
}

async function saldosHasta(tx: Tx, sucursalId: number, insumoIds: number[], hasta: Date) {
  const filas = await tx.movimientoInsumoSucursal.groupBy({ by: ['insumoId'], where: { sucursalId, insumoId: { in: insumoIds }, ocurridoAt: { lte: hasta } }, _sum: { piezas: true } });
  return new Map(filas.map((f) => [f.insumoId, f._sum.piezas ?? 0]));
}

/**
 * Valida el conteo de insumos de un cierre. En línea exige exactamente los insumos que lleva la sucursal (si no
 * lleva ninguno, no se cuenta). Desde la cola sin internet (`tolerante`) acepta lo que la tablet contó con su
 * catálogo: ignora insumos que ya no existen o están inactivos y no exige los que faltan.
 */
export async function renglonesConteoInsumos(tx: Tx, sucursalId: number, renglones: RenglonConteoInsumo[] | undefined, tolerante: boolean): Promise<RenglonConteoInsumo[]> {
  const lista = renglones ?? [];
  const ids = new Set<number>();
  for (const r of lista) {
    if (!Number.isInteger(r?.insumoId) || r.insumoId < 1 || !Number.isInteger(r.piezas) || r.piezas < 0) throw new BadRequestException('Cada insumo contado requiere piezas enteras no negativas');
    if (ids.has(r.insumoId)) throw new BadRequestException('No repitas insumos en el conteo');
    ids.add(r.insumoId);
  }
  if (tolerante) {
    if (!lista.length) return [];
    const activos = new Set((await tx.insumo.findMany({ where: { id: { in: [...ids] }, activo: true }, select: { id: true } })).map((i) => i.id));
    return lista.filter((r) => activos.has(r.insumoId));
  }
  const surtido = await surtidoInsumos(tx, sucursalId);
  const esperados = new Set(surtido.map((i) => i.id));
  if (lista.some((r) => !esperados.has(r.insumoId))) throw new BadRequestException('El conteo incluye insumos que la sucursal no lleva');
  const faltan = surtido.filter((i) => !ids.has(i.id)).map((i) => i.nombre);
  if (faltan.length) throw new BadRequestException(`Cuenta las piezas de todos los insumos, incluso cero. Faltan: ${faltan.join(', ')}`);
  return lista;
}

/** Registra el conteo de insumos del cierre de un turno y su efecto en el libro. */
export async function registrarConteoInsumos(
  tx: Tx, turno: { id: number; sucursalId: number }, renglones: RenglonConteoInsumo[], conteo: { at: Date; usuarioId: number; sinConexion: boolean },
): Promise<void> {
  if (!renglones.length) return;
  await lockInventarioSucursal(tx, turno.sucursalId);
  if (await tx.conteoInsumoSucursal.findUnique({ where: { turnoCajaId: turno.id }, select: { id: true } })) throw new ConflictException('El turno ya tiene su conteo de insumos');
  const registro = await tx.conteoInsumoSucursal.create({
    data: { sucursalId: turno.sucursalId, turnoCajaId: turno.id, usuarioId: conteo.usuarioId, contadoAt: conteo.at, sinConexion: conteo.sinConexion, detalles: { createMany: { data: renglones } } },
    select: { id: true },
  });
  const inicio = await inicioInsumos(tx, turno.sucursalId);
  const base = { sucursalId: turno.sucursalId, ocurridoAt: conteo.at, conteoId: registro.id };
  if (!inicio) {
    await tx.movimientoInsumoSucursal.createMany({ data: renglones.map((r) => ({ ...base, insumoId: r.insumoId, tipo: TipoMovimientoInsumoSucursal.CONTEO_INICIAL, piezas: r.piezas })) });
    return;
  }
  const teoricos = await saldosHasta(tx, turno.sucursalId, renglones.map((r) => r.insumoId), conteo.at);
  await tx.movimientoInsumoSucursal.createMany({ data: renglones.map((r) => ({ ...base, insumoId: r.insumoId, tipo: TipoMovimientoInsumoSucursal.AJUSTE_CONTEO, piezas: r.piezas - (teoricos.get(r.insumoId) ?? 0) })) });
}

/**
 * Piezas por insumo que descuentan los renglones de una venta según la receta de cada producto. Un renglón de hielito
 * (producto de categoría HIELITO) descuenta además una pieza por unidad del hielito de su sabor; en mitad y mitad, del
 * primer sabor.
 */
export function piezasDeRenglones(
  renglones: Array<{ productoId: number; cantidad: number; saborId?: number | null }>, recetas: Receta, hielitos?: Hielitos,
): Map<number, number> {
  const total = new Map<number, number>();
  const sumar = (insumoId: number, piezas: number) => total.set(insumoId, (total.get(insumoId) ?? 0) + piezas);
  for (const r of renglones) {
    for (const { insumoId, piezas } of recetas.get(r.productoId) ?? []) sumar(insumoId, piezas * r.cantidad);
    const hielito = hielitos && r.saborId != null && hielitos.productos.has(r.productoId) ? hielitos.porSabor.get(r.saborId) : undefined;
    if (hielito) sumar(hielito, r.cantidad);
  }
  return total;
}

type Hielitos = { productos: Set<number>; porSabor: Map<number, number> };

/** Productos de hielito entre los vendidos y el hielito activo de cada sabor. */
export async function hielitosDe(tx: Pick<Tx, 'productoPos' | 'insumo'>, productoIds: number[]): Promise<Hielitos> {
  const productos = productoIds.length
    ? new Set((await tx.productoPos.findMany({ where: { id: { in: productoIds }, categoria: 'HIELITO' }, select: { id: true } })).map((p) => p.id))
    : new Set<number>();
  if (!productos.size) return { productos, porSabor: new Map() };
  const filas = await tx.insumo.findMany({ where: { clase: ClaseInsumo.HIELITO, activo: true }, select: { id: true, saborId: true } });
  return { productos, porSabor: new Map(filas.map((f) => [f.saborId!, f.id])) };
}

export async function recetasDe(tx: Pick<Tx, 'recetaInsumoProducto'>, productoIds: number[]): Promise<Receta> {
  const filas = productoIds.length ? await tx.recetaInsumoProducto.findMany({ where: { productoId: { in: productoIds } }, select: { productoId: true, insumoId: true, piezas: true } }) : [];
  const recetas: Receta = new Map();
  for (const f of filas) recetas.set(f.productoId, [...(recetas.get(f.productoId) ?? []), { insumoId: f.insumoId, piezas: f.piezas }]);
  return recetas;
}

/** Descuenta los insumos de una venta con la hora en que se cobró (compensa en un conteo posterior ya registrado). */
export async function registrarVentaInsumos(tx: Tx, venta: { id: number; sucursalId: number; vendidaAt: Date }, piezasPorInsumo: Map<number, number>): Promise<void> {
  const consumos = [...piezasPorInsumo].filter(([, piezas]) => piezas > 0);
  if (!consumos.length) return;
  await lockInventarioSucursal(tx, venta.sucursalId);
  const inicio = await inicioInsumos(tx, venta.sucursalId);
  if (!inicio || venta.vendidaAt <= inicio) return;
  const data: Prisma.MovimientoInsumoSucursalCreateManyInput[] = [];
  for (const [insumoId, piezas] of consumos) {
    data.push({ sucursalId: venta.sucursalId, insumoId, tipo: TipoMovimientoInsumoSucursal.VENTA, piezas: -piezas, ocurridoAt: venta.vendidaAt, ventaId: venta.id });
    const conteo = await tx.movimientoInsumoSucursal.findFirst({
      where: { sucursalId: venta.sucursalId, insumoId, tipo: { in: TIPOS_CONTEO }, ventaId: null, ocurridoAt: { gte: venta.vendidaAt } },
      orderBy: [{ ocurridoAt: 'asc' }, { id: 'asc' }], select: { conteoId: true, ocurridoAt: true },
    });
    if (conteo) {
      data.push({ sucursalId: venta.sucursalId, insumoId, tipo: TipoMovimientoInsumoSucursal.AJUSTE_CONTEO, piezas, ocurridoAt: conteo.ocurridoAt, conteoId: conteo.conteoId, ventaId: venta.id });
    }
  }
  await tx.movimientoInsumoSucursal.createMany({ data });
}

/** Una cancelación regresa las piezas que la venta había descontado. */
export async function registrarCancelacionInsumos(tx: Tx, cancelacion: { id: number; ventaId: number; createdAt: Date }, sucursalId: number): Promise<void> {
  await lockInventarioSucursal(tx, sucursalId);
  const descontados = await tx.movimientoInsumoSucursal.findMany({ where: { ventaId: cancelacion.ventaId, tipo: TipoMovimientoInsumoSucursal.VENTA }, select: { insumoId: true, piezas: true } });
  if (!descontados.length) return;
  await tx.movimientoInsumoSucursal.createMany({ data: descontados.map((d) => ({
    sucursalId, insumoId: d.insumoId, tipo: TipoMovimientoInsumoSucursal.CANCELACION_VENTA, piezas: -d.piezas, ocurridoAt: cancelacion.createdAt, cancelacionId: cancelacion.id, ventaId: cancelacion.ventaId,
  })) });
}

/** Acredita a la sucursal las piezas realmente recibidas de un traspaso (fase B2). */
export async function registrarTraspasoRecibidoInsumos(tx: Tx, traspaso: { id: number; sucursalId: number; recibidoAt: Date }, piezasPorInsumo: Map<number, number>): Promise<void> {
  const recibidas = [...piezasPorInsumo].filter(([, piezas]) => piezas > 0);
  if (!recibidas.length) return;
  await lockInventarioSucursal(tx, traspaso.sucursalId);
  const inicio = await inicioInsumos(tx, traspaso.sucursalId);
  if (!inicio || traspaso.recibidoAt <= inicio) return;
  await tx.movimientoInsumoSucursal.createMany({ data: recibidas.map(([insumoId, piezas]) => ({
    sucursalId: traspaso.sucursalId, insumoId, tipo: TipoMovimientoInsumoSucursal.TRASPASO_RECIBIDO, piezas, ocurridoAt: traspaso.recibidoAt, traspasoId: traspaso.id,
  })) });
}
