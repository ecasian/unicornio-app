-- Insumos, fase B2 (2 de 2): insumos en los traspasos de producción a sucursal.

-- AlterTable
ALTER TABLE "MovimientoInsumoProduccion" ADD COLUMN     "traspasoId" INTEGER;

-- AlterTable
ALTER TABLE "MovimientoInsumoSucursal" ADD COLUMN     "traspasoId" INTEGER;

-- CreateTable
CREATE TABLE "DetalleTraspasoInsumo" (
    "traspasoId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "piezasEnviadas" INTEGER NOT NULL,
    "piezasRecibidas" INTEGER,

    CONSTRAINT "DetalleTraspasoInsumo_pkey" PRIMARY KEY ("traspasoId","insumoId")
);

-- CreateIndex
CREATE INDEX "DetalleTraspasoInsumo_insumoId_idx" ON "DetalleTraspasoInsumo"("insumoId");

-- AddForeignKey
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleTraspasoInsumo" ADD CONSTRAINT "DetalleTraspasoInsumo_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleTraspasoInsumo" ADD CONSTRAINT "DetalleTraspasoInsumo_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de datos.
ALTER TABLE "DetalleTraspasoInsumo" ADD CONSTRAINT "DetalleTraspasoInsumo_piezas_check" CHECK ("piezasEnviadas" > 0 AND ("piezasRecibidas" IS NULL OR "piezasRecibidas" >= 0));
ALTER TABLE "MovimientoInsumoProduccion" DROP CONSTRAINT "MovimientoInsumoProduccion_piezas_check";
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_piezas_check" CHECK (
  "piezas" <> 0
  AND ("tipo" <> 'ENTRADA' OR "piezas" > 0)
  AND ("tipo" <> 'CONTEO' OR "conteoId" IS NOT NULL)
  AND ("tipo" NOT IN ('TRASPASO_SALIDA', 'AJUSTE_TRASPASO', 'CANCELACION_TRASPASO') OR "traspasoId" IS NOT NULL)
  AND ("tipo" <> 'TRASPASO_SALIDA' OR "piezas" < 0)
  AND ("tipo" <> 'CANCELACION_TRASPASO' OR "piezas" > 0)
);
ALTER TABLE "MovimientoInsumoSucursal" DROP CONSTRAINT "MovimientoInsumoSucursal_origen_check";
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_origen_check" CHECK (
  ("tipo" IN ('CONTEO_INICIAL', 'AJUSTE_CONTEO') AND "conteoId" IS NOT NULL)
  OR ("tipo" = 'VENTA' AND "ventaId" IS NOT NULL AND "piezas" < 0)
  OR ("tipo" = 'CANCELACION_VENTA' AND "cancelacionId" IS NOT NULL AND "piezas" > 0)
  OR ("tipo" = 'TRASPASO_RECIBIDO' AND "traspasoId" IS NOT NULL AND "piezas" > 0)
);
