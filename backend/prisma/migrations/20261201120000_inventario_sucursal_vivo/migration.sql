-- Fase 5 del POS: inventario de yogurt de cada sucursal en tiempo real.
-- Libro de movimientos en litros por sabor; el saldo es la suma. Arranca con el
-- primer cierre por turno confirmado después de esta migración.

-- Litros de yogurt que descuenta cada unidad vendida; NULL = no descuenta.
ALTER TABLE "ProductoPos" ADD COLUMN "litrosYogurt" DECIMAL(6,3);
ALTER TABLE "ProductoPos" ADD CONSTRAINT "ProductoPos_litrosYogurt_check"
  CHECK ("litrosYogurt" IS NULL OR ("litrosYogurt" > 0 AND "litrosYogurt" <= 5));

-- Valores iniciales del borrador de requerimientos (editables en el ERP).
UPDATE "ProductoPos" SET "litrosYogurt" = 0.290 WHERE "nombre" = 'Vaso chico 290 ml';
UPDATE "ProductoPos" SET "litrosYogurt" = 0.350 WHERE "nombre" = 'Vaso mediano 350 ml';
UPDATE "ProductoPos" SET "litrosYogurt" = 0.470 WHERE "nombre" = 'Vaso grande 470 ml';
UPDATE "ProductoPos" SET "litrosYogurt" = 0.500 WHERE "categoria" = 'MEDIO_LITRO' AND "requiereSabor";
UPDATE "ProductoPos" SET "litrosYogurt" = 1.000 WHERE "categoria" = 'LITRO' AND "requiereSabor";

CREATE TYPE "TipoMovimientoSucursal" AS ENUM ('CONTEO_INICIAL', 'TRASPASO_RECIBIDO', 'VENTA', 'CANCELACION_VENTA', 'AJUSTE_CONTEO');

CREATE TABLE "MovimientoInventarioSucursal" (
  "id" SERIAL NOT NULL,
  "sucursalId" INTEGER NOT NULL,
  "saborId" INTEGER NOT NULL,
  "tipo" "TipoMovimientoSucursal" NOT NULL,
  "litros" DECIMAL(14,3) NOT NULL,
  -- Momento del hecho (hora de la venta en la tablet, del cierre o de la recepción).
  "ocurridoAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reporteId" INTEGER,
  "traspasoId" INTEGER,
  "ventaId" INTEGER,
  "cancelacionId" INTEGER,
  CONSTRAINT "MovimientoInventarioSucursal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MovimientoInventarioSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioSucursal_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioSucursal_reporteId_fkey" FOREIGN KEY ("reporteId") REFERENCES "ReporteInventarioSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioSucursal_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioSucursal_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "VentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioSucursal_cancelacionId_fkey" FOREIGN KEY ("cancelacionId") REFERENCES "CancelacionVentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Cada tipo lleva exactamente su referencia y el signo que le corresponde.
  -- AJUSTE_CONTEO puede llevar ventaId: compensa una venta que llegó después del cierre.
  CONSTRAINT "MovimientoInventarioSucursal_referencia_check" CHECK (
    ("tipo" = 'CONTEO_INICIAL' AND "reporteId" IS NOT NULL AND "traspasoId" IS NULL AND "ventaId" IS NULL AND "cancelacionId" IS NULL AND "litros" >= 0)
    OR ("tipo" = 'TRASPASO_RECIBIDO' AND "traspasoId" IS NOT NULL AND "reporteId" IS NULL AND "ventaId" IS NULL AND "cancelacionId" IS NULL AND "litros" > 0)
    OR ("tipo" = 'VENTA' AND "ventaId" IS NOT NULL AND "reporteId" IS NULL AND "traspasoId" IS NULL AND "cancelacionId" IS NULL AND "litros" < 0)
    OR ("tipo" = 'CANCELACION_VENTA' AND "cancelacionId" IS NOT NULL AND "ventaId" IS NOT NULL AND "reporteId" IS NULL AND "traspasoId" IS NULL AND "litros" > 0)
    OR ("tipo" = 'AJUSTE_CONTEO' AND "reporteId" IS NOT NULL AND "traspasoId" IS NULL AND "cancelacionId" IS NULL)
  )
);

CREATE INDEX "MovimientoInventarioSucursal_sucursalId_saborId_ocurridoAt_idx" ON "MovimientoInventarioSucursal"("sucursalId", "saborId", "ocurridoAt");
CREATE INDEX "MovimientoInventarioSucursal_sucursalId_ocurridoAt_idx" ON "MovimientoInventarioSucursal"("sucursalId", "ocurridoAt");
CREATE INDEX "MovimientoInventarioSucursal_reporteId_idx" ON "MovimientoInventarioSucursal"("reporteId");
CREATE INDEX "MovimientoInventarioSucursal_ventaId_idx" ON "MovimientoInventarioSucursal"("ventaId");

-- Idempotencia: un mismo hecho no descuenta ni acredita dos veces.
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_inicial_key" ON "MovimientoInventarioSucursal"("sucursalId", "saborId") WHERE "tipo" = 'CONTEO_INICIAL';
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_conteo_key" ON "MovimientoInventarioSucursal"("reporteId", "saborId") WHERE "tipo" IN ('CONTEO_INICIAL', 'AJUSTE_CONTEO') AND "ventaId" IS NULL;
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_compensacion_key" ON "MovimientoInventarioSucursal"("reporteId", "saborId", "ventaId") WHERE "tipo" = 'AJUSTE_CONTEO' AND "ventaId" IS NOT NULL;
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_traspaso_key" ON "MovimientoInventarioSucursal"("traspasoId", "saborId") WHERE "tipo" = 'TRASPASO_RECIBIDO';
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_venta_key" ON "MovimientoInventarioSucursal"("ventaId", "saborId") WHERE "tipo" = 'VENTA';
CREATE UNIQUE INDEX "MovimientoInventarioSucursal_cancelacion_key" ON "MovimientoInventarioSucursal"("cancelacionId", "saborId") WHERE "tipo" = 'CANCELACION_VENTA';

-- Append-only: los movimientos no se modifican ni se borran.
CREATE FUNCTION "inventario_sucursal_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Los movimientos del inventario de sucursal no se modifican ni se borran' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "MovimientoInventarioSucursal_inmutable" BEFORE UPDATE OR DELETE ON "MovimientoInventarioSucursal" FOR EACH ROW EXECUTE FUNCTION "inventario_sucursal_inmutable"();
CREATE TRIGGER "MovimientoInventarioSucursal_sin_truncate" BEFORE TRUNCATE ON "MovimientoInventarioSucursal" FOR EACH STATEMENT EXECUTE FUNCTION "inventario_sucursal_inmutable"();

-- Permiso para editar los litros por producto: reutiliza pos:manage. Consulta: inventario-sucursales:read.
