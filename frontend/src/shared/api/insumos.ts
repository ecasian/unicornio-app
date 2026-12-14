import type { Ubicacion } from '../ubicacion';
import { request } from './request';

/** INSUMO lleva inventario en producción; hielitos (uno por sabor), cereales y extras solo en las sucursales. */
export type ClaseInsumo = 'INSUMO' | 'HIELITO' | 'CEREAL' | 'EXTRA';
export const NOMBRE_CLASE: Readonly<Record<ClaseInsumo, string>> = { INSUMO: 'Insumo', HIELITO: 'Hielito', CEREAL: 'Cereal', EXTRA: 'Extra' };

export type Insumo = { id: number; nombre: string; clase: ClaseInsumo; saborId: number | null; sabor: string | null; piezasPorPaquete: number | null; minimoProduccion: number | null; activo: boolean; createdAt: string; updatedAt: string };
export type DatosInsumo = { nombre?: string; clase?: ClaseInsumo; saborId?: number | null; piezasPorPaquete?: number | null; minimoProduccion?: number | null; activo?: boolean };

export type InventarioInsumos = {
  conteoInicialRegistrado: boolean;
  ultimoConteo: { id: number; fecha: string; actor: string } | null;
  saldos: { insumoId: number; insumo: string; activo: boolean; piezasPorPaquete: number | null; minimoProduccion: number | null; piezas: number; bajoMinimo: boolean }[];
  /** Hielitos, cereales y extras activos: viajan en traspasos sin saldo de producción. */
  articulos: { insumoId: number; insumo: string; clase: Exclude<ClaseInsumo, 'INSUMO'>; piezasPorPaquete: number | null }[];
  movimientos: { id: number; tipo: 'CONTEO' | 'ENTRADA' | 'TRASPASO_SALIDA' | 'AJUSTE_TRASPASO' | 'CANCELACION_TRASPASO' | 'COMPRA' | 'CANCELACION_COMPRA'; descripcion: string; insumo: string; piezas: number; nota: string | null; fecha: string; actor: string; traspasoId: number | null }[];
};

export type ObjetivosInsumosSucursal = {
  sucursal: { id: number; nombre: string; activo: boolean };
  objetivos: { insumoId: number; insumo: string; clase: ClaseInsumo; insumoActivo: boolean; minimo: number; maximo: number; updatedAt: string }[];
};

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const insumosApi = {
  listar: () => request<Insumo[]>('/insumos'),
  crear: (datos: DatosInsumo & { nombre: string }) => request<Insumo>('/insumos', json('POST', datos)),
  actualizar: (id: number, datos: DatosInsumo) => request<Insumo>(`/insumos/${id}`, json('PATCH', datos)),
  inventario: () => request<InventarioInsumos>('/inventario-insumos'),
  conteo: (detalles: { insumoId: number; piezas: number }[], ubicacion?: Ubicacion) => request<unknown>('/inventario-insumos/conteos', json('POST', { detalles, ubicacion })),
  objetivos: (sucursalId: number) => request<ObjetivosInsumosSucursal>(`/sucursales/${sucursalId}/insumos-objetivo`),
  reemplazarObjetivos: (sucursalId: number, objetivos: { insumoId: number; minimo: number; maximo: number }[]) => request<ObjetivosInsumosSucursal>(`/sucursales/${sucursalId}/insumos-objetivo`, json('PUT', { objetivos })),
};
