-- Registro de errores internos del servidor (respuestas 5xx) para el superadministrador.
CREATE TABLE "ErrorServidor" (
    "id" SERIAL NOT NULL,
    "requestId" VARCHAR(64),
    "metodo" VARCHAR(10) NOT NULL,
    "ruta" VARCHAR(300) NOT NULL,
    "status" INTEGER NOT NULL,
    "usuarioId" INTEGER,
    "terminalId" INTEGER,
    "tipo" VARCHAR(100) NOT NULL,
    "detalle" VARCHAR(500) NOT NULL,
    "pila" VARCHAR(4000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ErrorServidor_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ErrorServidor_createdAt_idx" ON "ErrorServidor"("createdAt");

-- Append-only: los errores registrados no se modifican ni se borran.
CREATE FUNCTION error_servidor_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ErrorServidor is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ErrorServidor_append_only"
BEFORE UPDATE OR DELETE ON "ErrorServidor"
FOR EACH ROW EXECUTE FUNCTION error_servidor_append_only();
CREATE TRIGGER "ErrorServidor_append_only_truncate"
BEFORE TRUNCATE ON "ErrorServidor"
FOR EACH STATEMENT EXECUTE FUNCTION error_servidor_append_only();

-- Solo el superadministrador consulta los errores (los dueños con ADMIN_GENERAL no los necesitan).
INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('errores-servidor:read', 'Consultar los errores internos del servidor');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON r."codigo" = 'SUPERADMIN' AND p."codigo" = 'errores-servidor:read';
