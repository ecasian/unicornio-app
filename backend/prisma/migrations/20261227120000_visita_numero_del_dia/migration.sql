-- Visitas recuperables: cada visita nueva lleva su día local y su número dentro del día (tienda + repartidor).
-- Aditiva: las visitas anteriores quedan en nulo y no se modifican; PostgreSQL no compara los nulos en el índice único.
-- AlterTable
ALTER TABLE "VisitaCliente" ADD COLUMN     "fechaLocal" DATE,
ADD COLUMN     "numeroDelDia" INTEGER;

-- El día y el número van juntos, y el número empieza en 1.
ALTER TABLE "VisitaCliente" ADD CONSTRAINT "VisitaCliente_numeroDelDia_check"
  CHECK (("fechaLocal" IS NULL AND "numeroDelDia" IS NULL) OR ("fechaLocal" IS NOT NULL AND "numeroDelDia" IS NOT NULL AND "numeroDelDia" >= 1));

-- CreateIndex
CREATE UNIQUE INDEX "VisitaCliente_clienteId_repartidorId_fechaLocal_numeroDelDi_key" ON "VisitaCliente"("clienteId", "repartidorId", "fechaLocal", "numeroDelDia");
