import { request } from './request';

export type EstadoSolicitudDescuento = 'PENDIENTE' | 'APROBADA' | 'RECHAZADA' | 'RETIRADA' | 'VENCIDA';
export const ESTADO_DESCUENTO: Record<EstadoSolicitudDescuento, string> = {
  PENDIENTE: 'Esperando respuesta', APROBADA: 'Aprobado', RECHAZADA: 'Rechazado', RETIRADA: 'Retirado', VENCIDA: 'Venció',
};

/** Descuento pedido en la tablet para un ticket armado, que un administrador aprueba a distancia. */
export type SolicitudDescuento = {
  id: number; uuid: string; estado: EstadoSolicitudDescuento; tipo: 'PORCENTAJE' | 'MONTO'; valor: string;
  subtotal: string; descuento: string; total: string; motivo: string; motivoRechazo: string | null;
  createdAt: string; respondidaAt: string | null;
  solicitadaPor: { id: number; nombre: string }; respondidaPor: { id: number; nombre: string } | null;
  sucursal: { id: number; nombre: string }; terminal: { id: number; nombre: string };
  renglones: { producto: string; sabor: string | null; sabor2: string | null; cantidad: number; precioUnitario: string; esRegalo: boolean }[];
  folio: string | null;
};

export type ListaDescuentos = { fecha: string; timezone: string; pendientes: SolicitudDescuento[]; respondidas: SolicitudDescuento[] };

const json = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const descuentosApi = {
  list: () => request<ListaDescuentos>('/pos/descuentos'),
  aprobar: (id: number) => request<SolicitudDescuento>(`/pos/descuentos/${id}/aprobacion`, json({})),
  rechazar: (id: number, motivo: string) => request<SolicitudDescuento>(`/pos/descuentos/${id}/rechazo`, json({ motivo })),
};
