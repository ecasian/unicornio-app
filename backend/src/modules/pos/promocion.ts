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
