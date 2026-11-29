-- Inventario de producto terminado en producción (litros por sabor) y traspasos
-- de producción a sucursal con recepción y resolución de diferencias.
CREATE TYPE "TipoMovimientoProduccion" AS ENUM ('CONTEO', 'SABORIZADO', 'TRASPASO_SALIDA', 'AJUSTE_TRASPASO');
CREATE TYPE "FormatoTraspaso" AS ENUM ('CUBETA_10', 'CUBETA_6', 'CUBETA_4', 'LITRO');
CREATE TYPE "EstadoTraspaso" AS ENUM ('ENVIADO', 'RECIBIDO', 'CON_DIFERENCIA', 'RESUELTO');
CREATE TYPE "ResolucionTraspaso" AS ENUM ('AJUSTAR_PRODUCCION', 'PERDIDA');

CREATE TABLE "ConteoProduccion" (
  "id" SERIAL PRIMARY KEY,
  "actorUsuarioId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConteoProduccion_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "DetalleConteoProduccion" (
  "conteoId" INTEGER NOT NULL,
  "saborId" INTEGER NOT NULL,
  "litrosSistema" DECIMAL(14,3) NOT NULL,
  "litrosContados" DECIMAL(14,3) NOT NULL,
  CONSTRAINT "DetalleConteoProduccion_pkey" PRIMARY KEY ("conteoId", "saborId"),
  CONSTRAINT "DetalleConteoProduccion_litrosContados_check" CHECK ("litrosContados" >= 0),
  CONSTRAINT "DetalleConteoProduccion_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoProduccion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DetalleConteoProduccion_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "TraspasoSucursal" (
  "id" SERIAL PRIMARY KEY,
  "sucursalId" INTEGER NOT NULL,
  "estado" "EstadoTraspaso" NOT NULL DEFAULT 'ENVIADO',
  "enviadoPorId" INTEGER NOT NULL,
  "enviadoAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notaEnvio" TEXT,
  "recibidoPorId" INTEGER,
  "recibidoAt" TIMESTAMP(3),
  "notaRecepcion" TEXT,
  "resueltoPorId" INTEGER,
  "resueltoAt" TIMESTAMP(3),
  "resolucion" "ResolucionTraspaso",
  "notaResolucion" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TraspasoSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TraspasoSucursal_enviadoPorId_fkey" FOREIGN KEY ("enviadoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TraspasoSucursal_recibidoPorId_fkey" FOREIGN KEY ("recibidoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TraspasoSucursal_resueltoPorId_fkey" FOREIGN KEY ("resueltoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Recepción registrada exactamente cuando el traspaso dejó de estar ENVIADO.
  CONSTRAINT "TraspasoSucursal_recepcion_check" CHECK (
    ("estado" = 'ENVIADO' AND "recibidoPorId" IS NULL AND "recibidoAt" IS NULL)
    OR ("estado" <> 'ENVIADO' AND "recibidoPorId" IS NOT NULL AND "recibidoAt" IS NOT NULL)
  ),
  -- Resolución completa (actor, tipo y nota) exactamente en estado RESUELTO.
  CONSTRAINT "TraspasoSucursal_resolucion_check" CHECK (
    ("estado" <> 'RESUELTO' AND "resueltoPorId" IS NULL AND "resueltoAt" IS NULL AND "resolucion" IS NULL AND "notaResolucion" IS NULL)
    OR ("estado" = 'RESUELTO' AND "resueltoPorId" IS NOT NULL AND "resueltoAt" IS NOT NULL AND "resolucion" IS NOT NULL
        AND "notaResolucion" IS NOT NULL AND length(btrim("notaResolucion")) BETWEEN 3 AND 500)
  )
);
CREATE INDEX "TraspasoSucursal_sucursalId_estado_idx" ON "TraspasoSucursal"("sucursalId", "estado");
CREATE INDEX "TraspasoSucursal_estado_enviadoAt_idx" ON "TraspasoSucursal"("estado", "enviadoAt");

CREATE TABLE "DetalleTraspaso" (
  "traspasoId" INTEGER NOT NULL,
  "saborId" INTEGER NOT NULL,
  "formato" "FormatoTraspaso" NOT NULL,
  "cantidadEnviada" INTEGER NOT NULL,
  "cantidadRecibida" INTEGER,
  CONSTRAINT "DetalleTraspaso_pkey" PRIMARY KEY ("traspasoId", "saborId", "formato"),
  CONSTRAINT "DetalleTraspaso_cantidadEnviada_check" CHECK ("cantidadEnviada" > 0),
  CONSTRAINT "DetalleTraspaso_cantidadRecibida_check" CHECK ("cantidadRecibida" IS NULL OR "cantidadRecibida" >= 0),
  CONSTRAINT "DetalleTraspaso_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DetalleTraspaso_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "DetalleTraspaso_saborId_idx" ON "DetalleTraspaso"("saborId");

CREATE TABLE "MovimientoInventarioProduccion" (
  "id" SERIAL PRIMARY KEY,
  "saborId" INTEGER NOT NULL,
  "tipo" "TipoMovimientoProduccion" NOT NULL,
  "litros" DECIMAL(14,3) NOT NULL,
  "conteoId" INTEGER,
  "acondicionamientoId" INTEGER,
  "traspasoId" INTEGER,
  "actorUsuarioId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MovimientoInventarioProduccion_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioProduccion_conteoId_fkey" FOREIGN KEY ("conteoId") REFERENCES "ConteoProduccion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioProduccion_acondicionamientoId_fkey" FOREIGN KEY ("acondicionamientoId") REFERENCES "AcondicionamientoYogurtBase"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioProduccion_traspasoId_fkey" FOREIGN KEY ("traspasoId") REFERENCES "TraspasoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioProduccion_actorUsuarioId_fkey" FOREIGN KEY ("actorUsuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MovimientoInventarioProduccion_litros_check" CHECK ("litros" <> 0),
  -- Cada movimiento referencia exactamente el origen que corresponde a su tipo.
  CONSTRAINT "MovimientoInventarioProduccion_referencia_check" CHECK (
    ("tipo" = 'CONTEO' AND "conteoId" IS NOT NULL AND "acondicionamientoId" IS NULL AND "traspasoId" IS NULL)
    OR ("tipo" = 'SABORIZADO' AND "acondicionamientoId" IS NOT NULL AND "conteoId" IS NULL AND "traspasoId" IS NULL)
    OR ("tipo" IN ('TRASPASO_SALIDA', 'AJUSTE_TRASPASO') AND "traspasoId" IS NOT NULL AND "conteoId" IS NULL AND "acondicionamientoId" IS NULL)
  )
);
CREATE UNIQUE INDEX "MovimientoInventarioProduccion_acondicionamientoId_key" ON "MovimientoInventarioProduccion"("acondicionamientoId");
CREATE UNIQUE INDEX "MovimientoInventarioProduccion_traspaso_tipo_sabor_key" ON "MovimientoInventarioProduccion"("traspasoId", "tipo", "saborId") WHERE "traspasoId" IS NOT NULL;
CREATE INDEX "MovimientoInventarioProduccion_saborId_createdAt_idx" ON "MovimientoInventarioProduccion"("saborId", "createdAt");

INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('inventario-produccion:read', 'Consultar el inventario de producto terminado de producción'),
  ('inventario-produccion:manage', 'Registrar conteos físicos del inventario de producción'),
  ('traspasos:read', 'Consultar traspasos de producción a sucursal'),
  ('traspasos:manage', 'Enviar traspasos de producción a sucursal'),
  ('traspasos:receive', 'Recibir traspasos en sucursal registrando lo recibido'),
  ('traspasos:resolve', 'Resolver diferencias de traspasos');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON (
  (r."codigo" = 'ADMIN_GENERAL' AND p."codigo" IN ('inventario-produccion:read', 'inventario-produccion:manage', 'traspasos:read', 'traspasos:manage', 'traspasos:receive', 'traspasos:resolve'))
  OR (r."codigo" = 'OPERADOR_PRODUCCION' AND p."codigo" IN ('inventario-produccion:read', 'inventario-produccion:manage', 'traspasos:read', 'traspasos:manage'))
  OR (r."codigo" = 'CAPTURISTA_SUCURSAL' AND p."codigo" = 'traspasos:receive')
);
