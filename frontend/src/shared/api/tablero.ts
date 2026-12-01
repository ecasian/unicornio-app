import { request } from './request';

export type PeriodoTablero = 'HOY' | 'SIETE_DIAS' | 'MES' | 'ANIO';
export type LiderTablero = { id: number; nombre: string; valor: string } | null;
export type Tablero = {
  periodo: PeriodoTablero; desde: string; hasta: string; timezone: string;
  ventaTotal: string; ventas: number;
  sucursalMasVenta: LiderTablero; sucursalMenosVenta: LiderTablero;
  cajeraMasVenta: LiderTablero;
  saborMasVendido: LiderTablero;
  tiendaMasReposicion: LiderTablero; tiendaMenosReposicion: LiderTablero;
  pedidosPorEntregar: { total: number; paraHoy: number };
};

export const tableroApi = {
  indicadores: (periodo: PeriodoTablero) => request<Tablero>(`/tablero?periodo=${periodo}`),
};
