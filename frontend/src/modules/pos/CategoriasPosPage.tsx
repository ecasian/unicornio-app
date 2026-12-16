import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ETIQUETA_ICONO, ICONOS_CATEGORIA, posApi, type CategoriaPos, type CategoriaPosInput, type IconoCategoriaPos } from '../../shared/api/pos';

const VACIA: CategoriaPosInput = { nombre: '', icono: 'EXTRA', orden: 0 };
const valida = (data: CategoriaPosInput) => data.nombre.trim().length > 0 && data.nombre.trim().length <= 40 && !/[<>]/.test(data.nombre) && data.orden >= 0 && data.orden <= 9999;

/** Categorías del POS: las pestañas de la caja. No se borran; se desactivan cuando ya no tienen productos activos. */
export function CategoriasPosPage() {
  const categorias = useQuery({ queryKey: ['pos', 'categorias'], queryFn: posApi.categorias });
  const [creando, setCreando] = useState(false);
  return <section className="mx-auto max-w-3xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Categorías de la caja</h1>
      <p className="mt-1 text-slate-600">Cada categoría es una pestaña de la tablet, en el orden indicado (menor primero). La tablet solo muestra las activas que tienen productos que se venden en el mostrador.</p>
      <p className="mt-2 text-sm text-slate-600">Las categorías no se borran: desactívalas. Para desactivar una, primero mueve sus productos a otra categoría o desactívalos en «Productos y precios».</p>
    </header>
    {!creando && <button type="button" onClick={() => setCreando(true)} className="min-h-11 rounded bg-fuchsia-800 px-4 font-semibold text-white">Agregar categoría</button>}
    {creando && <CategoriaForm titulo="Nueva categoría" inicial={VACIA} onDone={() => setCreando(false)} />}
    {categorias.isPending && <p role="status" className="rounded bg-white p-4">Cargando categorías…</p>}
    {categorias.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{categorias.error.message}</p>}
    <ul className="space-y-2">
      {(categorias.data ?? []).map((categoria) => <li key={categoria.id}><CategoriaCard categoria={categoria} /></li>)}
    </ul>
  </section>;
}

function CategoriaForm({ titulo, inicial, categoriaId, onDone }: { titulo: string; inicial: CategoriaPosInput; categoriaId?: number; onDone: () => void }) {
  const client = useQueryClient();
  const [data, setData] = useState(inicial);
  const guardar = useMutation({
    mutationFn: () => {
      const body = { ...data, nombre: data.nombre.trim() };
      return categoriaId ? posApi.actualizarCategoria(categoriaId, body) : posApi.crearCategoria(body);
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['pos'] }); onDone(); },
  });
  return <form className="space-y-3 rounded-xl border bg-white p-4 shadow-sm" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <h2 className="font-bold">{titulo}</h2>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1 text-sm">Nombre
        <input aria-label="Nombre de la categoría" maxLength={40} value={data.nombre} onChange={(event) => { const nombre = event.currentTarget.value; setData((previo) => ({ ...previo, nombre })); }} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Ícono
        <select aria-label="Ícono" value={data.icono} onChange={(event) => { const icono = event.currentTarget.value as IconoCategoriaPos; setData((previo) => ({ ...previo, icono })); }} className="min-h-11 rounded border px-3">
          {ICONOS_CATEGORIA.map((icono) => <option key={icono} value={icono}>{ETIQUETA_ICONO[icono]}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">Orden en la caja
        <input aria-label="Orden de la categoría" type="number" min={0} max={9999} value={data.orden} onChange={(event) => { const orden = Number(event.currentTarget.value); setData((previo) => ({ ...previo, orden })); }} className="min-h-11 rounded border px-3" />
      </label>
    </div>
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    <div className="flex gap-3">
      <button type="submit" disabled={!valida(data) || guardar.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar categoría'}</button>
      <button type="button" onClick={onDone} className="min-h-11 rounded border px-4 font-semibold">Cancelar</button>
    </div>
  </form>;
}

function CategoriaCard({ categoria }: { categoria: CategoriaPos }) {
  const client = useQueryClient();
  const [editando, setEditando] = useState(false);
  const activar = useMutation({
    mutationFn: () => posApi.actualizarCategoria(categoria.id, { activo: !categoria.activo }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['pos'] }),
  });
  if (editando) {
    const { nombre, icono, orden } = categoria;
    return <CategoriaForm titulo={`Editar ${categoria.nombre}`} categoriaId={categoria.id} inicial={{ nombre, icono, orden }} onDone={() => setEditando(false)} />;
  }
  const productos = `${categoria.productosActivos} ${categoria.productosActivos === 1 ? 'producto activo' : 'productos activos'}${categoria.productosInactivos ? ` · ${categoria.productosInactivos} inactivos` : ''}`;
  return <article className={`flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm ${categoria.activo ? '' : 'opacity-70'}`}>
    <div>
      <h3 className="font-bold">{categoria.nombre} {!categoria.activo && <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">Inactiva</span>}</h3>
      <p className="text-sm text-slate-600">Orden {categoria.orden} · ícono {ETIQUETA_ICONO[categoria.icono]} · {productos}</p>
      {activar.error && <p role="alert" className="text-sm text-red-800">{activar.error.message}</p>}
    </div>
    <div className="flex gap-2">
      <button type="button" onClick={() => setEditando(true)} className="min-h-11 rounded border px-3 font-semibold">Editar</button>
      <button type="button" onClick={() => activar.mutate()} disabled={activar.isPending || (categoria.activo && categoria.productosActivos > 0)}
        title={categoria.activo && categoria.productosActivos > 0 ? 'Mueve o desactiva sus productos primero' : undefined}
        className="min-h-11 rounded border px-3 font-semibold disabled:opacity-50">{categoria.activo ? 'Desactivar' : 'Activar'}</button>
    </div>
  </article>;
}
