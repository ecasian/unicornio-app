-- Catálogo de promociones del POS (autorizado por el desarrollador). La promoción 2x1 en hielitos pasa a ser una
-- fila del catálogo ligada a la categoría «Hielitos»; las ventas con descuento ya registradas se desglosan en ella.
-- CreateEnum
CREATE TYPE "TipoPromocionPos" AS ENUM ('NXM', 'PORCENTAJE', 'PRECIO_ESPECIAL');

-- CreateTable
CREATE TABLE "PromocionPos" (
    "id" SERIAL NOT NULL,
    "nombre" VARCHAR(60) NOT NULL,
    "tipo" "TipoPromocionPos" NOT NULL,
    "lleva" INTEGER,
    "paga" INTEGER,
    "porcentaje" INTEGER,
    "precio" DECIMAL(10,2),
    "dias" INTEGER[],
    "desde" DATE,
    "hasta" DATE,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PromocionPos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromocionPosProducto" (
    "promocionId" INTEGER NOT NULL,
    "productoId" INTEGER NOT NULL,

    CONSTRAINT "PromocionPosProducto_pkey" PRIMARY KEY ("promocionId","productoId")
);

-- CreateTable
CREATE TABLE "PromocionPosCategoria" (
    "promocionId" INTEGER NOT NULL,
    "categoriaId" INTEGER NOT NULL,

    CONSTRAINT "PromocionPosCategoria_pkey" PRIMARY KEY ("promocionId","categoriaId")
);

-- CreateTable
CREATE TABLE "PromocionPosSucursal" (
    "promocionId" INTEGER NOT NULL,
    "sucursalId" INTEGER NOT NULL,

    CONSTRAINT "PromocionPosSucursal_pkey" PRIMARY KEY ("promocionId","sucursalId")
);

-- CreateTable
CREATE TABLE "DescuentoPromocionVentaPos" (
    "id" SERIAL NOT NULL,
    "ventaId" INTEGER NOT NULL,
    "promocionId" INTEGER NOT NULL,
    "nombrePromocion" VARCHAR(60) NOT NULL,
    "unidades" INTEGER NOT NULL,
    "descuento" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "DescuentoPromocionVentaPos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PromocionPos_nombre_key" ON "PromocionPos"("nombre");

-- CreateIndex
CREATE INDEX "PromocionPos_activo_idx" ON "PromocionPos"("activo");

-- CreateIndex
CREATE INDEX "PromocionPosProducto_productoId_idx" ON "PromocionPosProducto"("productoId");

-- CreateIndex
CREATE INDEX "PromocionPosCategoria_categoriaId_idx" ON "PromocionPosCategoria"("categoriaId");

-- CreateIndex
CREATE INDEX "PromocionPosSucursal_sucursalId_idx" ON "PromocionPosSucursal"("sucursalId");

-- CreateIndex
CREATE INDEX "DescuentoPromocionVentaPos_promocionId_idx" ON "DescuentoPromocionVentaPos"("promocionId");

-- CreateIndex
CREATE UNIQUE INDEX "DescuentoPromocionVentaPos_ventaId_promocionId_key" ON "DescuentoPromocionVentaPos"("ventaId", "promocionId");

-- AddForeignKey
ALTER TABLE "PromocionPosProducto" ADD CONSTRAINT "PromocionPosProducto_promocionId_fkey" FOREIGN KEY ("promocionId") REFERENCES "PromocionPos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromocionPosProducto" ADD CONSTRAINT "PromocionPosProducto_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromocionPosCategoria" ADD CONSTRAINT "PromocionPosCategoria_promocionId_fkey" FOREIGN KEY ("promocionId") REFERENCES "PromocionPos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromocionPosCategoria" ADD CONSTRAINT "PromocionPosCategoria_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "CategoriaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromocionPosSucursal" ADD CONSTRAINT "PromocionPosSucursal_promocionId_fkey" FOREIGN KEY ("promocionId") REFERENCES "PromocionPos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromocionPosSucursal" ADD CONSTRAINT "PromocionPosSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DescuentoPromocionVentaPos" ADD CONSTRAINT "DescuentoPromocionVentaPos_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "VentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DescuentoPromocionVentaPos" ADD CONSTRAINT "DescuentoPromocionVentaPos_promocionId_fkey" FOREIGN KEY ("promocionId") REFERENCES "PromocionPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de cada tipo.
ALTER TABLE "PromocionPos" ADD CONSTRAINT "PromocionPos_tipo_check" CHECK (
  ("tipo" = 'NXM' AND "lleva" BETWEEN 2 AND 10 AND "paga" >= 1 AND "paga" < "lleva" AND "porcentaje" IS NULL AND "precio" IS NULL)
  OR ("tipo" = 'PORCENTAJE' AND "porcentaje" BETWEEN 1 AND 100 AND "lleva" IS NULL AND "paga" IS NULL AND "precio" IS NULL)
  OR ("tipo" = 'PRECIO_ESPECIAL' AND "precio" >= 0 AND "lleva" IS NULL AND "paga" IS NULL AND "porcentaje" IS NULL)
);
ALTER TABLE "PromocionPos" ADD CONSTRAINT "PromocionPos_dias_check" CHECK (
  cardinality("dias") BETWEEN 1 AND 7 AND "dias" <@ ARRAY[0,1,2,3,4,5,6]
);
ALTER TABLE "PromocionPos" ADD CONSTRAINT "PromocionPos_fechas_check" CHECK ("desde" IS NULL OR "hasta" IS NULL OR "desde" <= "hasta");
ALTER TABLE "DescuentoPromocionVentaPos" ADD CONSTRAINT "DescuentoPromocionVentaPos_montos_check" CHECK ("descuento" > 0 AND "unidades" > 0);

-- El desglose de una venta no se modifica.
CREATE TRIGGER "DescuentoPromocionVentaPos_inmutable" BEFORE UPDATE ON "DescuentoPromocionVentaPos" FOR EACH ROW EXECUTE FUNCTION "pos_venta_inmutable"();

-- La promoción vigente: 2x1 en hielitos, todos los días, en todas las sucursales.
INSERT INTO "PromocionPos" ("nombre", "tipo", "lleva", "paga", "dias", "updatedAt")
VALUES ('2x1 en hielitos', 'NXM', 2, 1, ARRAY[0,1,2,3,4,5,6], CURRENT_TIMESTAMP);
INSERT INTO "PromocionPosCategoria" ("promocionId", "categoriaId")
SELECT p."id", c."id" FROM "PromocionPos" p CROSS JOIN "CategoriaPos" c WHERE p."nombre" = '2x1 en hielitos' AND c."icono" = 'HIELITO';
-- Hielitos que estén en otra categoría.
INSERT INTO "PromocionPosProducto" ("promocionId", "productoId")
SELECT p."id", pr."id" FROM "PromocionPos" p CROSS JOIN "ProductoPos" pr
WHERE p."nombre" = '2x1 en hielitos' AND pr."esHielito"
  AND NOT EXISTS (SELECT 1 FROM "PromocionPosCategoria" pc WHERE pc."promocionId" = p."id" AND pc."categoriaId" = pr."categoriaId");

-- Ventas anteriores: su descuento fue el 2x1 en hielitos.
INSERT INTO "DescuentoPromocionVentaPos" ("ventaId", "promocionId", "nombrePromocion", "unidades", "descuento")
SELECT v."id", p."id", p."nombre",
  GREATEST(1, COALESCE((SELECT SUM(d."cantidad") FROM "DetalleVentaPos" d JOIN "ProductoPos" pr ON pr."id" = d."productoId" WHERE d."ventaId" = v."id" AND pr."esHielito" AND NOT d."esRegalo"), 0)::int),
  v."descuento"
FROM "VentaPos" v CROSS JOIN "PromocionPos" p
WHERE v."descuento" > 0 AND p."nombre" = '2x1 en hielitos';
