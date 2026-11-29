-- ADMIN_SUCURSALES y ADMIN_GENERAL pertenecen a los dueños: se conserva solo
-- ADMIN_GENERAL, que tiene todos los permisos. Las cuentas con el rol retirado
-- reciben ADMIN_GENERAL, se revocan sus sesiones y cada cambio queda auditado.
CREATE TEMP TABLE retiro_admin_sucursales ON COMMIT DROP AS
SELECT ur."usuarioId"
FROM "UsuarioRol" ur
JOIN "Rol" r ON r."id" = ur."rolId"
WHERE r."codigo" = 'ADMIN_SUCURSALES';

INSERT INTO "UsuarioRol" ("usuarioId", "rolId")
SELECT t."usuarioId", g."id"
FROM retiro_admin_sucursales t
CROSS JOIN "Rol" g
WHERE g."codigo" = 'ADMIN_GENERAL'
ON CONFLICT ("usuarioId", "rolId") DO NOTHING;

UPDATE "Sesion" SET "revokedAt" = CURRENT_TIMESTAMP
WHERE "revokedAt" IS NULL AND "usuarioId" IN (SELECT "usuarioId" FROM retiro_admin_sucursales);

INSERT INTO "EventoAuditoria" ("actorUsuarioId", "accion", "ruta", "metodo", "resultado", "metadata")
SELECT NULL, 'USER_ROLES_MIGRATED', 'migration:20261120130000_retirar_admin_sucursales', 'MIGRATION', 'SUCCESS',
  jsonb_build_object('userId', t."usuarioId", 'removedRole', 'ADMIN_SUCURSALES', 'addedRole', 'ADMIN_GENERAL')
FROM retiro_admin_sucursales t;

DELETE FROM "UsuarioRol" WHERE "rolId" IN (SELECT "id" FROM "Rol" WHERE "codigo" = 'ADMIN_SUCURSALES');
DELETE FROM "RolPermiso" WHERE "rolId" IN (SELECT "id" FROM "Rol" WHERE "codigo" = 'ADMIN_SUCURSALES');
DELETE FROM "Rol" WHERE "codigo" = 'ADMIN_SUCURSALES';
