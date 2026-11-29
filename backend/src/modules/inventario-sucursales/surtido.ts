import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Lector = Pick<Prisma.TransactionClient, 'stockObjetivoSucursal'>;
export type SaborSurtido = { id: number; nombre: string };
export type RenglonConteo = { saborId: number; litros: string };

const LITROS = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;

/** Surtido de cada sucursal: sabores activos con StockObjetivoSucursal explícito (un objetivo de cero cuenta). */
export async function surtidos(tx: Lector, sucursalIds: number[]): Promise<Map<number, SaborSurtido[]>> {
  const rows = sucursalIds.length ? await tx.stockObjetivoSucursal.findMany({
    where: { sucursalId: { in: sucursalIds }, sabor: { activo: true } },
    select: { sucursalId: true, sabor: { select: { id: true, nombre: true } } },
  }) : [];
  const result = new Map<number, SaborSurtido[]>(sucursalIds.map((id) => [id, []]));
  for (const row of rows) result.get(row.sucursalId)?.push(row.sabor);
  for (const flavors of result.values()) flavors.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-MX'));
  return result;
}

export async function surtido(tx: Lector, sucursalId: number): Promise<SaborSurtido[]> {
  return (await surtidos(tx, [sucursalId])).get(sucursalId) ?? [];
}

/** Renglones de un conteo: sabor válido sin repetir y litros decimales no negativos de hasta tres posiciones. */
export function validarRenglones(detalles: unknown): number[] {
  if (!Array.isArray(detalles)) throw new BadRequestException('detalles debe ser una lista');
  const ids = new Set<number>();
  for (const detail of detalles as RenglonConteo[]) {
    if (!Number.isInteger(detail?.saborId) || detail.saborId < 1 || typeof detail.litros !== 'string' || !LITROS.test(detail.litros)) {
      throw new BadRequestException('Cada renglón requiere un sabor y litros decimales no negativos de hasta tres posiciones');
    }
    if (ids.has(detail.saborId)) throw new BadRequestException('No repitas sabores en el conteo');
    ids.add(detail.saborId);
  }
  return [...ids];
}

/** Un conteo exige exactamente los sabores del surtido de la sucursal, con litros explícitos (cero incluido). */
export function assertSurtidoCompleto(sabores: SaborSurtido[], saborIds: number[]): void {
  if (!sabores.length) {
    throw new ConflictException('La sucursal no tiene sabores configurados. Un administrador debe definir su stock objetivo antes de contar el inventario.');
  }
  const expected = new Set(sabores.map(({ id }) => id));
  if (saborIds.some((id) => !expected.has(id))) throw new BadRequestException('El conteo incluye sabores que no pertenecen al surtido de la sucursal');
  const capturados = new Set(saborIds);
  const faltantes = sabores.filter(({ id }) => !capturados.has(id)).map(({ nombre }) => nombre);
  if (faltantes.length) throw new BadRequestException(`Captura los litros de todos los sabores de la sucursal, incluso cero. Faltan: ${faltantes.join(', ')}`);
}
