// Restablece la contraseña de una cuenta de administrador desde la terminal del servidor (por ejemplo con
// `railway ssh` dentro del Backend): sirve para recuperar el acceso cuando nadie puede entrar al ERP. Muestra
// los usuarios de administrador activos, pide el usuario y la contraseña nueva sin mostrarla (dos veces),
// revoca las sesiones de esa cuenta y deja el evento en la auditoría. Nunca imprime la contraseña.
import { createInterface } from 'node:readline/promises';
import process, { stdin, stdout } from 'node:process';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';

const ROLES_ADMIN = ['ADMIN_GENERAL', 'SUPERADMIN'];
const ROSTER_LOCK = 1398034245;

/** Cuentas de administrador activas: solo usuario, nombre y roles (sin datos sensibles). */
export async function administradoresActivos(prisma) {
  const cuentas = await prisma.usuarioInterno.findMany({
    where: { activo: true, eliminadoAt: null, roles: { some: { rol: { codigo: { in: ROLES_ADMIN } } } } },
    select: { id: true, username: true, nombre: true, roles: { select: { rol: { select: { codigo: true } } } } },
    orderBy: { id: 'asc' },
  });
  return cuentas.map((c) => ({ id: c.id, username: c.username, nombre: c.nombre, roles: c.roles.map(({ rol }) => rol.codigo) }));
}

/** Cambia la contraseña de una cuenta de administrador activa, revoca sus sesiones y lo audita. */
export async function restablecerContrasena(prisma, usernameInput, password) {
  const username = usernameInput.trim().toLowerCase();
  if (password.length < 12 || password.length > 128) throw new Error('La contraseña debe tener entre 12 y 128 caracteres.');
  const passwordHash = await hashPassword(password);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ROSTER_LOCK}::integer, 1::integer)`;
    const cuenta = await tx.usuarioInterno.findFirst({
      where: { username, activo: true, eliminadoAt: null, roles: { some: { rol: { codigo: { in: ROLES_ADMIN } } } } },
      select: { id: true },
    });
    if (!cuenta) throw new Error('No existe una cuenta de administrador activa con ese usuario.');
    const ahora = new Date();
    await tx.usuarioInterno.update({ where: { id: cuenta.id }, data: { passwordHash } });
    await tx.sesion.updateMany({ where: { usuarioId: cuenta.id, revokedAt: null }, data: { revokedAt: ahora } });
    await tx.sesionPos.updateMany({ where: { usuarioId: cuenta.id, revokedAt: null }, data: { revokedAt: ahora } });
    await tx.eventoAuditoria.create({ data: {
      accion: 'CLI_PASSWORD_RESET', ruta: 'local-reset-password', metodo: 'CLI', resultado: 'SUCCESS', metadata: { userId: cuenta.id },
    } });
    return cuenta.id;
  });
}

async function readMasked(label) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') throw new Error('Se requiere una terminal interactiva para capturar la contraseña sin mostrarla.');
  stdout.write(label);
  stdin.setEncoding('utf8');
  stdin.setRawMode(true);
  stdin.resume();
  let value = '';
  return new Promise((resolve, reject) => {
    const terminar = () => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); };
    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === '\u0003') { terminar(); reject(new Error('Cancelado.')); return; }
        if (character === '\r' || character === '\n') { terminar(); stdout.write('\r\n'); resolve(value); return; }
        if (character === '\u0008' || character === '\u007f') {
          if (value.length) { value = value.slice(0, -1); stdout.write('\b \b'); }
          continue;
        }
        if (character >= ' ') { value += character; stdout.write('*'); }
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const prisma = new PrismaClient();
  try {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL debe apuntar explícitamente a la base del entorno.');
    const cuentas = await administradoresActivos(prisma);
    if (!cuentas.length) throw new Error('No hay administradores activos; usa npm run bootstrap:admin.');
    stdout.write('Cuentas de administrador activas:\n');
    for (const c of cuentas) stdout.write(`  ${c.username} · ${c.nombre} · ${c.roles.join(', ')}\n`);
    const readline = createInterface({ input: stdin, output: stdout });
    const username = (await readline.question('Usuario a restablecer: ')).trim();
    readline.close();
    const password = await readMasked('Contraseña nueva (mínimo 12 caracteres): ');
    if (password.length < 12 || password.length > 128) throw new Error('La contraseña debe tener entre 12 y 128 caracteres.');
    const confirmation = await readMasked('Repite la contraseña: ');
    if (password !== confirmation) throw new Error('Las contraseñas no coinciden.');
    const id = await restablecerContrasena(prisma, username, password);
    stdout.write(`Contraseña restablecida (ID ${id}). Se cerraron sus sesiones anteriores; guárdala en tu gestor seguro.\n`);
  } catch (error) {
    stdout.write(`${error instanceof Error ? error.message : 'No se pudo restablecer.'}\n`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
