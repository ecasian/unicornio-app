import type { Ubicacion } from '../ubicacion';
import { request } from './request';

export type InventarioCatalogos = {
  fecha: string;
  timezone: string;
  /** Cada sucursal trae su surtido: sabores activos con stock objetivo; el cierre exige todos. */
  sucursales: { id: number; nombre: string; horarios: Record<TurnoInventario, string> | null; sabores: { id: number; nombre: string }[] }[];
  sabores: { id: number; nombre: string }[];
};

export type TurnoInventario = 'MATUTINO' | 'VESPERTINO';
export type InventarioDetalle = { saborId: number; sabor: string; litros: string };
export type InventarioReporte = {
  id: number;
  sucursalId: number;
  sucursal?: string;
  sucursalActiva?: boolean;
  turno: TurnoInventario | null;
  fecha: string;
  estado: 'BORRADOR' | 'CONFIRMADO' | 'SUSTITUIDO';
  confirmadoAt: string | null;
  confirmadoPor?: { id: number; nombre: string };
  corrigeReporteId?: number | null;
  motivoCorreccion?: string | null;
  corregidoPorReporteId?: number | null;
  createdAt: string;
  updatedAt: string;
  detalles: InventarioDetalle[];
};

export type InventarioResumen = {
  fecha: string;
  turno: TurnoInventario;
  timezone: string;
  sucursalesEnBorrador?: { id: number; nombre: string; activo: boolean }[];
  sucursalesPendientes: { id: number; nombre: string; activo: boolean }[];
  sucursales: InventarioReporte[];
  consolidado: { saborId: number; sabor: string; litros: string }[];
  ultimoInventarioConfirmadoPorSucursal: { sucursalId: number; sucursal: string; activo: boolean; reporte: InventarioReporte | null }[];
  historicosAnterioresSinTurno: { sucursalId: number; sucursal: string; reporte: InventarioReporte }[];
};

export const inventarioSucursalesApi = {
  openClosure: (sucursalId: number, turno: TurnoInventario, ubicacion?: Ubicacion) => request<{ sucursalId: number; sucursal: string; fecha: string; turno: TurnoInventario; timezone: string }>('/inventario-sucursales/cierre/abrir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sucursalId, turno, ubicacion }) }),
  captureCatalogs: () => request<InventarioCatalogos>('/inventario-sucursales/captura'),
  getReport: (sucursalId: number, fecha: string, turno: TurnoInventario) => request<{ fecha: string; turno: TurnoInventario; reporte: InventarioReporte | null; versionesAnteriores?: InventarioReporte[] }>(`/inventario-sucursales/reporte?sucursalId=${sucursalId}&fecha=${encodeURIComponent(fecha)}&turno=${turno}`),
  saveReport: (data: { fecha: string; sucursalId: number; turno: TurnoInventario; detalles: { saborId: number; litros: string }[] }) => request<InventarioReporte>('/inventario-sucursales/reportes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  confirmReport: (id: number, ubicacion?: Ubicacion) => request<InventarioReporte>(`/inventario-sucursales/reportes/${id}/confirmacion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ubicacion }) }),
  correctReport: (id: number, data: { detalles: { saborId: number; litros: string }[]; motivo: string }) => request<InventarioReporte>(`/inventario-sucursales/reportes/${id}/correcciones`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  getSummary: (turno: TurnoInventario, fecha?: string) => request<InventarioResumen>(`/inventario-sucursales?turno=${turno}${fecha ? `&fecha=${encodeURIComponent(fecha)}` : ''}`),
};
