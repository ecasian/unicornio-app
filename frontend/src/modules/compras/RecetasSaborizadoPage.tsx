import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { comprasApi, unidadCorta, type RecetasSaborizado } from '../../shared/api/compras';

const DECIMAL = /^\d{1,4}(\.\d{1,4})?$/;
type Renglon = { materiaPrimaId: number | ''; cantidad: string };

function RecetaSabor({ sabor, materias }: { sabor: RecetasSaborizado['sabores'][number]; materias: RecetasSaborizado['materias'] }) {
  const client = useQueryClient();
  const inicial = () => sabor.renglones.map((r) => ({ materiaPrimaId: r.materiaPrimaId, cantidad: String(r.cantidadPorLitro) }));
  const [editando, setEditando] = useState(false);
  const [renglones, setRenglones] = useState<Renglon[]>(inicial);
  const guardar = useMutation({
    mutationFn: () => comprasApi.guardarReceta(sabor.saborId, renglones.map((r) => ({ materiaPrimaId: Number(r.materiaPrimaId), cantidadPorLitro: Number(r.cantidad) }))),
    onSuccess: () => { setEditando(false); void client.invalidateQueries({ queryKey: ['materias-primas', 'recetas'] }); },
  });
  const ids = renglones.map((r) => r.materiaPrimaId).filter(Boolean);
  const validos = renglones.every((r) => r.materiaPrimaId && DECIMAL.test(r.cantidad) && Number(r.cantidad) > 0) && new Set(ids).size === ids.length;
  const cambiar = (i: number, cambio: Partial<Renglon>) => setRenglones((old) => old.map((r, j) => (j === i ? { ...r, ...cambio } : r)));
  const unidadDe = (id: number | '') => materias.find((m) => m.id === id)?.unidad;

  if (!editando) {
    return <li className="grid gap-2 px-4 py-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-center">
      <span className="font-medium">{sabor.sabor}</span>
      <span className="text-sm text-slate-700">{sabor.renglones.length ? sabor.renglones.map((r) => `${r.materiaPrima}: ${r.cantidadPorLitro} ${unidadCorta(r.unidad)}`).join(' · ') : <span className="text-slate-500">Sin receta (no descuenta materias primas)</span>}</span>
      <button type="button" onClick={() => { setRenglones(inicial()); setEditando(true); }} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold">Editar</button>
    </li>;
  }
  return <li className="space-y-2 bg-fuchsia-50/40 px-4 py-3">
    <p className="font-medium">{sabor.sabor} · por cada litro saborizado obtenido</p>
    {renglones.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-center">
      <select aria-label={`Materia prima ${i + 1} de ${sabor.sabor}`} value={r.materiaPrimaId} onChange={(e) => cambiar(i, { materiaPrimaId: e.currentTarget.value ? Number(e.currentTarget.value) : '' })} className="min-h-11 rounded-lg border border-slate-300 bg-white px-3">
        <option value="">Elegir materia prima</option>
        {materias.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
      </select>
      <label className="flex items-center gap-2 text-sm"><input aria-label={`Cantidad por litro ${i + 1} de ${sabor.sabor}`} inputMode="decimal" value={r.cantidad} onChange={(e) => cambiar(i, { cantidad: e.currentTarget.value.replace(',', '.') })} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3" />{unidadDe(r.materiaPrimaId) ? unidadCorta(unidadDe(r.materiaPrimaId)!) : ''}</label>
      <button type="button" onClick={() => setRenglones((old) => old.filter((_, j) => j !== i))} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm">Quitar</button>
    </div>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => setRenglones((old) => [...old, { materiaPrimaId: '', cantidad: '' }])} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold">Agregar materia prima</button>
      <button type="button" disabled={!validos || guardar.isPending} onClick={() => guardar.mutate()} className="min-h-10 rounded-lg bg-fuchsia-800 px-4 text-sm font-semibold text-white disabled:opacity-50">Guardar receta</button>
      <button type="button" onClick={() => setEditando(false)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm">Cancelar</button>
    </div>
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
  </li>;
}

/** Receta fija de saborizado por sabor: lo que se descuenta de materias primas por cada litro saborizado obtenido. */
export function RecetasSaborizadoPage() {
  const recetas = useQuery({ queryKey: ['materias-primas', 'recetas'], queryFn: comprasApi.recetas });
  return <section className="mx-auto max-w-5xl space-y-5">
    <header>
      <h1 className="text-2xl font-semibold">Recetas de saborizado</h1>
      <p className="mt-1 text-slate-600">Cuánto lleva cada litro de yogurt saborizado (fruta, azúcar…), en la unidad de cada materia prima. Al confirmar un saborizado en YogurtBase se descuenta del inventario de materias primas según los litros obtenidos.</p>
    </header>
    {recetas.isPending && <p role="status" className="text-slate-600">Cargando recetas…</p>}
    {recetas.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">{recetas.error.message}</p>}
    {recetas.data && <ul aria-label="Recetas por sabor" className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {!recetas.data.sabores.length && <li className="px-4 py-3 text-slate-600">No hay sabores activos.</li>}
      {recetas.data.sabores.map((sabor) => <RecetaSabor key={`${sabor.saborId}:${sabor.renglones.map((r) => `${r.materiaPrimaId}-${r.cantidadPorLitro}`).join(',')}`} sabor={sabor} materias={recetas.data.materias} />)}
    </ul>}
  </section>;
}
