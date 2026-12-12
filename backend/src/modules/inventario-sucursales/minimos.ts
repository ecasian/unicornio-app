import { Prisma, TipoMovimientoInsumoSucursal, TipoMovimientoSucursal } from '@prisma/client';

type Db = Prisma.TransactionClient | { [K in keyof Prisma.TransactionClient]: Prisma.TransactionClient[K] };
const CERO = new Prisma.Decimal(0);

export type EnMinimo = {
  sucursalId: number;
  sabores: { saborId: number; saldo: Prisma.Decimal; minimo: Prisma.Decimal }[];
  insumos: { insumoId: number; saldo: number; minimo: number }[];
};

/**
 * Avisos por mínimo (fase C de insumos): por sucursal activa, los sabores de su surtido con mínimo configurado y los
 * insumos que lleva cuyo saldo del inventario en vivo está en el mínimo o debajo. Solo cuenta los libros ya iniciados
 * (yogurt e insumos por separado). Solo devuelve sucursales con algo en el mínimo.
 */
export async function sucursalesEnMinimo(db: Db): Promise<EnMinimo[]> {
  const [objetivosYogurt, objetivosInsumo, saldosYogurt, saldosInsumo, iniciosYogurt, iniciosInsumo] = await Promise.all([
    db.stockObjetivoSucursal.findMany({ where: { minimoLitros: { not: null }, sabor: { activo: true }, sucursal: { activo: true } }, select: { sucursalId: true, saborId: true, minimoLitros: true } }),
    db.stockObjetivoInsumoSucursal.findMany({ where: { insumo: { activo: true }, sucursal: { activo: true } }, select: { sucursalId: true, insumoId: true, minimo: true } }),
    db.movimientoInventarioSucursal.groupBy({ by: ['sucursalId', 'saborId'], _sum: { litros: true } }),
    db.movimientoInsumoSucursal.groupBy({ by: ['sucursalId', 'insumoId'], _sum: { piezas: true } }),
    db.movimientoInventarioSucursal.findMany({ where: { tipo: TipoMovimientoSucursal.CONTEO_INICIAL }, distinct: ['sucursalId'], select: { sucursalId: true } }),
    db.movimientoInsumoSucursal.findMany({ where: { tipo: TipoMovimientoInsumoSucursal.CONTEO_INICIAL }, distinct: ['sucursalId'], select: { sucursalId: true } }),
  ]);
  const yogurtIniciado = new Set(iniciosYogurt.map((i) => i.sucursalId));
  const insumosIniciado = new Set(iniciosInsumo.map((i) => i.sucursalId));
  const saldoYogurt = new Map(saldosYogurt.map((s) => [`${s.sucursalId}:${s.saborId}`, s._sum.litros ?? CERO]));
  const saldoInsumo = new Map(saldosInsumo.map((s) => [`${s.sucursalId}:${s.insumoId}`, s._sum.piezas ?? 0]));
  const porSucursal = new Map<number, EnMinimo>();
  const de = (sucursalId: number) => {
    let actual = porSucursal.get(sucursalId);
    if (!actual) { actual = { sucursalId, sabores: [], insumos: [] }; porSucursal.set(sucursalId, actual); }
    return actual;
  };
  for (const o of objetivosYogurt) {
    if (!yogurtIniciado.has(o.sucursalId)) continue;
    const saldo = saldoYogurt.get(`${o.sucursalId}:${o.saborId}`) ?? CERO;
    if (saldo.lte(o.minimoLitros!)) de(o.sucursalId).sabores.push({ saborId: o.saborId, saldo, minimo: o.minimoLitros! });
  }
  for (const o of objetivosInsumo) {
    if (!insumosIniciado.has(o.sucursalId)) continue;
    const saldo = saldoInsumo.get(`${o.sucursalId}:${o.insumoId}`) ?? 0;
    if (saldo <= o.minimo) de(o.sucursalId).insumos.push({ insumoId: o.insumoId, saldo, minimo: o.minimo });
  }
  return [...porSucursal.values()];
}
