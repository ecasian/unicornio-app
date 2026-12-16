// Carga inicial del catálogo del POS con el menú y precios confirmados por los dueños (noviembre 2026).
// Es idempotente: crea solo los productos que no existen (por nombre) y nunca
// modifica precios ya capturados. Los precios de San Fernando se agregan solo si
// existe una sucursal cuyo nombre contenga «San Fernando» y el producto no tiene
// todavía precio específico ahí. Por seguridad solo corre contra PostgreSQL local
// salvo que se defina POS_SEED_PERMITIR_REMOTO=1 de forma explícita.
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) && process.env.POS_SEED_PERMITIR_REMOTO !== '1') {
  throw new Error('Carga bloqueada: DATABASE_URL no es local. Define POS_SEED_PERMITIR_REMOTO=1 solo si de verdad quieres cargar el menú en ese ambiente.');
}

// [nombre, categoria, requiereSabor, toppingsIncluidos, precioBase, precioSanFernando | null]
const MENU = [
  ['Vaso chico 290 ml', 'VASO', true, 2, '41', '52'],
  ['Vaso mediano 350 ml', 'VASO', true, 2, '43', '54'],
  ['Vaso grande 470 ml', 'VASO', true, 2, '46', '57'],
  ['½ litro envase', 'MEDIO_LITRO', true, 0, '53', '63'],
  ['½ litro bolsa', 'MEDIO_LITRO', true, 0, '50', '58'],
  ['½ litro envase propio', 'MEDIO_LITRO', true, 0, '47', '53'],
  ['Litro envase', 'LITRO', true, 0, '65', '75'],
  ['Litro bolsa', 'LITRO', true, 0, '62', '70'],
  ['Litro envase propio', 'LITRO', true, 0, '58', '68'],
  ['Hielito de yogurt', 'HIELITO', true, 0, '18', null],
  ['Rikiroz 100 g', 'CEREAL', false, 0, '10', null],
  ['Trigo inflado 100 g', 'CEREAL', false, 0, '10', null],
  ['Arroz inflado 100 g', 'CEREAL', false, 0, '10', null],
  ['Amaranto natural 100 g', 'CEREAL', false, 0, '10', null],
  ['Froot Loops 100 g', 'CEREAL', false, 0, '10', null],
  ['Galleta Oreo 100 g', 'CEREAL', false, 0, '10', null],
  ['Coco tostado 100 g', 'CEREAL', false, 0, '20', null],
  ['Granola Unicornio chica 130 g', 'CEREAL', false, 0, '30', null],
  ['Granola Unicornio grande 350 g', 'CEREAL', false, 0, '60', null],
  ['Vaso con nuez de macadamia', 'EXTRA', false, 0, '60', null],
  ['Botella de agua', 'EXTRA', false, 0, '20', null],
  ['Galletas', 'EXTRA', false, 0, '26', null],
  ['Miel bolsa individual', 'EXTRA', false, 0, '10', null],
  ['Miel bote chico', 'EXTRA', false, 0, '70', null],
  ['Miel bote grande', 'EXTRA', false, 0, '110', null],
  ['Yogurt griego 1 kg', 'PEDIDO_ANTICIPADO', true, 0, '230', null],
  ['Yogurt griego ½ kg', 'PEDIDO_ANTICIPADO', true, 0, '160', null],
  ['Vaso de yogurt griego 250 g', 'PEDIDO_ANTICIPADO', true, 2, '75', null],
  ['Natas 1 kg', 'PEDIDO_ANTICIPADO', false, 0, '240', null],
  ['Natas ½ kg', 'PEDIDO_ANTICIPADO', false, 0, '170', null],
  ['Deslactosado litro envase', 'PEDIDO_ANTICIPADO', true, 0, '80', null],
  ['Deslactosado litro bolsa', 'PEDIDO_ANTICIPADO', true, 0, '77', null],
];

const prisma = new PrismaClient();
try {
  const sanFernando = await prisma.sucursal.findFirst({ where: { nombre: { contains: 'San Fernando', mode: 'insensitive' } }, select: { id: true, nombre: true } });
  // Categorías del catálogo por su ícono (las sembró la migración de categorías).
  const categorias = new Map((await prisma.categoriaPos.findMany({ select: { id: true, icono: true } })).map((c) => [c.icono, c.id]));
  const categoriaId = (categoria) => categorias.get(categoria === 'PEDIDO_ANTICIPADO' ? 'PEDIDO' : categoria);
  let creados = 0;
  let preciosSucursal = 0;
  for (const [index, [nombre, categoria, requiereSabor, toppingsIncluidos, precioBase, precioSanFernando]] of MENU.entries()) {
    let producto = await prisma.productoPos.findUnique({ where: { nombre }, select: { id: true } });
    if (!producto) {
      // Promoción: el litro en envase suma; la bolsita de trigo es el regalo; los demás
      // cereales individuales (excepto coco tostado) se pueden pedir a cambio con cargo.
      const promocion = {
        cuentaParaRegalo: nombre === 'Litro envase',
        regaloPredeterminado: nombre === 'Trigo inflado 100 g',
        canjeableComoRegalo: categoria === 'CEREAL' && / 100 g$/.test(nombre) && !/^(Trigo inflado|Coco tostado)/.test(nombre),
      };
      producto = await prisma.productoPos.create({ data: { nombre, categoriaId: categoriaId(categoria), esHielito: categoria === 'HIELITO', requiereSabor, toppingsIncluidos, precioBase, orden: (index + 1) * 10, ...promocion }, select: { id: true } });
      creados += 1;
    }
    if (sanFernando && precioSanFernando) {
      const existente = await prisma.precioProductoPosSucursal.findUnique({ where: { productoId_sucursalId: { productoId: producto.id, sucursalId: sanFernando.id } } });
      if (!existente) {
        await prisma.precioProductoPosSucursal.create({ data: { productoId: producto.id, sucursalId: sanFernando.id, precio: precioSanFernando } });
        preciosSucursal += 1;
      }
    }
  }
  console.log(`Catálogo POS: ${creados} productos nuevos de ${MENU.length}; ${preciosSucursal} precios nuevos para ${sanFernando?.nombre ?? '(no hay sucursal San Fernando)'}.`);
} finally {
  await prisma.$disconnect();
}
