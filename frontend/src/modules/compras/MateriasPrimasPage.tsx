import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { comprasApi, UNIDADES, type MateriaPrima, type UnidadCompra } from '../../shared/api/compras';

function SelectorUnidad({ valor, onChange, etiqueta }: { valor: UnidadCompra; onChange: (u: UnidadCompra) => void; etiqueta: string }) {
  return <select aria-label={etiqueta} value={valor} onChange={(e) => onChange(e.currentTarget.value as UnidadCompra)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3">
    {UNIDADES.map((u) => <option key={u.valor} value={u.valor}>{u.nombre}</option>)}
  </select>;
}

function FilaMateria({ materia }: { materia: MateriaPrima }) {
  const client = useQueryClient();
  const [editando, setEditando] = useState(false);
  const [nombre, setNombre] = useState(materia.nombre);
  const [unidad, setUnidad] = useState(materia.unidad);
  const guardar = useMutation({
    mutationFn: (datos: Parameters<typeof comprasApi.actualizarMateria>[1]) => comprasApi.actualizarMateria(materia.id, datos),
    onSuccess: () => { setEditando(false); void client.invalidateQueries({ queryKey: ['materias-primas'] }); void client.invalidateQueries({ queryKey: ['compras', 'opciones'] }); },
  });
  const unidadNombre = UNIDADES.find((u) => u.valor === materia.unidad)?.nombre;
  if (!editando) {
    return <li className={`grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-center ${materia.activo ? '' : 'bg-slate-50 text-slate-500'}`}>
      <span className="font-medium text-slate-900">{materia.nombre}{!materia.activo && <span className="ml-2 text-xs text-slate-500">(inactiva)</span>}</span>
      <span className="text-sm">Por {unidadNombre?.toLowerCase()}</span>
      <span className="flex gap-2">
        <button type="button" onClick={() => setEditando(true)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold">Editar</button>
        <button type="button" disabled={guardar.isPending} onClick={() => guardar.mutate({ activo: !materia.activo })} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold">{materia.activo ? 'Desactivar' : 'Activar'}</button>
      </span>
      {guardar.error && <span role="alert" className="text-sm text-red-800 sm:col-span-3">{guardar.error.message}</span>}
    </li>;
  }
  return <li className="grid gap-2 bg-fuchsia-50/40 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
    <label className="grid min-w-0 gap-1 text-sm">Nombre<input aria-label={`Nombre de ${materia.nombre}`} value={nombre} onChange={(e) => setNombre(e.currentTarget.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3" /></label>
    <label className="grid min-w-0 gap-1 text-sm">Unidad<SelectorUnidad etiqueta={`Unidad de ${materia.nombre}`} valor={unidad} onChange={setUnidad} /></label>
    <span className="flex gap-2">
      <button type="button" disabled={!nombre.trim() || guardar.isPending} onClick={() => guardar.mutate({ nombre: nombre.trim(), unidad })} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 text-sm font-semibold text-white disabled:opacity-50">Guardar</button>
      <button type="button" onClick={() => setEditando(false)} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold">Cancelar</button>
    </span>
    {guardar.error && <span role="alert" className="text-sm text-red-800 sm:col-span-3">{guardar.error.message}</span>}
  </li>;
}

/** Catálogo de materias primas que se compran (leche, azúcar, cada fruta…). No se borran: se desactivan. */
export function MateriasPrimasPage() {
  const client = useQueryClient();
  const lista = useQuery({ queryKey: ['materias-primas'], queryFn: comprasApi.materias });
  const [nombre, setNombre] = useState('');
  const [unidad, setUnidad] = useState<UnidadCompra>('KILO');
  const crear = useMutation({
    mutationFn: () => comprasApi.crearMateria({ nombre: nombre.trim(), unidad }),
    onSuccess: () => { setNombre(''); void client.invalidateQueries({ queryKey: ['materias-primas'] }); void client.invalidateQueries({ queryKey: ['compras', 'opciones'] }); },
  });
  const enviar = (e: FormEvent) => { e.preventDefault(); if (nombre.trim()) crear.mutate(); };
  return <section className="mx-auto max-w-5xl space-y-5">
    <header>
      <h1 className="text-2xl font-semibold">Materias primas</h1>
      <p className="mt-1 text-slate-600">Lo que se compra para producir: leche, azúcar y cada fruta por separado (fresa, mango…). La unidad es en la que se lleva su inventario (una compra en gramos de algo que se lleva en kilos se convierte) y ya no cambia cuando tiene movimientos. Los insumos (envases, vasos…) tienen su propio catálogo.</p>
    </header>
    <form aria-label="Nueva materia prima" onSubmit={enviar} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
      <label className="grid min-w-0 gap-1 text-sm font-medium">Nombre<input aria-label="Nombre de la materia prima" value={nombre} onChange={(e) => setNombre(e.currentTarget.value)} placeholder="Fresa" className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3" /></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Unidad<SelectorUnidad etiqueta="Unidad de la materia prima" valor={unidad} onChange={setUnidad} /></label>
      <button type="submit" disabled={!nombre.trim() || crear.isPending} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-50">Agregar</button>
      {crear.error && <p role="alert" className="text-sm text-red-800 sm:col-span-3">{crear.error.message}</p>}
    </form>
    {lista.isPending && <p role="status" className="text-slate-600">Cargando materias primas…</p>}
    {lista.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">{lista.error.message}</p>}
    {lista.data && <ul aria-label="Catálogo de materias primas" className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {!lista.data.length && <li className="px-4 py-3 text-slate-600">Todavía no hay materias primas. Agrega la primera arriba.</li>}
      {lista.data.map((materia) => <FilaMateria key={`${materia.id}:${materia.updatedAt}`} materia={materia} />)}
    </ul>}
  </section>;
}
