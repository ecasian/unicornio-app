import { EstadoSolicitudCancelacion, Prisma } from '@prisma/client';
import { registrarCancelacion } from '../inventario-sucursales/inventario-vivo.ledger.js';
import { registrarCancelacionInsumos } from '../insumos/insumos-sucursal.ledger.js';

type Tx = Prisma.TransactionClient;

/**
 * Registra la cancelación de una venta (con contraseña en la tablet o aprobada a distancia en el ERP): regresa al
 * inventario de la sucursal el yogurt y los insumos que la venta había descontado y vence cualquier solicitud de
 * cancelación pendiente de esa venta. Quien llama ya bloqueó el turno abierto de la venta.
 */
export async function aplicarCancelacion(
  tx: Tx, datos: { ventaId: number; turnoId: number; sucursalId: number; solicitadaPorId: number; autorizadaPorId: number; motivo: string },
) {
  const cancelacion = await tx.cancelacionVentaPos.create({
    data: { ventaId: datos.ventaId, turnoId: datos.turnoId, solicitadaPorId: datos.solicitadaPorId, autorizadaPorId: datos.autorizadaPorId, motivo: datos.motivo.trim() },
  });
  await registrarCancelacion(tx, cancelacion, datos.sucursalId);
  await registrarCancelacionInsumos(tx, cancelacion, datos.sucursalId);
  return cancelacion;
}

/** Las solicitudes pendientes que ya no pueden aprobarse (turno cerrado o venta ya cancelada) quedan vencidas. */
export async function vencerSolicitudes(tx: Tx, where: { turnoId?: number; ventaId?: number }) {
  await tx.solicitudCancelacionVentaPos.updateMany({
    where: { ...where, estado: EstadoSolicitudCancelacion.PENDIENTE }, data: { estado: EstadoSolicitudCancelacion.VENCIDA, respondidaAt: new Date() },
  });
}
