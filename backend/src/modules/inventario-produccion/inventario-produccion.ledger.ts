import { FormatoTraspaso, Prisma } from '@prisma/client';

/** Serializa todas las escrituras que leen o cambian saldos del inventario de producción. */
const PRODUCCION_LOCK_NAMESPACE = 742_100;

export const LITROS_POR_FORMATO: Readonly<Record<FormatoTraspaso, number>> = {
  CUBETA_10: 10,
  CUBETA_6: 6,
  CUBETA_4: 4,
  LITRO: 1,
};

export const NOMBRE_FORMATO: Readonly<Record<FormatoTraspaso, string>> = {
  CUBETA_10: 'Cubeta 10 L',
  CUBETA_6: 'Cubeta 6 L',
  CUBETA_4: 'Cubeta 4 L',
  LITRO: 'Litro suelto',
};

export async function lockInventarioProduccion(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PRODUCCION_LOCK_NAMESPACE}::integer, 0)`;
}

/** Saldo en litros por sabor: suma de movimientos. Un sabor sin movimientos tiene saldo cero. */
export async function saldosProduccion(tx: Prisma.TransactionClient, saborIds?: number[]): Promise<Map<number, Prisma.Decimal>> {
  const rows = await tx.movimientoInventarioProduccion.groupBy({
    by: ['saborId'],
    where: saborIds ? { saborId: { in: saborIds } } : undefined,
    _sum: { litros: true },
  });
  return new Map(rows.map((row) => [row.saborId, row._sum.litros ?? new Prisma.Decimal(0)]));
}

export function litrosDeLinea(formato: FormatoTraspaso, cantidad: number): Prisma.Decimal {
  return new Prisma.Decimal(LITROS_POR_FORMATO[formato]).times(cantidad);
}
