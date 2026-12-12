-- Compras (1 de 2): tipos de movimiento de insumos por compra. Va aparte porque PostgreSQL no permite usar
-- un valor nuevo de enum en la misma transacción que lo agrega.
ALTER TYPE "TipoMovimientoInsumo" ADD VALUE 'COMPRA';
ALTER TYPE "TipoMovimientoInsumo" ADD VALUE 'CANCELACION_COMPRA';
