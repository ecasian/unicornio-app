-- POS fase 3: turnos de caja por cajera con fondo inicial y corte Z a ciegas,
-- entradas/retiros de efectivo con motivo, apertura del cajón sin venta y
-- cancelaciones de ventas del turno abierto autorizadas por un administrador.

-- CreateEnum
CREATE TYPE "EstadoTurnoCaja" AS ENUM ('ABIERTO', 'CERRADO');

-- CreateEnum
CREATE TYPE "TipoMovimientoCaja" AS ENUM ('ENTRADA', 'RETIRO', 'APERTURA_CAJON');

-- AlterTable
ALTER TABLE "VentaPos" ADD COLUMN     "turnoId" INTEGER;

-- CreateTable
CREATE TABLE "TurnoCaja" (
    "id" SERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "terminalId" INTEGER NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "estado" "EstadoTurnoCaja" NOT NULL DEFAULT 'ABIERTO',
    "fondoInicial" DECIMAL(10,2) NOT NULL,
    "abiertoAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cerradoAt" TIMESTAMP(3),
    "cerradoPorId" INTEGER,
    "cierreAutorizadoPorId" INTEGER,
    "efectivoEsperado" DECIMAL(10,2),
    "efectivoContado" DECIMAL(10,2),
    "diferencia" DECIMAL(10,2),
    "notaCierre" TEXT,

    CONSTRAINT "TurnoCaja_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimientoCaja" (
    "id" SERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "turnoId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "tipo" "TipoMovimientoCaja" NOT NULL,
    "monto" DECIMAL(10,2) NOT NULL,
    "motivo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimientoCaja_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CancelacionVentaPos" (
    "id" SERIAL NOT NULL,
    "ventaId" INTEGER NOT NULL,
    "turnoId" INTEGER NOT NULL,
    "solicitadaPorId" INTEGER NOT NULL,
    "autorizadaPorId" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CancelacionVentaPos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TurnoCaja_uuid_key" ON "TurnoCaja"("uuid");

-- CreateIndex
CREATE INDEX "TurnoCaja_terminalId_estado_idx" ON "TurnoCaja"("terminalId", "estado");

-- CreateIndex
CREATE INDEX "TurnoCaja_sucursalId_abiertoAt_idx" ON "TurnoCaja"("sucursalId", "abiertoAt");

-- CreateIndex
CREATE UNIQUE INDEX "MovimientoCaja_uuid_key" ON "MovimientoCaja"("uuid");

-- CreateIndex
CREATE INDEX "MovimientoCaja_turnoId_createdAt_idx" ON "MovimientoCaja"("turnoId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CancelacionVentaPos_ventaId_key" ON "CancelacionVentaPos"("ventaId");

-- CreateIndex
CREATE INDEX "CancelacionVentaPos_turnoId_idx" ON "CancelacionVentaPos"("turnoId");

-- CreateIndex
CREATE INDEX "VentaPos_turnoId_idx" ON "VentaPos"("turnoId");

-- AddForeignKey
ALTER TABLE "VentaPos" ADD CONSTRAINT "VentaPos_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoCaja" ADD CONSTRAINT "TurnoCaja_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "TerminalPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoCaja" ADD CONSTRAINT "TurnoCaja_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoCaja" ADD CONSTRAINT "TurnoCaja_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoCaja" ADD CONSTRAINT "TurnoCaja_cerradoPorId_fkey" FOREIGN KEY ("cerradoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoCaja" ADD CONSTRAINT "TurnoCaja_cierreAutorizadoPorId_fkey" FOREIGN KEY ("cierreAutorizadoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoCaja" ADD CONSTRAINT "MovimientoCaja_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoCaja" ADD CONSTRAINT "MovimientoCaja_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CancelacionVentaPos" ADD CONSTRAINT "CancelacionVentaPos_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "VentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CancelacionVentaPos" ADD CONSTRAINT "CancelacionVentaPos_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CancelacionVentaPos" ADD CONSTRAINT "CancelacionVentaPos_solicitadaPorId_fkey" FOREIGN KEY ("solicitadaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CancelacionVentaPos" ADD CONSTRAINT "CancelacionVentaPos_autorizadaPorId_fkey" FOREIGN KEY ("autorizadaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de integridad.
ALTER TABLE "TurnoCaja"
  ADD CONSTRAINT "TurnoCaja_fondo_check" CHECK ("fondoInicial" >= 0),
  ADD CONSTRAINT "TurnoCaja_cierre_check" CHECK (
    ("estado" = 'ABIERTO' AND "cerradoAt" IS NULL AND "cerradoPorId" IS NULL AND "efectivoEsperado" IS NULL
      AND "efectivoContado" IS NULL AND "diferencia" IS NULL AND "cierreAutorizadoPorId" IS NULL AND "notaCierre" IS NULL)
    OR ("estado" = 'CERRADO' AND "cerradoAt" IS NOT NULL AND "cerradoPorId" IS NOT NULL AND "efectivoEsperado" IS NOT NULL
      AND "efectivoContado" IS NOT NULL AND "efectivoContado" >= 0 AND "diferencia" = "efectivoContado" - "efectivoEsperado")
  ),
  ADD CONSTRAINT "TurnoCaja_nota_check" CHECK ("notaCierre" IS NULL OR length("notaCierre") BETWEEN 1 AND 300);

-- Una sola caja abierta por terminal.
CREATE UNIQUE INDEX "TurnoCaja_abierto_key" ON "TurnoCaja"("terminalId") WHERE "estado" = 'ABIERTO';

ALTER TABLE "MovimientoCaja"
  ADD CONSTRAINT "MovimientoCaja_monto_check" CHECK (
    ("tipo" IN ('ENTRADA', 'RETIRO') AND "monto" > 0) OR ("tipo" = 'APERTURA_CAJON' AND "monto" = 0)
  ),
  ADD CONSTRAINT "MovimientoCaja_motivo_check" CHECK (length(btrim("motivo")) BETWEEN 3 AND 200);

ALTER TABLE "CancelacionVentaPos"
  ADD CONSTRAINT "CancelacionVentaPos_motivo_check" CHECK (length(btrim("motivo")) BETWEEN 3 AND 200);

-- Movimientos y cancelaciones no se reescriben.
CREATE FUNCTION "pos_registro_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Los registros de caja del POS no se modifican' USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER "MovimientoCaja_inmutable" BEFORE UPDATE ON "MovimientoCaja" FOR EACH ROW EXECUTE FUNCTION "pos_registro_inmutable"();
CREATE TRIGGER "CancelacionVentaPos_inmutable" BEFORE UPDATE ON "CancelacionVentaPos" FOR EACH ROW EXECUTE FUNCTION "pos_registro_inmutable"();

-- Un turno solo pasa de abierto a cerrado una vez y sin tocar sus datos de apertura.
CREATE FUNCTION "pos_turno_transicion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."estado" = 'CERRADO'
    OR NEW."uuid" <> OLD."uuid" OR NEW."terminalId" <> OLD."terminalId" OR NEW."sucursalId" <> OLD."sucursalId"
    OR NEW."usuarioId" <> OLD."usuarioId" OR NEW."fondoInicial" <> OLD."fondoInicial" OR NEW."abiertoAt" <> OLD."abiertoAt" THEN
    RAISE EXCEPTION 'Un turno cerrado o sus datos de apertura no se modifican' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "TurnoCaja_transicion" BEFORE UPDATE ON "TurnoCaja" FOR EACH ROW EXECUTE FUNCTION "pos_turno_transicion"();

INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('pos:autorizar', 'Autorizar en la caja cancelaciones, corte X y cortes de turnos ajenos');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" = 'pos:autorizar'
WHERE r."codigo" = 'ADMIN_GENERAL';
