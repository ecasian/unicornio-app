import type { Ubicacion } from '../ubicacion';
import { request } from './request';

export type Insumo = { id: number; nombre: string; piezasPorPaquete: number | null; minimoProduccion: number | null; activo: boolean; createdAt: string; updatedAt: string };
export type DatosInsumo = { nombre?: string; piezasPorPaquete?: number | null; minimoProduccion?: number | null; activo?: boolean };

export type InventarioInsumos = {
  conteoInicialRegistrado: boolean;
  ultimoConteo: { id: number; fecha: string; actor: string } | null;
  saldos: { insumoId: number; insumo: string; activo: boolean; piezasPorPaquete: number | null; minimoProduccion: number | null; piezas: number; bajoMinimo: boolean }[];
  movimientos: { id: number; tipo: 'CONTEO' | 'ENTRADA' | 'TRASPASO_SALIDA' | 'AJUSTE_TRASPASO' | 'CANCELACION_TRASPASO'; descripcion: string; insumo: string; piezas: number; nota: string | null; fecha: string; actor: string; traspasoId: number | null }[];
};

export type ObjetivosInsumosSucursal = {
  sucursal: { id: number; nombre: string; activo: boolean };
  objetivos: { insumoId: number; insumo: string; insumoActivo: boolean; minimo: number; maximo: number; updatedAt: string }[];
};

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const insumosApi = {
  listar: () => request<Insumo[]>('/insumos'),
  crear: (datos: DatosInsumo & { nombre: string }) => request<Insumo>('/insumos', json('POST', datos)),
  actualizar: (id: number, datos: DatosInsumo) => request<Insumo>(`/insumos/${id}`, json('PATCH', datos)),
  inventario: () => request<InventarioInsumos>('/inventario-insumos'),
  entrada: (datos: { insumoId: number; piezas: number; nota?: string }, ubicacion?: Ubicacion) => request<{ saldo: number }>('/inventario-insumos/entradas', json('POST', { ...datos, ubicacion })),
  conteo: (detalles: { insumoId: number; piezas: number }[], ubicacion?: Ubicacion) => request<unknown>('/inventario-insumos/conteos', json('POST', { detalles, ubicacion })),
  objetivos: (sucursalId: number) => request<ObjetivosInsumosSucursal>(`/sucursales/${sucursalId}/insumos-objetivo`),
  reemplazarObjetivos: (sucursalId: number, objetivos: { insumoId: number; minimo: number; maximo: number }[]) => request<ObjetivosInsumosSucursal>(`/sucursales/${sucursalId}/insumos-objetivo`, json('PUT', { objetivos })),
};
