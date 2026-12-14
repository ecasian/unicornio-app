import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { NOMBRE_CLASE, insumosApi } from '../../shared/api/insumos';

const ENTERO = /^\d{1,7}$/;
type Par = { minimo: string; maximo: string };

/** Mínimo y máximo de piezas por insumo (y hielito, cereal o extra) de una sucursal. Vacíos = sin objetivo; los inactivos se conservan. */
export function ObjetivosInsumosSucursal({ sucursalId, activa }: { sucursalId: number; activa: boolean }) {
  const client = useQueryClient();
  const insumos = useQuery({ queryKey: ['insumos'], queryFn: insumosApi.listar });
  const clave = ['insumos-objetivo', sucursalId] as const;
  const objetivos = useQuery({ queryKey: clave, queryFn: () => insumosApi.objetivos(sucursalId) });
  const [ediciones, setEdiciones] = useState<Record<number, Par>>({});
  const [aviso, setAviso] = useState('');
  const activos = insumos.data?.filter((i) => i.activo) ?? [];
  const actual = (id: number): Par => {
    const guardado = objetivos.data?.objetivos.find((o) => o.insumoId === id);
    return ediciones[id] ?? { minimo: guardado?.minimo.toString() ?? '', maximo: guardado?.maximo.toString() ?? '' };
  };
  const errores = activos.flatMap((i) => {
    const { minimo, maximo } = actual(i.id);
    if (minimo === '' && maximo === '') return [];
    if (!ENTERO.test(minimo) || !ENTERO.test(maximo)) return [`${i.nombre}: escribe mínimo y máximo en piezas`];
    return Number(minimo) > Number(maximo) ? [`${i.nombre}: el mínimo no puede ser mayor que el máximo`] : [];
  });
  const guardar = useMutation({
    mutationFn: () => {
      const inactivos = objetivos.data?.objetivos.filter((o) => !o.insumoActivo).map(({ insumoId, minimo, maximo }) => ({ insumoId, minimo, maximo })) ?? [];
      const lista = activos.flatMap((i) => {
        const { minimo, maximo } = actual(i.id);
        return minimo === '' && maximo === '' ? [] : [{ insumoId: i.id, minimo: Number(minimo), maximo: Number(maximo) }];
      });
      return insumosApi.reemplazarObjetivos(sucursalId, [...lista, ...inactivos]);
    },
    onSuccess: (datos) => { setEdiciones({}); setAviso('Mínimos y máximos de insumos guardados.'); client.setQueryData(clave, datos); },
  });
  const cambiar = (id: number, campo: keyof Par, valor: string) => { setEdiciones((e) => ({ ...e, [id]: { ...actual(id), [campo]: valor.trim() } })); setAviso(''); };
  const sucio = Object.keys(ediciones).length > 0;

  return <section aria-label="Insumos de la sucursal" className="rounded-xl bg-white p-5 shadow-sm">
    <h2 className="text-xl font-bold">Insumos y artículos · mínimo y máximo</h2>
    <p className="mt-1 text-sm text-slate-600">Piezas que la sucursal debe tener de cada insumo, hielito, cereal y extra. Al llegar al mínimo se debe surtir; el surtido completa hasta el máximo. Deja ambos vacíos para no llevarlo; lo que lleva se cuenta en cada cierre de turno.</p>
    {(insumos.isPending || objetivos.isPending) && <p role="status" className="mt-3 text-slate-600">Cargando insumos…</p>}
    {(insumos.error || objetivos.error) && <p role="alert" className="mt-3 rounded bg-red-100 p-3 text-red-900">{(insumos.error ?? objetivos.error)?.message}</p>}
    {insumos.data && !activos.length && <p className="mt-3 text-slate-600">No hay insumos activos. Agrégalos en Configuración → Insumos.</p>}
    {objetivos.data && activos.length > 0 && <div className="mt-4 space-y-2">
      <div className="hidden grid-cols-[minmax(0,1fr)_7rem_7rem] gap-3 px-3 text-xs font-medium text-slate-500 sm:grid"><span>Insumo</span><span>Mínimo</span><span>Máximo</span></div>
      {activos.map((i) => {
        const { minimo, maximo } = actual(i.id);
        return <div key={i.id} className="grid grid-cols-2 items-center gap-3 rounded border p-3 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]">
          <span className="col-span-2 sm:col-span-1">{i.nombre}{i.clase !== 'INSUMO' && <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{NOMBRE_CLASE[i.clase]}</span>}</span>
          <input aria-label={`Mínimo de ${i.nombre}`} inputMode="numeric" placeholder="Mín." value={minimo} disabled={!activa || guardar.isPending} onChange={(e) => cambiar(i.id, 'minimo', e.currentTarget.value)} className="min-h-11 w-full min-w-0 rounded border px-2" />
          <input aria-label={`Máximo de ${i.nombre}`} inputMode="numeric" placeholder="Máx." value={maximo} disabled={!activa || guardar.isPending} onChange={(e) => cambiar(i.id, 'maximo', e.currentTarget.value)} className="min-h-11 w-full min-w-0 rounded border px-2" />
        </div>;
      })}
      {objetivos.data.objetivos.filter((o) => !o.insumoActivo).map((o) => <div key={o.insumoId} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
        <span>{o.insumo}<span className="block text-xs text-amber-900">Insumo inactivo · objetivo conservado</span></span><span>{o.minimo} – {o.maximo} pzas</span>
      </div>)}
    </div>}
    {errores.length > 0 && <ul role="alert" className="mt-3 list-disc pl-5 text-sm text-red-800">{errores.map((e) => <li key={e}>{e}</li>)}</ul>}
    {guardar.error && <p role="alert" className="mt-3 text-sm text-red-800">{guardar.error.message}</p>}
    {aviso && <p role="status" className="mt-3 rounded bg-emerald-100 p-3 text-emerald-900">{aviso}</p>}
    {objetivos.data && activos.length > 0 && <div className="mt-4 flex flex-wrap gap-3">
      <button type="button" disabled={!sucio || errores.length > 0 || !activa || guardar.isPending} onClick={() => guardar.mutate()} className="min-h-11 rounded bg-fuchsia-800 px-5 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar insumos'}</button>
      {sucio && <button type="button" onClick={() => setEdiciones({})} className="min-h-11 rounded border px-4">Descartar cambios</button>}
    </div>}
  </section>;
}
