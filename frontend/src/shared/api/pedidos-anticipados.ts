import { request } from './request';

export type EstadoPedido = 'PENDIENTE' | 'CONFIRMADO' | 'RECHAZADO' | 'EN_CAMINO' | 'EN_SUCURSAL' | 'ENTREGADO' | 'CANCELADO';

export const ESTADO_PEDIDO: Record<EstadoPedido, string> = {
  PENDIENTE: 'Por confirmar',
  CONFIRMADO: 'Confirmado',
  RECHAZADO: 'Rechazado',
  EN_CAMINO: 'En camino',
  EN_SUCURSAL: 'En sucursal',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
};

type Persona = { id: number; nombre: string } | null;
export type PedidoAnticipado = {
  id: number;
  sucursal: { id: number; nombre: string };
  estado: EstadoPedido;
  clienteNombre: string;
  clienteCelular: string | null;
  fechaEntrega: string;
  nota: string | null;
  total: string;
  anticipo: string;
  resto: string;
  kgNatas: string;
  creadoPor: { id: number; nombre: string };
  createdAt: string;
  revisadoPor: Persona;
  revisadoAt: string | null;
  motivoRechazo: string | null;
  traspasoId: number | null;
  entregadoAt: string | null;
  canceladoAt: string | null;
  motivoCancelacion: string | null;
  anticipoDevuelto: boolean;
  detalles: { productoId: number; saborId: number | null; producto: string; sabor: string | null; cantidad: number; precioUnitario: string; importe: string }[];
};

export type CalendarioPedidos = {
  hoy: string;
  cupoNatasKgDia: string;
  pendientesDeConfirmar: number;
  dias: { fecha: string; natasKg: string; natasLibresKg: string; pedidos: number }[];
  pedidos: PedidoAnticipado[];
};

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const pedidosAnticipadosApi = {
  calendario: (desde: string, hasta: string) => request<CalendarioPedidos>(`/pedidos-anticipados?desde=${desde}&hasta=${hasta}`),
  pendientes: () => request<{ pendientesDeConfirmar: number }>('/pedidos-anticipados/pendientes'),
  confirmar: (id: number) => request<PedidoAnticipado>(`/pedidos-anticipados/${id}/confirmacion`, json('POST', {})),
  rechazar: (id: number, motivo: string) => request<PedidoAnticipado>(`/pedidos-anticipados/${id}/rechazo`, json('POST', { motivo })),
  configurar: (cupoNatasKgDia: string) => request<{ cupoNatasKgDia: string }>('/pedidos-anticipados/configuracion', json('PUT', { cupoNatasKgDia })),
};

/** Suma días a una fecha YYYY-MM-DD (sin zona horaria). */
export const sumarDias = (fecha: string, dias: number) => new Date(new Date(`${fecha}T00:00:00Z`).getTime() + dias * 86_400_000).toISOString().slice(0, 10);
