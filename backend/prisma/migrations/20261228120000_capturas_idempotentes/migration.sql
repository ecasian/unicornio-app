-- Capturas idempotentes (Fase 0B, PR 4A): cada levantamiento, entrega o corrección puede llevar la clave de su solicitud.
-- Aditiva: lo anterior queda con la clave en nulo y no se modifica ninguna fila.
ALTER TABLE "RegistroExistencias" ADD COLUMN "claveSolicitud" UUID;
ALTER TABLE "EntregaVisita" ADD COLUMN "claveSolicitud" UUID;
CREATE UNIQUE INDEX "RegistroExistencias_claveSolicitud_key" ON "RegistroExistencias"("claveSolicitud");
CREATE UNIQUE INDEX "EntregaVisita_claveSolicitud_key" ON "EntregaVisita"("claveSolicitud");

-- Una corrección pertenece a la misma visita que la versión que corrige. Solo revisa filas nuevas;
-- si la versión no existe, la rechaza la llave foránea.
CREATE FUNCTION "entrega_corrige_misma_visita"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "EntregaVisita" WHERE "id" = NEW."corrigeEntregaId" AND ("visitaClienteId" = NEW."visitaClienteId") IS NOT TRUE) THEN
    RAISE EXCEPTION 'Una corrección de entrega debe ser de la misma visita' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "EntregaVisita_misma_visita" BEFORE INSERT ON "EntregaVisita"
  FOR EACH ROW WHEN (NEW."corrigeEntregaId" IS NOT NULL) EXECUTE FUNCTION "entrega_corrige_misma_visita"();

CREATE FUNCTION "existencias_corrige_misma_visita"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "RegistroExistencias" WHERE "id" = NEW."corrigeRegistroExistenciasId" AND ("visitaClienteId" = NEW."visitaClienteId") IS NOT TRUE) THEN
    RAISE EXCEPTION 'Una corrección de existencias debe ser de la misma visita' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "RegistroExistencias_misma_visita" BEFORE INSERT ON "RegistroExistencias"
  FOR EACH ROW WHEN (NEW."corrigeRegistroExistenciasId" IS NOT NULL) EXECUTE FUNCTION "existencias_corrige_misma_visita"();
