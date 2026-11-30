-- POS fase 7: productos sobre pedido de la carta (mismo precio en todas las sucursales).
-- Griego, deslactosado y sin azúcar se piden de cualquier sabor; las natas no llevan sabor y cuentan contra el cupo diario.
-- Si un producto con el mismo nombre ya existe (alta manual), se conserva tal cual.
INSERT INTO "ProductoPos" ("nombre", "categoria", "requiereSabor", "precioBase", "orden", "pedidoAnticipado", "ventaMostrador", "kgNatas", "updatedAt") VALUES
  ('Yogurt griego 1 kg', 'PEDIDO_ANTICIPADO', true, 230, 10, true, false, NULL, CURRENT_TIMESTAMP),
  ('Yogurt griego ½ kg', 'PEDIDO_ANTICIPADO', true, 160, 11, true, false, NULL, CURRENT_TIMESTAMP),
  ('Natas 1 kg', 'PEDIDO_ANTICIPADO', false, 240, 20, true, false, 1, CURRENT_TIMESTAMP),
  ('Natas ½ kg', 'PEDIDO_ANTICIPADO', false, 170, 21, true, false, 0.5, CURRENT_TIMESTAMP),
  ('Deslactosado litro (envase)', 'PEDIDO_ANTICIPADO', true, 80, 30, true, false, NULL, CURRENT_TIMESTAMP),
  ('Deslactosado litro (bolsa)', 'PEDIDO_ANTICIPADO', true, 77, 31, true, false, NULL, CURRENT_TIMESTAMP)
ON CONFLICT ("nombre") DO NOTHING;

-- Litro sin azúcar de cualquier sabor: mismo precio que el litro en envase del mostrador (el que suma para el regalo).
-- Si todavía no hay litro en envase, no se crea; el administrador lo da de alta en Productos y precios.
INSERT INTO "ProductoPos" ("nombre", "categoria", "requiereSabor", "precioBase", "orden", "pedidoAnticipado", "ventaMostrador", "updatedAt")
SELECT 'Litro sin azúcar (sobre pedido)', 'PEDIDO_ANTICIPADO', true, p."precioBase", 40, true, false, CURRENT_TIMESTAMP
FROM "ProductoPos" p
WHERE p."categoria" = 'LITRO' AND p."cuentaParaRegalo" AND p."activo"
ORDER BY p."orden", p."id"
LIMIT 1
ON CONFLICT ("nombre") DO NOTHING;
