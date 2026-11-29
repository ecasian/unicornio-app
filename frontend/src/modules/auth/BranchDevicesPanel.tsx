import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi } from '../../shared/api/auth';

export function BranchDevicesPanel() {
  const client = useQueryClient();
  const devices = useQuery({ queryKey: ['auth', 'personal-devices'], queryFn: authApi.personalDevices });
  const revoke = useMutation({ mutationFn: authApi.revokePersonalDevice, onSuccess: () => { void client.invalidateQueries({ queryKey: ['auth', 'personal-devices'] }); } });
  return <section className="space-y-3 rounded-lg border bg-white p-4">
    <h2 className="text-lg font-semibold">Navegadores de empleadas</h2>
    <p className="text-sm text-slate-600">Cada autorización pertenece a una cuenta. Revocarla también cierra sus sesiones en ese navegador.</p>
    {devices.isPending && <p role="status">Cargando navegadores…</p>}
    {devices.error && <p role="alert">{devices.error.message}</p>}
    {devices.data?.length === 0 && <p>No hay navegadores personales autorizados.</p>}
    {devices.data?.map((device) => <div key={device.id} className="flex flex-wrap items-center justify-between gap-3 rounded border p-3">
      <span>{device.usuario.nombre} · {device.usuario.username} · vence {new Date(device.venceAt).toLocaleDateString('es-MX')}</span>
      <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate(device.id)} className="min-h-11 rounded border border-red-700 px-3 text-red-800">Revocar navegador</button>
    </div>)}
    {revoke.error && <p role="alert" className="text-red-800">{revoke.error.message}</p>}
  </section>;
}
