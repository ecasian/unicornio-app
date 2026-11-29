-- Una visita admite un solo levantamiento original; las correcciones versionadas
-- reutilizan la visita y quedan fuera del índice. Los históricos sin visita
-- (visitaClienteId NULL) tampoco participan.
DO $$
DECLARE
  duplicadas INTEGER;
BEGIN
  SELECT COUNT(*) INTO duplicadas FROM (
    SELECT "visitaClienteId"
    FROM "RegistroExistencias"
    WHERE "visitaClienteId" IS NOT NULL AND "corrigeRegistroExistenciasId" IS NULL
    GROUP BY "visitaClienteId"
    HAVING COUNT(*) > 1
  ) AS repetidas;
  IF duplicadas > 0 THEN
    RAISE EXCEPTION 'Hay % visitas con más de un levantamiento original. Revísalas antes de aplicar esta migración; no se modifican datos automáticamente.', duplicadas;
  END IF;
END $$;

CREATE UNIQUE INDEX "RegistroExistencias_visita_original_key"
  ON "RegistroExistencias" ("visitaClienteId")
  WHERE "visitaClienteId" IS NOT NULL AND "corrigeRegistroExistenciasId" IS NULL;
