-- AlterTable
ALTER TABLE "DetallePropuestaAbastecimiento" ADD COLUMN     "minimoLitros" DECIMAL(14,3),
ADD COLUMN     "opcional" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "DetallePropuestaInsumo" (
    "propuestaId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "estadoReferencia" "EstadoReferenciaAbastecimiento" NOT NULL,
    "minimo" INTEGER NOT NULL,
    "maximo" INTEGER NOT NULL,
    "objetivoActualizadoAt" TIMESTAMP(3) NOT NULL,
    "piezasPorPaquete" INTEGER,
    "existenciaPiezas" INTEGER,
    "sugerenciaPiezas" INTEGER,
    "opcional" BOOLEAN NOT NULL DEFAULT false,
    "decisionPiezas" INTEGER,

    CONSTRAINT "DetallePropuestaInsumo_pkey" PRIMARY KEY ("propuestaId","insumoId")
);

-- CreateIndex
CREATE INDEX "DetallePropuestaInsumo_insumoId_idx" ON "DetallePropuestaInsumo"("insumoId");

-- AddForeignKey
ALTER TABLE "DetallePropuestaInsumo" ADD CONSTRAINT "DetallePropuestaInsumo_propuestaId_fkey" FOREIGN KEY ("propuestaId") REFERENCES "PropuestaAbastecimiento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetallePropuestaInsumo" ADD CONSTRAINT "DetallePropuestaInsumo_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Fase B3: un renglón opcional no se precarga; los insumos se cuentan en piezas.
ALTER TABLE "DetallePropuestaAbastecimiento" ADD CONSTRAINT "DetallePropuestaAbastecimiento_minimo_check" CHECK ("minimoLitros" IS NULL OR "minimoLitros" >= 0);
ALTER TABLE "DetallePropuestaInsumo"
  ADD CONSTRAINT "DetallePropuestaInsumo_nonnegative_check" CHECK (
    "minimo" >= 0 AND "maximo" >= "minimo" AND ("piezasPorPaquete" IS NULL OR "piezasPorPaquete" > 0)
    AND ("existenciaPiezas" IS NULL OR "existenciaPiezas" >= 0)
    AND ("sugerenciaPiezas" IS NULL OR "sugerenciaPiezas" >= 0)
    AND ("decisionPiezas" IS NULL OR "decisionPiezas" >= 0)
  ),
  ADD CONSTRAINT "DetallePropuestaInsumo_reference_state_check" CHECK (
    ("estadoReferencia" = 'DISPONIBLE' AND "existenciaPiezas" IS NOT NULL AND "sugerenciaPiezas" IS NOT NULL)
    OR ("estadoReferencia" = 'SIN_DATOS' AND "existenciaPiezas" IS NULL AND "sugerenciaPiezas" IS NULL AND "opcional" = false)
  );
