// Verificador PostgreSQL del POS (fase 1): terminales emparejadas, sesiones de cajera,
// catálogo con precios por sucursal y restricciones. Exige una base local aislada
// pos_terminales_test y limpia los datos que crea (los usuarios con auditoría quedan
// eliminados lógicamente porque la bitácora es append-only).
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/pos_terminales_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado pos_terminales_test');
}

const prisma = new PrismaClient();
const suffix = randomUUID().slice(0, 8);
const created = { sabores: [], sucursales: [], usuarios: [], productos: [] };
const auth = new AuthService(prisma, { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) });
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const PIN = '482915';
const PASSWORD_ADMIN = 'clave-admin-segura-123';

async function expectReject(promise, pattern, label) {
  try { await promise; } catch (error) {
    const message = String(error?.message ?? error);
    if (pattern && !pattern.test(message)) throw new Error(`${label}: mensaje inesperado: ${message}`, { cause: error });
    return error;
  }
  throw new Error(`${label}: la operación se aceptó`);
}

async function usuario(nombre, rol, secreto) {
  const rolDb = await prisma.rol.findUniqueOrThrow({ where: { codigo: rol } });
  const user = await prisma.usuarioInterno.create({ data: {
    nombre: `${nombre} ${suffix}`, username: `verif-pos-${nombre.toLowerCase()}-${suffix}`, passwordHash: await hashPassword(secreto),
    roles: { create: [{ rolId: rolDb.id }] },
  } });
  created.usuarios.push(user.id);
  return user;
}

try {
  const [fresa, nuez, inactivo, sinObjetivo] = await Promise.all(['Fresa', 'Nuez', 'Inactivo', 'SinObjetivo'].map((nombre) => prisma.sabor.create({ data: { nombre: `POS ${suffix} ${nombre}` } })));
  created.sabores.push(fresa.id, nuez.id, inactivo.id, sinObjetivo.id);
  const [colibri, sanFernando] = await Promise.all(['Colibrí', 'San Fernando'].map((nombre) => prisma.sucursal.create({ data: { nombre: `POS ${suffix} ${nombre}` } })));
  created.sucursales.push(colibri.id, sanFernando.id);
  await prisma.stockObjetivoSucursal.createMany({ data: [fresa, nuez, inactivo].map(({ id }) => ({ sucursalId: colibri.id, saborId: id, litros: 10 })) });
  await prisma.sabor.update({ where: { id: inactivo.id }, data: { activo: false } });
  const empleada = await usuario('Empleada', 'CAPTURISTA_SUCURSAL', PIN);
  const admin = await usuario('Admin', 'ADMIN_GENERAL', PASSWORD_ADMIN);
  const repartidorRol = await prisma.rol.findUniqueOrThrow({ where: { codigo: 'REPARTIDOR' } });
  const sinPermiso = await prisma.usuarioInterno.create({ data: {
    nombre: `SinPermiso ${suffix}`, username: `verif-pos-sinpermiso-${suffix}`, passwordHash: await hashPassword(PASSWORD_ADMIN), roles: { create: [{ rolId: repartidorRol.id }] },
  } });
  created.usuarios.push(sinPermiso.id);

  // Alta de terminal: una sola terminal vigente por sucursal.
  const alta = await terminales.crear(colibri.id, 'Caja Colibrí', admin.id);
  assert.equal(alta.estado, 'PENDIENTE');
  assert.match(alta.codigo, /^[A-HJ-NP-Z2-9]{8}$/);
  await expectReject(terminales.crear(colibri.id, 'Otra caja', admin.id), /ya tiene una terminal/, 'Segunda terminal vigente');

  // Emparejamiento: código de un solo uso.
  await expectReject(terminales.emparejar('AAAA-AAAA', '10.0.0.1'), /Código inválido o vencido/, 'Código inexistente');
  const emparejada = await terminales.emparejar(alta.codigo.toLowerCase().replace(/^(.{4})/, '$1-'), '10.0.0.1');
  assert.equal(emparejada.terminal.sucursal.id, colibri.id);
  await expectReject(terminales.emparejar(alta.codigo, '10.0.0.1'), /Código inválido o vencido/, 'Código reutilizado');
  const terminal = await terminales.autenticarTerminal(emparejada.token);
  assert.equal(terminal?.id, alta.id);
  assert.equal(await terminales.autenticarTerminal('x'.repeat(43)), null);

  // Código vencido.
  const otra = await terminales.crear(sanFernando.id, 'Caja San Fernando', admin.id);
  await prisma.terminalPos.update({ where: { id: otra.id }, data: { codigoVenceAt: new Date(Date.now() - 1000) } });
  await expectReject(terminales.emparejar(otra.codigo, '10.0.0.2'), /Código inválido o vencido/, 'Código vencido');

  // Lista para elegir quién entra: empleadas con PIN y administradores; sin hashes.
  const pendiente = await prisma.usuarioInterno.create({ data: {
    nombre: `Pendiente ${suffix}`, username: `verif-pos-pendiente-${suffix}`, passwordHash: '',
    roles: { create: [{ rolId: (await prisma.rol.findUniqueOrThrow({ where: { codigo: 'CAPTURISTA_SUCURSAL' } })).id }] },
  } });
  created.usuarios.push(pendiente.id);
  const cajeras = (await terminales.listarCajeras(alta.id)).filter(({ id }) => created.usuarios.includes(id));
  assert.deepEqual(cajeras.map(({ id, metodo, frecuente }) => [id, metodo, frecuente]), [[empleada.id, 'PIN', false], [admin.id, 'CONTRASENA', false]], 'Empleadas primero, sin PIN pendiente ni roles sin pos:vender');
  assert.ok(cajeras.every((item) => !('passwordHash' in item)));

  // Sesión de cajera.
  await expectReject(terminales.iniciarSesion(terminal, empleada.username, '000000'), /Usuario o PIN incorrectos/, 'PIN incorrecto');
  await expectReject(terminales.iniciarSesion(terminal, sinPermiso.username, PASSWORD_ADMIN), /Usuario o PIN incorrectos/, 'Rol sin pos:vender');
  await expectReject(terminales.iniciarSesion(terminal, admin.username, PIN), /Usuario o PIN incorrectos/, 'Administrador con PIN corto');
  const sesionEmpleada = await terminales.iniciarSesion(terminal, `  ${empleada.username.toUpperCase()} `, PIN);
  assert.equal(sesionEmpleada.usuario.id, empleada.id);
  assert.equal((await terminales.autenticarSesion(terminal, sesionEmpleada.sesionToken))?.user.id, empleada.id);
  const ajena = { ...terminal, id: otra.id };
  assert.equal(await terminales.autenticarSesion(ajena, sesionEmpleada.sesionToken), null, 'La sesión no sirve en otra terminal');

  // Una sola caja: entrar con otra cuenta cierra la sesión anterior.
  const sesionAdmin = await terminales.iniciarSesion(terminal, admin.username, PASSWORD_ADMIN);
  assert.equal(await terminales.autenticarSesion(terminal, sesionEmpleada.sesionToken), null);
  assert.equal((await terminales.autenticarSesion(terminal, sesionAdmin.sesionToken))?.user.id, admin.id);
  await terminales.cerrarSesion((await terminales.autenticarSesion(terminal, sesionAdmin.sesionToken)).sesionId, admin.id, terminal.id);
  assert.equal(await terminales.autenticarSesion(terminal, sesionAdmin.sesionToken), null);

  // Desactivar a la empleada revoca su sesión de caja.
  const sesion2 = await terminales.iniciarSesion(terminal, empleada.username, PIN);
  await auth.setUserActive(empleada.id, false, admin.id);
  assert.equal(await terminales.autenticarSesion(terminal, sesion2.sesionToken), null);
  assert.equal(await prisma.sesionPos.count({ where: { usuarioId: empleada.id, revokedAt: null } }), 0);
  await auth.setUserActive(empleada.id, true, admin.id);

  // Reemplazo de tablet: el código nuevo invalida el token anterior al emparejar.
  const sesion3 = await terminales.iniciarSesion(terminal, empleada.username, PIN);
  const reemplazo = await terminales.regenerarCodigo(alta.id, admin.id);
  assert.ok(await terminales.autenticarTerminal(emparejada.token), 'El token anterior sigue vigente hasta emparejar');
  const nueva = await terminales.emparejar(reemplazo.codigo, '10.0.0.3');
  assert.equal(await terminales.autenticarTerminal(emparejada.token), null);
  assert.equal(await terminales.autenticarSesion(terminal, sesion3.sesionToken), null);

  // Catálogo con precio base, precio específico y sabores de la sucursal.
  const vaso = await catalogo.crearProducto({ nombre: `POS ${suffix} Vaso chico`, categoriaId: CATEGORIA.VASO, requiereSabor: true, toppingsIncluidos: 2, precioBase: '41', orden: 1 });
  const granola = await catalogo.crearProducto({ nombre: `POS ${suffix} Granola chica`, categoriaId: CATEGORIA.CEREAL, requiereSabor: false, precioBase: '30.00', orden: 2 });
  const baja = await catalogo.crearProducto({ nombre: `POS ${suffix} Descontinuado`, categoriaId: CATEGORIA.EXTRA, requiereSabor: false, precioBase: '5' });
  created.productos.push(vaso.id, granola.id, baja.id);
  await expectReject(catalogo.crearProducto({ nombre: vaso.nombre, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '1' }), /Ya existe un producto/, 'Nombre duplicado');
  await catalogo.actualizarProducto(baja.id, { activo: false });
  const conPrecio = await catalogo.reemplazarPreciosSucursal(vaso.id, [{ sucursalId: sanFernando.id, precio: '52' }]);
  assert.deepEqual(conPrecio.preciosSucursal.map(({ precio }) => precio), ['52.00']);
  await expectReject(catalogo.reemplazarPreciosSucursal(vaso.id, [{ sucursalId: colibri.id, precio: '1' }, { sucursalId: colibri.id, precio: '2' }]), /No repitas/, 'Sucursal repetida');

  const terminalNueva = await terminales.autenticarTerminal(nueva.token);
  const catColibri = await catalogo.catalogoTerminal(terminalNueva);
  const propios = catColibri.productos.filter(({ id }) => created.productos.includes(id));
  assert.deepEqual(propios.map(({ id, precio }) => [id, precio]), [[vaso.id, '41.00'], [granola.id, '30.00']]);
  assert.deepEqual(catColibri.sabores.filter(({ id }) => created.sabores.includes(id)).map(({ id }) => id).sort(), [fresa.id, nuez.id].sort());
  const catSanFernando = await catalogo.catalogoTerminal({ id: otra.id, nombre: otra.nombre, sucursal: { id: sanFernando.id, nombre: sanFernando.nombre } });
  assert.equal(catSanFernando.productos.find(({ id }) => id === vaso.id).precio, '52.00');
  await catalogo.actualizarProducto(granola.id, { precioBase: '31' });
  assert.notEqual((await catalogo.catalogoTerminal(terminalNueva)).version, catColibri.version, 'La versión cambia con el precio');

  // Revocación: la tablet deja de funcionar y se puede dar de alta otra terminal.
  await terminales.revocar(alta.id, admin.id);
  assert.equal(await terminales.autenticarTerminal(nueva.token), null);
  await expectReject(terminales.revocar(alta.id, admin.id), /Terminal vigente no encontrada/, 'Revocar dos veces');
  await expectReject(terminales.regenerarCodigo(alta.id, admin.id), /Terminal vigente no encontrada/, 'Código para revocada');
  const sucesora = await terminales.crear(colibri.id, 'Caja Colibrí nueva', admin.id);

  // Restricciones de PostgreSQL.
  await expectReject(prisma.productoPos.update({ where: { id: vaso.id }, data: { precioBase: -1 } }), /precioBase_check/, 'Precio negativo');
  await expectReject(prisma.productoPos.update({ where: { id: vaso.id }, data: { toppingsIncluidos: 9 } }), /toppings_check/, 'Toppings fuera de rango');
  await expectReject(prisma.terminalPos.update({ where: { id: alta.id }, data: { tokenHash: 'x', emparejadaAt: new Date() } }), /revocada_check/, 'Revocada con token');
  await expectReject(prisma.terminalPos.update({ where: { id: sucesora.id }, data: { codigoVenceAt: null } }), /codigo_check/, 'Código sin vencimiento');
  await expectReject(prisma.terminalPos.create({ data: { sucursalId: colibri.id, nombre: 'Duplicada' } }), /TerminalPos_vigente_key|Unique constraint/, 'Dos terminales vigentes');

  // Auditoría sin secretos.
  const eventos = await prisma.eventoAuditoria.findMany({ where: { accion: { startsWith: 'POS_' }, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) } } });
  assert.ok(eventos.some(({ accion }) => accion === 'POS_TERMINAL_PAIRED'));
  assert.ok(eventos.some(({ accion }) => accion === 'POS_LOGIN_FAILED'));
  const textoEventos = JSON.stringify(eventos, (_key, value) => (typeof value === 'bigint' ? value.toString() : value));
  assert.ok(!textoEventos.includes(PIN) && !textoEventos.includes(alta.codigo), 'La auditoría no guarda PIN ni código');

  console.log('PASS: alta y emparejamiento de terminal con código de un solo uso, código vencido, sesión de cajera por PIN y contraseña, una caja por terminal, revocación por desactivación, reemplazo de tablet, catálogo con precio por sucursal y sabores de la sucursal, revocación de terminal, restricciones PostgreSQL y auditoría sin secretos');
} finally {
  await prisma.sesionPos.deleteMany({ where: { usuarioId: { in: created.usuarios } } });
  await prisma.terminalPos.deleteMany({ where: { sucursalId: { in: created.sucursales } } });
  await prisma.precioProductoPosSucursal.deleteMany({ where: { productoId: { in: created.productos } } });
  await prisma.productoPos.deleteMany({ where: { id: { in: created.productos } } });
  await prisma.stockObjetivoSucursal.deleteMany({ where: { sucursalId: { in: created.sucursales } } });
  await prisma.sucursal.deleteMany({ where: { id: { in: created.sucursales } } });
  await prisma.sabor.deleteMany({ where: { id: { in: created.sabores } } });
  await prisma.usuarioRol.deleteMany({ where: { usuarioId: { in: created.usuarios } } });
  for (const id of created.usuarios) {
    await prisma.usuarioInterno.delete({ where: { id } }).catch(() => prisma.usuarioInterno.update({ where: { id }, data: { activo: false, eliminadoAt: new Date(), passwordHash: '' } }));
  }
  await prisma.$disconnect();
}
