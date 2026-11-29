import { createHash, randomBytes, randomInt } from 'node:crypto';

/** Alfabeto del código de emparejamiento: sin 0/O, 1/I/L para dictarlo sin errores. */
const CODIGO_ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODIGO_LONGITUD = 8;
export const CODIGO_VIGENCIA_MS = 15 * 60 * 1000;
export const SESION_POS_VIGENCIA_MS = 12 * 60 * 60 * 1000;

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function generarCodigoEmparejamiento(): string {
  let codigo = '';
  for (let index = 0; index < CODIGO_LONGITUD; index += 1) codigo += CODIGO_ALFABETO[randomInt(CODIGO_ALFABETO.length)];
  return codigo;
}

/** Normaliza lo que captura la persona: mayúsculas, sin espacios ni guiones. */
export function normalizarCodigo(input: string): string | null {
  const codigo = input.toUpperCase().replace(/[\s-]/g, '');
  if (codigo.length !== CODIGO_LONGITUD) return null;
  for (const char of codigo) if (!CODIGO_ALFABETO.includes(char)) return null;
  return codigo;
}

export function generarToken(): string {
  return randomBytes(32).toString('base64url');
}

export function esTokenBienFormado(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

/** Extrae el token de `Authorization: Bearer <token>`. */
export function tokenDeAutorizacion(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header.trim());
  return match ? match[1] : null;
}
