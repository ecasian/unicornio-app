-- Categorías del POS como catálogo (autorizado por el desarrollador): se crean, ordenan y desactivan en el ERP.
-- Las siete categorías fijas pasan al catálogo con el mismo nombre que mostraba la tablet; cada producto
-- conserva la suya. Lo que dependía de la categoría «HIELITO» pasa a la casilla esHielito del producto.
CREATE TYPE "IconoCategoriaPos" AS ENUM ('VASO', 'MEDIO_LITRO', 'LITRO', 'HIELITO', 'CEREAL', 'EXTRA', 'PEDIDO', 'BEBIDA', 'POSTRE', 'PAQUETE');

CREATE TABLE "CategoriaPos" (
    "id" SERIAL NOT NULL,
    "nombre" VARCHAR(40) NOT NULL,
    "icono" "IconoCategoriaPos" NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CategoriaPos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CategoriaPos_nombre_key" ON "CategoriaPos"("nombre");
CREATE INDEX "CategoriaPos_activo_orden_idx" ON "CategoriaPos"("activo", "orden");

INSERT INTO "CategoriaPos" ("nombre", "icono", "orden", "updatedAt") VALUES
  ('Vasos', 'VASO', 10, CURRENT_TIMESTAMP),
  ('½ litro', 'MEDIO_LITRO', 20, CURRENT_TIMESTAMP),
  ('Litro', 'LITRO', 30, CURRENT_TIMESTAMP),
  ('Hielitos', 'HIELITO', 40, CURRENT_TIMESTAMP),
  ('Cereales', 'CEREAL', 50, CURRENT_TIMESTAMP),
  ('Extras', 'EXTRA', 60, CURRENT_TIMESTAMP),
  ('Pedidos', 'PEDIDO', 70, CURRENT_TIMESTAMP);

ALTER TABLE "ProductoPos" ADD COLUMN "categoriaId" INTEGER, ADD COLUMN "esHielito" BOOLEAN NOT NULL DEFAULT false;

UPDATE "ProductoPos" p SET "categoriaId" = c."id"
FROM "CategoriaPos" c
WHERE c."icono"::text = CASE p."categoria" WHEN 'PEDIDO_ANTICIPADO' THEN 'PEDIDO' ELSE p."categoria"::text END;

UPDATE "ProductoPos" SET "esHielito" = true WHERE "categoria" = 'HIELITO';

ALTER TABLE "ProductoPos" ALTER COLUMN "categoriaId" SET NOT NULL;
ALTER TABLE "ProductoPos" ADD CONSTRAINT "ProductoPos_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "CategoriaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "ProductoPos_activo_categoria_orden_idx";
ALTER TABLE "ProductoPos" DROP COLUMN "categoria";
DROP TYPE "CategoriaProductoPos";
CREATE INDEX "ProductoPos_activo_categoriaId_orden_idx" ON "ProductoPos"("activo", "categoriaId", "orden");
