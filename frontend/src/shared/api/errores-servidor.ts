import { request } from './request';

/** Error interno del servidor (5xx): sin cuerpos ni valores de la petición. */
export type ErrorServidor = {
  id: number; requestId: string | null; metodo: string; ruta: string; status: number;
  usuarioId: number | null; terminalId: number | null; tipo: string; detalle: string; pila: string; createdAt: string;
  usuario: { id: number; nombre: string | null } | null;
};

export type ListaErroresServidor = { dias: number; total: number; mostrados: number; errores: ErrorServidor[] };

export const PERIODOS_ERRORES = [1, 7, 31] as const;

export const erroresServidorApi = {
  list: (dias: number) => request<ListaErroresServidor>(`/errores-servidor?dias=${dias}`),
};
