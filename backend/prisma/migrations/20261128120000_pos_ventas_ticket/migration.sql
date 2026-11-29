-- POS fase 2: ventas cobradas en la terminal, datos del ticket, impresora por
-- terminal y promoción de regalo (por cada 2 productos que suman, 1 regalo).
-- Las ventas no se modifican: las cancelaciones llegan en la fase de caja.

-- CreateEnum
CREATE TYPE "MetodoPagoPos" AS ENUM ('EFECTIVO', 'TARJETA_CREDITO', 'TARJETA_DEBITO', 'TRANSFERENCIA');

-- AlterTable
ALTER TABLE "ProductoPos" ADD COLUMN     "canjeableComoRegalo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cuentaParaRegalo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "regaloPredeterminado" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Sucursal" ADD COLUMN     "direccionTicket" TEXT,
ADD COLUMN     "telefonoTicket" TEXT;

-- AlterTable
ALTER TABLE "TerminalPos" ADD COLUMN     "impresoraHost" TEXT,
ADD COLUMN     "impresoraPuerto" INTEGER NOT NULL DEFAULT 9100;

-- CreateTable
CREATE TABLE "ConfiguracionTicketPos" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "mensaje" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfiguracionTicketPos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VentaPos" (
    "id" SERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "terminalId" INTEGER NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "consecutivo" INTEGER NOT NULL,
    "vendidaAt" TIMESTAMP(3) NOT NULL,
    "total" DECIMAL(10,2) NOT NULL,
    "efectivoRecibido" DECIMAL(10,2),
    "cambio" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "versionCatalogo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VentaPos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DetalleVentaPos" (
    "ventaId" INTEGER NOT NULL,
    "renglon" INTEGER NOT NULL,
    "productoId" INTEGER NOT NULL,
    "nombreProducto" TEXT NOT NULL,
    "saborId" INTEGER,
    "nombreSabor" TEXT,
    "cantidad" INTEGER NOT NULL,
    "precioUnitario" DECIMAL(10,2) NOT NULL,
    "importe" DECIMAL(10,2) NOT NULL,
    "esRegalo" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "DetalleVentaPos_pkey" PRIMARY KEY ("ventaId","renglon")
);

-- CreateTable
CREATE TABLE "PagoVentaPos" (
    "ventaId" INTEGER NOT NULL,
    "metodo" "MetodoPagoPos" NOT NULL,
    "monto" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "PagoVentaPos_pkey" PRIMARY KEY ("ventaId","metodo")
);

-- CreateIndex
CREATE UNIQUE INDEX "VentaPos_uuid_key" ON "VentaPos"("uuid");

-- CreateIndex
CREATE INDEX "VentaPos_sucursalId_vendidaAt_idx" ON "VentaPos"("sucursalId", "vendidaAt");

-- CreateIndex
CREATE INDEX "VentaPos_usuarioId_vendidaAt_idx" ON "VentaPos"("usuarioId", "vendidaAt");

-- CreateIndex
CREATE UNIQUE INDEX "VentaPos_terminalId_consecutivo_key" ON "VentaPos"("terminalId", "consecutivo");

-- CreateIndex
CREATE INDEX "DetalleVentaPos_productoId_idx" ON "DetalleVentaPos"("productoId");

-- CreateIndex
CREATE INDEX "DetalleVentaPos_saborId_idx" ON "DetalleVentaPos"("saborId");

-- AddForeignKey
ALTER TABLE "VentaPos" ADD CONSTRAINT "VentaPos_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "TerminalPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VentaPos" ADD CONSTRAINT "VentaPos_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VentaPos" ADD CONSTRAINT "VentaPos_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleVentaPos" ADD CONSTRAINT "DetalleVentaPos_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "VentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleVentaPos" ADD CONSTRAINT "DetalleVentaPos_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleVentaPos" ADD CONSTRAINT "DetalleVentaPos_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoVentaPos" ADD CONSTRAINT "PagoVentaPos_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "VentaPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de integridad.
ALTER TABLE "ProductoPos"
  ADD CONSTRAINT "ProductoPos_regalo_check" CHECK (NOT ("cuentaParaRegalo" AND ("regaloPredeterminado" OR "canjeableComoRegalo")));
CREATE UNIQUE INDEX "ProductoPos_regaloPredeterminado_key" ON "ProductoPos"("regaloPredeterminado") WHERE "regaloPredeterminado";

ALTER TABLE "Sucursal"
  ADD CONSTRAINT "Sucursal_ticket_check" CHECK (
    ("direccionTicket" IS NULL OR length("direccionTicket") BETWEEN 1 AND 160)
    AND ("telefonoTicket" IS NULL OR length("telefonoTicket") BETWEEN 1 AND 30)
  );

ALTER TABLE "TerminalPos"
  ADD CONSTRAINT "TerminalPos_impresora_check" CHECK (
    ("impresoraHost" IS NULL OR length("impresoraHost") BETWEEN 1 AND 253) AND "impresoraPuerto" BETWEEN 1 AND 65535
  );

ALTER TABLE "ConfiguracionTicketPos"
  ADD CONSTRAINT "ConfiguracionTicketPos_singleton_check" CHECK ("id" = 1),
  ADD CONSTRAINT "ConfiguracionTicketPos_mensaje_check" CHECK (length("mensaje") BETWEEN 1 AND 200);

INSERT INTO "ConfiguracionTicketPos" ("id", "mensaje", "updatedAt") VALUES (1, '¡Gracias por tu compra!', CURRENT_TIMESTAMP);

ALTER TABLE "VentaPos"
  ADD CONSTRAINT "VentaPos_montos_check" CHECK (
    "consecutivo" > 0 AND "total" >= 0 AND "cambio" >= 0 AND ("efectivoRecibido" IS NULL OR "efectivoRecibido" >= 0)
  );

ALTER TABLE "DetalleVentaPos"
  ADD CONSTRAINT "DetalleVentaPos_montos_check" CHECK (
    "renglon" > 0 AND "cantidad" > 0 AND "precioUnitario" >= 0 AND "importe" = "cantidad" * "precioUnitario"
  ),
  ADD CONSTRAINT "DetalleVentaPos_nombre_check" CHECK (length(btrim("nombreProducto")) > 0),
  ADD CONSTRAINT "DetalleVentaPos_sabor_check" CHECK (("saborId" IS NULL) = ("nombreSabor" IS NULL));

ALTER TABLE "PagoVentaPos"
  ADD CONSTRAINT "PagoVentaPos_monto_check" CHECK ("monto" > 0);

-- Una venta registrada no se reescribe.
CREATE FUNCTION "pos_venta_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Las ventas del POS no se modifican' USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER "VentaPos_inmutable" BEFORE UPDATE ON "VentaPos" FOR EACH ROW EXECUTE FUNCTION "pos_venta_inmutable"();
CREATE TRIGGER "DetalleVentaPos_inmutable" BEFORE UPDATE ON "DetalleVentaPos" FOR EACH ROW EXECUTE FUNCTION "pos_venta_inmutable"();
CREATE TRIGGER "PagoVentaPos_inmutable" BEFORE UPDATE ON "PagoVentaPos" FOR EACH ROW EXECUTE FUNCTION "pos_venta_inmutable"();
