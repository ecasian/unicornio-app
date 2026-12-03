-- Reporte de ventas del POS con descarga en Excel y PDF: solo ADMIN_GENERAL.
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('reportes-ventas:read', 'Consultar y descargar el reporte de ventas de sucursales');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" = 'reportes-ventas:read'
WHERE r."codigo" = 'ADMIN_GENERAL';
