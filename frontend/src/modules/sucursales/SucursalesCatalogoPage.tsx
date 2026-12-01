import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { sucursalesApi } from '../../shared/api/sucursales';

// Catálogo de sucursales propias. Vivía en el Concentrado de necesidades; pasó a Configuración.
export function SucursalesCatalogoPage() {
  const client = useQueryClient();
  const [nuevoNombre, setNuevoNombre] = useState('');
  const sucursales = useQuery({ queryKey: ['sucursales'], queryFn: sucursalesApi.list });
  const reload = () => client.invalidateQueries({ queryKey: ['sucursales'] });
  const create = useMutation({ mutationFn: sucursalesApi.create, onSuccess: () => { setNuevoNombre(''); void reload(); } });
  const desactivar = useMutation({ mutationFn: (id: number) => sucursalesApi.update(id, { activo: false }), onSuccess: () => void reload() });
  const error = sucursales.error ?? create.error ?? desactivar.error;
  return <section className="mx-auto max-w-3xl space-y-5">
    <header>
      <h1 className="text-2xl font-semibold">Sucursales</h1>
      <p className="mt-1 text-slate-600">Sucursales propias de Unicornio. No se eliminan: se desactivan.</p>
    </header>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-900">{(error as Error).message}</p>}
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); if (nuevoNombre.trim()) create.mutate(nuevoNombre.trim()); }}>
      <input aria-label="Nombre de sucursal" value={nuevoNombre} onChange={(event) => setNuevoNombre(event.currentTarget.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3" placeholder="Nombre confirmado por el negocio" />
      <button disabled={create.isPending} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-60">Agregar sucursal</button>
    </form>
    {sucursales.isPending && <p role="status">Cargando sucursales…</p>}
    {sucursales.data && sucursales.data.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-5 text-slate-700">Agrega la primera sucursal con su nombre confirmado.</p>}
    {sucursales.data && sucursales.data.length > 0 && <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {sucursales.data.map((item) => <li key={item.id} className="flex items-center justify-between gap-3 px-5 py-3">
        <span className="font-medium">{item.nombre}</span>
        <span className="flex items-center gap-3 text-sm">
          <span className={item.activo ? 'text-emerald-800' : 'text-slate-500'}>{item.activo ? 'Activa' : 'Inactiva'}</span>
          {item.activo && <button type="button" disabled={desactivar.isPending} onClick={() => desactivar.mutate(item.id)} className="min-h-10 rounded px-2 text-slate-700 underline">Desactivar</button>}
        </span>
      </li>)}
    </ul>}
  </section>;
}
