import { request } from './request';

export type AuthUser = {
  id: number;
  username: string;
  nombre: string;
  repartidorId: number | null;
  sucursalId?: number | null;
  roles: string[];
  permissions: string[];
};

export type InternalUser = {
  id: number;
  nombre: string;
  username: string;
  activo: boolean;
  repartidorId: number | null;
  sucursalId?: number | null;
  roles: { rol: { codigo: string; nombre: string } }[];
};

export type AuditEvent = {
  id: string;
  actorUsuarioId: number | null;
  accion: string;
  ruta: string;
  metodo: string;
  resultado: string;
  requestId: string | null;
  metadata: unknown;
  createdAt: string;
  actor: { id: number; nombre: string; username: string } | null;
};

export type BranchDevice = { id: number; sucursalId: number; sucursal: { nombre: string }; venceAt: string };
export type PersonalDevice = { id: number; usuarioId: number; usuario: { nombre: string; username: string }; venceAt: string };

export const authApi = {
  session: () => request<AuthUser>('/auth/session'),
  login: (username: string, password: string) => request<{ user: AuthUser }>('/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
  }),
  logout: () => request<{ ok: true }>('/auth/logout', { method: 'POST' }),
  users: () => request<InternalUser[]>('/auth/users'),
  audit: () => request<AuditEvent[]>('/auth/audit'),
  roles: () => request<Array<{ codigo: string; nombre: string }>>('/auth/roles'),
  activeCouriers: () => request<Array<{ id: number; nombre: string; activo: boolean }>>('/repartidores?activo=true'),
  createUser: (input: { nombre: string; username: string; password?: string; roles: string[]; repartidorId?: number }) => request('/auth/users', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }),
  removeInactiveUser: (id: number) => request(`/auth/users/${id}`, { method: 'DELETE' }),
  createInvitation: (usuarioId: number, venceEnMinutos: number) => request<{ url: string; venceAt: string }>('/auth/invitations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuarioId, venceEnMinutos }),
  }),
  previewInvitation: (token: string) => request<{ nombre: string; venceAt: string }>('/auth/invitations/preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
  }),
  activateInvitation: (token: string, pin: string) => request<{ username: string }>('/auth/invitations/activate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, pin }),
  }),
  personalDevices: () => request<PersonalDevice[]>('/auth/personal-devices'),
  revokePersonalDevice: (id: number) => request(`/auth/personal-devices/${id}`, { method: 'DELETE' }),
  setActive: (id: number, activo: boolean) => request(`/auth/users/${id}/active`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activo }),
  }),
  setRoles: (id: number, roles: string[]) => request(`/auth/users/${id}/roles`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roles }),
  }),
  resetPassword: (id: number, password: string) => request(`/auth/users/${id}/password`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  }),
};
