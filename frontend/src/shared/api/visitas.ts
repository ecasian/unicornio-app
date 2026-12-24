import { request } from './request';

export type EstadoVisita = 'LLEGADA' | 'LEVANTADA' | 'ENTREGADA';

export type VisitaHoy = {
  id: number;
  clienteId: number;
  repartidorId: number;
  llegadaAt: string;
  /** Posición de la visita entre las de hoy de esta tienda y repartidor. */
  numeroDelDia: number;
  estado: EstadoVisita;
  registroVigenteId: number | null;
  entregaVigenteId: number | null;
};

export type VisitasHoy = { fecha: string; timezone: string; visitas: VisitaHoy[] };

export const visitasApi = {
  hoy: (clienteId: number, repartidorId: number) =>
    request<VisitasHoy>(`/clientes/${clienteId}/visitas/hoy?repartidorId=${repartidorId}`),
  /** Idempotente: si la visita con ese número ya existe hoy, el servidor la devuelve con `retomada: true`. */
  registrarLlegada: (clienteId: number, repartidorId: number, numeroDelDia: number) =>
    request<VisitaHoy & { retomada: boolean }>(`/clientes/${clienteId}/visitas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repartidorId, numeroDelDia }),
    }),
};
