-- Insumos, fase A: catálogo, inventario de insumos de producción (en piezas), mínimo de yogurt y
-- mínimo/máximo de insumos por sucursal. Solo ADMIN_GENERAL.

-- CreateEnum
CREATE TYPE "TipoMovimientoInsumo" AS ENUM ('CONTEO', 'ENTRADA');

-- AlterTable
ALTER TABLE "StockObjetivoSucursal" ADD COLUMN     "minimoLitros" DECIMAL(14,3);

-- CreateTable
CREATE TABLE "Insumo" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "piezasPorPaquete" INTEGER,
    "minimoProduccion" INTEGER,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Insumo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConteoInsumoProduccion" (
    "id" SERIAL NOT NULL,
    "actorUsuarioId" INTEGER NOT NULL,
    "distanciaM" INTEGER,
    "precisionM" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConteoInsumoProduccion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DetalleConteoInsumoProduccion" (
    "conteoId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "piezasSistema" INTEGER NOT NULL,
    "piezasContadas" INTEGER NOT NULL,

    CONSTRAINT "DetalleConteoInsumoProduccion_pkey" PRIMARY KEY ("conteoId","insumoId")
);

-- CreateTable
CREATE TABLE "MovimientoInsumoProduccion" (
    "id" SERIAL NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "tipo" "TipoMovimientoInsumo" NOT NULL,
    "piezas" INTEGER NOT NULL,
    "nota" TEXT,
    "conteoId" INTEGER,
    "actorUsuarioId" INTEGER NOT NULL,
    "distanciaM" INTEGER,
    "precisionM" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimientoInsumoProduccion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockObjetivoInsumoSucursal" (
    "sucursalId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "minimo" INTEGER NOT NULL,
    "maximo" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockObjetivoInsumoSucursal_pkey" PRIMARY KEY ("sucursalId","insumoId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Insumo_nombre_key" ON "Insumo"("nombre");

-- CreateIndex
CREATE INDEX "MovimientoInsumoProduccion_insumoId_createdAt_idx" ON "MovimientoInsumoProduccion"("insumoId", "createdAt");

-- CreateIndex
CREATE INDEX "StockObjetivoInsumoSucursal_insumoId_idx" ON "StockObjetivoInsumoSucursal"("insumoId");

-- AddForeignKey
ALTER TABLE "ConteoInsumoProduccion" ADD CONSTRAINT "ConteoInsumoProduccion_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleConteoInsumoProduccion" ADD CONSTRAINT "DetalleConteoInsumoProduccion_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoInsumoProduccion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleConteoInsumoProduccion" ADD CONSTRAINT "DetalleConteoInsumoProduccion_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoInsumoProduccion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockObjetivoInsumoSucursal" ADD CONSTRAINT "StockObjetivoInsumoSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockObjetivoInsumoSucursal" ADD CONSTRAINT "StockObjetivoInsumoSucursal_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de datos.
ALTER TABLE "StockObjetivoSucursal" ADD CONSTRAINT "StockObjetivoSucursal_minimo_check" CHECK ("minimoLitros" IS NULL OR ("minimoLitros" >= 0 AND "minimoLitros" <= "litros"));
ALTER TABLE "Insumo" ADD CONSTRAINT "Insumo_piezas_check" CHECK (("piezasPorPaquete" IS NULL OR "piezasPorPaquete" > 0) AND ("minimoProduccion" IS NULL OR "minimoProduccion" >= 0));
ALTER TABLE "DetalleConteoInsumoProduccion" ADD CONSTRAINT "DetalleConteoInsumoProduccion_piezas_check" CHECK ("piezasContadas" >= 0);
ALTER TABLE "MovimientoInsumoProduccion" ADD CONSTRAINT "MovimientoInsumoProduccion_piezas_check" CHECK ("piezas" <> 0 AND ("tipo" <> 'ENTRADA' OR "piezas" > 0) AND ("tipo" <> 'CONTEO' OR "conteoId" IS NOT NULL));
ALTER TABLE "StockObjetivoInsumoSucursal" ADD CONSTRAINT "StockObjetivoInsumoSucursal_rango_check" CHECK ("minimo" >= 0 AND "minimo" <= "maximo");

-- El historial de insumos no se modifica ni se borra.
CREATE FUNCTION "insumo_historial_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El historial de insumos no se modifica' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "MovimientoInsumoProduccion_inmutable" BEFORE UPDATE OR DELETE ON "MovimientoInsumoProduccion" FOR EACH ROW EXECUTE FUNCTION "insumo_historial_inmutable"();
CREATE TRIGGER "DetalleConteoInsumoProduccion_inmutable" BEFORE UPDATE OR DELETE ON "DetalleConteoInsumoProduccion" FOR EACH ROW EXECUTE FUNCTION "insumo_historial_inmutable"();
CREATE TRIGGER "ConteoInsumoProduccion_inmutable" BEFORE UPDATE OR DELETE ON "ConteoInsumoProduccion" FOR EACH ROW EXECUTE FUNCTION "insumo_historial_inmutable"();

-- Permisos.
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('insumos:read', 'Consultar el catálogo y el inventario de insumos de producción'),
  ('insumos:manage', 'Administrar insumos, registrar entradas y conteos de insumos en producción');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" IN ('insumos:read', 'insumos:manage')
WHERE r."codigo" = 'ADMIN_GENERAL';
