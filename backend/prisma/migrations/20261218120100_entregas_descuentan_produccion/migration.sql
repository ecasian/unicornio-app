-- Lo entregado a tiendas externas se descuenta del inventario de producción al guardar la entrega
-- de la visita (ENTREGA_TIENDA); una corrección del mismo día registra solo la diferencia
-- (AJUSTE_ENTREGA_TIENDA). Solo descuentan las entregas nuevas registradas con el conteo inicial
-- de producción ya hecho: las anteriores quedan con descuentaProduccion = false.
ALTER TABLE "EntregaVisita" ADD COLUMN "descuentaProduccion" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "MovimientoInventarioProduccion" ADD COLUMN "entregaVisitaId" INTEGER;

CREATE INDEX "MovimientoInventarioProduccion_entregaVisitaId_idx" ON "MovimientoInventarioProduccion"("entregaVisitaId");
-- Cada versión de la entrega registra a lo más un movimiento por sabor.
CREATE UNIQUE INDEX "MovimientoInventarioProduccion_entrega_sabor_key" ON "MovimientoInventarioProduccion"("entregaVisitaId", "saborId") WHERE "entregaVisitaId" IS NOT NULL;

ALTER TABLE "MovimientoInventarioProduccion" ADD CONSTRAINT "MovimientoInventarioProduccion_entregaVisitaId_fkey" FOREIGN KEY ("entregaVisitaId") REFERENCES "EntregaVisita"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cada movimiento lleva exactamente la referencia de su tipo; la salida por entrega siempre resta.
ALTER TABLE "MovimientoInventarioProduccion" DROP CONSTRAINT "MovimientoInventarioProduccion_referencia_check";
ALTER TABLE "MovimientoInventarioProduccion" ADD CONSTRAINT "MovimientoInventarioProduccion_referencia_check" CHECK (
  ("tipo" = 'CONTEO' AND "conteoId" IS NOT NULL AND "acondicionamientoId" IS NULL AND "traspasoId" IS NULL AND "entregaVisitaId" IS NULL)
  OR ("tipo" = 'SABORIZADO' AND "acondicionamientoId" IS NOT NULL AND "conteoId" IS NULL AND "traspasoId" IS NULL AND "entregaVisitaId" IS NULL)
  OR ("tipo" IN ('TRASPASO_SALIDA', 'AJUSTE_TRASPASO', 'CANCELACION_TRASPASO') AND "traspasoId" IS NOT NULL AND "conteoId" IS NULL AND "acondicionamientoId" IS NULL AND "entregaVisitaId" IS NULL)
  OR ("tipo" IN ('ENTREGA_TIENDA', 'AJUSTE_ENTREGA_TIENDA') AND "entregaVisitaId" IS NOT NULL AND "conteoId" IS NULL AND "acondicionamientoId" IS NULL AND "traspasoId" IS NULL)
);
ALTER TABLE "MovimientoInventarioProduccion" ADD CONSTRAINT "MovimientoInventarioProduccion_entrega_signo_check" CHECK (
  "tipo" <> 'ENTREGA_TIENDA' OR "litros" < 0
);

-- Solo una entrega que descuenta puede tener movimientos de producción.
CREATE FUNCTION "movimiento_produccion_entrega_check"() RETURNS trigger AS $$
BEGIN
  IF NEW."entregaVisitaId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "EntregaVisita" WHERE "id" = NEW."entregaVisitaId" AND "descuentaProduccion"
  ) THEN
    RAISE EXCEPTION 'La entrega % no descuenta del inventario de producción', NEW."entregaVisitaId";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "MovimientoInventarioProduccion_entrega_check" BEFORE INSERT ON "MovimientoInventarioProduccion"
  FOR EACH ROW EXECUTE FUNCTION "movimiento_produccion_entrega_check"();
