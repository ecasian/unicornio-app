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

/** Inventario de yogurt en tiempo real (fase 5 del POS): libro de movimientos en litros por sabor. */
export type TipoMovimientoVivo = 'CONTEO_INICIAL' | 'TRASPASO_RECIBIDO' | 'VENTA' | 'CANCELACION_VENTA' | 'AJUSTE_CONTEO';
export type InventarioVivoResumen = {
  sucursales: { id: number; nombre: string; iniciado: boolean; inicioAt: string | null; totalLitros: string; negativos: number; sabores: { saborId: number; sabor: string; saldo: string; negativo: boolean }[] }[];
};
export type InventarioVivoDetalle = {
  sucursal: { id: number; nombre: string; activo: boolean };
  iniciado: boolean;
  inicioAt: string | null;
  sabores: { saborId: number; sabor: string; conteoAt: string | null; contado: string | null; ajusteUltimoConteo: string; recibido: string; vendido: string; cancelado: string; saldo: string; negativo: boolean }[];
  movimientos: {
    id: number; tipo: TipoMovimientoVivo; litros: string; ocurridoAt: string; registradoAt: string; sabor: { id: number; nombre: string };
    reporte: { id: number; fecha: string; turno: TurnoInventario | null } | null; traspasoId: number | null; venta: { id: number; folio: string; sinConexion: boolean } | null;
  }[];
};

export const inventarioSucursalesApi = {
  vivo: () => request<InventarioVivoResumen>('/inventario-sucursales/vivo'),
  vivoSucursal: (sucursalId: number) => request<InventarioVivoDetalle>(`/inventario-sucursales/vivo/${sucursalId}`),
  openClosure: (sucursalId: number, turno: TurnoInventario, ubicacion?: Ubicacion) => request<{ sucursalId: number; sucursal: string; fecha: string; turno: TurnoInventario; timezone: string }>('/inventario-sucursales/cierre/abrir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sucursalId, turno, ubicacion }) }),
  captureCatalogs: () => request<InventarioCatalogos>('/inventario-sucursales/captura'),
  getReport: (sucursalId: number, fecha: string, turno: TurnoInventario) => request<{ fecha: string; turno: TurnoInventario; reporte: InventarioReporte | null; versionesAnteriores?: InventarioReporte[] }>(`/inventario-sucursales/reporte?sucursalId=${sucursalId}&fecha=${encodeURIComponent(fecha)}&turno=${turno}`),
  saveReport: (data: { fecha: string; sucursalId: number; turno: TurnoInventario; detalles: { saborId: number; litros: string }[] }) => request<InventarioReporte>('/inventario-sucursales/reportes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  confirmReport: (id: number, ubicacion?: Ubicacion) => request<InventarioReporte>(`/inventario-sucursales/reportes/${id}/confirmacion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ubicacion }) }),
  correctReport: (id: number, data: { detalles: { saborId: number; litros: string }[]; motivo: string }) => request<InventarioReporte>(`/inventario-sucursales/reportes/${id}/correcciones`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  getSummary: (turno: TurnoInventario, fecha?: string) => request<InventarioResumen>(`/inventario-sucursales?turno=${turno}${fecha ? `&fecha=${encodeURIComponent(fecha)}` : ''}`),
};
