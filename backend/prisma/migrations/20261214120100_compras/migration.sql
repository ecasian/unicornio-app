-- Compras (2 de 2): catálogo de materias primas y registro de compras de materias primas e insumos.

-- CreateEnum
CREATE TYPE "UnidadCompra" AS ENUM ('KILO', 'GRAMO', 'PIEZA', 'LITRO');

-- CreateEnum
CREATE TYPE "TipoDescuentoCompra" AS ENUM ('PORCENTAJE', 'MONTO');

-- AlterTable
ALTER TABLE "MovimientoInsumoProduccion" ADD COLUMN "compraId" INTEGER;

-- CreateTable
CREATE TABLE "MateriaPrima" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "unidad" "UnidadCompra" NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MateriaPrima_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Compra" (
    "id" SERIAL NOT NULL,
    "fecha" DATE NOT NULL,
    "proveedor" TEXT NOT NULL,
    "nota" TEXT,
    "materiaPrimaId" INTEGER,
    "insumoId" INTEGER,
    "nombreProducto" TEXT NOT NULL,
    "cantidad" DECIMAL(12,3) NOT NULL,
    "unidad" "UnidadCompra" NOT NULL,
    "precioUnitario" DECIMAL(12,4) NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "descuentoTipo" "TipoDescuentoCompra",
    "descuentoValor" DECIMAL(12,2),
    "descuento" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL,
    "actorUsuarioId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Compra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CancelacionCompra" (
    "id" SERIAL NOT NULL,
    "compraId" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "actorUsuarioId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CancelacionCompra_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MateriaPrima_nombre_key" ON "MateriaPrima"("nombre");
CREATE INDEX "Compra_fecha_idx" ON "Compra"("fecha");
CREATE INDEX "Compra_materiaPrimaId_fecha_idx" ON "Compra"("materiaPrimaId", "fecha");
CREATE INDEX "Compra_insumoId_fecha_idx" ON "Compra"("insumoId", "fecha");
CREATE UNIQUE INDEX "CancelacionCompra_compraId_key" ON "CancelacionCompra"("compraId");
CREATE INDEX "MovimientoInsumoProduccion_compraId_idx" ON "MovimientoInsumoProduccion"("compraId");

-- AddForeignKey
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_compraId_fkey" FOREIGN KEY ("compraId") REFERENCES "Compra"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_materiaPrimaId_fkey" FOREIGN KEY ("materiaPrimaId") REFERENCES "MateriaPrima"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CancelacionCompra" ADD CONSTRAINT "CancelacionCompra_compraId_fkey" FOREIGN KEY ("compraId") REFERENCES "Compra"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CancelacionCompra" ADD CONSTRAINT "CancelacionCompra_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reglas de datos.
ALTER TABLE "MateriaPrima" ADD CONSTRAINT "MateriaPrima_nombre_check" CHECK (btrim("nombre") <> '');
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_producto_check" CHECK (("materiaPrimaId" IS NULL) <> ("insumoId" IS NULL));
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_insumo_piezas_check" CHECK ("insumoId" IS NULL OR ("unidad" = 'PIEZA' AND "cantidad" = trunc("cantidad")));
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_texto_check" CHECK (btrim("proveedor") <> '' AND btrim("nombreProducto") <> '');
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_montos_check" CHECK (
  "cantidad" > 0 AND "precioUnitario" >= 0 AND "subtotal" >= 0
  AND "descuento" >= 0 AND "descuento" <= "subtotal" AND "total" = "subtotal" - "descuento"
);
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_descuento_check" CHECK (
  ("descuentoTipo" IS NULL AND "descuentoValor" IS NULL AND "descuento" = 0)
  OR ("descuentoTipo" = 'PORCENTAJE' AND "descuentoValor" > 0 AND "descuentoValor" <= 100)
  OR ("descuentoTipo" = 'MONTO' AND "descuentoValor" > 0 AND "descuentoValor" = "descuento")
);
ALTER TABLE "CancelacionCompra" ADD CONSTRAINT "CancelacionCompra_motivo_check" CHECK (btrim("motivo") <> '');

-- Los movimientos de compra llevan su compra: la compra suma piezas y su cancelación las resta.
ALTER TABLE "MovimientoInsumoProduccion" DROP CONSTRAINT "MovimientoInsumoProduccion_piezas_check";
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_piezas_check" CHECK (
  "piezas" <> 0 AND ("tipo" <> 'ENTRADA' OR "piezas" > 0) AND ("tipo" <> 'CONTEO' OR "conteoId" IS NOT NULL)
  AND ("tipo" <> 'COMPRA' OR ("piezas" > 0 AND "compraId" IS NOT NULL))
  AND ("tipo" <> 'CANCELACION_COMPRA' OR ("piezas" < 0 AND "compraId" IS NOT NULL))
);

-- Las compras y sus cancelaciones no se modifican ni se borran.
CREATE FUNCTION "compra_historial_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El historial de compras no se modifica' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "Compra_inmutable" BEFORE UPDATE OR DELETE ON "Compra" FOR EACH ROW EXECUTE FUNCTION "compra_historial_inmutable"();
CREATE TRIGGER "CancelacionCompra_inmutable" BEFORE UPDATE OR DELETE ON "CancelacionCompra" FOR EACH ROW EXECUTE FUNCTION "compra_historial_inmutable"();

-- Permisos: solo los administradores registran compras y ven sus reportes.
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('compras:read', 'Consultar las compras y descargar sus reportes'),
  ('compras:manage', 'Administrar materias primas y registrar o cancelar compras');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" IN ('compras:read', 'compras:manage')
WHERE r."codigo" = 'ADMIN_GENERAL';
