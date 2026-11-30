import { ConflictException } from '@nestjs/common';
import { EstadoInventarioSucursal, MomentoConteoInventario, Prisma, TurnoInventarioSucursal } from '@prisma/client';
import { registrarCierre } from './inventario-vivo.ledger.js';
import { assertSurtidoCompleto, surtido, validarRenglones, type RenglonConteo } from './surtido.js';

/**
 * Conteo de inventario de apertura o cierre de un turno de caja, hecho a ciegas en la tablet (fase 6 del POS).
 * Queda como ReporteInventarioSucursal confirmado, ligado al turno de caja, y alimenta el libro del inventario
 * en vivo (fase 5): el primero de la sucursal fija el saldo inicial; los demás registran el ajuste.
 */
export async function registrarConteoCaja(
  tx: Prisma.TransactionClient,
  turno: { id: number; sucursalId: number; fecha: Date; turnoSucursal: TurnoInventarioSucursal },
  momento: MomentoConteoInventario,
  detalles: RenglonConteo[],
  conteo: { at: Date; usuarioId: number; sinConexion: boolean },
): Promise<{ reporteId: number }> {
  const saborIds = validarRenglones(detalles);
  assertSurtidoCompleto(await surtido(tx, turno.sucursalId), saborIds);
  const previo = await tx.reporteInventarioSucursal.findFirst({
    where: { turnoCajaId: turno.id, momento, estado: { not: EstadoInventarioSucursal.SUSTITUIDO } }, select: { id: true },
  });
  if (previo) throw new ConflictException(momento === MomentoConteoInventario.APERTURA ? 'El turno ya tiene su conteo de apertura' : 'El turno ya tiene su conteo de cierre');
  const litros = detalles.map(({ saborId, litros: valor }) => ({ saborId, litros: new Prisma.Decimal(valor) }));
  const reporte = await tx.reporteInventarioSucursal.create({
    data: {
      sucursalId: turno.sucursalId, fecha: turno.fecha, turno: turno.turnoSucursal, estado: EstadoInventarioSucursal.CONFIRMADO,
      confirmadoAt: conteo.at, confirmadoPorId: conteo.usuarioId, turnoCajaId: turno.id, momento, sinConexion: conteo.sinConexion,
      detalles: { createMany: { data: litros } },
    },
    select: { id: true },
  });
  await registrarCierre(tx, { id: reporte.id, sucursalId: turno.sucursalId, confirmadoAt: conteo.at }, litros);
  return { reporteId: reporte.id };
}
