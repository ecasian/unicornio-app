import { getApiBaseUrl } from './config';
import { request } from './request';

export type FiltrosReporteVentas = { desde: string; hasta: string; sucursalIds: number[]; cajeraId?: number; productoId?: number };
export type MetodoPago = 'EFECTIVO' | 'TARJETA_CREDITO' | 'TARJETA_DEBITO' | 'TRANSFERENCIA';

export type OpcionesReporte = {
  hoy: string; timezone: string;
  sucursales: { id: number; nombre: string; activo: boolean }[];
  cajeras: { id: number; nombre: string }[];
  productos: { id: number; nombre: string; categoria: string; activo: boolean }[];
};

export type ReporteVentas = {
  filtros: {
    desde: string; hasta: string; dias: number; timezone: string; agrupacion: 'DIA' | 'MES';
    sucursales: { id: number; nombre: string }[]; cajera: { id: number; nombre: string } | null; producto: { id: number; nombre: string } | null;
  };
  resumen: { ventaNeta: string; tickets: number; ticketPromedio: string; descuentos: string; descuentosAutorizados: { tickets: number; total: string }; canceladas: { tickets: number; total: string } };
  porSucursal: { id: number; nombre: string; tickets: number; venta: string; descuentos: string; descuentosAutorizados: string }[];
  porPeriodo: { periodo: string; tickets: number; venta: string }[];
  porProducto: { id: number; nombre: string; unidades: number; importe: string }[];
  porSabor: { id: number; nombre: string; litros: string }[];
  porMetodo: { metodo: MetodoPago; monto: string }[];
  porPromocion: { id: number; nombre: string; tickets: number; unidades: number; descuento: string }[];
  porCajera: { id: number; nombre: string; tickets: number; venta: string }[];
  cancelaciones: {
    tickets: number; truncado: boolean;
    lista: { id: number; folio: string; vendidaAt: string; canceladaAt: string; sucursal: string; cajera: string; solicito: string; autorizo: string; motivo: string; total: string; productos: string }[];
  };
  pedidos: {
    pedidos: number; truncado: boolean; neto: string;
    anticipos: { pagos: number; monto: string }; liquidaciones: { pagos: number; monto: string }; devoluciones: { pagos: number; monto: string };
    lista: { id: number; sucursal: string; capturo: string; cliente: string; capturadoAt: string; fechaEntrega: string; estado: string; total: string; productos: string; cobradoEnPeriodo: string }[];
  };
};

export type TicketResumen = {
  id: number; folio: string; vendidaAt: string; sucursal: string; cajera: string; total: string; descuento: string;
  sinConexion: boolean; cancelada: boolean; pagos: { metodo: MetodoPago; monto: string }[]; productos: string;
  promociones: { nombre: string; descuento: string }[];
  /** Descuento manual autorizado en el ERP (reemplaza las promociones). */
  descuentoAutorizado: { motivo: string; autorizo: string | null } | null;
};
export type PaginaTickets = { total: number; pagina: number; paginas: number; porPagina: number; tickets: TicketResumen[] };
export type TicketDetalle = {
  id: number; folio: string; vendidaAt: string; sucursal: { id: number; nombre: string }; cajera: string;
  subtotal: string; descuento: string; total: string; efectivoRecibido: string | null; cambio: string; sinConexion: boolean;
  renglones: { renglon: number; producto: string; sabor: string | null; sabor2: string | null; cantidad: number; precioUnitario: string; importe: string; esRegalo: boolean }[];
  pagos: { metodo: MetodoPago; monto: string }[];
  promociones: { nombre: string; unidades: number; descuento: string }[];
  descuentoAutorizado: { motivo: string; autorizo: string | null } | null;
  cancelacion: { motivo: string; canceladaAt: string; solicito: string; autorizo: string } | null;
};

export function consultaReporte(filtros: FiltrosReporteVentas, extra: Record<string, string | number> = {}) {
  const params = new URLSearchParams({ desde: filtros.desde, hasta: filtros.hasta, sucursalIds: filtros.sucursalIds.join(',') });
  if (filtros.cajeraId) params.set('cajeraId', String(filtros.cajeraId));
  if (filtros.productoId) params.set('productoId', String(filtros.productoId));
  for (const [clave, valor] of Object.entries(extra)) params.set(clave, String(valor));
  return params.toString();
}

export const reporteVentasApi = {
  opciones: () => request<OpcionesReporte>('/reportes/ventas/opciones'),
  reporte: (filtros: FiltrosReporteVentas) => request<ReporteVentas>(`/reportes/ventas?${consultaReporte(filtros)}`),
  tickets: (filtros: FiltrosReporteVentas, pagina: number) => request<PaginaTickets>(`/reportes/ventas/tickets?${consultaReporte(filtros, { pagina })}`),
  ticket: (id: number) => request<TicketDetalle>(`/reportes/ventas/tickets/${id}`),
  /** Enlace de descarga: es un GET con la cookie de sesión, sin CSRF. */
  descarga: (filtros: FiltrosReporteVentas, formato: 'excel' | 'pdf') => `${getApiBaseUrl()}/reportes/ventas/${formato}?${consultaReporte(filtros)}`,
};
