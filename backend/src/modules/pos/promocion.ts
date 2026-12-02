import { Prisma } from '@prisma/client';

/**
 * Promoción de regalo del POS (autorizada por los dueños): por cada `REGALO_CADA`
 * unidades de productos marcados con `cuentaParaRegalo` (litro en envase) se regala
 * una unidad del producto `regaloPredeterminado` (bolsita de trigo). Puede cambiarse
 * por un producto `canjeableComoRegalo` pagando `CARGO_CAMBIO_REGALO`.
 * La app de la tablet replica esta regla para mostrarla; el servidor decide.
 */
export const REGALO_CADA = 2;
export const CARGO_CAMBIO_REGALO = '2.00';

export function regalosGanados(unidadesQueCuentan: number): number {
  return Math.floor(unidadesQueCuentan / REGALO_CADA);
}

/**
 * Promoción 2x1 en hielitos (autorizada por los dueños): todos los días y en todas las
 * sucursales, de cada dos hielitos del ticket, de cualquier sabor, uno sale gratis. Si
 * tienen precios distintos, salen gratis los más baratos. Se cobra como descuento sobre
 * el ticket; los renglones conservan su precio.
 */
export const CATEGORIA_2X1 = 'HIELITO';

export function descuento2x1(preciosUnitarios: Prisma.Decimal[]): Prisma.Decimal {
  const ordenados = [...preciosUnitarios].sort((a, b) => a.comparedTo(b));
  const gratis = Math.floor(ordenados.length / 2);
  return ordenados.slice(0, gratis).reduce((suma, precio) => suma.add(precio), new Prisma.Decimal(0));
}
