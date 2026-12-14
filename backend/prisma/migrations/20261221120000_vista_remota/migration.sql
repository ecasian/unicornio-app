-- Vista remota de los dueños (sucursales en vivo): permiso de solo lectura para los administradores generales.
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('vista-remota:read', 'Consultar las sucursales en vivo: caja abierta, venta del día y avisos');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON r."codigo" = 'ADMIN_GENERAL' AND p."codigo" = 'vista-remota:read';
