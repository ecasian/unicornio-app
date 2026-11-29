-- Presencia física por ubicación: cada sucursal y producción tienen un punto y
-- un radio (30 m por defecto, calibrable). Las operaciones en sitio guardan la
-- distancia y la precisión verificadas, sin guardar las coordenadas de la persona.
ALTER TABLE "Sucursal"
  ADD COLUMN "latitud" DECIMAL(9,6),
  ADD COLUMN "longitud" DECIMAL(9,6),
  ADD COLUMN "radioMetros" INTEGER NOT NULL DEFAULT 30,
  ADD CONSTRAINT "Sucursal_ubicacion_check" CHECK (
    ("latitud" IS NULL AND "longitud" IS NULL)
    OR ("latitud" BETWEEN -90 AND 90 AND "longitud" BETWEEN -180 AND 180)
  ),
  ADD CONSTRAINT "Sucursal_radioMetros_check" CHECK ("radioMetros" BETWEEN 5 AND 500);

-- Ubicación única de producción (fila id = 1).
CREATE TABLE "UbicacionProduccion" (
  "id" INTEGER NOT NULL DEFAULT 1 PRIMARY KEY,
  "latitud" DECIMAL(9,6) NOT NULL,
  "longitud" DECIMAL(9,6) NOT NULL,
  "radioMetros" INTEGER NOT NULL DEFAULT 30,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UbicacionProduccion_singleton_check" CHECK ("id" = 1),
  CONSTRAINT "UbicacionProduccion_coordenadas_check" CHECK ("latitud" BETWEEN -90 AND 90 AND "longitud" BETWEEN -180 AND 180),
  CONSTRAINT "UbicacionProduccion_radioMetros_check" CHECK ("radioMetros" BETWEEN 5 AND 500)
);

-- Evidencia de presencia: distancia y precisión (metros) o ambas nulas (administrador o registro anterior).
ALTER TABLE "ReporteInventarioSucursal"
  ADD COLUMN "confirmacionDistanciaM" INTEGER,
  ADD COLUMN "confirmacionPrecisionM" INTEGER,
  ADD CONSTRAINT "ReporteInventarioSucursal_confirmacion_presencia_check" CHECK (
    ("confirmacionDistanciaM" IS NULL AND "confirmacionPrecisionM" IS NULL)
    OR ("confirmacionDistanciaM" >= 0 AND "confirmacionPrecisionM" >= 0)
  );

ALTER TABLE "TraspasoSucursal"
  ADD COLUMN "envioDistanciaM" INTEGER,
  ADD COLUMN "envioPrecisionM" INTEGER,
  ADD COLUMN "recepcionDistanciaM" INTEGER,
  ADD COLUMN "recepcionPrecisionM" INTEGER,
  ADD CONSTRAINT "TraspasoSucursal_envio_presencia_check" CHECK (
    ("envioDistanciaM" IS NULL AND "envioPrecisionM" IS NULL) OR ("envioDistanciaM" >= 0 AND "envioPrecisionM" >= 0)
  ),
  ADD CONSTRAINT "TraspasoSucursal_recepcion_presencia_check" CHECK (
    ("recepcionDistanciaM" IS NULL AND "recepcionPrecisionM" IS NULL) OR ("recepcionDistanciaM" >= 0 AND "recepcionPrecisionM" >= 0)
  );

ALTER TABLE "ConteoProduccion"
  ADD COLUMN "distanciaM" INTEGER,
  ADD COLUMN "precisionM" INTEGER,
  ADD CONSTRAINT "ConteoProduccion_presencia_check" CHECK (
    ("distanciaM" IS NULL AND "precisionM" IS NULL) OR ("distanciaM" >= 0 AND "precisionM" >= 0)
  );

INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('ubicaciones:manage', 'Configurar y calibrar la ubicación de sucursales y producción');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" = 'ubicaciones:manage'
WHERE r."codigo" = 'ADMIN_GENERAL';
