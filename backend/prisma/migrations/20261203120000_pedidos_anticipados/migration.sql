-- POS fase 7: pedidos anticipados y un solo turno de caja por turno de sucursal y día.
-- CreateEnum
CREATE TYPE "EstadoPedidoAnticipado" AS ENUM ('PENDIENTE', 'CONFIRMADO', 'RECHAZADO', 'EN_CAMINO', 'EN_SUCURSAL', 'ENTREGADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "TipoPagoPedidoAnticipado" AS ENUM ('ANTICIPO', 'LIQUIDACION', 'DEVOLUCION');

-- AlterTable
ALTER TABLE "ProductoPos" ADD COLUMN     "kgNatas" DECIMAL(6,3),
ADD COLUMN     "pedidoAnticipado" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ventaMostrador" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "ConfiguracionPedidosAnticipados" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "cupoNatasKgDia" DECIMAL(6,3) NOT NULL DEFAULT 1.5,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfiguracionPedidosAnticipados_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PedidoAnticipado" (
    "id" SERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "terminalId" INTEGER NOT NULL,
    "turnoCajaId" INTEGER NOT NULL,
    "creadoPorId" INTEGER NOT NULL,
    "clienteNombre" TEXT NOT NULL,
    "clienteCelular" TEXT NOT NULL,
    "fechaEntrega" DATE NOT NULL,
    "nota" TEXT,
    "total" DECIMAL(10,2) NOT NULL,
    "anticipo" DECIMAL(10,2) NOT NULL,
    "kgNatas" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "estado" "EstadoPedidoAnticipado" NOT NULL DEFAULT 'PENDIENTE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "revisadoPorId" INTEGER,
    "revisadoAt" TIMESTAMP(3),
    "motivoRechazo" TEXT,
    "traspasoId" INTEGER,
    "entregadoPorId" INTEGER,
    "entregadoAt" TIMESTAMP(3),
    "canceladoPorId" INTEGER,
    "canceladoAt" TIMESTAMP(3),
    "motivoCancelacion" TEXT,
    "cancelacionAutorizadaPorId" INTEGER,

    CONSTRAINT "PedidoAnticipado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DetallePedidoAnticipado" (
    "id" SERIAL NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "productoId" INTEGER NOT NULL,
    "saborId" INTEGER,
    "nombreProducto" TEXT NOT NULL,
    "nombreSabor" TEXT,
    "cantidad" INTEGER NOT NULL,
    "precioUnitario" DECIMAL(10,2) NOT NULL,
    "kgNatasUnidad" DECIMAL(6,3),

    CONSTRAINT "DetallePedidoAnticipado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PagoPedidoAnticipado" (
    "id" SERIAL NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "turnoCajaId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "tipo" "TipoPagoPedidoAnticipado" NOT NULL,
    "metodo" "MetodoPagoPos" NOT NULL,
    "monto" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PagoPedidoAnticipado_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PedidoAnticipado_uuid_key" ON "PedidoAnticipado"("uuid");

-- CreateIndex
CREATE INDEX "PedidoAnticipado_fechaEntrega_idx" ON "PedidoAnticipado"("fechaEntrega");

-- CreateIndex
CREATE INDEX "PedidoAnticipado_sucursalId_estado_idx" ON "PedidoAnticipado"("sucursalId", "estado");

-- CreateIndex
CREATE INDEX "PedidoAnticipado_estado_idx" ON "PedidoAnticipado"("estado");

-- CreateIndex
CREATE INDEX "PedidoAnticipado_traspasoId_idx" ON "PedidoAnticipado"("traspasoId");

-- CreateIndex
CREATE INDEX "DetallePedidoAnticipado_pedidoId_idx" ON "DetallePedidoAnticipado"("pedidoId");

-- CreateIndex
CREATE INDEX "DetallePedidoAnticipado_productoId_idx" ON "DetallePedidoAnticipado"("productoId");

-- CreateIndex
CREATE INDEX "DetallePedidoAnticipado_saborId_idx" ON "DetallePedidoAnticipado"("saborId");

-- CreateIndex
CREATE INDEX "PagoPedidoAnticipado_turnoCajaId_idx" ON "PagoPedidoAnticipado"("turnoCajaId");

-- CreateIndex
CREATE INDEX "PagoPedidoAnticipado_usuarioId_idx" ON "PagoPedidoAnticipado"("usuarioId");

-- CreateIndex
CREATE UNIQUE INDEX "PagoPedidoAnticipado_pedidoId_tipo_metodo_key" ON "PagoPedidoAnticipado"("pedidoId", "tipo", "metodo");

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "TerminalPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_turnoCajaId_fkey" FOREIGN KEY ("turnoCajaId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_creadoPorId_fkey" FOREIGN KEY ("creadoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_revisadoPorId_fkey" FOREIGN KEY ("revisadoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_entregadoPorId_fkey" FOREIGN KEY ("entregadoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_canceladoPorId_fkey" FOREIGN KEY ("canceladoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_cancelacionAutorizadaPorId_fkey" FOREIGN KEY ("cancelacionAutorizadaPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetallePedidoAnticipado" ADD CONSTRAINT "DetallePedidoAnticipado_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PedidoAnticipado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetallePedidoAnticipado" ADD CONSTRAINT "DetallePedidoAnticipado_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetallePedidoAnticipado" ADD CONSTRAINT "DetallePedidoAnticipado_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoPedidoAnticipado" ADD CONSTRAINT "PagoPedidoAnticipado_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PedidoAnticipado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoPedidoAnticipado" ADD CONSTRAINT "PagoPedidoAnticipado_turnoCajaId_fkey" FOREIGN KEY ("turnoCajaId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoPedidoAnticipado" ADD CONSTRAINT "PagoPedidoAnticipado_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Fase 6 (refuerzo): un solo turno de caja por turno de sucursal y día (un corte Z y dos conteos por turno).
-- Se valida al insertar, con candado por sucursal, para no romper el historial de pruebas que ya tenga repetidos.
CREATE FUNCTION "pos_turno_unico_por_turno_sucursal"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."turnoSucursal" IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('turno-caja-sucursal'), NEW."sucursalId");
    IF EXISTS (SELECT 1 FROM "TurnoCaja" WHERE "sucursalId" = NEW."sucursalId" AND "fecha" = NEW."fecha" AND "turnoSucursal" = NEW."turnoSucursal") THEN
      RAISE EXCEPTION 'Ese turno de la sucursal ya tuvo su turno de caja ese día' USING ERRCODE = 'unique_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "TurnoCaja_unico_por_turno_sucursal" BEFORE INSERT ON "TurnoCaja" FOR EACH ROW EXECUTE FUNCTION "pos_turno_unico_por_turno_sucursal"();

ALTER TABLE "ConfiguracionPedidosAnticipados" ADD CONSTRAINT "ConfiguracionPedidosAnticipados_unica_check" CHECK ("id" = 1),
  ADD CONSTRAINT "ConfiguracionPedidosAnticipados_cupo_check" CHECK ("cupoNatasKgDia" >= 0);
INSERT INTO "ConfiguracionPedidosAnticipados" ("id", "cupoNatasKgDia", "updatedAt") VALUES (1, 1.5, CURRENT_TIMESTAMP);
ALTER TABLE "ProductoPos" ADD CONSTRAINT "ProductoPos_kgNatas_check" CHECK ("kgNatas" IS NULL OR ("kgNatas" > 0 AND "kgNatas" <= 5));
ALTER TABLE "PedidoAnticipado" ADD CONSTRAINT "PedidoAnticipado_montos_check" CHECK ("total" > 0 AND "anticipo" * 2 >= "total" AND "anticipo" <= "total" AND "kgNatas" >= 0);
ALTER TABLE "DetallePedidoAnticipado" ADD CONSTRAINT "DetallePedidoAnticipado_cantidad_check" CHECK ("cantidad" BETWEEN 1 AND 999 AND "precioUnitario" >= 0);
ALTER TABLE "PagoPedidoAnticipado" ADD CONSTRAINT "PagoPedidoAnticipado_monto_check" CHECK ("monto" > 0 AND ("tipo" <> 'DEVOLUCION' OR "metodo" = 'EFECTIVO'));
CREATE UNIQUE INDEX "PagoPedidoAnticipado_devolucion_key" ON "PagoPedidoAnticipado"("pedidoId") WHERE "tipo" = 'DEVOLUCION';

-- Renglones y dinero de los pedidos no se modifican.
CREATE TRIGGER "DetallePedidoAnticipado_inmutable" BEFORE UPDATE OR DELETE ON "DetallePedidoAnticipado" FOR EACH ROW EXECUTE FUNCTION "pos_registro_inmutable"();
CREATE TRIGGER "PagoPedidoAnticipado_inmutable" BEFORE UPDATE OR DELETE ON "PagoPedidoAnticipado" FOR EACH ROW EXECUTE FUNCTION "pos_registro_inmutable"();

INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('pedidos-anticipados:read', 'Consultar el calendario de pedidos anticipados'),
  ('pedidos-anticipados:manage', 'Confirmar o rechazar pedidos anticipados y fijar el cupo de natas');
INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" IN ('pedidos-anticipados:read', 'pedidos-anticipados:manage')
WHERE r."codigo" IN ('ADMIN_GENERAL', 'OPERADOR_PRODUCCION');
