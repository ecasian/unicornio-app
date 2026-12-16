// Verificador PostgreSQL del superadministrador: solo él administra cuentas de administrador general y de
// superadministrador (crear, roles, contraseña, activar y eliminar), siempre lleva el rol de administrador
// general, no se puede desactivar ni quitar al último y, mientras no exista ninguno, se conserva la regla
// anterior. Exige la base local aislada y vacía superadmin_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/superadmin_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado superadmin_test');
}

const prisma = new PrismaClient();
const auth = new AuthService(prisma, { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) });
const CLAVE = 'clave-de-prueba-segura-123';
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);

try {
  assert.equal(await prisma.usuarioInterno.count(), 0, 'La base debe estar vacía de usuarios');
  assert.ok(await prisma.rol.findUnique({ where: { codigo: 'SUPERADMIN' } }), 'La migración carga el rol SUPERADMIN');
  const s = randomUUID().slice(0, 6);
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const cuenta = async (nombre, roles) => prisma.usuarioInterno.create({ data: {
    nombre, username: `${nombre.toLowerCase()}-${s}`, passwordHash: 'x', roles: { create: await Promise.all(roles.map(async (codigo) => ({ rolId: await rol(codigo) }))) },
  } });

  // Sin superadministrador: se conserva la regla anterior (un administrador administra a otro).
  const jonathan = await cuenta('Jonathan', ['ADMIN_GENERAL']);
  const fernanda = await cuenta('Fernanda', ['ADMIN_GENERAL']);
  await auth.resetPassword(fernanda.id, CLAVE, jonathan.id);

  // Esteban pasa a superadministrador; desde ahí los administradores ya no administran cuentas protegidas.
  const esteban = await cuenta('Esteban', ['ADMIN_GENERAL', 'SUPERADMIN']);
  const sesion = await auth.loadActiveUser(esteban.id);
  const admin = await auth.loadActiveUser(jonathan.id);
  // Hereda todos los del administrador general y suma los propios del superadministrador (errores del servidor).
  assert.deepEqual([...sesion.permissions].sort(), [...admin.permissions, 'errores-servidor:read'].sort(), 'El superadministrador tiene todos los permisos del administrador general y los suyos');
  assert.equal(admin.permissions.includes('errores-servidor:read'), false, 'El administrador general no ve los errores del servidor');
  assert.deepEqual(sesion.roles.sort(), ['ADMIN_GENERAL', 'SUPERADMIN']);

  const prohibido = /Solo un superadministrador/;
  await rechaza(auth.resetPassword(esteban.id, CLAVE, jonathan.id), prohibido, 'Administrador cambia la contraseña del superadministrador');
  await rechaza(auth.setUserActive(esteban.id, false, jonathan.id), prohibido, 'Administrador desactiva al superadministrador');
  await rechaza(auth.setUserRoles(esteban.id, ['ADMIN_GENERAL'], jonathan.id), prohibido, 'Administrador quita el rol al superadministrador');
  await rechaza(auth.resetPassword(fernanda.id, CLAVE, jonathan.id), prohibido, 'Administrador cambia la contraseña de otro administrador');
  await rechaza(auth.setUserRoles(jonathan.id, ['ADMIN_GENERAL', 'SUPERADMIN'], jonathan.id), prohibido, 'Administrador se da superadministrador');
  await rechaza(auth.createUser({ nombre: 'Otro admin', username: `otro-${s}`, password: CLAVE, roles: ['ADMIN_GENERAL'] }, jonathan.id), prohibido, 'Administrador crea administradores');

  // El administrador sí administra a su equipo (operadores, repartidores, empleadas).
  const operador = await auth.createUser({ nombre: 'Operador', username: `operador-${s}`, password: CLAVE, roles: ['OPERADOR_PRODUCCION'] }, jonathan.id);
  await auth.resetPassword(operador.id, 'otra-clave-segura-456', jonathan.id);
  await auth.setUserActive(operador.id, false, jonathan.id);
  await auth.removeInactiveUser(operador.id, jonathan.id);
  await rechaza(auth.setUserRoles(fernanda.id, ['OPERADOR_PRODUCCION'], jonathan.id), prohibido, 'Administrador degrada a otro administrador');

  // El superadministrador administra a los administradores.
  const nuevo = await auth.createUser({ nombre: 'Nueva admin', username: `nueva-${s}`, password: CLAVE, roles: ['ADMIN_GENERAL'] }, esteban.id);
  await auth.resetPassword(jonathan.id, CLAVE, esteban.id);
  await auth.setUserActive(nuevo.id, false, esteban.id);
  await auth.removeInactiveUser(nuevo.id, esteban.id);
  await rechaza(auth.createUser({ nombre: 'Solo super', username: `solo-${s}`, password: CLAVE, roles: ['SUPERADMIN'] }, esteban.id), /también lleva el rol de administrador general/, 'Superadministrador sin administrador general');

  // Nunca se queda el sistema sin superadministrador.
  await rechaza(auth.setUserActive(esteban.id, false, esteban.id), /último superadministrador/, 'Desactivar al último superadministrador');
  await rechaza(auth.setUserRoles(esteban.id, ['ADMIN_GENERAL'], esteban.id), /último superadministrador/, 'Quitar el último superadministrador');
  // Con un segundo superadministrador sí se puede.
  await auth.setUserRoles(fernanda.id, ['ADMIN_GENERAL', 'SUPERADMIN'], esteban.id);
  await auth.setUserRoles(fernanda.id, ['ADMIN_GENERAL'], esteban.id);
  assert.equal(await prisma.eventoAuditoria.count({ where: { accion: 'USER_ROLES_CHANGED', actorUsuarioId: esteban.id } }), 2, 'Los cambios quedan en la auditoría');

  console.log('Superadministrador verificado en PostgreSQL: solo él administra cuentas de administrador, hereda todos los permisos, siempre con administrador general, nunca se queda el sistema sin uno y regla anterior mientras no exista.');
} finally {
  await prisma.$disconnect();
}
