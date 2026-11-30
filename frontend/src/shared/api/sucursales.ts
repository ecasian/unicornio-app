import { request } from './request';

export type Sucursal = { id: number; nombre: string; activo: boolean; createdAt: string; updatedAt: string };

/** Horario de un turno de sucursal (fase 6 del POS), en HH:MM local. */
export type HorarioTurno = { turno: 'MATUTINO' | 'VESPERTINO'; inicio: string; fin: string };
export type HorariosSucursal = { id: number; nombre: string; activo: boolean; horarios: HorarioTurno[] };

export const sucursalesApi = {
  horarios: () => request<{ sucursales: HorariosSucursal[] }>('/sucursales/horarios'),
  guardarHorarios: (id: number, horarios: HorarioTurno[]) => request<HorariosSucursal>(`/sucursales/${id}/horarios`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ horarios }) }),
  list: () => request<Sucursal[]>('/sucursales'),
  listSabores: () => request<{ id: number; nombre: string }[]>('/sucursales/sabores'),
  create: (nombre: string) => request<Sucursal>('/sucursales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre }) }),
  update: (id: number, data: Partial<Pick<Sucursal, 'nombre' | 'activo'>>) => request<Sucursal>(`/sucursales/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
};
