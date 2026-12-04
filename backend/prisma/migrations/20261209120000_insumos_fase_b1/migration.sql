-- Insumos, fase B1: recetas por producto, conteo de insumos en el cierre de turno y libro de insumos de
-- cada sucursal (la venta descuenta y la cancelación regresa).

-- CreateEnum
CREATE TYPE "TipoMovimientoInsumoSucursal" AS ENUM ('CONTEO_INICIAL', 'AJUSTE_CONTEO', 'VENTA', 'CANCELACION_VENTA');

-- CreateTable
CREATE TABLE "RecetaInsumoProducto" (
    "productoId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "piezas" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecetaInsumoProducto_pkey" PRIMARY KEY ("productoId","insumoId")
);

-- CreateTable
CREATE TABLE "ConteoInsumoSucursal" (
    "id" SERIAL NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "turnoCajaId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "contadoAt" TIMESTAMP(3) NOT NULL,
    "sinConexion" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConteoInsumoSucursal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DetalleConteoInsumoSucursal" (
    "conteoId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "piezas" INTEGER NOT NULL,

    CONSTRAINT "DetalleConteoInsumoSucursal_pkey" PRIMARY KEY ("conteoId","insumoId")
);

-- CreateTable
CREATE TABLE "MovimientoInsumoSucursal" (
    "id" SERIAL NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "tipo" "TipoMovimientoInsumoSucursal" NOT NULL,
    "piezas" INTEGER NOT NULL,
    "ocurridoAt" TIMESTAMP(3) NOT NULL,
    "conteoId" INTEGER,
    "ventaId" INTEGER,
    "cancelacionId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimientoInsumoSucursal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecetaInsumoProducto_insumoId_idx" ON "RecetaInsumoProducto"("insumoId");

-- CreateIndex
CREATE UNIQUE INDEX "ConteoInsumoSucursal_turnoCajaId_key" ON "ConteoInsumoSucursal"("turnoCajaId");

-- CreateIndex
CREATE INDEX "MovimientoInsumoSucursal_sucursalId_insumoId_ocurridoAt_idx" ON "MovimientoInsumoSucursal"("sucursalId", "insumoId", "ocurridoAt");

-- CreateIndex
CREATE INDEX "MovimientoInsumoSucursal_ventaId_idx" ON "MovimientoInsumoSucursal"("ventaId");

-- AddForeignKey
ALTER TABLE "RecetaInsumoProducto" ADD CONSTRAINT "RecetaInsumoProducto_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecetaInsumoProducto" ADD CONSTRAINT "RecetaInsumoProducto_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConteoInsumoSucursal" ADD CONSTRAINT "ConteoInsumoSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConteoInsumoSucursal" ADD CONSTRAINT "ConteoInsumoSucursal_turnoCajaId_fkey" FOREIGN KEY ("turnoCajaId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConteoInsumoSucursal" ADD CONSTRAINT "ConteoInsumoSucursal_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleConteoInsumoSucursal" ADD CONSTRAINT "DetalleConteoInsumoSucursal_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoInsumoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleConteoInsumoSucursal" ADD CONSTRAINT "DetalleConteoInsumoSucursal_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoInsumoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "VentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_cancelacionId_fkey" FOREIGN KEY ("cancelacionId") REFERENCES "CancelacionVentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de datos.
ALTER TABLE "RecetaInsumoProducto" ADD CONSTRAINT "RecetaInsumoProducto_piezas_check" CHECK ("piezas" > 0);
ALTER TABLE "DetalleConteoInsumoSucursal" ADD CONSTRAINT "DetalleConteoInsumoSucursal_piezas_check" CHECK ("piezas" >= 0);
ALTER TABLE "MovimientoInsumoSucursal" ADD CONSTRAINT "MovimientoInsumoSucursal_origen_check" CHECK (
  ("tipo" IN ('CONTEO_INICIAL', 'AJUSTE_CONTEO') AND "conteoId" IS NOT NULL)
  OR ("tipo" = 'VENTA' AND "ventaId" IS NOT NULL AND "piezas" < 0)
  OR ("tipo" = 'CANCELACION_VENTA' AND "cancelacionId" IS NOT NULL AND "piezas" > 0)
);

-- El libro y los conteos de insumos de sucursal no se modifican ni se borran.
CREATE TRIGGER "MovimientoInsumoSucursal_inmutable" BEFORE UPDATE OR DELETE ON "MovimientoInsumoSucursal" FOR EACH ROW EXECUTE FUNCTION "insumo_historial_inmutable"();
CREATE TRIGGER "ConteoInsumoSucursal_inmutable" BEFORE UPDATE OR DELETE ON "ConteoInsumoSucursal" FOR EACH ROW EXECUTE FUNCTION "insumo_historial_inmutable"();
CREATE TRIGGER "DetalleConteoInsumoSucursal_inmutable" BEFORE UPDATE OR DELETE ON "DetalleConteoInsumoSucursal" FOR EACH ROW EXECUTE FUNCTION "insumo_historial_inmutable"();
