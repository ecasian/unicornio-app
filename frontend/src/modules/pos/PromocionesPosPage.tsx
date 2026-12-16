import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DIAS_SEMANA, posApi, reglaPromocion, TIPOS_PROMOCION, type PromocionPos, type PromocionPosInput, type TipoPromocionPos } from '../../shared/api/pos';
import { sucursalesApi } from '../../shared/api/sucursales';
import { errorPromocion } from './promociones';

const ETIQUETA_TIPO: Record<TipoPromocionPos, string> = { NXM: 'Lleva N, paga M (2x1, 3x2…)', PORCENTAJE: 'Porcentaje de descuento', PRECIO_ESPECIAL: 'Precio especial por unidad' };
const TODOS = [0, 1, 2, 3, 4, 5, 6];
const VACIA: PromocionPosInput = {
  nombre: '', tipo: 'NXM', lleva: 2, paga: 1, porcentaje: null, precio: null, dias: TODOS, desde: null, hasta: null, productoIds: [], categoriaIds: [], sucursalIds: [],
};

function texto(p: PromocionPos) {
  const dias = p.dias.length === 7 ? 'todos los días' : p.dias.map((d) => DIAS_SEMANA[d]).join(', ');
  const fechas = p.desde || p.hasta ? ` · ${p.desde ? `del ${p.desde}` : ''}${p.hasta ? ` al ${p.hasta}` : ''}` : '';
  const sucursales = p.sucursales.length ? p.sucursales.map((s) => s.nombre).join(', ') : 'todas las sucursales';
  return `${reglaPromocion(p)} · ${dias}${fechas} · ${sucursales}`;
}

/** Promociones de la caja: la tablet aplica sola la que deja más ganancia en cada producto. No se borran: se desactivan. */
export function PromocionesPosPage() {
  const promociones = useQuery({ queryKey: ['pos', 'promociones'], queryFn: posApi.promociones });
  const [creando, setCreando] = useState(false);
  return <section className="mx-auto max-w-4xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Promociones de la caja</h1>
      <p className="mt-1 text-slate-600">Cada promoción aplica a los productos y categorías que marques, en los días y fechas indicados y en las sucursales elegidas (ninguna marcada = todas). La tablet la aplica sola al cobrar.</p>
      <p className="mt-2 text-sm text-slate-600">Si un producto entra en dos promociones a la vez, se aplica solo la que deja más ganancia (la de menor descuento). Un ticket puede llevar promociones distintas en productos distintos. El regalo de trigo por cada dos litros va aparte y siempre aplica.</p>
      <p className="mt-2 text-sm text-slate-600">Las promociones no se borran: desactívalas. Los cambios llegan a la tablet la próxima vez que actualice su catálogo; las ventas ya registradas no cambian.</p>
    </header>
    {!creando && <button type="button" onClick={() => setCreando(true)} className="min-h-11 rounded bg-fuchsia-800 px-4 font-semibold text-white">Agregar promoción</button>}
    {creando && <PromocionForm titulo="Nueva promoción" inicial={VACIA} onDone={() => setCreando(false)} />}
    {promociones.isPending && <p role="status" className="rounded bg-white p-4">Cargando promociones…</p>}
    {promociones.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{promociones.error.message}</p>}
    {promociones.data && !promociones.data.length && <p className="rounded bg-white p-4 text-slate-600">Todavía no hay promociones.</p>}
    <ul className="space-y-2">
      {(promociones.data ?? []).map((promocion) => <li key={promocion.id}><PromocionCard promocion={promocion} /></li>)}
    </ul>
  </section>;
}

function Casillas<T extends { id: number; nombre: string }>({ titulo, opciones, marcados, onChange }: { titulo: string; opciones: T[]; marcados: number[]; onChange: (ids: number[]) => void }) {
  return <fieldset className="rounded border p-3">
    <legend className="px-1 text-sm font-semibold">{titulo}</legend>
    {!opciones.length && <p className="text-sm text-slate-600">Sin opciones.</p>}
    <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
      {opciones.map((o) => <label key={o.id} className="flex min-h-9 items-center gap-2 text-sm">
        <input type="checkbox" checked={marcados.includes(o.id)} onChange={(event) => {
          const marcado = event.currentTarget.checked;
          onChange(marcado ? [...marcados, o.id] : marcados.filter((id) => id !== o.id));
        }} className="size-5" />
        {o.nombre}
      </label>)}
    </div>
  </fieldset>;
}

function PromocionForm({ titulo, inicial, promocionId, onDone }: { titulo: string; inicial: PromocionPosInput; promocionId?: number; onDone: () => void }) {
  const client = useQueryClient();
  const [data, setData] = useState(inicial);
  const categorias = useQuery({ queryKey: ['pos', 'categorias'], queryFn: posApi.categorias });
  const productos = useQuery({ queryKey: ['pos', 'productos'], queryFn: posApi.productos });
  const sucursales = useQuery({ queryKey: ['sucursales'], queryFn: sucursalesApi.list });
  const cambiar = (parcial: Partial<PromocionPosInput>) => setData((previo) => ({ ...previo, ...parcial }));
  const guardar = useMutation({
    mutationFn: () => {
      const body: PromocionPosInput = {
        ...data, nombre: data.nombre.trim(),
        lleva: data.tipo === 'NXM' ? data.lleva : null, paga: data.tipo === 'NXM' ? data.paga : null,
        porcentaje: data.tipo === 'PORCENTAJE' ? data.porcentaje : null, precio: data.tipo === 'PRECIO_ESPECIAL' ? data.precio : null,
      };
      return promocionId ? posApi.actualizarPromocion(promocionId, body) : posApi.crearPromocion(body);
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['pos'] }); onDone(); },
  });
  const error = errorPromocion(data);
  // Se muestran los activos y los ya marcados (aunque se hayan desactivado, para poder quitarlos).
  const visibles = <T extends { id: number; activo: boolean }>(lista: T[] | undefined, marcados: number[]) => (lista ?? []).filter((x) => x.activo || marcados.includes(x.id));
  const numero = (valor: string) => (valor === '' ? null : Number(valor));
  return <form className="space-y-3 rounded-xl border bg-white p-4 shadow-sm" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <h2 className="font-bold">{titulo}</h2>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Nombre
        <input aria-label="Nombre de la promoción" maxLength={60} value={data.nombre} onChange={(event) => cambiar({ nombre: event.currentTarget.value })} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Tipo
        <select aria-label="Tipo de promoción" value={data.tipo} onChange={(event) => cambiar({ tipo: event.currentTarget.value as TipoPromocionPos })} className="min-h-11 rounded border px-3">
          {TIPOS_PROMOCION.map((tipo) => <option key={tipo} value={tipo}>{ETIQUETA_TIPO[tipo]}</option>)}
        </select>
      </label>
      {data.tipo === 'NXM' && <>
        <label className="grid gap-1 text-sm">Lleva
          <input aria-label="Lleva" type="number" min={2} max={10} value={data.lleva ?? ''} onChange={(event) => cambiar({ lleva: numero(event.currentTarget.value) })} className="min-h-11 rounded border px-3" />
        </label>
        <label className="grid gap-1 text-sm">Paga
          <input aria-label="Paga" type="number" min={1} max={9} value={data.paga ?? ''} onChange={(event) => cambiar({ paga: numero(event.currentTarget.value) })} className="min-h-11 rounded border px-3" />
        </label>
        <p className="text-xs text-slate-600 sm:col-span-2">Se cuentan juntos todos los productos de la promoción en el ticket, de cualquier sabor; salen gratis los más baratos.</p>
      </>}
      {data.tipo === 'PORCENTAJE' && <label className="grid gap-1 text-sm">Porcentaje
        <input aria-label="Porcentaje" type="number" min={1} max={100} value={data.porcentaje ?? ''} onChange={(event) => cambiar({ porcentaje: numero(event.currentTarget.value) })} className="min-h-11 rounded border px-3" />
      </label>}
      {data.tipo === 'PRECIO_ESPECIAL' && <label className="grid gap-1 text-sm">Precio especial por unidad
        <input aria-label="Precio especial" inputMode="decimal" value={data.precio ?? ''} onChange={(event) => cambiar({ precio: event.currentTarget.value.trim() || null })} className="min-h-11 rounded border px-3" />
      </label>}
    </div>
    <fieldset className="rounded border p-3">
      <legend className="px-1 text-sm font-semibold">Días</legend>
      <div className="flex flex-wrap gap-3">
        {DIAS_SEMANA.map((dia, i) => <label key={dia} className="flex min-h-9 items-center gap-1 text-sm">
          <input type="checkbox" aria-label={dia} checked={data.dias.includes(i)} onChange={(event) => {
            const marcado = event.currentTarget.checked;
            cambiar({ dias: marcado ? [...data.dias, i].sort((a, b) => a - b) : data.dias.filter((d) => d !== i) });
          }} className="size-5" />{dia}
        </label>)}
      </div>
    </fieldset>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Desde (opcional)
        <input aria-label="Desde" type="date" value={data.desde ?? ''} onChange={(event) => cambiar({ desde: event.currentTarget.value || null })} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Hasta (opcional)
        <input aria-label="Hasta" type="date" value={data.hasta ?? ''} onChange={(event) => cambiar({ hasta: event.currentTarget.value || null })} className="min-h-11 rounded border px-3" />
      </label>
    </div>
    <Casillas titulo="Categorías (todos sus productos)" opciones={visibles(categorias.data, data.categoriaIds)} marcados={data.categoriaIds} onChange={(categoriaIds) => cambiar({ categoriaIds })} />
    <Casillas titulo="Productos sueltos" opciones={visibles(productos.data?.filter((p) => p.ventaMostrador), data.productoIds)} marcados={data.productoIds} onChange={(productoIds) => cambiar({ productoIds })} />
    <Casillas titulo="Sucursales (ninguna = todas)" opciones={(sucursales.data ?? []).filter((s) => s.activo || data.sucursalIds.includes(s.id))} marcados={data.sucursalIds} onChange={(sucursalIds) => cambiar({ sucursalIds })} />
    {error && <p className="text-sm text-amber-800">{error}</p>}
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    <div className="flex gap-3">
      <button type="submit" disabled={Boolean(error) || guardar.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar promoción'}</button>
      <button type="button" onClick={onDone} className="min-h-11 rounded border px-4 font-semibold">Cancelar</button>
    </div>
  </form>;
}

function PromocionCard({ promocion }: { promocion: PromocionPos }) {
  const client = useQueryClient();
  const [editando, setEditando] = useState(false);
  const activar = useMutation({
    mutationFn: () => posApi.activarPromocion(promocion.id, !promocion.activo),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['pos'] }),
  });
  if (editando) {
    const { nombre, tipo, lleva, paga, porcentaje, precio, dias, desde, hasta, activo } = promocion;
    const inicial: PromocionPosInput = {
      nombre, tipo, lleva, paga, porcentaje, precio, dias, desde, hasta, activo,
      productoIds: promocion.productos.map((p) => p.id), categoriaIds: promocion.categorias.map((c) => c.id), sucursalIds: promocion.sucursales.map((s) => s.id),
    };
    return <PromocionForm titulo={`Editar ${promocion.nombre}`} promocionId={promocion.id} inicial={inicial} onDone={() => setEditando(false)} />;
  }
  const alcance = [...promocion.categorias.map((c) => `${c.nombre} (categoría)`), ...promocion.productos.map((p) => p.nombre)].join(', ');
  return <article className={`flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm ${promocion.activo ? '' : 'opacity-70'}`}>
    <div className="min-w-0">
      <h3 className="font-bold">{promocion.nombre} {!promocion.activo && <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">Inactiva</span>}</h3>
      <p className="text-sm text-slate-600">{texto(promocion)}</p>
      <p className="text-sm text-slate-600">Aplica a: {alcance}</p>
      {activar.error && <p role="alert" className="text-sm text-red-800">{activar.error.message}</p>}
    </div>
    <div className="flex gap-2">
      <button type="button" onClick={() => setEditando(true)} className="min-h-11 rounded border px-3 font-semibold">Editar</button>
      <button type="button" onClick={() => activar.mutate()} disabled={activar.isPending} className="min-h-11 rounded border px-3 font-semibold disabled:opacity-50">{promocion.activo ? 'Desactivar' : 'Activar'}</button>
    </div>
  </article>;
}
