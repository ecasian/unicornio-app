import { BadRequestException } from '@nestjs/common';
import { Prisma, UnidadCompra } from '@prisma/client';
import type { PrismaService } from '../../db/prisma.service.js';

type Tx = Prisma.TransactionClient;

/** Serializa las escrituras que leen o cambian saldos de materias primas de producción. */
const MATERIAS_PRIMAS_LOCK_NAMESPACE = 742_400;

export async function lockMateriasPrimas(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${MATERIAS_PRIMAS_LOCK_NAMESPACE}::integer, 0)`;
}

/** Saldo por materia prima en su unidad: suma del libro. Sin movimientos, el saldo es cero. */
export async function saldosMateriasPrimas(db: Tx | PrismaService, ids?: number[]): Promise<Map<number, Prisma.Decimal>> {
  const filas = await db.movimientoMateriaPrima.groupBy({ by: ['materiaPrimaId'], where: ids ? { materiaPrimaId: { in: ids } } : undefined, _sum: { cantidad: true } });
  return new Map(filas.map((fila) => [fila.materiaPrimaId, fila._sum.cantidad ?? new Prisma.Decimal(0)]));
}

const NOMBRE_UNIDAD: Readonly<Record<UnidadCompra, string>> = { KILO: 'kilos', GRAMO: 'gramos', PIEZA: 'piezas', LITRO: 'litros' };

/**
 * Convierte una cantidad comprada a la unidad en que se lleva la materia prima: kilos y gramos se convierten
 * entre sí; litros y piezas solo se compran en su misma unidad.
 */
export function aUnidadDeMateria(cantidad: Prisma.Decimal.Value, compra: UnidadCompra, materia: UnidadCompra): Prisma.Decimal {
  const valor = new Prisma.Decimal(cantidad);
  if (compra === materia) return valor;
  if (compra === UnidadCompra.GRAMO && materia === UnidadCompra.KILO) return valor.div(1000).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  if (compra === UnidadCompra.KILO && materia === UnidadCompra.GRAMO) return valor.mul(1000);
  throw new BadRequestException(`Esta materia prima se lleva en ${NOMBRE_UNIDAD[materia]}; regístrala en ${materia === UnidadCompra.KILO || materia === UnidadCompra.GRAMO ? 'kilos o gramos' : NOMBRE_UNIDAD[materia]}`);
}

/** Cantidad de la receta para los litros obtenidos, en la unidad de la materia prima (4 decimales). */
export const consumoReceta = (cantidadPorLitro: Prisma.Decimal.Value, litros: Prisma.Decimal.Value) =>
  new Prisma.Decimal(cantidadPorLitro).mul(litros).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
