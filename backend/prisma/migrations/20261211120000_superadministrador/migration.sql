-- Superadministrador: siempre va junto con ADMIN_GENERAL (de ahí hereda todos los permisos, también los
-- futuros) y es el único que administra cuentas de administrador general y de superadministrador.
INSERT INTO "Rol" ("codigo", "nombre") VALUES ('SUPERADMIN', 'Superadministrador');

-- La cuenta de administrador general activa más antigua (la del primer administrador) queda como superadministradora.
INSERT INTO "UsuarioRol" ("usuarioId", "rolId")
SELECT u."id", r."id"
FROM "UsuarioInterno" u, "Rol" r
WHERE r."codigo" = 'SUPERADMIN'
  AND u."id" = (
    SELECT u2."id" FROM "UsuarioInterno" u2
    JOIN "UsuarioRol" ur ON ur."usuarioId" = u2."id"
    JOIN "Rol" a ON a."id" = ur."rolId" AND a."codigo" = 'ADMIN_GENERAL'
    WHERE u2."activo" AND u2."eliminadoAt" IS NULL
    ORDER BY u2."id" ASC LIMIT 1
  );
