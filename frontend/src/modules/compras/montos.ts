import type { TipoDescuento } from '../../shared/api/compras';

const centavos = (valor: number) => Math.round((valor + Number.EPSILON) * 100) / 100;

/** Subtotal, descuento y total que verá el servidor (mismo redondeo a centavos). */
export function vistaPrevia(cant: number, precio: number, tipo: TipoDescuento | null, valor: number) {
  const subtotal = centavos(cant * precio);
  const descuento = tipo === 'PORCENTAJE' ? centavos((subtotal * valor) / 100) : tipo === 'MONTO' ? valor : 0;
  return { subtotal, descuento, total: centavos(subtotal - descuento) };
}
