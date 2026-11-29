-- Valores nuevos de enum en su propia migración: PostgreSQL no permite usarlos
-- en la misma transacción que los agrega.
ALTER TYPE "EstadoTraspaso" ADD VALUE 'CANCELADO';
ALTER TYPE "TipoMovimientoProduccion" ADD VALUE 'CANCELACION_TRASPASO';
