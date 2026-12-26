import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/**
 * Crea una sesión temporal para los verificadores HTTP locales: ADMIN_GENERAL por defecto, o el rol y la ficha de
 * repartidor que se indiquen para comprobar permisos y alcance.
 * Guarda solo los hashes, igual que el Backend, y envía cookie, Origin y CSRF.
 * El usuario no puede iniciar sesión ni borrarse (la auditoría es append-only);
 * al cerrar se revocan sus sesiones y queda desactivado.
 */
export async function createVerifierSession(prisma, label, { rol = 'ADMIN_GENERAL', repartidorId } = {}) {
  const origin = process.env.PUBLIC_ORIGIN ?? '';
  const parsed = new URL(origin);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) && origin === parsed.origin,
    'Los verificadores requieren PUBLIC_ORIGIN local y exacto');
  const role = await prisma.rol.findUniqueOrThrow({ where: { codigo: rol } });
  const user = await prisma.usuarioInterno.create({ data: {
    nombre: `Verificador ${label}`,
    username: `verificador-${label}-${randomUUID().slice(0, 8)}`.toLowerCase().slice(0, 40),
    passwordHash: '!sin-acceso-por-contrasena',
    repartidorId,
    roles: { create: { rolId: role.id } },
  } });
  const token = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  await prisma.sesion.create({ data: {
    tokenHash: sha256(token), csrfHash: sha256(csrfToken), usuarioId: user.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  } });
  const cookieName = origin.startsWith('https://') ? '__Host-unicornio_session' : 'unicornio_session';
  const authHeaders = { Cookie: `${cookieName}=${token}`, Origin: origin, 'X-CSRF-Token': csrfToken };
  return {
    fetch: (url, init = {}) => globalThis.fetch(url, { ...init, headers: { ...init.headers, ...authHeaders } }),
    async close() {
      await prisma.sesion.updateMany({ where: { usuarioId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await prisma.usuarioInterno.update({ where: { id: user.id }, data: { activo: false } });
    },
  };
}
