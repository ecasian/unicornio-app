-- Insumos, fase B2 (1 de 2): tipos de movimiento de traspasos. Va aparte porque PostgreSQL no permite usar
-- un valor nuevo de enum en la misma transacción que lo agrega.
ALTER TYPE "TipoMovimientoInsumo" ADD VALUE 'TRASPASO_SALIDA';
ALTER TYPE "TipoMovimientoInsumo" ADD VALUE 'AJUSTE_TRASPASO';
ALTER TYPE "TipoMovimientoInsumo" ADD VALUE 'CANCELACION_TRASPASO';
ALTER TYPE "TipoMovimientoInsumoSucursal" ADD VALUE 'TRASPASO_RECIBIDO';
