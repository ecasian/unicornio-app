import { request } from './request';

export type FilaQueProducir = {
  saborId: number; sabor: string;
  tiendasLitro: number; tiendasMedioLitro: number; tiendasLitros: string;
  sucursalesLitros: string; totalLitros: string;
};

export type QueProducir = {
  fecha: string; timezone: string; fechaVisitasTiendas: string; fechaEntregaAnticipados: string;
  totalPorSabor: FilaQueProducir[]; totalLitros: string;
  tiendas: { tiendas: number; litros: string } | null;
  sucursales: { litros: string; aprobadas: number; pendientes: number; requiereRevision: number; sinPropuesta: number } | null;
  anticipados: { pedidos: number; porConfirmar: number; productos: { producto: string; sabor: string | null; cantidad: number }[] } | null;
  omitidos: ('tiendas' | 'sucursales' | 'anticipados')[];
};

export const queProducirApi = {
  get: (fecha?: string) => request<QueProducir>(`/produccion/que-producir${fecha ? `?fecha=${encodeURIComponent(fecha)}` : ''}`),
};
