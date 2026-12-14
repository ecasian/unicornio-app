import { request } from './request';

export type EstadoSolicitudCancelacion = 'PENDIENTE' | 'APROBADA' | 'RECHAZADA' | 'VENCIDA';
export const ESTADO_SOLICITUD: Record<EstadoSolicitudCancelacion, string> = {
  PENDIENTE: 'Esperando respuesta', APROBADA: 'Aprobada', RECHAZADA: 'Rechazada', VENCIDA: 'Venció',
};

/** Cancelación de una venta pedida en la tablet para aprobarse a distancia. */
export type SolicitudCancelacion = {
  id: number; uuid: string; estado: EstadoSolicitudCancelacion; motivo: string; motivoRechazo: string | null;
  createdAt: string; respondidaAt: string | null;
  solicitadaPor: { id: number; nombre: string }; respondidaPor: { id: number; nombre: string } | null;
  sucursal: { id: number; nombre: string }; terminal: { id: number; nombre: string };
  venta: {
    id: number; folio: string; total: string; descuento: string; vendidaAt: string;
    pagos: { metodo: string; monto: string }[];
    renglones: { producto: string; sabor: string | null; sabor2: string | null; cantidad: number; importe: string; esRegalo: boolean }[];
  };
  efectivoDevuelto: string; cancelacionId: number | null;
};

export type ListaCancelacionesRemotas = { fecha: string; timezone: string; pendientes: SolicitudCancelacion[]; respondidas: SolicitudCancelacion[] };

const json = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const cancelacionesRemotasApi = {
  list: () => request<ListaCancelacionesRemotas>('/pos/cancelaciones-remotas'),
  aprobar: (id: number) => request<SolicitudCancelacion>(`/pos/cancelaciones-remotas/${id}/aprobacion`, json({})),
  rechazar: (id: number, motivo: string) => request<SolicitudCancelacion>(`/pos/cancelaciones-remotas/${id}/rechazo`, json({ motivo })),
};
