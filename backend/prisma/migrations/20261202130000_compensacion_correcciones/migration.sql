-- Una corrección de un conteo anterior no debe cambiar el saldo cuando ya hay un conteo posterior del
-- mismo sabor (lo contado después manda): su diferencia se compensa en ese conteo posterior. La fila de
-- compensación queda ligada al reporte posterior y apunta a la corrección que la originó.
ALTER TABLE "MovimientoInventarioSucursal" ADD COLUMN "compensaReporteId" INTEGER;
ALTER TABLE "MovimientoInventarioSucursal"
  ADD CONSTRAINT "MovimientoInventarioSucursal_compensaReporteId_fkey" FOREIGN KEY ("compensaReporteId") REFERENCES "ReporteInventarioSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MovimientoInventarioSucursal_compensa_check" CHECK (
    "compensaReporteId" IS NULL OR ("tipo" = 'AJUSTE_CONTEO' AND "ventaId" IS NULL AND "reporteId" IS NOT NULL)
  );

DROP INDEX "MovimientoInventarioSucursal_conteo_key";
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_conteo_key" ON "MovimientoInventarioSucursal"("reporteId", "saborId")
  WHERE "tipo" IN ('CONTEO_INICIAL', 'AJUSTE_CONTEO') AND "ventaId" IS NULL AND "compensaReporteId" IS NULL;
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_compensa_correccion_key" ON "MovimientoInventarioSucursal"("reporteId", "saborId", "compensaReporteId")
  WHERE "compensaReporteId" IS NOT NULL;
