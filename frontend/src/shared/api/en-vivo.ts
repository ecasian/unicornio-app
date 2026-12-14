import { request } from './request';

export type MetodoPago = 'EFECTIVO' | 'TARJETA_CREDITO' | 'TARJETA_DEBITO' | 'TRANSFERENCIA';
export const NOMBRE_METODO: Record<MetodoPago, string> = { EFECTIVO: 'Efectivo', TARJETA_CREDITO: 'Crédito', TARJETA_DEBITO: 'Débito', TRANSFERENCIA: 'Transferencia' };

/** Una sucursal ahora mismo (vista remota de los dueños, solo lectura). */
export type SucursalEnVivo = {
  sucursal: { id: number; nombre: string };
  tablet: { id: number; nombre: string; ultimoUsoAt: string | null; enLinea: boolean } | null;
  caja: {
    turnoId: number; cajera: { id: number; nombre: string }; abiertoAt: string; turnoSucursal: 'MATUTINO' | 'VESPERTINO' | null; cierreProgramadoAt: string | null;
    fondoInicial: string; ventas: number; totalVentas: string; entradas: string; retiros: string; efectivoEsperado: string;
  } | null;
  hoy: { ventaNeta: string; tickets: number; porMetodo: Record<MetodoPago, string>; canceladas: number; totalCancelado: string; ultimaVentaAt: string | null };
  enMinimo: { sabores: number; insumos: number };
  cancelacionesPorAprobar: number;
  pedidos: { porConfirmar: number; entreganHoy: number };
};

export type EnVivo = { fecha: string; timezone: string; actualizadoAt: string; sucursales: SucursalEnVivo[] };

export type TicketEnVivo = {
  id: number; folio: string; vendidaAt: string; cajera: string; total: string; descuento: string; sinConexion: boolean; cancelada: boolean; motivoCancelacion: string | null;
  pagos: { metodo: MetodoPago; monto: string }[];
  renglones: { producto: string; sabor: string | null; sabor2: string | null; cantidad: number; importe: string; esRegalo: boolean }[];
};

export type DetalleEnVivo = SucursalEnVivo & {
  fecha: string; timezone: string; actualizadoAt: string;
  ultimosTickets: TicketEnVivo[];
  minimos: { sabores: { sabor: string; saldo: string; minimo: string }[]; insumos: { insumo: string; saldo: number; minimo: number }[] };
};

export const enVivoApi = {
  resumen: () => request<EnVivo>('/pos/en-vivo'),
  detalle: (sucursalId: number) => request<DetalleEnVivo>(`/pos/en-vivo/${sucursalId}`),
};
