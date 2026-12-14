import type { ClaseInsumo } from './insumos';
import { request } from './request';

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
  /** Conteo de la tablet (fase 6): apertura o cierre de un turno de caja; null en reportes anteriores. */
  momento?: 'APERTURA' | 'CIERRE' | null;
  turnoCajaId?: number | null;
  sinConexion?: boolean;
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
  sucursalesPendientes: { id: number; nombre: string; activo: boolean }[];
  sucursales: InventarioReporte[];
  /** Conteos de la tablet del turno con la persona y su diferencia contra el saldo esperado (null en el primero). */
  conteos: (InventarioReporte & { cajera: { id: number; nombre: string } | null; inicial: boolean; diferenciaLitros: string | null; diferencias: { saborId: number; sabor: string; litros: string }[] })[];
  consolidado: { saborId: number; sabor: string; litros: string }[];
  ultimoInventarioConfirmadoPorSucursal: { sucursalId: number; sucursal: string; activo: boolean; reporte: InventarioReporte | null }[];
  historicosAnterioresSinTurno: { sucursalId: number; sucursal: string; reporte: InventarioReporte }[];
};

/** Inventario de yogurt en tiempo real (fase 5 del POS): libro de movimientos en litros por sabor. */
export type TipoMovimientoVivo = 'CONTEO_INICIAL' | 'TRASPASO_RECIBIDO' | 'VENTA' | 'CANCELACION_VENTA' | 'AJUSTE_CONTEO';
export type InventarioVivoResumen = {
  sucursales: { id: number; nombre: string; iniciado: boolean; inicioAt: string | null; totalLitros: string; negativos: number; enMinimo?: number; sabores: { saborId: number; sabor: string; saldo: string; negativo: boolean }[] }[];
};
export type InventarioVivoDetalle = {
  sucursal: { id: number; nombre: string; activo: boolean };
  iniciado: boolean;
  inicioAt: string | null;
  sabores: { saborId: number; sabor: string; conteoAt: string | null; contado: string | null; ajusteUltimoConteo: string; recibido: string; vendido: string; cancelado: string; saldo: string; negativo: boolean; minimoLitros?: string | null; enMinimo?: boolean }[];
  /** Insumos en piezas (fase B): arrancan con el primer conteo de insumos de un cierre. */
  insumos: {
    iniciado: boolean; inicioAt: string | null;
    lista: { insumoId: number; insumo: string; clase: ClaseInsumo; conteoAt: string | null; contado: number | null; ajusteUltimoConteo: number; recibido: number; vendido: number; cancelado: number; saldo: number; negativo: boolean; minimo: number | null; maximo: number | null; bajoMinimo: boolean }[];
  };
  movimientos: {
    id: number; tipo: TipoMovimientoVivo; litros: string; ocurridoAt: string; registradoAt: string; sabor: { id: number; nombre: string };
    reporte: { id: number; fecha: string; turno: TurnoInventario | null } | null; traspasoId: number | null; venta: { id: number; folio: string; sinConexion: boolean } | null;
  }[];
};

export const inventarioSucursalesApi = {
  vivo: () => request<InventarioVivoResumen>('/inventario-sucursales/vivo'),
  vivoSucursal: (sucursalId: number) => request<InventarioVivoDetalle>(`/inventario-sucursales/vivo/${sucursalId}`),
  correctReport: (id: number, data: { detalles: { saborId: number; litros: string }[]; motivo: string }) => request<InventarioReporte>(`/inventario-sucursales/reportes/${id}/correcciones`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  getSummary: (turno: TurnoInventario, fecha?: string) => request<InventarioResumen>(`/inventario-sucursales?turno=${turno}${fecha ? `&fecha=${encodeURIComponent(fecha)}` : ''}`),
};
