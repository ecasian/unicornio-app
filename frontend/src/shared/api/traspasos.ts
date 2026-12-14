import type { Ubicacion } from '../ubicacion';
import { request } from './request';

export type FormatoTraspaso = 'CUBETA_10' | 'CUBETA_6' | 'CUBETA_4' | 'LITRO';
export type EstadoTraspaso = 'ENVIADO' | 'RECIBIDO' | 'CON_DIFERENCIA' | 'RESUELTO' | 'CANCELADO';
export type ResolucionTraspaso = 'AJUSTAR_PRODUCCION' | 'PERDIDA';

export const FORMATOS: { value: FormatoTraspaso; label: string; litros: number }[] = [
  { value: 'CUBETA_10', label: 'Cubeta 10 L', litros: 10 },
  { value: 'CUBETA_6', label: 'Cubeta 6 L', litros: 6 },
  { value: 'CUBETA_4', label: 'Cubeta 4 L', litros: 4 },
  { value: 'LITRO', label: 'Litro suelto', litros: 1 },
];

export const ESTADO_TRASPASO: Record<EstadoTraspaso, string> = {
  ENVIADO: 'En camino',
  RECIBIDO: 'Recibido completo',
  CON_DIFERENCIA: 'Con diferencia por resolver',
  RESUELTO: 'Diferencia resuelta',
  CANCELADO: 'Cancelado',
};

type Persona = { id: number; nombre: string } | null;
export type Traspaso = {
  id: number;
  sucursal: { id: number; nombre: string };
  estado: EstadoTraspaso;
  enviadoPor: { id: number; nombre: string };
  enviadoAt: string;
  notaEnvio: string | null;
  recibidoPor: Persona;
  recibidoAt: string | null;
  notaRecepcion: string | null;
  resueltoPor: Persona;
  resueltoAt: string | null;
  resolucion: ResolucionTraspaso | null;
  notaResolucion: string | null;
  canceladoPor: Persona;
  canceladoAt: string | null;
  motivoCancelacion: string | null;
  litrosEnviados: string;
  litrosRecibidos: string | null;
  pedidos?: { id: number; clienteNombre: string; fechaEntrega: string; estado: string; detalles: string[] }[];
  detalles: { saborId: number; sabor: string; formato: FormatoTraspaso; formatoNombre: string; litrosPorUnidad: number; cantidadEnviada: number; cantidadRecibida: number | null }[];
  /** Insumos del traspaso en piezas (fase B2). */
  insumos: { insumoId: number; insumo: string; piezasEnviadas: number; piezasRecibidas: number | null }[];
};

export type InventarioProduccion = {
  conteoInicialRegistrado: boolean;
  ultimoConteo: { id: number; fecha: string; actor: string } | null;
  saldos: { saborId: number; sabor: string; activo: boolean; litros: string }[];
  movimientos: { id: number; tipo: string; descripcion: string; sabor: string; litros: string; fecha: string; actor: string | null; traspasoId: number | null; tienda?: string | null }[];
};

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const inventarioProduccionApi = {
  get: () => request<InventarioProduccion>('/inventario-produccion'),
  registrarConteo: (detalles: { saborId: number; litros: string }[], ubicacion?: Ubicacion) => request<{ id: number }>('/inventario-produccion/conteos', json('POST', { detalles, ubicacion })),
};

export const traspasosApi = {
  list: (estado?: EstadoTraspaso) => request<Traspaso[]>(`/traspasos${estado ? `?estado=${estado}` : ''}`),
  enviar: (data: { sucursalId: number; detalles: { saborId: number; formato: FormatoTraspaso; cantidad: number }[]; insumos?: { insumoId: number; piezas: number }[]; pedidoIds?: number[]; requisicionIds?: number[]; nota?: string; ubicacion?: Ubicacion }) => request<Traspaso>('/traspasos', json('POST', data)),
  resolver: (id: number, data: { resolucion: ResolucionTraspaso; nota: string }) => request<Traspaso>(`/traspasos/${id}/resolucion`, json('POST', data)),
  cancelar: (id: number, motivo: string) => request<Traspaso>(`/traspasos/${id}/cancelacion`, json('POST', { motivo })),
};
