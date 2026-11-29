-- Cancelación de traspasos en camino: solo desde ENVIADO, con actor, fecha y
-- motivo obligatorios. Los litros regresan a producción con un movimiento
-- CANCELACION_TRASPASO.
ALTER TABLE "TraspasoSucursal"
  ADD COLUMN "canceladoPorId" INTEGER,
  ADD COLUMN "canceladoAt" TIMESTAMP(3),
  ADD COLUMN "motivoCancelacion" TEXT,
  ADD CONSTRAINT "TraspasoSucursal_canceladoPorId_fkey" FOREIGN KEY ("canceladoPorId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Un traspaso cancelado nunca tiene recepción.
ALTER TABLE "TraspasoSucursal" DROP CONSTRAINT "TraspasoSucursal_recepcion_check";
ALTER TABLE "TraspasoSucursal" ADD CONSTRAINT "TraspasoSucursal_recepcion_check" CHECK (
  ("estado" IN ('ENVIADO', 'CANCELADO') AND "recibidoPorId" IS NULL AND "recibidoAt" IS NULL)
  OR ("estado" NOT IN ('ENVIADO', 'CANCELADO') AND "recibidoPorId" IS NOT NULL AND "recibidoAt" IS NOT NULL)
);

-- Cancelación completa (actor, fecha y motivo) exactamente en estado CANCELADO.
ALTER TABLE "TraspasoSucursal" ADD CONSTRAINT "TraspasoSucursal_cancelacion_check" CHECK (
  ("estado" <> 'CANCELADO' AND "canceladoPorId" IS NULL AND "canceladoAt" IS NULL AND "motivoCancelacion" IS NULL)
  OR ("estado" = 'CANCELADO' AND "canceladoPorId" IS NOT NULL AND "canceladoAt" IS NOT NULL
      AND "motivoCancelacion" IS NOT NULL AND length(btrim("motivoCancelacion")) BETWEEN 3 AND 500)
);

-- Solo se permiten las transiciones del flujo; un traspaso cerrado no cambia de estado.
CREATE FUNCTION "traspaso_sucursal_transicion_check"() RETURNS trigger AS $$
BEGIN
  IF NEW."estado" IS DISTINCT FROM OLD."estado" AND NOT (
    (OLD."estado" = 'ENVIADO' AND NEW."estado" IN ('RECIBIDO', 'CON_DIFERENCIA', 'CANCELADO'))
    OR (OLD."estado" = 'CON_DIFERENCIA' AND NEW."estado" = 'RESUELTO')
  ) THEN
    RAISE EXCEPTION 'Transición de traspaso no permitida: % -> %', OLD."estado", NEW."estado"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'TraspasoSucursal_transicion_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "TraspasoSucursal_transicion_check"
  BEFORE UPDATE OF "estado" ON "TraspasoSucursal"
  FOR EACH ROW EXECUTE FUNCTION "traspaso_sucursal_transicion_check"();

ALTER TABLE "MovimientoInventarioProduccion" DROP CONSTRAINT "MovimientoInventarioProduccion_referencia_check";
ALTER TABLE "MovimientoInventarioProduccion" ADD CONSTRAINT "MovimientoInventarioProduccion_referencia_check" CHECK (
  ("tipo" = 'CONTEO' AND "conteoId" IS NOT NULL AND "acondicionamientoId" IS NULL AND "traspasoId" IS NULL)
  OR ("tipo" = 'SABORIZADO' AND "acondicionamientoId" IS NOT NULL AND "conteoId" IS NULL AND "traspasoId" IS NULL)
  OR ("tipo" IN ('TRASPASO_SALIDA', 'AJUSTE_TRASPASO', 'CANCELACION_TRASPASO') AND "traspasoId" IS NOT NULL AND "conteoId" IS NULL AND "acondicionamientoId" IS NULL)
);

INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('traspasos:cancel', 'Cancelar traspasos en camino (el administrador o quien lo envió)');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" = 'traspasos:cancel'
WHERE r."codigo" IN ('ADMIN_GENERAL', 'OPERADOR_PRODUCCION');
