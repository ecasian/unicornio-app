import type { EntregaVisita } from './entregas';
import type { RegistroExistencias } from './existencias';
import { ApiError, request } from './request';

/** `SIN_CONFIRMAR` no significa que falló: puede venir en camino o seguir guardándose. */
export type SolicitudReparto =
  | { estado: 'SIN_CONFIRMAR' }
  | { estado: 'GUARDADA'; operacion: string; existencias: RegistroExistencias | null; entrega: EntregaVisita | null };

/** UUID v4 de una intención de guardar. `crypto.randomUUID` falta en navegadores anteriores a 2022 y en páginas sin HTTPS. */
export function nuevaClave(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** Qué se guardó con la clave de un envío cuya respuesta no llegó. */
export const consultarSolicitud = (clienteId: number, visitaId: number, clave: string) =>
  request<SolicitudReparto>(`/clientes/${clienteId}/visitas/${visitaId}/solicitudes/${clave}`);

/** El servidor no guardó porque ya hay otra versión: la trae para compararla con lo que se escribió. */
export function conflictoDeVersion<R>(error: unknown): { vigente: R; correccionPermitida: boolean } | null {
  if (!(error instanceof ApiError) || error.status !== 409 || !error.body || typeof error.body !== 'object') return null;
  const { codigo, vigente, correccionPermitida } = error.body as { codigo?: string; vigente?: R | null; correccionPermitida?: boolean };
  return (codigo === 'YA_REGISTRADA' || codigo === 'VERSION_ANTERIOR') && vigente ? { vigente, correccionPermitida: correccionPermitida === true } : null;
}
