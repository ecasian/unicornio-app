-- Tablero de indicadores del inicio: solo ADMIN_GENERAL.
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('tablero:read', 'Consultar el tablero de indicadores de ventas, reposición y pedidos');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" = 'tablero:read'
WHERE r."codigo" = 'ADMIN_GENERAL';
