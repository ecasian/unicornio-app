-- Aprobación de cancelaciones a distancia: la tablet pide la cancelación de una venta del turno abierto y un
-- administrador la aprueba o rechaza en el ERP. La solicitud vence si el turno se cierra o la venta se cancela antes.

-- CreateEnum
CREATE TYPE "EstadoSolicitudCancelacion" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'VENCIDA');

-- CreateTable
CREATE TABLE "SolicitudCancelacionVentaPos" (
    "id" SERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "ventaId" INTEGER NOT NULL,
    "turnoId" INTEGER NOT NULL,
    "terminalId" INTEGER NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "solicitadaPorId" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "estado" "EstadoSolicitudCancelacion" NOT NULL DEFAULT 'PENDIENTE',
    "respondidaPorId" INTEGER,
    "respondidaAt" TIMESTAMP(3),
    "motivoRechazo" TEXT,
    "cancelacionId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SolicitudCancelacionVentaPos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SolicitudCancelacionVentaPos_uuid_key" ON "SolicitudCancelacionVentaPos"("uuid");

-- CreateIndex
CREATE UNIQUE INDEX "SolicitudCancelacionVentaPos_cancelacionId_key" ON "SolicitudCancelacionVentaPos"("cancelacionId");

-- CreateIndex
CREATE INDEX "SolicitudCancelacionVentaPos_estado_createdAt_idx" ON "SolicitudCancelacionVentaPos"("estado", "createdAt");

-- CreateIndex
CREATE INDEX "SolicitudCancelacionVentaPos_turnoId_idx" ON "SolicitudCancelacionVentaPos"("turnoId");

-- CreateIndex
CREATE INDEX "SolicitudCancelacionVentaPos_ventaId_idx" ON "SolicitudCancelacionVentaPos"("ventaId");

-- AddForeignKey
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "VentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "TerminalPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_solicitadaPorId_fkey" FOREIGN KEY ("solicitadaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_respondidaPorId_fkey" FOREIGN KEY ("respondidaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_cancelacionId_fkey" FOREIGN KEY ("cancelacionId") REFERENCES "CancelacionVentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Reglas de datos.
-- Una sola solicitud pendiente por venta.
CREATE UNIQUE INDEX "SolicitudCancelacionVentaPos_pendiente_key" ON "SolicitudCancelacionVentaPos"("ventaId") WHERE "estado" = 'PENDIENTE';
ALTER TABLE "SolicitudCancelacionVentaPos" ADD CONSTRAINT "SolicitudCancelacionVentaPos_estado_check" CHECK (
  char_length(btrim("motivo")) BETWEEN 3 AND 200
  AND ("estado" = 'PENDIENTE') = ("respondidaAt" IS NULL)
  AND (("estado" = 'APROBADA') = ("cancelacionId" IS NOT NULL))
  AND ("estado" NOT IN ('APROBADA', 'RECHAZADA') OR "respondidaPorId" IS NOT NULL)
  AND (("estado" = 'RECHAZADA') = ("motivoRechazo" IS NOT NULL))
);

-- Solo se responde una vez: de PENDIENTE a su estado final, sin cambiar lo pedido. No se borran.
CREATE FUNCTION "solicitud_cancelacion_una_vez"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las solicitudes de cancelación no se borran';
  END IF;
  IF OLD."estado" <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'La solicitud de cancelación ya fue respondida';
  END IF;
  IF NEW."uuid" <> OLD."uuid" OR NEW."ventaId" <> OLD."ventaId" OR NEW."turnoId" <> OLD."turnoId" OR NEW."terminalId" <> OLD."terminalId"
     OR NEW."sucursalId" <> OLD."sucursalId" OR NEW."solicitadaPorId" <> OLD."solicitadaPorId" OR NEW."motivo" <> OLD."motivo" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'Lo pedido en una solicitud de cancelación no cambia';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SolicitudCancelacionVentaPos_una_vez" BEFORE UPDATE OR DELETE ON "SolicitudCancelacionVentaPos" FOR EACH ROW EXECUTE FUNCTION "solicitud_cancelacion_una_vez"();

-- Permiso para aprobar o rechazar desde el ERP: los administradores generales.
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('pos:cancelaciones-remotas', 'Aprobar o rechazar desde el ERP las cancelaciones pedidas en la tablet');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON r."codigo" = 'ADMIN_GENERAL' AND p."codigo" = 'pos:cancelaciones-remotas';
