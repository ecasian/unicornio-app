-- Hielitos, cereales y extras en el inventario de sucursal: el catálogo de insumos gana una clase. Las clases
-- distintas de INSUMO usan el mismo mínimo y máximo por sucursal, conteo en el cierre, libro de sucursal, traspasos,
-- propuesta y requisiciones, pero no llevan inventario en producción.

-- CreateEnum
CREATE TYPE "ClaseInsumo" AS ENUM ('INSUMO', 'HIELITO', 'CEREAL', 'EXTRA');

-- AlterTable
ALTER TABLE "Insumo" ADD COLUMN     "clase" "ClaseInsumo" NOT NULL DEFAULT 'INSUMO',
ADD COLUMN     "saborId" INTEGER;

-- AddForeignKey
ALTER TABLE "Insumo" ADD CONSTRAINT "Insumo_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de datos.
-- Un hielito por sabor; solo los hielitos llevan sabor y solo los insumos llevan mínimo de producción.
CREATE UNIQUE INDEX "Insumo_hielito_sabor_key" ON "Insumo"("saborId") WHERE "saborId" IS NOT NULL;
ALTER TABLE "Insumo" ADD CONSTRAINT "Insumo_clase_check" CHECK (
  ("clase" = 'HIELITO') = ("saborId" IS NOT NULL)
  AND ("clase" = 'INSUMO' OR "minimoProduccion" IS NULL)
);

-- La clase y el sabor no cambian después de crearse.
CREATE FUNCTION "insumo_clase_fija"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."clase" IS DISTINCT FROM OLD."clase" OR NEW."saborId" IS DISTINCT FROM OLD."saborId" THEN
    RAISE EXCEPTION 'La clase y el sabor de un artículo no cambian';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Insumo_clase_fija" BEFORE UPDATE ON "Insumo" FOR EACH ROW EXECUTE FUNCTION "insumo_clase_fija"();

-- Solo los insumos llevan inventario en producción (libro, conteos y compras).
CREATE FUNCTION "insumo_solo_produccion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."insumoId" IS NOT NULL AND (SELECT "clase" FROM "Insumo" WHERE "id" = NEW."insumoId") <> 'INSUMO' THEN
    RAISE EXCEPTION 'El artículo % no lleva inventario en producción', NEW."insumoId";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "MovimientoInsumoProduccion_solo_insumos" BEFORE INSERT ON "MovimientoInsumoProduccion" FOR EACH ROW EXECUTE FUNCTION "insumo_solo_produccion"();
CREATE TRIGGER "DetalleConteoInsumoProduccion_solo_insumos" BEFORE INSERT ON "DetalleConteoInsumoProduccion" FOR EACH ROW EXECUTE FUNCTION "insumo_solo_produccion"();
CREATE TRIGGER "Compra_solo_insumos" BEFORE INSERT ON "Compra" FOR EACH ROW EXECUTE FUNCTION "insumo_solo_produccion"();

-- Los hielitos se descuentan por el sabor del renglón vendido, no por receta.
CREATE FUNCTION "receta_sin_hielitos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "clase" FROM "Insumo" WHERE "id" = NEW."insumoId") = 'HIELITO' THEN
    RAISE EXCEPTION 'Los hielitos no van en receta: se descuentan por el sabor vendido';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "RecetaInsumoProducto_sin_hielitos" BEFORE INSERT OR UPDATE ON "RecetaInsumoProducto" FOR EACH ROW EXECUTE FUNCTION "receta_sin_hielitos"();
