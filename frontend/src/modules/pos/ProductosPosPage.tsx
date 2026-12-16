import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  PRECIO_VALIDO, litrosValidos, posApi, type ProductoPos, type ProductoPosInput,
} from '../../shared/api/pos';
import { insumosApi } from '../../shared/api/insumos';
import { sucursalesApi, type Sucursal } from '../../shared/api/sucursales';

const VACIO: ProductoPosInput = {
  nombre: '', categoriaId: 0, esHielito: false, requiereSabor: true, toppingsIncluidos: 0, precioBase: '', orden: 0,
  cuentaParaRegalo: false, regaloPredeterminado: false, canjeableComoRegalo: false, litrosYogurt: null,
  pedidoAnticipado: false, ventaMostrador: true, kgNatas: null, precioIgualAId: null,
};
const pesos = (valor: string) => `$${Number(valor).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function valido(data: ProductoPosInput): boolean {
  return Boolean(data.nombre.trim()) && data.categoriaId > 0 && PRECIO_VALIDO.test(data.precioBase) && data.toppingsIncluidos >= 0 && data.toppingsIncluidos <= 5 && data.orden >= 0 && litrosValidos(data.litrosYogurt) && litrosValidos(data.kgNatas);
}

/** Productos del punto de venta: precio base para todas las sucursales y precios específicos por sucursal. */
export function ProductosPosPage() {
  const productos = useQuery({ queryKey: ['pos', 'productos'], queryFn: posApi.productos });
  const sucursales = useQuery({ queryKey: ['sucursales'], queryFn: sucursalesApi.list });
  const categorias = useQuery({ queryKey: ['pos', 'categorias'], queryFn: posApi.categorias });
  const [creando, setCreando] = useState(false);
  return <section className="mx-auto max-w-5xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Productos y precios del punto de venta</h1>
      <p className="mt-1 text-slate-600">El precio base aplica en todas las sucursales. Si una sucursal cobra distinto (por ejemplo San Fernando), agrega su precio específico. Los sabores que vende cada sucursal son los que tienen objetivo configurado en «Objetivos».</p>
      <p className="mt-2 text-sm text-slate-600">Los productos no se eliminan: desactívalos para quitarlos de la caja. Los cambios llegan a la tablet la próxima vez que actualice su catálogo. Las categorías (pestañas de la caja) se administran en «Categorías de la caja».</p>
    </header>
    {!creando && <button type="button" onClick={() => setCreando(true)} className="min-h-11 rounded bg-fuchsia-800 px-4 font-semibold text-white">Agregar producto</button>}
    {creando && <ProductoForm titulo="Nuevo producto" inicial={VACIO} onDone={() => setCreando(false)} />}
    {productos.isPending && <p role="status" className="rounded bg-white p-4">Cargando productos…</p>}
    {productos.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{productos.error.message}</p>}
    {productos.data && !productos.data.length && <p className="rounded bg-white p-4 text-slate-600">Todavía no hay productos. Agrega los del menú.</p>}
    {(categorias.data ?? []).map((categoria) => {
      const lista = (productos.data ?? []).filter((item) => item.categoriaId === categoria.id);
      if (!lista.length) return null;
      return <section key={categoria.id} className="space-y-2">
        <h2 className="text-lg font-bold">{categoria.nombre}{!categoria.activo && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">Categoría inactiva</span>}</h2>
        {lista.map((producto) => <ProductoCard key={producto.id} producto={producto} sucursales={sucursales.data ?? []} />)}
      </section>;
    })}
  </section>;
}

function ProductoForm({ titulo, inicial, productoId, onDone }: { titulo: string; inicial: ProductoPosInput; productoId?: number; onDone: () => void }) {
  const client = useQueryClient();
  const [data, setData] = useState(inicial);
  const guardar = useMutation({
    mutationFn: () => {
      const body = { ...data, nombre: data.nombre.trim() };
      return productoId ? posApi.actualizarProducto(productoId, body) : posApi.crearProducto(body);
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['pos', 'productos'] }); onDone(); },
  });
  const otros = useQuery({ queryKey: ['pos', 'productos'], queryFn: posApi.productos }).data?.filter((p) => p.id !== productoId && !p.precioIgualA) ?? [];
  const categorias = useQuery({ queryKey: ['pos', 'categorias'], queryFn: posApi.categorias }).data ?? [];
  // Solo categorías activas; la actual se conserva en la lista aunque esté inactiva.
  const opcionesCategoria = categorias.filter((c) => c.activo || c.id === inicial.categoriaId);
  const set = <K extends keyof ProductoPosInput>(key: K, value: ProductoPosInput[K]) => setData((previo) => ({ ...previo, [key]: value }));
  return <form className="space-y-3 rounded-xl border bg-white p-4 shadow-sm" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <h3 className="font-bold">{titulo}</h3>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1 text-sm sm:col-span-2">Nombre
        <input aria-label="Nombre del producto" maxLength={80} value={data.nombre} onChange={(event) => set('nombre', event.currentTarget.value)} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Categoría
        <select aria-label="Categoría" value={data.categoriaId || ''} onChange={(event) => set('categoriaId', Number(event.currentTarget.value))} className="min-h-11 rounded border px-3">
          <option value="" disabled>Elige una categoría</option>
          {opcionesCategoria.map((item) => <option key={item.id} value={item.id}>{item.nombre}{item.activo ? '' : ' (inactiva)'}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">Precio base
        <input aria-label="Precio base" inputMode="decimal" value={data.precioBase} onChange={(event) => set('precioBase', event.currentTarget.value.trim())} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Toppings incluidos
        <input aria-label="Toppings incluidos" type="number" min={0} max={5} value={data.toppingsIncluidos} onChange={(event) => set('toppingsIncluidos', Number(event.currentTarget.value))} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Orden en la caja
        <input aria-label="Orden en la caja" type="number" min={0} value={data.orden} onChange={(event) => set('orden', Number(event.currentTarget.value))} className="min-h-11 rounded border px-3" />
      </label>
    </div>
    <label className="grid gap-1 text-sm sm:max-w-xs">Litros de yogurt por unidad
      <input aria-label="Litros de yogurt por unidad" inputMode="decimal" placeholder="No descuenta" value={data.litrosYogurt ?? ''} onChange={(event) => set('litrosYogurt', event.currentTarget.value.trim() || null)} className="min-h-11 rounded border px-3" />
      <span className="text-xs text-slate-500">Se descuentan del inventario de la sucursal en cada venta del sabor elegido (por ejemplo 0.290 para el vaso chico). Vacío: no descuenta.</span>
    </label>
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={data.requiereSabor} onChange={(event) => set('requiereSabor', event.currentTarget.checked)} className="size-5" />
      Se elige sabor al venderlo
    </label>
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" aria-label="Es hielito" checked={data.esHielito} onChange={(event) => set('esHielito', event.currentTarget.checked)} className="size-5" />
      Es hielito: entra al 2x1 de hielitos y descuenta la pieza del hielito de su sabor
    </label>
    <fieldset className="space-y-1 rounded-lg border p-3">
      <legend className="px-1 text-sm font-semibold">Promoción de regalo (por cada 2 que suman, 1 regalo)</legend>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Suma para el regalo" checked={data.cuentaParaRegalo} onChange={(event) => { const valor = event.currentTarget.checked; setData((previo) => ({ ...previo, cuentaParaRegalo: valor, ...(valor ? { regaloPredeterminado: false, canjeableComoRegalo: false } : {}) })); }} className="size-5" />
        Suma para ganar el regalo (por ejemplo, litro en envase)
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Es el regalo" checked={data.regaloPredeterminado} disabled={data.cuentaParaRegalo} onChange={(event) => set('regaloPredeterminado', event.currentTarget.checked)} className="size-5" />
        Es el regalo que se agrega solo, sin costo (solo un producto)
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Se puede pedir a cambio" checked={data.canjeableComoRegalo} disabled={data.cuentaParaRegalo} onChange={(event) => set('canjeableComoRegalo', event.currentTarget.checked)} className="size-5" />
        Se puede pedir en lugar del regalo pagando $2
      </label>
    </fieldset>
    <fieldset className="space-y-1 rounded-lg border p-3">
      <legend className="px-1 text-sm font-semibold">Pedidos anticipados</legend>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Se puede pedir por anticipado" checked={data.pedidoAnticipado} onChange={(event) => set('pedidoAnticipado', event.currentTarget.checked)} className="size-5" />
        Se puede pedir por anticipado (producción lo prepara)
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Se vende en mostrador" checked={data.ventaMostrador} onChange={(event) => set('ventaMostrador', event.currentTarget.checked)} className="size-5" />
        Se vende en el mostrador (desmárcalo si es solo por pedido, como las natas)
      </label>
      <label className="grid gap-1 text-sm sm:max-w-xs">Kilos de natas por unidad
        <input aria-label="Kilos de natas por unidad" inputMode="decimal" placeholder="No lleva natas" value={data.kgNatas ?? ''} onChange={(event) => set('kgNatas', event.currentTarget.value.trim() || null)} className="min-h-11 rounded border px-3" />
        <span className="text-xs text-slate-500">Cuenta contra el cupo diario de natas de producción.</span>
      </label>
      <label className="grid gap-1 text-sm sm:max-w-md">Mismo precio que
        <select aria-label="Mismo precio que" value={data.precioIgualAId ?? ''} onChange={(event) => set('precioIgualAId', event.currentTarget.value ? Number(event.currentTarget.value) : null)} className="min-h-11 rounded border px-3">
          <option value="">Precio propio</option>
          {otros.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
        <span className="text-xs text-slate-500">Cobra lo mismo que ese producto en cada sucursal (por ejemplo, el litro sin azúcar como el litro en envase, que en San Fernando cuesta distinto).</span>
      </label>
    </fieldset>
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    <div className="flex gap-3">
      <button type="submit" disabled={!valido(data) || guardar.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar producto'}</button>
      <button type="button" onClick={onDone} className="min-h-11 rounded border px-4 font-semibold">Cancelar</button>
    </div>
  </form>;
}

function ProductoCard({ producto, sucursales }: { producto: ProductoPos; sucursales: Sucursal[] }) {
  const client = useQueryClient();
  const [editando, setEditando] = useState(false);
  const [editandoPrecios, setEditandoPrecios] = useState(false);
  const [editandoReceta, setEditandoReceta] = useState(false);
  const activar = useMutation({
    mutationFn: () => posApi.actualizarProducto(producto.id, { activo: !producto.activo }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['pos', 'productos'] }),
  });
  if (editando) {
    const { nombre, categoriaId, esHielito, requiereSabor, toppingsIncluidos, precioBase, orden, cuentaParaRegalo, regaloPredeterminado, canjeableComoRegalo, litrosYogurt, pedidoAnticipado, ventaMostrador, kgNatas } = producto;
    const precioIgualAId = producto.precioIgualA?.id ?? null;
    return <ProductoForm titulo={`Editar ${producto.nombre}`} productoId={producto.id} inicial={{ nombre, categoriaId, esHielito, requiereSabor, toppingsIncluidos, precioBase, orden, cuentaParaRegalo, regaloPredeterminado, canjeableComoRegalo, litrosYogurt, pedidoAnticipado, ventaMostrador, kgNatas, precioIgualAId }} onDone={() => setEditando(false)} />;
  }
  return <article className={`space-y-2 rounded-xl bg-white p-4 shadow-sm ${producto.activo ? '' : 'opacity-70'}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="font-bold">{producto.nombre} {!producto.activo && <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">Inactivo</span>}</h3>
        <p className="text-sm text-slate-600">
          {pesos(producto.precioBase)} base{producto.requiereSabor ? ' · con sabor' : ''}{producto.esHielito ? ' · hielito (2x1)' : ''}{producto.toppingsIncluidos ? ` · ${producto.toppingsIncluidos} toppings incluidos` : ''}{producto.litrosYogurt ? ` · descuenta ${producto.litrosYogurt} L` : ''}
        </p>
        {producto.precioIgualA && <p className="text-sm font-semibold text-fuchsia-900">Mismo precio que {producto.precioIgualA.nombre} en cada sucursal</p>}
        {(producto.pedidoAnticipado || !producto.ventaMostrador) && <p className="text-sm font-semibold text-sky-800">{[producto.pedidoAnticipado && 'Se pide por anticipado', !producto.ventaMostrador && 'solo por pedido', producto.kgNatas && `${producto.kgNatas} kg de natas`].filter(Boolean).join(' · ')}</p>}
        {(producto.cuentaParaRegalo || producto.regaloPredeterminado || producto.canjeableComoRegalo) && <p className="text-sm font-semibold text-emerald-800">
          {producto.cuentaParaRegalo ? 'Suma para el regalo' : producto.regaloPredeterminado ? 'Regalo de la promoción' : 'Se puede pedir a cambio del regalo (+$2)'}
        </p>}
        {producto.preciosSucursal.length > 0 && <p className="text-sm text-fuchsia-900">{producto.preciosSucursal.map((item) => `${item.sucursal}: ${pesos(item.precio)}`).join(' · ')}</p>}
        {producto.receta.length > 0 && <p className="text-sm text-slate-600">Insumos: {producto.receta.map((r) => `${r.piezas} ${r.insumo}`).join(' · ')}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setEditando(true)} className="min-h-11 rounded border px-3 font-semibold">Editar</button>
        <button type="button" onClick={() => setEditandoPrecios((valor) => !valor)} className="min-h-11 rounded border border-fuchsia-800 px-3 font-semibold text-fuchsia-900">Precios por sucursal</button>
        <button type="button" onClick={() => setEditandoReceta((valor) => !valor)} className="min-h-11 rounded border border-slate-400 px-3 font-semibold text-slate-800">Receta de insumos</button>
        <button type="button" disabled={activar.isPending} onClick={() => activar.mutate()} className="min-h-11 rounded border px-3 font-semibold disabled:opacity-50">{producto.activo ? 'Desactivar' : 'Activar'}</button>
      </div>
    </div>
    {activar.error && <p role="alert" className="text-sm text-red-800">{activar.error.message}</p>}
    {editandoPrecios && <PreciosSucursalForm producto={producto} sucursales={sucursales} onDone={() => setEditandoPrecios(false)} />}
    {editandoReceta && <RecetaForm producto={producto} onDone={() => setEditandoReceta(false)} />}
  </article>;
}

function PreciosSucursalForm({ producto, sucursales, onDone }: { producto: ProductoPos; sucursales: Sucursal[]; onDone: () => void }) {
  const client = useQueryClient();
  const [precios, setPrecios] = useState<Record<number, string>>(() => Object.fromEntries(producto.preciosSucursal.map((item) => [item.sucursalId, item.precio])));
  const capturados = Object.entries(precios).filter(([, precio]) => precio.trim() !== '');
  const todosValidos = capturados.every(([, precio]) => PRECIO_VALIDO.test(precio.trim()));
  const guardar = useMutation({
    mutationFn: () => posApi.reemplazarPrecios(producto.id, capturados.map(([sucursalId, precio]) => ({ sucursalId: Number(sucursalId), precio: precio.trim() }))),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['pos', 'productos'] }); onDone(); },
  });
  const visibles = sucursales.filter((item) => item.activo || precios[item.id]);
  return <form className="space-y-3 rounded-lg bg-slate-50 p-3" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <p className="text-sm text-slate-600">Deja vacío para cobrar el precio base ({pesos(producto.precioBase)}).</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {visibles.map((sucursal) => <label key={sucursal.id} className="grid gap-1 text-sm">{sucursal.nombre}
        <input aria-label={`Precio en ${sucursal.nombre}`} inputMode="decimal" placeholder={producto.precioBase} value={precios[sucursal.id] ?? ''}
          onChange={(event) => { const valor = event.currentTarget.value; setPrecios((previo) => ({ ...previo, [sucursal.id]: valor })); }} className="min-h-11 rounded border bg-white px-3" />
      </label>)}
    </div>
    {!todosValidos && <p className="text-sm text-red-800">Usa números con hasta dos decimales.</p>}
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    <div className="flex gap-3">
      <button type="submit" disabled={!todosValidos || guardar.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar precios'}</button>
      <button type="button" onClick={onDone} className="min-h-11 rounded border px-4 font-semibold">Cancelar</button>
    </div>
  </form>;
}

const PIEZAS = /^[1-9]\d{0,3}$/;

/** Receta de insumos: piezas por unidad vendida; vacío = no lleva ese insumo. Los inactivos ya en la receta se conservan. */
function RecetaForm({ producto, onDone }: { producto: ProductoPos; onDone: () => void }) {
  const client = useQueryClient();
  const insumos = useQuery({ queryKey: ['insumos'], queryFn: insumosApi.listar });
  const [piezas, setPiezas] = useState<Record<number, string>>(() => Object.fromEntries(producto.receta.map((r) => [r.insumoId, String(r.piezas)])));
  const capturados = Object.entries(piezas).filter(([, valor]) => valor.trim() !== '');
  const validos = capturados.every(([, valor]) => PIEZAS.test(valor.trim()));
  const guardar = useMutation({
    mutationFn: () => posApi.reemplazarReceta(producto.id, capturados.map(([insumoId, valor]) => ({ insumoId: Number(insumoId), piezas: Number(valor) }))),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['pos', 'productos'] }); onDone(); },
  });
  const enReceta = new Set(producto.receta.map((r) => r.insumoId));
  // Los hielitos no van en receta: cada uno se descuenta por el sabor vendido.
  const visibles = (insumos.data ?? []).filter((i) => i.clase !== 'HIELITO' && (i.activo || enReceta.has(i.id)));
  return <form aria-label={`Receta de ${producto.nombre}`} className="space-y-3 rounded-lg bg-slate-50 p-3" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <p className="text-sm text-slate-600">Piezas de cada insumo que descuenta una unidad vendida. Deja vacío lo que no lleva. Servilletas, cintas y bolsas de camiseta no van en la receta: se ven en el conteo del cierre. Para cereales y extras, pon 1 pieza del artículo; los hielitos se descuentan solos por sabor.</p>
    {insumos.isPending && <p role="status" className="text-sm text-slate-600">Cargando insumos…</p>}
    {insumos.error && <p role="alert" className="text-sm text-red-800">{insumos.error.message}</p>}
    {insumos.data && !visibles.length && <p className="text-sm text-slate-600">No hay insumos dados de alta. Agrégalos en Configuración → Insumos.</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      {visibles.map((insumo) => <label key={insumo.id} className="grid gap-1 text-sm">{insumo.nombre}{!insumo.activo && ' (inactivo)'}
        <input aria-label={`Piezas de ${insumo.nombre}`} inputMode="numeric" placeholder="No lleva" value={piezas[insumo.id] ?? ''}
          onChange={(event) => { const valor = event.currentTarget.value; setPiezas((previo) => ({ ...previo, [insumo.id]: valor })); }} className="min-h-11 rounded border bg-white px-3" />
      </label>)}
    </div>
    {!validos && <p className="text-sm text-red-800">Escribe piezas enteras de 1 a 9999.</p>}
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    <div className="flex gap-3">
      <button type="submit" disabled={!validos || guardar.isPending || !insumos.data} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar receta'}</button>
      <button type="button" onClick={onDone} className="min-h-11 rounded border px-4 font-semibold">Cancelar</button>
    </div>
  </form>;
}
