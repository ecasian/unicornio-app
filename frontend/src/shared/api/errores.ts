import { ApiError } from './request';

/** Textos del marco, del proxy o del navegador: nunca se muestran. */
const TECNICO = /^((cannot (get|post|put|patch|delete)|forbidden|unauthorized|bad request|not found|conflict|internal|unexpected|failed|network)\b|throttler|<)/i;

/**
 * Sin respuesta, o con un error del servidor, no se sabe si una escritura quedó guardada. Solo un rechazo explícito (4xx)
 * asegura que no.
 */
export const resultadoIncierto = (error: unknown) => !(error instanceof ApiError) || error.status >= 500;

/** Qué ocurrió, en palabras del usuario. Conserva los mensajes de negocio del servidor y traduce los técnicos. */
export function mensajeDeError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'No hay conexión con el sistema. Revisa tu señal.';
  if (error.status >= 500) return 'El sistema tuvo un problema y no pudo responder. Espera un momento.';
  if (error.status === 401) return 'Tu sesión terminó. Vuelve a entrar.';
  if (error.status === 429) return 'Hubo demasiados intentos seguidos. Espera un minuto.';
  const cuerpo = error.body && typeof error.body === 'object' && 'message' in error.body ? error.body.message : null;
  // Una lista de mensajes viene de la validación de campos y nombra propiedades internas.
  if (typeof cuerpo === 'string' && cuerpo.trim() && !TECNICO.test(cuerpo.trim())) return cuerpo.trim();
  if (error.status === 403) return 'Tu cuenta no tiene permiso para hacer esto. Avisa a un administrador.';
  return 'El sistema cambió o se está actualizando. Espera un momento y recarga la página.';
}

/** Detalle para soporte en la consola del navegador, sin cuerpos ni datos capturados. */
export function anotarDiagnostico(operacion: string, error: unknown): void {
  console.warn(`[${operacion}]`, error instanceof ApiError ? { estado: error.status, solicitud: error.requestId ?? null } : { tipo: error instanceof Error ? error.name : typeof error });
}
