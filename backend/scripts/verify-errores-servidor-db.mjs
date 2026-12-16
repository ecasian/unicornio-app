// Verificador PostgreSQL del registro de errores del servidor: guarda el error, la tabla es append-only (UPDATE,
// DELETE y TRUNCATE rechazados), la consulta por días con el nombre de quien hizo la petición, el pendiente del
// inicio de las últimas 24 horas y el permiso solo para SUPERADMIN. Exige la base local aislada errores_servidor_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { ErroresServidorService } from '../dist/modules/errores-servidor/errores-servidor.service.js';
import { InicioService } from '../dist/modules/inicio/inicio.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/errores_servidor_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado errores_servidor_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const errores = new ErroresServidorService(prisma);
const inicio = new InicioService(prisma, config);
const rechaza = async (sql, mensaje) => assert.rejects(prisma.$executeRawUnsafe(sql), /append-only/, mensaje);

try {
  const conPermiso = await prisma.rolPermiso.findMany({ where: { permiso: { codigo: 'errores-servidor:read' } }, select: { rol: { select: { codigo: true } } } });
  assert.deepEqual(conPermiso.map(({ rol }) => rol.codigo), ['SUPERADMIN'], 'Solo SUPERADMIN consulta los errores');

  const usuario = await prisma.usuarioInterno.create({ data: { nombre: `Verif errores ${s}`, username: `verif-errores-${s}`, passwordHash: 'x' } });
  const base = { metodo: 'POST', status: 500, terminalId: null, tipo: 'Error', detalle: 'falló', pila: 'at prueba' };
  const salida = console.error;
  console.error = () => undefined;
  try {
    await errores.registrar({ ...base, requestId: `req-${s}`, ruta: `/api/prueba/${s}`, usuarioId: usuario.id });
    await errores.registrar({ ...base, requestId: null, ruta: `/api/prueba/${s}/sin-usuario`, usuarioId: null });
  } finally {
    console.error = salida;
  }
  const guardados = await prisma.errorServidor.findMany({ where: { ruta: { startsWith: `/api/prueba/${s}` } }, orderBy: { id: 'asc' } });
  assert.equal(guardados.length, 2, 'Se guardan los dos errores');
  const [primero] = guardados;

  await rechaza(`UPDATE "ErrorServidor" SET "detalle" = 'otro' WHERE "id" = ${primero.id}`, 'No se modifica');
  await rechaza(`DELETE FROM "ErrorServidor" WHERE "id" = ${primero.id}`, 'No se borra');
  await rechaza('TRUNCATE "ErrorServidor"', 'No se vacía');

  const lista = await errores.listar(1);
  const mios = lista.errores.filter((error) => error.ruta.startsWith(`/api/prueba/${s}`));
  assert.deepEqual(mios.map((error) => error.usuario), [null, { id: usuario.id, nombre: usuario.nombre }], 'Del más reciente al más antiguo, con el nombre');
  assert.equal((await errores.listar(1, new Date(Date.now() + 2 * 24 * 60 * 60 * 1000))).errores.filter((error) => error.ruta.startsWith(`/api/prueba/${s}`)).length, 0, 'Fuera del periodo no aparecen');

  const superadmin = { id: usuario.id, username: 'x', nombre: 'x', repartidorId: null, roles: ['SUPERADMIN'], permissions: ['errores-servidor:read'] };
  const pendientes = await inicio.pendientes(superadmin);
  assert.ok((pendientes.pendientes.find((p) => p.tipo === 'ERRORES_SERVIDOR')?.cantidad ?? 0) >= 2, 'El inicio cuenta los errores de las últimas 24 horas');
  const dueno = await inicio.pendientes({ ...superadmin, roles: ['ADMIN_GENERAL'], permissions: ['pos:manage'] });
  assert.equal(dueno.pendientes.some((p) => p.tipo === 'ERRORES_SERVIDOR'), false, 'Sin el permiso no aparece');

  console.log('Verificación de errores del servidor: OK');
} finally {
  await prisma.$disconnect();
}
