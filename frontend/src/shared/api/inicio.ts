import { request } from './request';

export type TipoPendiente = 'CANCELACIONES_POR_APROBAR' | 'DESCUENTOS_POR_APROBAR' | 'PEDIDOS_POR_CONFIRMAR' | 'TRASPASOS_CON_DIFERENCIA' | 'PROPUESTAS_EN_BORRADOR' | 'CORTES_CON_DIFERENCIA' | 'INSUMOS_BAJO_MINIMO' | 'REQUISICIONES_ABIERTAS' | 'SUCURSALES_EN_MINIMO' | 'ERRORES_SERVIDOR';
export type Pendiente = { tipo: TipoPendiente; cantidad: number; fecha?: string };
export type PendientesInicio = { fecha: string; timezone: string; pendientes: Pendiente[] };

/** Permiso que resuelve cada pendiente (el backend filtra con la misma regla). */
export const PERMISOS_PENDIENTES = ['pos:cancelaciones-remotas', 'pos:descuentos', 'pedidos-anticipados:manage', 'traspasos:resolve', 'abastecimiento:manage', 'pos:manage', 'insumos:manage', 'traspasos:manage', 'errores-servidor:read'];

export const inicioApi = {
  pendientes: () => request<PendientesInicio>('/inicio/pendientes'),
};
