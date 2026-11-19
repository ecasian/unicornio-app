BEGIN;

ALTER TABLE "UsuarioInterno" ADD COLUMN "sucursalId" INTEGER,
  ADD COLUMN "eliminadoAt" TIMESTAMP(3),
  ADD CONSTRAINT "UsuarioInterno_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "UsuarioInterno_eliminado_inactivo" CHECK ("eliminadoAt" IS NULL OR NOT "activo");

CREATE TABLE "EquipoSucursal" (
  "id" SERIAL PRIMARY KEY,
  "sucursalId" INTEGER NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "venceAt" TIMESTAMP(3) NOT NULL,
  "revocadoAt" TIMESTAMP(3),
  CONSTRAINT "EquipoSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EquipoSucursal_tokenHash_key" ON "EquipoSucursal"("tokenHash");

ALTER TABLE "Sesion" ADD COLUMN "equipoSucursalId" INTEGER,
  ADD CONSTRAINT "Sesion_equipoSucursalId_fkey" FOREIGN KEY ("equipoSucursalId") REFERENCES "EquipoSucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Sesion_equipoSucursalId_idx" ON "Sesion"("equipoSucursalId");

ALTER TABLE "ReporteInventarioSucursal" ADD COLUMN "confirmadoPorId" INTEGER,
  ADD CONSTRAINT "ReporteInventarioSucursal_confirmadoPorId_fkey" FOREIGN KEY ("confirmadoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "Rol" ("codigo", "nombre") VALUES ('CAPTURISTA_SUCURSAL', 'Capturista de sucursal');
INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r CROSS JOIN "Permiso" p
WHERE r."codigo" = 'CAPTURISTA_SUCURSAL' AND p."codigo" IN
  ('auth:session', 'inventario-sucursales:read', 'inventario-sucursales:manage');

COMMIT;
