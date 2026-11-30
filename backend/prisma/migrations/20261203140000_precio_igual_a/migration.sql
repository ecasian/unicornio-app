-- POS fase 7: un producto puede cobrar lo mismo que otro en cada sucursal (p. ej. litro sin azúcar = litro en
-- envase, que en San Fernando tiene otro precio). Toma el precio de esa sucursal o, si no tiene, el base.
ALTER TABLE "ProductoPos" ADD COLUMN "precioIgualAId" INTEGER;
ALTER TABLE "ProductoPos" ADD CONSTRAINT "ProductoPos_precioIgualAId_fkey" FOREIGN KEY ("precioIgualAId") REFERENCES "ProductoPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductoPos" ADD CONSTRAINT "ProductoPos_precioIgualA_check" CHECK ("precioIgualAId" IS NULL OR "precioIgualAId" <> "id");

-- El litro sin azúcar sobre pedido sigue al litro en envase del mostrador (el que suma para el regalo).
UPDATE "ProductoPos" s SET "precioIgualAId" = (
  SELECT p."id" FROM "ProductoPos" p WHERE p."categoria" = 'LITRO' AND p."cuentaParaRegalo" AND p."activo" ORDER BY p."orden", p."id" LIMIT 1
)
WHERE s."nombre" = 'Litro sin azúcar (sobre pedido)' AND s."precioIgualAId" IS NULL;
