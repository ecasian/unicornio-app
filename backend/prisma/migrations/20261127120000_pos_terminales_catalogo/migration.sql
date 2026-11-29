-- Punto de venta (POS), fase 1: terminales de caja emparejadas por sucursal,
-- sesiones de cajera por PIN, catálogo de productos y precios por sucursal.
-- Los tokens de terminal y de sesión viajan por cabecera y solo se guarda su hash.

-- CreateEnum
CREATE TYPE "CategoriaProductoPos" AS ENUM ('VASO', 'MEDIO_LITRO', 'LITRO', 'HIELITO', 'CEREAL', 'EXTRA', 'PEDIDO_ANTICIPADO');

-- CreateTable
CREATE TABLE "TerminalPos" (
    "id" SERIAL NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "tokenHash" TEXT,
    "codigoHash" TEXT,
    "codigoVenceAt" TIMESTAMP(3),
    "emparejadaAt" TIMESTAMP(3),
    "revocadaAt" TIMESTAMP(3),
    "ultimoUsoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TerminalPos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SesionPos" (
    "id" UUID NOT NULL,
    "terminalId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SesionPos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductoPos" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "categoria" "CategoriaProductoPos" NOT NULL,
    "requiereSabor" BOOLEAN NOT NULL,
    "toppingsIncluidos" INTEGER NOT NULL DEFAULT 0,
    "precioBase" DECIMAL(10,2) NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductoPos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrecioProductoPosSucursal" (
    "productoId" INTEGER NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "precio" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrecioProductoPosSucursal_pkey" PRIMARY KEY ("productoId","sucursalId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TerminalPos_tokenHash_key" ON "TerminalPos"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "TerminalPos_codigoHash_key" ON "TerminalPos"("codigoHash");

-- CreateIndex
CREATE INDEX "TerminalPos_sucursalId_revocadaAt_idx" ON "TerminalPos"("sucursalId", "revocadaAt");

-- CreateIndex
CREATE UNIQUE INDEX "SesionPos_tokenHash_key" ON "SesionPos"("tokenHash");

-- CreateIndex
CREATE INDEX "SesionPos_terminalId_revokedAt_idx" ON "SesionPos"("terminalId", "revokedAt");

-- CreateIndex
CREATE INDEX "SesionPos_usuarioId_revokedAt_idx" ON "SesionPos"("usuarioId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductoPos_nombre_key" ON "ProductoPos"("nombre");

-- CreateIndex
CREATE INDEX "ProductoPos_activo_categoria_orden_idx" ON "ProductoPos"("activo", "categoria", "orden");

-- CreateIndex
CREATE INDEX "PrecioProductoPosSucursal_sucursalId_idx" ON "PrecioProductoPosSucursal"("sucursalId");

-- AddForeignKey
ALTER TABLE "TerminalPos" ADD CONSTRAINT "TerminalPos_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SesionPos" ADD CONSTRAINT "SesionPos_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "TerminalPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SesionPos" ADD CONSTRAINT "SesionPos_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "UsuarioInterno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrecioProductoPosSucursal" ADD CONSTRAINT "PrecioProductoPosSucursal_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoPos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrecioProductoPosSucursal" ADD CONSTRAINT "PrecioProductoPosSucursal_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "Sucursal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas de integridad.
ALTER TABLE "TerminalPos"
  ADD CONSTRAINT "TerminalPos_nombre_check" CHECK (length(btrim("nombre")) BETWEEN 1 AND 60),
  ADD CONSTRAINT "TerminalPos_codigo_check" CHECK (("codigoHash" IS NULL) = ("codigoVenceAt" IS NULL)),
  ADD CONSTRAINT "TerminalPos_emparejada_check" CHECK (("tokenHash" IS NULL) = ("emparejadaAt" IS NULL)),
  ADD CONSTRAINT "TerminalPos_revocada_check" CHECK ("revocadaAt" IS NULL OR ("tokenHash" IS NULL AND "codigoHash" IS NULL));

-- Una caja por sucursal: una sola terminal no revocada.
CREATE UNIQUE INDEX "TerminalPos_vigente_key" ON "TerminalPos"("sucursalId") WHERE "revocadaAt" IS NULL;

ALTER TABLE "ProductoPos"
  ADD CONSTRAINT "ProductoPos_nombre_check" CHECK (length(btrim("nombre")) BETWEEN 1 AND 80),
  ADD CONSTRAINT "ProductoPos_toppings_check" CHECK ("toppingsIncluidos" BETWEEN 0 AND 5),
  ADD CONSTRAINT "ProductoPos_precioBase_check" CHECK ("precioBase" >= 0);

ALTER TABLE "PrecioProductoPosSucursal"
  ADD CONSTRAINT "PrecioProductoPosSucursal_precio_check" CHECK ("precio" >= 0);

INSERT INTO "Permiso" ("codigo", "descripcion") VALUES
  ('pos:manage', 'Administrar terminales de caja, productos y precios del punto de venta'),
  ('pos:vender', 'Iniciar sesión y vender en una terminal de caja');

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" = 'pos:manage'
WHERE r."codigo" = 'ADMIN_GENERAL';

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id" FROM "Rol" r JOIN "Permiso" p ON p."codigo" = 'pos:vender'
WHERE r."codigo" IN ('ADMIN_GENERAL', 'CAPTURISTA_SUCURSAL');
