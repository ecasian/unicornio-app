// Verificador PostgreSQL de las categorías del POS: la migración siembra las siete categorías anteriores, nombres
// únicos sin distinguir mayúsculas, no se desactiva una categoría con productos activos, un producto activo solo vive
// en una categoría activa y la tablet recibe en orden las categorías activas que tienen productos de mostrador.
// Exige la base local aislada categorias_pos_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosCategoriasService } from '../dist/modules/pos/pos-categorias.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/categorias_pos_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado categorias_pos_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) };
const terminales = new PosTerminalesService(prisma, new AuthService(prisma, config));
const catalogo = new PosCatalogoService(prisma);
const categorias = new PosCategoriasService(prisma);

try {
  const sembradas = await categorias.listar();
  assert.deepEqual(
    sembradas.map((c) => [c.id, c.nombre, c.icono, c.activo]),
    [[CATEGORIA.VASO, 'Vasos', 'VASO', true], [CATEGORIA.MEDIO_LITRO, '½ litro', 'MEDIO_LITRO', true], [CATEGORIA.LITRO, 'Litro', 'LITRO', true],
      [CATEGORIA.HIELITO, 'Hielitos', 'HIELITO', true], [CATEGORIA.CEREAL, 'Cereales', 'CEREAL', true], [CATEGORIA.EXTRA, 'Extras', 'EXTRA', true],
      [CATEGORIA.PEDIDO_ANTICIPADO, 'Pedidos', 'PEDIDO', true]],
    'La migración siembra las siete categorías anteriores en su orden',
  );

  const bebidas = await categorias.crear({ nombre: `  Bebidas   ${s} `, icono: 'BEBIDA', orden: 5 });
  assert.equal(bebidas.nombre, `Bebidas ${s}`, 'El nombre se guarda sin espacios de más');
  await assert.rejects(categorias.crear({ nombre: `BEBIDAS ${s}`, icono: 'BEBIDA' }), /Ya existe una categoría/, 'Nombre repetido con otras mayúsculas');
  await assert.rejects(categorias.actualizar(CATEGORIA.EXTRA, { nombre: `bebidas ${s}` }), /Ya existe una categoría/, 'Renombrar a uno existente');
  await assert.rejects(categorias.actualizar(999999, { orden: 1 }), /no encontrada/);

  const agua = await catalogo.crearProducto({ nombre: `Agua ${s}`, categoriaId: bebidas.id, requiereSabor: false, precioBase: '15' });
  assert.equal(agua.categoria, `Bebidas ${s}`);
  assert.equal(agua.esHielito, false, 'Por defecto no es hielito');
  await assert.rejects(catalogo.crearProducto({ nombre: `Fantasma ${s}`, categoriaId: 999999, requiereSabor: false, precioBase: '1' }), /no existe/);

  await assert.rejects(categorias.actualizar(bebidas.id, { activo: false }), /1 producto activo/, 'Con productos activos no se desactiva');
  await catalogo.actualizarProducto(agua.id, { activo: false });
  const desactivada = await categorias.actualizar(bebidas.id, { activo: false, icono: 'POSTRE' });
  assert.deepEqual([desactivada.activo, desactivada.icono, desactivada.productosActivos, desactivada.productosInactivos], [false, 'POSTRE', 0, 1]);

  await assert.rejects(catalogo.crearProducto({ nombre: `Té ${s}`, categoriaId: bebidas.id, requiereSabor: false, precioBase: '1' }), /desactivada/, 'Alta en categoría inactiva');
  await assert.rejects(catalogo.actualizarProducto(agua.id, { activo: true }), /desactivada/, 'Activar un producto de categoría inactiva');
  const vaso = await catalogo.crearProducto({ nombre: `Vaso ${s}`, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '40' });
  await assert.rejects(catalogo.actualizarProducto(vaso.id, { categoriaId: bebidas.id }), /desactivada/, 'Mover a una categoría inactiva');
  // Un producto inactivo sí puede quedarse o moverse a una categoría inactiva.
  await catalogo.actualizarProducto(agua.id, { nombre: `Agua natural ${s}` });

  await categorias.actualizar(bebidas.id, { activo: true });
  const movido = await catalogo.actualizarProducto(agua.id, { activo: true, esHielito: true });
  assert.deepEqual([movido.activo, movido.esHielito], [true, true]);
  await catalogo.actualizarProducto(agua.id, { esHielito: false });

  // Catálogo de la tablet: solo categorías activas con productos de mostrador, por orden.
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Categorías ${s}` } });
  const usuario = await prisma.usuarioInterno.create({ data: { nombre: `Admin ${s}`, username: `verif-cat-${s}`, passwordHash: 'x' } });
  const alta = await terminales.crear(sucursal.id, 'Caja categorías', usuario.id);
  const { token } = await terminales.emparejar(alta.codigo, '10.9.0.9');
  const terminal = await terminales.autenticarTerminal(token);
  const vacia = await categorias.crear({ nombre: `Vacía ${s}`, icono: 'PAQUETE', orden: 1 });
  const tablet = await catalogo.catalogoTerminal(terminal);
  assert.deepEqual(tablet.categorias.map((c) => c.id), [bebidas.id, CATEGORIA.VASO], 'Bebidas (orden 5) antes que Vasos (10); sin categorías vacías');
  assert.deepEqual(tablet.categorias[0], { id: bebidas.id, nombre: `Bebidas ${s}`, icono: 'POSTRE' });
  assert.ok(tablet.productos.every((p) => typeof p.categoriaId === 'number' && !('categoria' in p)));
  assert.ok(!tablet.categorias.some((c) => c.id === vacia.id));

  // Pedidos anticipados y reporte reciben el nombre de la categoría.
  const fila = await prisma.productoPos.findUniqueOrThrow({ where: { id: vaso.id }, select: { categoria: { select: { nombre: true } } } });
  assert.equal(fila.categoria.nombre, 'Vasos');

  console.log('Verificación de categorías del POS: OK');
} finally {
  await prisma.$disconnect();
}
