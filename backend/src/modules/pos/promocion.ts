import type { TipoPromocionPos } from '@prisma/client';

/**
 * Promoción de regalo del POS (autorizada por los dueños): por cada `REGALO_CADA`
 * unidades de productos marcados con `cuentaParaRegalo` (litro en envase) se regala
 * una unidad del producto `regaloPredeterminado` (bolsita de trigo). Puede cambiarse
 * por un producto `canjeableComoRegalo` pagando `CARGO_CAMBIO_REGALO`.
 * Va aparte del catálogo de promociones: siempre se aplica.
 * La app de la tablet replica esta regla para mostrarla; el servidor decide.
 */
export const REGALO_CADA = 2;
export const CARGO_CAMBIO_REGALO = '2.00';

export function regalosGanados(unidadesQueCuentan: number): number {
  return Math.floor(unidadesQueCuentan / REGALO_CADA);
}

/** Promoción del catálogo ya vigente para la venta (fecha, día y sucursal), con el precio especial en centavos. */
export type PromocionAplicable = {
  id: number;
  nombre: string;
  tipo: TipoPromocionPos;
  lleva: number | null;
  paga: number | null;
  porcentaje: number | null;
  precioCentavos: number | null;
  productoIds: number[];
  categoriaIds: number[];
};

/** Una unidad vendida (sin regalos), con su precio en centavos. */
export type UnidadVendida = { productoId: number; categoriaId: number; precioCentavos: number };

export type DescuentoPromocion = { promocionId: number; nombre: string; unidades: number; descuentoCentavos: number };

/** Descuento de un porcentaje sobre un precio, redondeado al centavo (medio centavo hacia arriba). */
export function descuentoPorcentaje(precioCentavos: number, porcentaje: number): number {
  return Math.floor((precioCentavos * porcentaje + 50) / 100);
}

/** Lo que la promoción descontaría a una unidad; en lleva N paga M, el promedio por unidad. Sirve para elegir. */
function estimado(promocion: PromocionAplicable, precioCentavos: number): number {
  if (promocion.tipo === 'NXM') return (precioCentavos * (promocion.lleva! - promocion.paga!)) / promocion.lleva!;
  if (promocion.tipo === 'PORCENTAJE') return descuentoPorcentaje(precioCentavos, promocion.porcentaje!);
  return Math.max(precioCentavos - promocion.precioCentavos!, 0);
}

/**
 * Catálogo de promociones (autorizado por el desarrollador). Cada unidad lleva a lo más una promoción: entre las que
 * le aplican (por producto o por categoría) gana la que menos le descuenta, que es la de mayor ganancia para el
 * negocio; en empate, la de menor id. Una promoción que no le descuenta nada no cuenta. Después, cada promoción
 * descuenta sobre sus unidades: lleva N paga M regala las más baratas de cada grupo completo; porcentaje y precio
 * especial, unidad por unidad. Los renglones conservan su precio: el descuento va sobre el ticket.
 * La tablet replica exactamente este cálculo; el servidor decide.
 */
export function calcularPromociones(unidades: UnidadVendida[], promociones: PromocionAplicable[]): { totalCentavos: number; porPromocion: DescuentoPromocion[] } {
  const ordenadas = [...promociones].sort((a, b) => a.id - b.id);
  const asignadas = new Map<number, number[]>();
  for (const unidad of unidades) {
    let elegida: PromocionAplicable | null = null;
    let menor = Infinity;
    for (const promocion of ordenadas) {
      if (!promocion.productoIds.includes(unidad.productoId) && !promocion.categoriaIds.includes(unidad.categoriaId)) continue;
      const valor = estimado(promocion, unidad.precioCentavos);
      if (valor > 0 && valor < menor) { elegida = promocion; menor = valor; }
    }
    if (elegida) asignadas.set(elegida.id, [...(asignadas.get(elegida.id) ?? []), unidad.precioCentavos]);
  }
  const porPromocion: DescuentoPromocion[] = [];
  for (const promocion of ordenadas) {
    const precios = asignadas.get(promocion.id);
    if (!precios) continue;
    const gratis = promocion.tipo === 'NXM' ? Math.floor(precios.length / promocion.lleva!) * (promocion.lleva! - promocion.paga!) : 0;
    const descuento = promocion.tipo === 'NXM'
      ? [...precios].sort((a, b) => a - b).slice(0, gratis).reduce((suma, precio) => suma + precio, 0)
      : precios.reduce((suma, precio) => suma + estimado(promocion, precio), 0);
    if (descuento > 0) porPromocion.push({ promocionId: promocion.id, nombre: promocion.nombre, unidades: precios.length, descuentoCentavos: descuento });
  }
  return { totalCentavos: porPromocion.reduce((suma, p) => suma + p.descuentoCentavos, 0), porPromocion };
}

/** Promoción guardada con sus alcances, para decidir si está vigente. */
export type PromocionConVigencia = PromocionAplicable & { dias: number[]; desde: string | null; hasta: string | null; sucursalIds: number[] };

/** ¿Aplica la promoción en esa fecha local (YYYY-MM-DD) y sucursal? Sin sucursales marcadas aplica en todas. */
export function vigenteEn(promocion: PromocionConVigencia, fecha: string, sucursalId: number): boolean {
  const dia = new Date(`${fecha}T00:00:00Z`).getUTCDay();
  return promocion.dias.includes(dia)
    && (promocion.desde === null || promocion.desde <= fecha)
    && (promocion.hasta === null || promocion.hasta >= fecha)
    && (promocion.sucursalIds.length === 0 || promocion.sucursalIds.includes(sucursalId));
}
