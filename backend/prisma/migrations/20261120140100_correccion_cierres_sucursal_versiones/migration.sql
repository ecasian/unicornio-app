-- Cadena de versiones: cada corrección apunta al reporte que sustituye y cada
-- reporte se corrige a lo más una vez. El motivo se exige en las correcciones.
ALTER TABLE "ReporteInventarioSucursal"
  ADD COLUMN "corrigeReporteId" INTEGER,
  ADD COLUMN "motivoCorreccion" TEXT,
  ADD CONSTRAINT "ReporteInventarioSucursal_corrigeReporteId_fkey"
    FOREIGN KEY ("corrigeReporteId") REFERENCES "ReporteInventarioSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ReporteInventarioSucursal_correccion_check" CHECK (
    ("corrigeReporteId" IS NULL AND "motivoCorreccion" IS NULL)
    OR ("corrigeReporteId" IS NOT NULL AND "estado" <> 'BORRADOR' AND "motivoCorreccion" IS NOT NULL
        AND length(btrim("motivoCorreccion")) BETWEEN 3 AND 500)
  );
CREATE UNIQUE INDEX "ReporteInventarioSucursal_corrigeReporteId_key" ON "ReporteInventarioSucursal"("corrigeReporteId");

-- Solo un reporte vigente (borrador o confirmado) por sucursal, fecha y turno;
-- las versiones sustituidas quedan en el historial.
DROP INDEX "ReporteInventarioSucursal_sucursalId_fecha_turno_key";
CREATE UNIQUE INDEX "ReporteInventarioSucursal_vigente_key"
  ON "ReporteInventarioSucursal" ("sucursalId", "fecha", "turno")
  WHERE "estado" <> 'SUSTITUIDO';

INSERT INTO "Permiso" ("codigo", "descripcion")
VALUES ('inventario-sucursales:correct', 'Corregir cierres de sucursal confirmados mediante una nueva versión');
INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r CROSS JOIN "Permiso" p
WHERE r."codigo" = 'ADMIN_GENERAL' AND p."codigo" = 'inventario-sucursales:correct';
