import { request } from './request';

export type EstadoRequisicion = 'ABIERTA' | 'ATENDIDA' | 'ATENDIDA_PARCIAL' | 'CANCELADA';
export const ESTADO_REQUISICION: Record<EstadoRequisicion, string> = {
  ABIERTA: 'Abierta', ATENDIDA: 'Atendida', ATENDIDA_PARCIAL: 'Atendida parcialmente', CANCELADA: 'Cancelada',
};

/** Requisición extraordinaria de una sucursal (fase C de insumos). */
export type Requisicion = {
  id: number; uuid: string; sucursal: { id: number; nombre: string }; estado: EstadoRequisicion;
  solicitadaPor: { id: number; nombre: string }; creadaAt: string; nota: string | null;
  traspasoId: number | null; atendidaAt: string | null; notaAtencion: string | null;
  canceladaPor: { id: number; nombre: string } | null; canceladaAt: string | null; motivoCancelacion: string | null;
  sabores: { saborId: number; sabor: string; litros: string }[];
  insumos: { insumoId: number; insumo: string; piezas: number }[];
};

export const requisicionesApi = {
  list: (estado?: EstadoRequisicion) => request<{ requisiciones: Requisicion[] }>(`/requisiciones${estado ? `?estado=${estado}` : ''}`),
  cancelar: (id: number, motivo: string) => request<Requisicion>(`/requisiciones/${id}/cancelacion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo }) }),
};

/** Resumen corto de lo pedido: «Fresa 8 L · Envase 60 pzas». */
export const resumenRequisicion = (r: Pick<Requisicion, 'sabores' | 'insumos'>) => [...r.sabores.map((s) => `${s.sabor} ${s.litros} L`), ...r.insumos.map((i) => `${i.insumo} ${i.piezas} pzas`)].join(' · ');
