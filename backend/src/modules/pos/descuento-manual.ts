import { BadRequestException } from '@nestjs/common';
import { EstadoSolicitudDescuento, Prisma } from '@prisma/client';
import { descuentoPorcentaje } from './promocion.js';

type RenglonTicket = { productoId: number; saborId?: number; saborId2?: number; cantidad: number; precioUnitario: string; esRegalo: boolean };
const D = (valor: string | number) => new Prisma.Decimal(valor);

/** Forma canónica de los renglones de un ticket: la venta debe traer exactamente los mismos que la solicitud. */
export function huellaRenglones(renglones: RenglonTicket[]): string {
  return renglones
    .map((r) => [r.productoId, r.saborId ?? '', r.saborId2 ?? '', r.cantidad, D(r.precioUnitario).toFixed(2), r.esRegalo ? 1 : 0].join(':'))
    .sort()
    .join('|');
}

/** Descuento en centavos: porcentaje entero (1 a 99) del subtotal, redondeado al centavo, o un monto menor al subtotal. */
export function calcularDescuentoManual(tipo: 'PORCENTAJE' | 'MONTO', valor: string, subtotalCentavos: number): number {
  if (tipo === 'PORCENTAJE') {
    const porcentaje = Number(valor);
    if (!Number.isInteger(porcentaje) || porcentaje < 1 || porcentaje > 99) throw new BadRequestException('El porcentaje va de 1 a 99, sin decimales');
    const descuento = descuentoPorcentaje(subtotalCentavos, porcentaje);
    if (descuento <= 0) throw new BadRequestException('El descuento resulta en cero');
    return descuento;
  }
  const monto = Math.round(Number(valor) * 100);
  if (monto <= 0) throw new BadRequestException('El descuento debe ser mayor a cero');
  if (monto >= subtotalCentavos) throw new BadRequestException('El descuento debe ser menor al total del ticket');
  return monto;
}


/** Al cortar el turno, las solicitudes de descuento que siguen pendientes vencen. */
export async function vencerDescuentos(tx: Prisma.TransactionClient, turnoId: number) {
  await tx.solicitudDescuentoPos.updateMany({ where: { turnoId, estado: EstadoSolicitudDescuento.PENDIENTE }, data: { estado: EstadoSolicitudDescuento.VENCIDA, respondidaAt: new Date() } });
}
