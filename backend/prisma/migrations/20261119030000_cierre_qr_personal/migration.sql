CREATE TABLE "InvitacionEmpleada" (
  "id" SERIAL NOT NULL,
  "usuarioId" INTEGER NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "venceAt" TIMESTAMP(3) NOT NULL,
  "usadaAt" TIMESTAMP(3),
  CONSTRAINT "InvitacionEmpleada_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InvitacionEmpleada_tokenHash_key" ON "InvitacionEmpleada"("tokenHash");
CREATE INDEX "InvitacionEmpleada_usuarioId_venceAt_idx" ON "InvitacionEmpleada"("usuarioId", "venceAt");
ALTER TABLE "InvitacionEmpleada" ADD CONSTRAINT "InvitacionEmpleada_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "EquipoPersonal" (
  "id" SERIAL NOT NULL,
  "usuarioId" INTEGER NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "venceAt" TIMESTAMP(3) NOT NULL,
  "revocadoAt" TIMESTAMP(3),
  CONSTRAINT "EquipoPersonal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EquipoPersonal_tokenHash_key" ON "EquipoPersonal"("tokenHash");
CREATE INDEX "EquipoPersonal_usuarioId_revocadoAt_idx" ON "EquipoPersonal"("usuarioId", "revocadoAt");
ALTER TABLE "EquipoPersonal" ADD CONSTRAINT "EquipoPersonal_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Sesion" ADD COLUMN "equipoPersonalId" INTEGER;
ALTER TABLE "Sesion" ADD COLUMN "cierreSucursalId" INTEGER;
ALTER TABLE "Sesion" ADD COLUMN "cierreFecha" DATE;
ALTER TABLE "Sesion" ADD COLUMN "cierreTurno" "TurnoInventarioSucursal";
CREATE INDEX "Sesion_equipoPersonalId_idx" ON "Sesion"("equipoPersonalId");
ALTER TABLE "Sesion" ADD CONSTRAINT "Sesion_equipoPersonalId_fkey" FOREIGN KEY ("equipoPersonalId") REFERENCES "EquipoPersonal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

UPDATE "Rol" SET "nombre" = 'Empleada de sucursal' WHERE "codigo" = 'CAPTURISTA_SUCURSAL';
DELETE FROM "RolPermiso" WHERE "rolId" IN (SELECT "id" FROM "Rol" WHERE "codigo" = 'CAPTURISTA_SUCURSAL')
  AND "permisoId" IN (SELECT "id" FROM "Permiso" WHERE "codigo" = 'inventario-sucursales:read');
UPDATE "UsuarioInterno" SET "sucursalId" = NULL WHERE "id" IN (
  SELECT ur."usuarioId" FROM "UsuarioRol" ur JOIN "Rol" r ON r."id" = ur."rolId" WHERE r."codigo" = 'CAPTURISTA_SUCURSAL'
);
