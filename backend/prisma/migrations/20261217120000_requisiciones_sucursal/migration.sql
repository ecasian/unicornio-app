-- CreateEnum
CREATE TYPE "EstadoRequisicion" AS ENUM ('ABIERTA', 'ATENDIDA', 'ATENDIDA_PARCIAL', 'CANCELADA');

-- CreateTable
CREATE TABLE "RequisicionSucursal" (
    "id" SERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "terminalId" INTEGER NOT NULL,
    "solicitadaPorId" INTEGER NOT NULL,
    "nota" TEXT,
    "estado" "EstadoRequisicion" NOT NULL DEFAULT 'ABIERTA',
    "traspasoId" INTEGER,
    "notaAtencion" TEXT,
    "atendidaAt" TIMESTAMP(3),
    "canceladaPorId" INTEGER,
    "canceladaAt" TIMESTAMP(3),
    "motivoCancelacion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RequisicionSucursal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DetalleRequisicionSabor" (
    "requisicionId" INTEGER NOT NULL,
    "saborId" INTEGER NOT NULL,
    "litros" DECIMAL(10,3) NOT NULL,

    CONSTRAINT "DetalleRequisicionSabor_pkey" PRIMARY KEY ("requisicionId","saborId")
);

-- CreateTable
CREATE TABLE "DetalleRequisicionInsumo" (
    "requisicionId" INTEGER NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "piezas" INTEGER NOT NULL,

    CONSTRAINT "DetalleRequisicionInsumo_pkey" PRIMARY KEY ("requisicionId","insumoId")
);

-- CreateIndex
CREATE UNIQUE INDEX "RequisicionSucursal_uuid_key" ON "RequisicionSucursal"("uuid");

-- CreateIndex
CREATE INDEX "RequisicionSucursal_sucursalId_estado_idx" ON "RequisicionSucursal"("sucursalId", "estado");

-- CreateIndex
CREATE INDEX "RequisicionSucursal_traspasoId_idx" ON "RequisicionSucursal"("traspasoId");

-- CreateIndex
CREATE INDEX "DetalleRequisicionSabor_saborId_idx" ON "DetalleRequisicionSabor"("saborId");

-- CreateIndex
CREATE INDEX "DetalleRequisicionInsumo_insumoId_idx" ON "DetalleRequisicionInsumo"("insumoId");

-- AddForeignKey
ALTER TABLE "RequisicionSucursal" ADD CONSTRAINT "RequisicionSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequisicionSucursal" ADD CONSTRAINT "RequisicionSucursal_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "TerminalPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequisicionSucursal" ADD CONSTRAINT "RequisicionSucursal_solicitadaPorId_fkey" FOREIGN KEY ("solicitadaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequisicionSucursal" ADD CONSTRAINT "RequisicionSucursal_canceladaPorId_fkey" FOREIGN KEY ("canceladaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequisicionSucursal" ADD CONSTRAINT "RequisicionSucursal_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleRequisicionSabor" ADD CONSTRAINT "DetalleRequisicionSabor_requisicionId_fkey" FOREIGN KEY ("requisicionId") REFERENCES "RequisicionSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleRequisicionSabor" ADD CONSTRAINT "DetalleRequisicionSabor_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleRequisicionInsumo" ADD CONSTRAINT "DetalleRequisicionInsumo_requisicionId_fkey" FOREIGN KEY ("requisicionId") REFERENCES "RequisicionSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleRequisicionInsumo" ADD CONSTRAINT "DetalleRequisicionInsumo_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de la requisición: cantidades positivas, notas acotadas y estado coherente con sus datos.
ALTER TABLE "DetalleRequisicionSabor" ADD CONSTRAINT "DetalleRequisicionSabor_litros_check" CHECK ("litros" > 0 AND "litros" <= 9999);
ALTER TABLE "DetalleRequisicionInsumo" ADD CONSTRAINT "DetalleRequisicionInsumo_piezas_check" CHECK ("piezas" > 0 AND "piezas" <= 9999999);
ALTER TABLE "RequisicionSucursal" ADD CONSTRAINT "RequisicionSucursal_notas_check" CHECK (
  ("nota" IS NULL OR char_length("nota") BETWEEN 1 AND 500)
  AND ("notaAtencion" IS NULL OR char_length("notaAtencion") BETWEEN 3 AND 500)
  AND ("motivoCancelacion" IS NULL OR char_length("motivoCancelacion") BETWEEN 1 AND 500)
);
ALTER TABLE "RequisicionSucursal" ADD CONSTRAINT "RequisicionSucursal_estado_check" CHECK (
  ("estado" = 'ABIERTA' AND "traspasoId" IS NULL AND "atendidaAt" IS NULL AND "notaAtencion" IS NULL AND "canceladaAt" IS NULL AND "canceladaPorId" IS NULL)
  OR ("estado" = 'ATENDIDA' AND "traspasoId" IS NOT NULL AND "atendidaAt" IS NOT NULL AND "canceladaAt" IS NULL)
  OR ("estado" = 'ATENDIDA_PARCIAL' AND "traspasoId" IS NOT NULL AND "atendidaAt" IS NOT NULL AND "notaAtencion" IS NOT NULL AND "canceladaAt" IS NULL)
  OR ("estado" = 'CANCELADA' AND "traspasoId" IS NULL AND "canceladaAt" IS NOT NULL AND "canceladaPorId" IS NOT NULL)
);

-- Los renglones de una requisición no se modifican ni se borran.
CREATE FUNCTION "requisicion_detalle_inmutable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Los renglones de una requisición no se modifican ni se borran';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "DetalleRequisicionSabor_inmutable" BEFORE UPDATE OR DELETE ON "DetalleRequisicionSabor" FOR EACH ROW EXECUTE FUNCTION "requisicion_detalle_inmutable"();
CREATE TRIGGER "DetalleRequisicionInsumo_inmutable" BEFORE UPDATE OR DELETE ON "DetalleRequisicionInsumo" FOR EACH ROW EXECUTE FUNCTION "requisicion_detalle_inmutable"();

-- Permisos: consultar requisiciones (quien envía traspasos) y cancelarlas desde el ERP (administradores).
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('requisiciones:read', 'Consultar las requisiciones extraordinarias de las sucursales'),
  ('requisiciones:cancel', 'Cancelar requisiciones extraordinarias de las sucursales desde el ERP');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON
  (r."codigo" = 'ADMIN_GENERAL' AND p."codigo" IN ('requisiciones:read', 'requisiciones:cancel'))
  OR (r."codigo" = 'OPERADOR_PRODUCCION' AND p."codigo" = 'requisiciones:read');
