-- Entrega real y merma por visita a tienda (requisito de la predicción de ventas).

-- CreateTable
CREATE TABLE "EntregaVisita" (
    "id" SERIAL NOT NULL,
    "visitaClienteId" INTEGER NOT NULL,
    "corrigeEntregaId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EntregaVisita_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DetalleEntregaVisita" (
    "entregaId" INTEGER NOT NULL,
    "saborId" INTEGER NOT NULL,
    "presentacionId" INTEGER NOT NULL,
    "entregado" INTEGER NOT NULL,
    "merma" INTEGER NOT NULL,

    CONSTRAINT "DetalleEntregaVisita_pkey" PRIMARY KEY ("entregaId","saborId","presentacionId")
);

-- CreateIndex
CREATE UNIQUE INDEX "EntregaVisita_corrigeEntregaId_key" ON "EntregaVisita"("corrigeEntregaId");

-- CreateIndex
CREATE INDEX "EntregaVisita_visitaClienteId_idx" ON "EntregaVisita"("visitaClienteId");

-- AddForeignKey
ALTER TABLE "EntregaVisita" ADD CONSTRAINT "EntregaVisita_visitaClienteId_fkey" FOREIGN KEY ("visitaClienteId") REFERENCES "VisitaCliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntregaVisita" ADD CONSTRAINT "EntregaVisita_corrigeEntregaId_fkey" FOREIGN KEY ("corrigeEntregaId") REFERENCES "EntregaVisita"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleEntregaVisita" ADD CONSTRAINT "DetalleEntregaVisita_entregaId_fkey" FOREIGN KEY ("entregaId") REFERENCES "EntregaVisita"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleEntregaVisita" ADD CONSTRAINT "DetalleEntregaVisita_saborId_fkey" FOREIGN KEY ("saborId") REFERENCES "Sabor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetalleEntregaVisita" ADD CONSTRAINT "DetalleEntregaVisita_presentacionId_fkey" FOREIGN KEY ("presentacionId") REFERENCES "Presentacion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de datos.
ALTER TABLE "DetalleEntregaVisita" ADD CONSTRAINT "DetalleEntregaVisita_cantidades_check" CHECK ("entregado" >= 0 AND "merma" >= 0);
-- Una sola entrega original por visita; lo demás son correcciones.
CREATE UNIQUE INDEX "EntregaVisita_visita_original_key" ON "EntregaVisita"("visitaClienteId") WHERE "corrigeEntregaId" IS NULL;

-- La entrega y sus detalles no se modifican ni se borran: se corrigen con una versión nueva.
CREATE FUNCTION "entrega_visita_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Las entregas a tiendas no se modifican; registra una corrección' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "EntregaVisita_inmutable" BEFORE UPDATE OR DELETE ON "EntregaVisita" FOR EACH ROW EXECUTE FUNCTION "entrega_visita_inmutable"();
CREATE TRIGGER "DetalleEntregaVisita_inmutable" BEFORE UPDATE OR DELETE ON "DetalleEntregaVisita" FOR EACH ROW EXECUTE FUNCTION "entrega_visita_inmutable"();
