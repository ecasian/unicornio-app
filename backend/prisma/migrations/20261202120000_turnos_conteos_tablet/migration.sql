-- Fase 6 del POS: turnos de caja ligados al horario de la sucursal y conteos de
-- inventario de apertura y cierre en la tablet.

-- Horario de cada turno de sucursal, en minutos desde la medianoche local.
CREATE TABLE "HorarioTurnoSucursal" (
  "sucursalId" INTEGER NOT NULL,
  "turno" "TurnoInventarioSucursal" NOT NULL,
  "inicioMinutos" INTEGER NOT NULL,
  "finMinutos" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HorarioTurnoSucursal_pkey" PRIMARY KEY ("sucursalId", "turno"),
  CONSTRAINT "HorarioTurnoSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "HorarioTurnoSucursal_rango_check" CHECK ("inicioMinutos" >= 0 AND "inicioMinutos" < "finMinutos" AND "finMinutos" <= 1440)
);

-- Horarios vigentes de las cinco sucursales (antes fijos en el código).
INSERT INTO "HorarioTurnoSucursal" ("sucursalId", "turno", "inicioMinutos", "finMinutos", "updatedAt")
SELECT s."id", h."turno"::"TurnoInventarioSucursal", h."inicio", h."fin", CURRENT_TIMESTAMP
FROM "Sucursal" s
JOIN (VALUES
  ('carranza', 'MATUTINO', 480, 870), ('carranza', 'VESPERTINO', 990, 1260),
  ('ayuntamiento', 'MATUTINO', 480, 870), ('ayuntamiento', 'VESPERTINO', 990, 1260),
  ('colibri', 'MATUTINO', 480, 870), ('colibri', 'VESPERTINO', 990, 1260),
  ('villa centro', 'MATUTINO', 480, 870), ('villa centro', 'VESPERTINO', 990, 1260),
  ('san fernando', 'MATUTINO', 600, 960), ('san fernando', 'VESPERTINO', 960, 1320)
) AS h("clave", "turno", "inicio", "fin")
  ON lower(translate(btrim(s."nombre"), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')) = h."clave";

-- Cada turno de caja pertenece a un turno de sucursal de una fecha local y tiene su hora de cierre.
ALTER TABLE "TurnoCaja"
  ADD COLUMN "turnoSucursal" "TurnoInventarioSucursal",
  ADD COLUMN "fecha" DATE,
  ADD COLUMN "cierreProgramadoAt" TIMESTAMP(3),
  ADD COLUMN "cierreAnticipado" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "motivoCierreAnticipado" TEXT;
ALTER TABLE "TurnoCaja"
  ADD CONSTRAINT "TurnoCaja_horario_check" CHECK (
    ("turnoSucursal" IS NULL AND "fecha" IS NULL AND "cierreProgramadoAt" IS NULL)
    OR ("turnoSucursal" IS NOT NULL AND "fecha" IS NOT NULL AND "cierreProgramadoAt" IS NOT NULL)
  ),
  ADD CONSTRAINT "TurnoCaja_cierre_anticipado_check" CHECK (
    NOT "cierreAnticipado" OR ("cierreAutorizadoPorId" IS NOT NULL AND length(btrim(coalesce("motivoCierreAnticipado", ''))) BETWEEN 3 AND 300)
  );
CREATE INDEX "TurnoCaja_sucursalId_fecha_turnoSucursal_idx" ON "TurnoCaja"("sucursalId", "fecha", "turnoSucursal");

-- Conteos de la tablet: un ReporteInventarioSucursal confirmado por apertura y por cierre de cada turno de caja.
CREATE TYPE "MomentoConteoInventario" AS ENUM ('APERTURA', 'CIERRE');
ALTER TABLE "ReporteInventarioSucursal"
  ADD COLUMN "turnoCajaId" INTEGER,
  ADD COLUMN "momento" "MomentoConteoInventario",
  ADD COLUMN "sinConexion" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ReporteInventarioSucursal"
  ADD CONSTRAINT "ReporteInventarioSucursal_turnoCajaId_fkey" FOREIGN KEY ("turnoCajaId") REFERENCES "TurnoCaja"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ReporteInventarioSucursal_conteo_caja_check" CHECK (
    ("turnoCajaId" IS NULL AND "momento" IS NULL)
    OR ("turnoCajaId" IS NOT NULL AND "momento" IS NOT NULL AND "turno" IS NOT NULL AND "estado" <> 'BORRADOR')
  );

-- El cierre único por sucursal/fecha/turno aplica a los reportes anteriores; los de la tablet son uno
-- por momento de cada turno de caja (las correcciones sustituyen la versión anterior).
DROP INDEX "ReporteInventarioSucursal_vigente_key";
CREATE UNIQUE INDEX "ReporteInventarioSucursal_vigente_key"
  ON "ReporteInventarioSucursal" ("sucursalId", "fecha", "turno")
  WHERE "estado" <> 'SUSTITUIDO' AND "turnoCajaId" IS NULL;
CREATE UNIQUE INDEX "ReporteInventarioSucursal_conteo_caja_key"
  ON "ReporteInventarioSucursal" ("turnoCajaId", "momento")
  WHERE "estado" <> 'SUSTITUIDO';
CREATE INDEX "ReporteInventarioSucursal_turno_momento_idx"
  ON "ReporteInventarioSucursal" ("sucursalId", "fecha", "turno", "momento", "confirmadoAt");
