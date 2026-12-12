-- CreateEnum
CREATE TYPE "TipoMovimientoMateriaPrima" AS ENUM ('COMPRA', 'CANCELACION_COMPRA', 'CONTEO', 'LOTE_YOGURT_BASE', 'SABORIZADO');

-- AlterTable
ALTER TABLE "LoteYogurtBase" ADD COLUMN     "lecheMateriaPrimaId" INTEGER,
ADD COLUMN     "litrosLeche" DECIMAL(14,3),
ADD COLUMN     "natasKg" DECIMAL(14,3);

-- CreateTable
CREATE TABLE "MovimientoMateriaPrima" (
    "id" SERIAL NOT NULL,
    "materiaPrimaId" INTEGER NOT NULL,
    "tipo" "TipoMovimientoMateriaPrima" NOT NULL,
    "cantidad" DECIMAL(14,4) NOT NULL,
    "compraId" INTEGER,
    "conteoId" INTEGER,
    "loteId" INTEGER,
    "acondicionamientoId" INTEGER,
    "nota" TEXT,
    "actorUsuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimientoMateriaPrima_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConteoMateriaPrima" (
    "id" SERIAL NOT NULL,
    "nota" TEXT,
    "actorUsuarioId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConteoMateriaPrima_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DetalleConteoMateriaPrima" (
    "id" SERIAL NOT NULL,
    "conteoId" INTEGER NOT NULL,
    "materiaPrimaId" INTEGER NOT NULL,
    "contado" DECIMAL(14,4) NOT NULL,
    "sistema" DECIMAL(14,4) NOT NULL,

    CONSTRAINT "DetalleConteoMateriaPrima_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecetaSaborizado" (
    "saborId" INTEGER NOT NULL,
    "materiaPrimaId" INTEGER NOT NULL,
    "cantidadPorLitro" DECIMAL(12,4) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecetaSaborizado_pkey" PRIMARY KEY ("saborId","materiaPrimaId")
);

-- CreateIndex
CREATE INDEX "MovimientoMateriaPrima_materiaPrimaId_createdAt_idx" ON "MovimientoMateriaPrima"("materiaPrimaId", "createdAt");

-- CreateIndex
CREATE INDEX "MovimientoMateriaPrima_compraId_idx" ON "MovimientoMateriaPrima"("compraId");

-- CreateIndex
CREATE INDEX "MovimientoMateriaPrima_loteId_idx" ON "MovimientoMateriaPrima"("loteId");

-- CreateIndex
CREATE INDEX "MovimientoMateriaPrima_acondicionamientoId_idx" ON "MovimientoMateriaPrima"("acondicionamientoId");

-- CreateIndex
CREATE UNIQUE INDEX "DetalleConteoMateriaPrima_conteoId_materiaPrimaId_key" ON "DetalleConteoMateriaPrima"("conteoId", "materiaPrimaId");

-- AddForeignKey
ALTER TABLE "LoteYogurtBase" ADD CONSTRAINT "LoteYogurtBase_lecheMateriaPrimaId_fkey" FOREIGN KEY ("lecheMateriaPrimaId") REFERENCES "MateriaPrima"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoMateriaPrima" ADD CONSTRAINT "MovimientoMateriaPrima_materiaPrimaId_fkey" FOREIGN KEY ("materiaPrimaId") REFERENCES "MateriaPrima"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoMateriaPrima" ADD CONSTRAINT "MovimientoMateriaPrima_compraId_fkey" FOREIGN KEY ("compraId") REFERENCES "Compra"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoMateriaPrima" ADD CONSTRAINT "MovimientoMateriaPrima_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoMateriaPrima"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoMateriaPrima" ADD CONSTRAINT "MovimientoMateriaPrima_loteId_fkey" FOREIGN KEY ("loteId") REFERENCES "LoteYogurtBase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoMateriaPrima" ADD CONSTRAINT "MovimientoMateriaPrima_acondicionamientoId_fkey" FOREIGN KEY ("acondicionamientoId") REFERENCES "AcondicionamientoYogurtBase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoMateriaPrima" ADD CONSTRAINT "MovimientoMateriaPrima_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConteoMateriaPrima" ADD CONSTRAINT "ConteoMateriaPrima_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleConteoMateriaPrima" ADD CONSTRAINT "DetalleConteoMateriaPrima_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoMateriaPrima"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleConteoMateriaPrima" ADD CONSTRAINT "DetalleConteoMateriaPrima_materiaPrimaId_fkey" FOREIGN KEY ("materiaPrimaId") REFERENCES "MateriaPrima"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecetaSaborizado" ADD CONSTRAINT "RecetaSaborizado_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecetaSaborizado" ADD CONSTRAINT "RecetaSaborizado_materiaPrimaId_fkey" FOREIGN KEY ("materiaPrimaId") REFERENCES "MateriaPrima"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Leche y natas del lote: la leche va con su materia prima; lotes anteriores quedan sin dato.
ALTER TABLE "LoteYogurtBase" ADD CONSTRAINT "LoteYogurtBase_leche_check" CHECK (
  ("lecheMateriaPrimaId" IS NULL) = ("litrosLeche" IS NULL) AND ("litrosLeche" IS NULL OR "litrosLeche" > 0) AND ("natasKg" IS NULL OR "natasKg" >= 0)
);

-- Cada movimiento lleva la referencia de su origen y el signo que le corresponde.
ALTER TABLE "MovimientoMateriaPrima" ADD CONSTRAINT "MovimientoMateriaPrima_origen_check" CHECK (
  ("tipo" = 'COMPRA' AND "cantidad" > 0 AND "compraId" IS NOT NULL AND "conteoId" IS NULL AND "loteId" IS NULL AND "acondicionamientoId" IS NULL)
  OR ("tipo" = 'CANCELACION_COMPRA' AND "cantidad" < 0 AND "compraId" IS NOT NULL AND "conteoId" IS NULL AND "loteId" IS NULL AND "acondicionamientoId" IS NULL)
  OR ("tipo" = 'CONTEO' AND "conteoId" IS NOT NULL AND "compraId" IS NULL AND "loteId" IS NULL AND "acondicionamientoId" IS NULL)
  OR ("tipo" = 'LOTE_YOGURT_BASE' AND "cantidad" < 0 AND "loteId" IS NOT NULL AND "compraId" IS NULL AND "conteoId" IS NULL AND "acondicionamientoId" IS NULL)
  OR ("tipo" = 'SABORIZADO' AND "cantidad" < 0 AND "acondicionamientoId" IS NOT NULL AND "compraId" IS NULL AND "conteoId" IS NULL AND "loteId" IS NULL)
);
ALTER TABLE "DetalleConteoMateriaPrima" ADD CONSTRAINT "DetalleConteoMateriaPrima_contado_check" CHECK ("contado" >= 0);
ALTER TABLE "RecetaSaborizado" ADD CONSTRAINT "RecetaSaborizado_cantidad_check" CHECK ("cantidadPorLitro" > 0);

-- El libro, los conteos y sus detalles no se modifican ni se borran.
CREATE FUNCTION "materia_prima_historial_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El historial del inventario de materias primas no se modifica' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "MovimientoMateriaPrima_inmutable" BEFORE UPDATE OR DELETE ON "MovimientoMateriaPrima" FOR EACH ROW EXECUTE FUNCTION "materia_prima_historial_inmutable"();
CREATE TRIGGER "ConteoMateriaPrima_inmutable" BEFORE UPDATE OR DELETE ON "ConteoMateriaPrima" FOR EACH ROW EXECUTE FUNCTION "materia_prima_historial_inmutable"();
CREATE TRIGGER "DetalleConteoMateriaPrima_inmutable" BEFORE UPDATE OR DELETE ON "DetalleConteoMateriaPrima" FOR EACH ROW EXECUTE FUNCTION "materia_prima_historial_inmutable"();
