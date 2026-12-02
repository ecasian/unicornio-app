-- Promoción 2x1 en hielitos: la venta guarda lo descontado; las ventas previas quedan en 0.
ALTER TABLE "VentaPos" ADD COLUMN "descuento" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "VentaPos" ADD CONSTRAINT "VentaPos_descuento_no_negativo" CHECK ("descuento" >= 0);
