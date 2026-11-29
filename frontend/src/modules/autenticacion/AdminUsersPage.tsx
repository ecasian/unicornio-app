import { useState } from 'react';
import { useOutletContext } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi, type AuthUser, type InternalUser } from '../../shared/api/auth';
import { BranchDevicesPanel } from './BranchDevicesPanel';
import { SecretInput } from './SecretInput';
import { repartidoresApi } from '../../shared/api/repartidores';

const captureRole = 'CAPTURISTA_SUCURSAL';
const emptyForm = { nombre: '', username: '', password: '', roles: [] as string[], repartidorId: '' };

const roleLabels: Record<string, string> = {
  ADMIN_GENERAL: 'Administrador general',
  ADMIN_SUCURSALES: 'Administrador de sucursales',
  REPARTIDOR: 'Repartidor',
  CAPTURISTA_SUCURSAL: 'Empleada de sucursal',
  OPERADOR_PRODUCCION: 'Operador de producción',
};

export function AdminUsersPage() {
  const currentUser = useOutletContext<AuthUser | undefined>();
  const currentUserPermissions = currentUser?.permissions ?? [];
  const adminGeneral = currentUser?.roles.includes('ADMIN_GENERAL') ?? false;
  const queryClient = useQueryClient();
  const [form, setForm] = useState(emptyForm);
  const [pendingRoles, setPendingRoles] = useState<Record<number, string[]>>({});
  const [passwords, setPasswords] = useState<Record<number, string>>({});
  const [userToRemove, setUserToRemove] = useState<InternalUser | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [invitationUrl, setInvitationUrl] = useState('');
  const [inviteMinutes, setInviteMinutes] = useState(60);
  const users = useQuery({ queryKey: ['auth', 'users'], queryFn: authApi.users });
  const allCouriers = useQuery({ queryKey: ['repartidores', 'admin-users'], queryFn: repartidoresApi.list, enabled: currentUserPermissions.includes('repartidores:read') });
  const roles = useQuery({ queryKey: ['auth', 'roles'], queryFn: authApi.roles });
  const branchAccount = form.roles.includes(captureRole);
  const canConfigureDevices = adminGeneral && Boolean(roles.data?.some((role) => role.codigo === captureRole));
  const needsCourier = form.roles.includes('REPARTIDOR');
  const couriers = useQuery({ queryKey: ['auth', 'active-couriers'], queryFn: authApi.activeCouriers, enabled: needsCourier });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['auth', 'users'] });
  const create = useMutation({
    mutationFn: () => authApi.createUser({
      nombre: form.nombre,
      username: form.username,
      ...(branchAccount ? {} : { password: form.password }),
      roles: form.roles,
      ...(form.repartidorId ? { repartidorId: Number(form.repartidorId) } : {}),
    }),
    onSuccess: () => { setForm(emptyForm); setMessage('Usuario creado.'); setError(''); void invalidate(); },
    onError: (reason: Error) => { setError(reason.message); setMessage(''); },
  });
  const setActive = useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) => authApi.setActive(id, activo),
    onSuccess: () => { setMessage('Estado actualizado. Las sesiones del usuario desactivado se revocaron.'); setError(''); void invalidate(); },
    onError: (reason: Error) => { setError(reason.message); setMessage(''); },
  });
  const remove = useMutation({
    mutationFn: authApi.removeInactiveUser,
    onSuccess: () => { setUserToRemove(null); setMessage('Cuenta inactiva eliminada. Se conservó el historial.'); setError(''); void invalidate(); },
    onError: (reason: Error) => { setError(reason.message); setMessage(''); },
  });
  const setUserRoles = useMutation({
    mutationFn: ({ id, selected }: { id: number; selected: string[] }) => authApi.setRoles(id, selected),
    onSuccess: () => { setMessage('Roles actualizados y sesiones anteriores revocadas.'); setError(''); void invalidate(); },
    onError: (reason: Error) => { setError(reason.message); setMessage(''); },
  });
  const resetPassword = useMutation({
    mutationFn: ({ id, password }: { id: number; password: string }) => authApi.resetPassword(id, password),
    onSuccess: (_result, variables) => { setPasswords((current) => ({ ...current, [variables.id]: '' })); setMessage('Acceso actualizado y sesiones revocadas.'); setError(''); },
    onError: (reason: Error) => { setError(reason.message); setMessage(''); },
  });
  const invite = useMutation({
    mutationFn: (usuarioId: number) => authApi.createInvitation(usuarioId, inviteMinutes),
    onSuccess: ({ url }) => { setInvitationUrl(url); setError(''); },
    onError: (reason: Error) => { setInvitationUrl(''); setError(reason.message); },
  });
  const roleInput = (selected: string[], onChange: (next: string[]) => void, idPrefix: string) => <fieldset className="flex flex-wrap gap-3">
    <legend className="mb-1 text-sm font-medium">Roles</legend>
    {(roles.data ?? []).filter((role) => idPrefix === 'Crear' || role.codigo !== captureRole).map((role) => <label key={role.codigo} className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={selected.includes(role.codigo)} onChange={(event) => onChange(event.target.checked ? [...selected, role.codigo] : selected.filter((code) => code !== role.codigo))} aria-label={`${idPrefix} ${roleLabels[role.codigo] ?? role.nombre}`} />
      {roleLabels[role.codigo] ?? role.nombre}
    </label>)}
  </fieldset>;
  return <section className="space-y-6">
    <header><p className="text-sm font-semibold uppercase tracking-wide text-slate-600">Administración · Acceso</p><h1 className="mt-1 text-2xl font-semibold">Cuentas y permisos</h1><p className="mt-1 text-sm text-slate-600">La cuenta inicia sesión; la ficha identifica al repartidor en visitas y registros. Desactiva una cuenta antes de eliminarla. Cambiar roles revoca sesiones.</p></header>
    <form className="space-y-4 rounded-lg border bg-white p-4" onSubmit={(event) => { event.preventDefault(); create.mutate(); }}>
      <h2 className="text-lg font-medium">Crear cuenta interna</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Nombre<input required minLength={2} className="mt-1 block w-full rounded border px-3 py-2" value={form.nombre} onChange={(event) => setForm({ ...form, nombre: event.target.value })} /></label>
        <label className="text-sm">Usuario<input required type="text" autoComplete="off" className="mt-1 block w-full rounded border px-3 py-2" value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} /></label>
        {branchAccount ? <p className="rounded bg-fuchsia-50 p-3 text-sm">La empleada establece su PIN personal desde una invitación. Podrá cerrar turnos de cualquier sucursal activa mediante QR.</p>
          : <SecretInput label="Contraseña inicial (12 a 128 caracteres)" required value={form.password} onChange={(password) => setForm({ ...form, password })} />}
        {needsCourier && <label className="text-sm">Repartidor asignado
          <select required className="mt-1 block w-full rounded border px-3 py-2" value={form.repartidorId} onChange={(event) => setForm({ ...form, repartidorId: event.target.value })}>
            <option value="">Selecciona un Repartidor activo</option>
            {(couriers.data ?? []).map((courier) => <option key={courier.id} value={courier.id}>{courier.nombre}</option>)}
          </select>
          {couriers.isPending && <span role="status" className="mt-1 block">Cargando repartidores…</span>}
          {couriers.error && <span role="alert" className="mt-1 block text-red-700">{couriers.error.message}</span>}
          {couriers.data?.length === 0 && <span className="mt-1 block text-amber-700">No hay Repartidores activos para asignar.</span>}
          <span className="mt-1 block text-slate-600">Esta ficha se vincula al crear la cuenta. El formulario de roles no permite cambiarla después.</span>
        </label>}
      </div>
      {roleInput(form.roles, (selected) => {
        const nextRoles = !branchAccount && selected.includes(captureRole) ? [captureRole]
          : branchAccount && selected.length > 1 ? selected.filter((role) => role !== captureRole) : selected;
        const nextBranchAccount = nextRoles.includes(captureRole);
        setForm({
          ...form, roles: nextRoles, password: branchAccount === nextBranchAccount ? form.password : '',
          repartidorId: nextRoles.includes('REPARTIDOR') ? form.repartidorId : '',
        });
      }, 'Crear')}
      <button className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-60" disabled={create.isPending || !form.roles.length || (needsCourier && (!form.repartidorId || !couriers.data?.some((courier) => String(courier.id) === form.repartidorId)))}>{create.isPending ? 'Creando…' : 'Crear usuario'}</button>
    </form>
    {canConfigureDevices && <BranchDevicesPanel />}
    {canConfigureDevices && <label className="block text-sm">Vencimiento de nuevas invitaciones
      <select value={inviteMinutes} onChange={(event) => setInviteMinutes(Number(event.currentTarget.value))} className="ml-2 min-h-11 rounded border px-3"><option value={15}>15 minutos</option><option value={60}>1 hora</option><option value={1440}>24 horas</option></select>
    </label>}
    {invitationUrl && <section className="rounded border border-amber-300 bg-amber-50 p-4" aria-label="Invitación nueva"><p className="font-semibold">Enlace de activación (visible una sola vez)</p><p className="mt-1 text-sm">Compártelo directamente con la empleada. Vence según el plazo elegido.</p><a href={invitationUrl} className="mt-2 block break-all text-sm text-fuchsia-900 underline">{invitationUrl}</a><button type="button" onClick={() => setInvitationUrl('')} className="mt-3 rounded border px-3 py-2">Ocultar enlace</button></section>}
    {message && <p role="status" className="text-sm text-green-800">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {currentUserPermissions.includes('repartidores:read') && allCouriers.isPending && <p role="status">Consultando nombres y estado de las fichas vinculadas…</p>}
    {currentUserPermissions.includes('repartidores:read') && allCouriers.error && <p role="alert">No se pudieron consultar las fichas vinculadas: {allCouriers.error.message}</p>}
    <section className="space-y-3" aria-label="Usuarios existentes">
      <h2 className="text-lg font-medium">Cuentas existentes</h2>
      {users.isPending && <p role="status">Cargando usuarios…</p>}
      {users.error && <p role="alert">{users.error.message}</p>}
      {users.data?.length === 0 && <p>No hay usuarios registrados.</p>}
      {users.data?.map((user: InternalUser) => {
        const selected = pendingRoles[user.id] ?? user.roles.map(({ rol }) => rol.codigo);
        const courier = user.repartidorId ? allCouriers.data?.find((item) => item.id === user.repartidorId) : undefined;
        return <article key={user.id} className="space-y-3 rounded-lg border bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="font-medium">{user.nombre}</h3><p className="text-sm text-slate-600">{user.username}</p>{user.repartidorId && <p className="text-sm text-slate-700">Ficha vinculada: {courier ? `${courier.nombre} · ${courier.activo ? 'Activa' : 'Inactiva'}` : `ID ${user.repartidorId}${currentUserPermissions.includes('repartidores:read') ? '' : ' · sin permiso para consultar su nombre y estado'}`}</p>}</div>
            <div className="flex flex-wrap gap-2">
              <button className="rounded border px-3 py-2 text-sm" disabled={setActive.isPending || remove.isPending} onClick={() => setActive.mutate({ id: user.id, activo: !user.activo })}>{user.activo ? 'Desactivar' : 'Activar'}</button>
              {adminGeneral && !user.activo && <button type="button" className="rounded border border-red-700 px-3 py-2 text-sm text-red-800" onClick={() => setUserToRemove(user)}>Eliminar cuenta</button>}
            </div>
          </div>
          {user.roles.some(({ rol }) => rol.codigo === captureRole)
            ? <div className="flex flex-wrap gap-2"><p className="text-sm">Empleada de sucursal · acceso personal por invitación</p><button type="button" disabled={invite.isPending || !user.activo} onClick={() => invite.mutate(user.id)} className="rounded border border-fuchsia-800 px-3 py-2 text-sm text-fuchsia-900">Crear invitación</button></div>
            : roleInput(selected, (next) => setPendingRoles({ ...pendingRoles, [user.id]: next }), `Usuario ${user.username}`)}
          {pendingRoles[user.id] && <button className="rounded bg-slate-700 px-3 py-2 text-sm text-white" disabled={setUserRoles.isPending} onClick={() => setUserRoles.mutate({ id: user.id, selected })}>Guardar roles</button>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <SecretInput label={user.roles.some(({ rol }) => rol.codigo === captureRole) ? 'Restablecer PIN' : 'Restablecer contraseña'} pin={user.roles.some(({ rol }) => rol.codigo === captureRole)} value={passwords[user.id] ?? ''} onChange={(value) => setPasswords((current) => ({ ...current, [user.id]: value }))} />
            <button className="self-end rounded border px-3 py-2 text-sm" disabled={resetPassword.isPending || (user.roles.some(({ rol }) => rol.codigo === captureRole) ? !/^[0-9]{6}$/.test(passwords[user.id] ?? '') : (passwords[user.id]?.length ?? 0) < 12)} onClick={() => resetPassword.mutate({ id: user.id, password: passwords[user.id] ?? '' })}>{user.roles.some(({ rol }) => rol.codigo === captureRole) ? 'Guardar PIN' : 'Guardar contraseña'}</button>
          </div>
          {userToRemove?.id === user.id && <section aria-label="Confirmar eliminación" className="space-y-2 rounded border border-red-300 p-3">
            <p>Eliminar a {userToRemove.nombre} de Cuentas y permisos. Se conservará su identidad en el historial.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="rounded bg-red-800 px-3 py-2 text-white" disabled={remove.isPending} onClick={() => remove.mutate(user.id)}>Confirmar eliminación</button>
              <button type="button" className="rounded border px-3 py-2" disabled={remove.isPending} onClick={() => setUserToRemove(null)}>Cancelar</button>
            </div>
          </section>}
        </article>;
      })}
    </section>
  </section>;
}
