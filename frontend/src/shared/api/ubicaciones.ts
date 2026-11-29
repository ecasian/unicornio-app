import type { Ubicacion } from '../ubicacion';
import { request } from './request';

export type PuntoConfigurado = { latitud: number | null; longitud: number | null; radioMetros: number };
export type UbicacionesConfig = {
  precisionMaximaM: number;
  produccion: PuntoConfigurado;
  sucursales: (PuntoConfigurado & { id: number; nombre: string })[];
};
export type PruebaUbicacion =
  | { configurada: false; precisionM: number }
  | { configurada: true; distanciaM: number; precisionM: number; radioMetros: number; dentro: boolean; motivo: 'DENTRO' | 'FUERA' | 'IMPRECISA' };

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
type Configuracion = { latitud: number; longitud: number; radioMetros: number };

export const ubicacionesApi = {
  get: () => request<UbicacionesConfig>('/ubicaciones'),
  configurarProduccion: (data: Configuracion) => request<PuntoConfigurado>('/ubicaciones/produccion', json('PUT', data)),
  configurarSucursal: (id: number, data: Configuracion) => request<PuntoConfigurado>(`/ubicaciones/sucursales/${id}`, json('PUT', data)),
  probar: (sucursalId: number | null, ubicacion: Ubicacion) => request<PruebaUbicacion>('/ubicaciones/prueba', json('POST', { ...(sucursalId ? { sucursalId } : {}), ubicacion })),
};
