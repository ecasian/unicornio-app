-- Mitad y mitad: un renglón de venta puede llevar un segundo sabor.
ALTER TABLE "DetalleVentaPos" ADD COLUMN "saborId2" INTEGER, ADD COLUMN "nombreSabor2" TEXT;

CREATE INDEX "DetalleVentaPos_saborId2_idx" ON "DetalleVentaPos"("saborId2");

ALTER TABLE "DetalleVentaPos" ADD CONSTRAINT "DetalleVentaPos_saborId2_fkey" FOREIGN KEY ("saborId2") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DetalleVentaPos" ADD CONSTRAINT "DetalleVentaPos_segundo_sabor_check" CHECK (
  ("saborId2" IS NULL AND "nombreSabor2" IS NULL)
  OR ("saborId" IS NOT NULL AND "saborId2" IS NOT NULL AND "saborId2" <> "saborId" AND "nombreSabor2" IS NOT NULL AND NOT "esRegalo")
);
