import { EstadoInventarioSucursal, MomentoConteoInventario, Prisma, TurnoInventarioSucursal } from '@prisma/client';

type Lector = Pick<Prisma.TransactionClient, 'reporteInventarioSucursal'>;

/**
 * Inventario de un turno de sucursal (fase 6): el conteo de cierre de su último turno de caja en la tablet.
 * Los reportes anteriores a la tablet (sin turno de caja) siguen valiendo como el cierre de su turno.
 */
export const CIERRE_DE_TURNO = {
  estado: EstadoInventarioSucursal.CONFIRMADO,
  OR: [{ turnoCajaId: null }, { momento: MomentoConteoInventario.CIERRE }],
} satisfies Prisma.ReporteInventarioSucursalWhereInput;

/** Cierre de un turno de sucursal y fecha, por sucursal: el confirmado más reciente. */
export async function cierresDeTurno<T extends Prisma.ReporteInventarioSucursalInclude>(
  tx: Lector, filtro: { sucursalIds?: number[]; fecha: Date; turno: TurnoInventarioSucursal }, include: T,
) {
  const reportes = await tx.reporteInventarioSucursal.findMany({
    where: { ...CIERRE_DE_TURNO, fecha: filtro.fecha, turno: filtro.turno, ...(filtro.sucursalIds ? { sucursalId: { in: filtro.sucursalIds } } : {}) },
    include, orderBy: [{ confirmadoAt: 'desc' }, { id: 'desc' }],
  });
  const porSucursal = new Map<number, (typeof reportes)[number]>();
  for (const reporte of reportes) if (!porSucursal.has(reporte.sucursalId)) porSucursal.set(reporte.sucursalId, reporte);
  return porSucursal;
}
