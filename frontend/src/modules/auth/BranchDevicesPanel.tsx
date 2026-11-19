import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi } from '../../shared/api/auth';
import type { InventarioCatalogos } from '../../shared/api/inventario-sucursales';

export function BranchDevicesPanel({ branches }: { branches: InventarioCatalogos['sucursales'] }) {
  const [branchId, setBranchId] = useState('');
  const client = useQueryClient();
  const queryKey = ['auth', 'branch-devices'] as const;
  const devices = useQuery({ queryKey, queryFn: authApi.branchDevices });
  const authorize = useMutation({
    mutationFn: authApi.authorizeBranchDevice,
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  const revoke = useMutation({
    mutationFn: authApi.revokeBranchDevice,
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  const error = devices.error ?? authorize.error ?? revoke.error;
  return <section className="space-y-3 rounded-lg border bg-white p-4">
    <h2 className="text-lg font-medium">Equipos autorizados para PIN</h2>
    <p className="text-sm text-slate-600">Abre esta página en el navegador que se usará en la sucursal. Autorízalo y cierra la sesión de administración.</p>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">Sucursal del equipo
        <select className="mt-1 block min-h-11 rounded border px-3" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
          <option value="">Selecciona una sucursal activa</option>
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.nombre}</option>)}
        </select>
      </label>
      <button type="button" className="min-h-11 rounded bg-slate-900 px-4 text-white disabled:opacity-60" disabled={!branchId || authorize.isPending} onClick={() => authorize.mutate(Number(branchId))}>Autorizar este navegador</button>
    </div>
    {authorize.isSuccess && <p role="status" className="text-sm text-green-800">Navegador autorizado. Ya puedes cerrar tu sesión.</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error.message}</p>}
    <ul className="space-y-2">
      {devices.data?.map((device) => <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm">
        <span>{device.sucursal.nombre} · Equipo {device.id} · Vence {new Date(device.venceAt).toLocaleDateString('es-MX')}</span>
        <button type="button" className="min-h-11 rounded border px-3" disabled={revoke.isPending} onClick={() => revoke.mutate(device.id)}>Revocar equipo {device.id}</button>
      </li>)}
    </ul>
  </section>;
}
