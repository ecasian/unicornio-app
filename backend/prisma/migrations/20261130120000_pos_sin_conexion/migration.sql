-- POS fase 4: operación sin internet. Las ventas, turnos y movimientos subidos
-- desde la cola de la tablet guardan si ocurrieron sin conexión; las ventas que ya
-- no coinciden con el catálogo se registran tal como se cobraron, con sus diferencias.

-- AlterTable
ALTER TABLE "MovimientoCaja" ADD COLUMN     "sinConexion" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TurnoCaja" ADD COLUMN     "abiertoSinConexion" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cerradoSinConexion" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "VentaPos" ADD COLUMN     "diferencias" JSONB,
ADD COLUMN     "sinConexion" BOOLEAN NOT NULL DEFAULT false;


ALTER TABLE "VentaPos"
  ADD CONSTRAINT "VentaPos_diferencias_check" CHECK ("diferencias" IS NULL OR jsonb_typeof("diferencias") = 'array');
CREATE INDEX "VentaPos_diferencias_idx" ON "VentaPos"("turnoId") WHERE "diferencias" IS NOT NULL;
