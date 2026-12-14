-- Entregas a tiendas externas en el inventario de producción: tipos de movimiento.
-- Van en su propia migración porque PostgreSQL no permite usar un valor nuevo de
-- un enum en la misma transacción que lo agrega.
ALTER TYPE "TipoMovimientoProduccion" ADD VALUE 'ENTREGA_TIENDA';
ALTER TYPE "TipoMovimientoProduccion" ADD VALUE 'AJUSTE_ENTREGA_TIENDA';
