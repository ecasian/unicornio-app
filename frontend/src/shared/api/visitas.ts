import { request } from './request';

export type EstadoVisita = 'LLEGADA' | 'LEVANTADA' | 'ENTREGADA';

export type VisitaHoy = {
  id: number;
  clienteId: number;
  repartidorId: number;
  llegadaAt: string;
  /** Día operativo: el de la llegada, aunque la visita se termine de madrugada. */
  fecha: string;
  /** Posición de la visita entre las de su día, de esta tienda y repartidor. */
  numeroDelDia: number;
  estado: EstadoVisita;
  registroVigenteId: number | null;
  entregaVigenteId: number | null;
};

type RespuestaHoy = {
  fecha: string;
  timezone: string;
  /** Hora del servidor al responder. */
  ahora: string;
  terminaAt: string;
  visitas: VisitaHoy[];
  /** Las de ayer: se terminan antes de `limite`. */
  diaAnterior: { fecha: string; limite: string; visitas: VisitaHoy[] };
};
/** `desfaseMs` lleva el reloj del dispositivo a la hora del servidor; la del dispositivo puede estar mal. */
export type VisitasHoy = RespuestaHoy & { desfaseMs: number };

export const visitasApi = {
  hoy: async (clienteId: number, repartidorId: number): Promise<VisitasHoy> => {
    const respuesta = await request<RespuestaHoy>(`/clientes/${clienteId}/visitas/hoy?repartidorId=${repartidorId}`);
    return { ...respuesta, desfaseMs: Date.parse(respuesta.ahora) - Date.now() };
  },
  /** Idempotente: si ese día ya existe la visita con ese número, el servidor la devuelve con `retomada: true`. */
  registrarLlegada: (clienteId: number, repartidorId: number, fecha: string, numeroDelDia: number) =>
    request<VisitaHoy & { retomada: boolean }>(`/clientes/${clienteId}/visitas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repartidorId, fecha, numeroDelDia }),
    }),
};
