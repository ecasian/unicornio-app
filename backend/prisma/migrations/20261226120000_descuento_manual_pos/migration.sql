-- CreateEnum
CREATE TYPE "TipoDescuentoManual" AS ENUM ('PORCENTAJE', 'MONTO');

-- CreateEnum
CREATE TYPE "EstadoSolicitudDescuento" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'RETIRADA', 'VENCIDA');

-- AlterTable
ALTER TABLE "VentaPos" ADD COLUMN     "solicitudDescuentoId" INTEGER;

-- CreateTable
CREATE TABLE "SolicitudDescuentoPos" (
    "id" SERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "turnoId" INTEGER NOT NULL,
    "terminalId" INTEGER NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "solicitadaPorId" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "tipo" "TipoDescuentoManual" NOT NULL,
    "valor" DECIMAL(10,2) NOT NULL,
    "subtotal" DECIMAL(10,2) NOT NULL,
    "descuento" DECIMAL(10,2) NOT NULL,
    "huella" TEXT NOT NULL,
    "renglones" JSONB NOT NULL,
    "estado" "EstadoSolicitudDescuento" NOT NULL DEFAULT 'PENDIENTE',
    "respondidaPorId" INTEGER,
    "respondidaAt" TIMESTAMP(3),
    "motivoRechazo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SolicitudDescuentoPos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SolicitudDescuentoPos_uuid_key" ON "SolicitudDescuentoPos"("uuid");

-- CreateIndex
CREATE INDEX "SolicitudDescuentoPos_estado_createdAt_idx" ON "SolicitudDescuentoPos"("estado", "createdAt");

-- CreateIndex
CREATE INDEX "SolicitudDescuentoPos_turnoId_idx" ON "SolicitudDescuentoPos"("turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "VentaPos_solicitudDescuentoId_key" ON "VentaPos"("solicitudDescuentoId");

-- AddForeignKey
ALTER TABLE "VentaPos" ADD CONSTRAINT "VentaPos_solicitudDescuentoId_fkey" FOREIGN KEY ("solicitudDescuentoId") REFERENCES "SolicitudDescuentoPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudDescuentoPos" ADD CONSTRAINT "SolicitudDescuentoPos_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudDescuentoPos" ADD CONSTRAINT "SolicitudDescuentoPos_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "TerminalPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudDescuentoPos" ADD CONSTRAINT "SolicitudDescuentoPos_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudDescuentoPos" ADD CONSTRAINT "SolicitudDescuentoPos_solicitadaPorId_fkey" FOREIGN KEY ("solicitadaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudDescuentoPos" ADD CONSTRAINT "SolicitudDescuentoPos_respondidaPorId_fkey" FOREIGN KEY ("respondidaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de datos.
ALTER TABLE "SolicitudDescuentoPos" ADD CONSTRAINT "SolicitudDescuentoPos_valores_check" CHECK (
  char_length(btrim("motivo")) BETWEEN 3 AND 200
  AND "subtotal" > 0 AND "descuento" > 0 AND "descuento" < "subtotal"
  AND (("tipo" = 'PORCENTAJE' AND "valor" BETWEEN 1 AND 99 AND "valor" = trunc("valor")) OR ("tipo" = 'MONTO' AND "valor" = "descuento"))
);
ALTER TABLE "SolicitudDescuentoPos" ADD CONSTRAINT "SolicitudDescuentoPos_estado_check" CHECK (
  ("estado" = 'PENDIENTE') = ("respondidaAt" IS NULL)
  AND ("estado" NOT IN ('APROBADA', 'RECHAZADA') OR "respondidaPorId" IS NOT NULL)
  AND (("estado" = 'RECHAZADA') = ("motivoRechazo" IS NOT NULL))
);
-- Solo se responde una vez: de PENDIENTE a su estado final, sin cambiar lo pedido. No se borran.
CREATE FUNCTION "solicitud_descuento_una_vez"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las solicitudes de descuento no se borran';
  END IF;
  IF OLD."estado" <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'La solicitud de descuento ya fue respondida';
  END IF;
  IF NEW."uuid" <> OLD."uuid" OR NEW."turnoId" <> OLD."turnoId" OR NEW."terminalId" <> OLD."terminalId" OR NEW."sucursalId" <> OLD."sucursalId"
     OR NEW."solicitadaPorId" <> OLD."solicitadaPorId" OR NEW."motivo" <> OLD."motivo" OR NEW."tipo" <> OLD."tipo" OR NEW."valor" <> OLD."valor"
     OR NEW."subtotal" <> OLD."subtotal" OR NEW."descuento" <> OLD."descuento" OR NEW."huella" <> OLD."huella" OR NEW."renglones" <> OLD."renglones"
     OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'Lo pedido en una solicitud de descuento no cambia';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SolicitudDescuentoPos_una_vez" BEFORE UPDATE OR DELETE ON "SolicitudDescuentoPos" FOR EACH ROW EXECUTE FUNCTION "solicitud_descuento_una_vez"();

-- Una venta con descuento manual no lleva promociones.
CREATE FUNCTION "descuento_manual_sin_promociones"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "VentaPos" WHERE "id" = NEW."ventaId" AND "solicitudDescuentoId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Una venta con descuento autorizado no lleva promociones';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "DescuentoPromocionVentaPos_sin_manual" BEFORE INSERT ON "DescuentoPromocionVentaPos" FOR EACH ROW EXECUTE FUNCTION "descuento_manual_sin_promociones"();

-- Permiso para aprobar o rechazar desde el ERP: los administradores generales.
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('pos:descuentos', 'Aprobar o rechazar desde el ERP los descuentos pedidos en la tablet');
INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON r."codigo" = 'ADMIN_GENERAL' AND p."codigo" = 'pos:descuentos';
