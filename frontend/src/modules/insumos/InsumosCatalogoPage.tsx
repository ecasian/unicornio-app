import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { catalogoApi } from '../../shared/api/catalogo';
import { NOMBRE_CLASE, insumosApi, type ClaseInsumo, type Insumo } from '../../shared/api/insumos';

const ENTERO = /^\d{1,7}$/;
const entero = (valor: string) => (valor.trim() === '' ? null : Number(valor));
const valido = (valor: string, minimo = 0) => valor.trim() === '' || (ENTERO.test(valor.trim()) && Number(valor) >= minimo);

function FilaInsumo({ insumo }: { insumo: Insumo }) {
  const client = useQueryClient();
  const [editando, setEditando] = useState(false);
  const [nombre, setNombre] = useState(insumo.nombre);
  const [paquete, setPaquete] = useState(insumo.piezasPorPaquete?.toString() ?? '');
  const [minimo, setMinimo] = useState(insumo.minimoProduccion?.toString() ?? '');
  const guardar = useMutation({
    mutationFn: (datos: Parameters<typeof insumosApi.actualizar>[1]) => insumosApi.actualizar(insumo.id, datos),
    onSuccess: () => { setEditando(false); void client.invalidateQueries({ queryKey: ['insumos'] }); },
  });
  const esInsumo = insumo.clase === 'INSUMO';
  const ok = nombre.trim() !== '' && valido(paquete, 1) && (!esInsumo || valido(minimo));
  if (!editando) {
    return <li className={`grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_11rem_auto] sm:items-center ${insumo.activo ? '' : 'bg-slate-50 text-slate-500'}`}>
      <span className="font-medium text-slate-900">{insumo.nombre}{!esInsumo && <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-700">{NOMBRE_CLASE[insumo.clase]}{insumo.sabor ? ` · ${insumo.sabor}` : ''}</span>}{!insumo.activo && <span className="ml-2 text-xs text-slate-500">(inactivo)</span>}</span>
      <span className="text-sm">{insumo.piezasPorPaquete ? `Paquete de ${insumo.piezasPorPaquete}` : 'Sin paquete'}</span>
      <span className="text-sm">{!esInsumo ? 'Solo en sucursales' : insumo.minimoProduccion !== null ? `Mínimo ${insumo.minimoProduccion} pzas` : 'Sin mínimo'}</span>
      <span className="flex gap-2">
        <button type="button" onClick={() => setEditando(true)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold">Editar</button>
        <button type="button" disabled={guardar.isPending} onClick={() => guardar.mutate({ activo: !insumo.activo })} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold">{insumo.activo ? 'Desactivar' : 'Activar'}</button>
      </span>
      {guardar.error && <span role="alert" className="text-sm text-red-800 sm:col-span-4">{guardar.error.message}</span>}
    </li>;
  }
  return <li className="grid gap-2 bg-fuchsia-50/40 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_11rem_auto] sm:items-end">
    <label className="grid min-w-0 gap-1 text-sm">Nombre<input aria-label={`Nombre de ${insumo.nombre}`} value={nombre} onChange={(e) => setNombre(e.currentTarget.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3" /></label>
    <label className="grid min-w-0 gap-1 text-sm">Piezas por paquete<input aria-label={`Piezas por paquete de ${insumo.nombre}`} inputMode="numeric" value={paquete} aria-invalid={!valido(paquete, 1)} onChange={(e) => setPaquete(e.currentTarget.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 aria-[invalid=true]:border-red-700" /></label>
    {!esInsumo ? <span className="text-sm text-slate-600">Sin inventario en producción</span> : <label className="grid min-w-0 gap-1 text-sm">Mínimo en producción<input aria-label={`Mínimo de ${insumo.nombre}`} inputMode="numeric" value={minimo} aria-invalid={!valido(minimo)} onChange={(e) => setMinimo(e.currentTarget.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 aria-[invalid=true]:border-red-700" /></label>}
    <span className="flex gap-2">
      <button type="button" disabled={!ok || guardar.isPending} onClick={() => guardar.mutate({ nombre: nombre.trim(), piezasPorPaquete: entero(paquete), ...(esInsumo ? { minimoProduccion: entero(minimo) } : {}) })} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 text-sm font-semibold text-white disabled:opacity-50">Guardar</button>
      <button type="button" onClick={() => setEditando(false)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 text-sm font-semibold">Cancelar</button>
    </span>
    {guardar.error && <span role="alert" className="text-sm text-red-800 sm:col-span-4">{guardar.error.message}</span>}
  </li>;
}

/**
 * Catálogo de insumos y artículos: se cuentan en piezas; el paquete es solo la presentación de entrega. No se borran,
 * se desactivan. Hielitos (uno por sabor), cereales y extras no llevan inventario en producción; la clase y el sabor
 * no cambian después de crearse.
 */
export function InsumosCatalogoPage() {
  const client = useQueryClient();
  const lista = useQuery({ queryKey: ['insumos'], queryFn: insumosApi.listar });
  const sabores = useQuery({ queryKey: ['sabores'], queryFn: catalogoApi.listSabores });
  const [clase, setClase] = useState<ClaseInsumo>('INSUMO');
  const [saborId, setSaborId] = useState<number | ''>('');
  const [nombre, setNombre] = useState('');
  const [paquete, setPaquete] = useState('');
  const [minimo, setMinimo] = useState('');
  const conHielito = new Set(lista.data?.map((i) => i.saborId).filter((id) => id !== null));
  const saboresLibres = sabores.data?.filter((s) => s.activo && !conHielito.has(s.id)) ?? [];
  const crear = useMutation({
    mutationFn: () => insumosApi.crear({
      nombre: nombre.trim(), clase, piezasPorPaquete: entero(paquete),
      ...(clase === 'HIELITO' ? { saborId: Number(saborId) } : {}), ...(clase === 'INSUMO' ? { minimoProduccion: entero(minimo) } : {}),
    }),
    onSuccess: () => { setNombre(''); setPaquete(''); setMinimo(''); setSaborId(''); void client.invalidateQueries({ queryKey: ['insumos'] }); },
  });
  const elegirSabor = (valor: string) => {
    const id = valor ? Number(valor) : '';
    setSaborId(id);
    const sabor = sabores.data?.find((s) => s.id === id);
    if (sabor && (nombre.trim() === '' || nombre.startsWith('Hielito '))) setNombre(`Hielito ${sabor.nombre.toLocaleLowerCase('es-MX')}`);
  };
  const ok = nombre.trim() !== '' && valido(paquete, 1) && (clase !== 'INSUMO' || valido(minimo)) && (clase !== 'HIELITO' || saborId !== '');
  const enviar = (e: FormEvent) => { e.preventDefault(); if (ok) crear.mutate(); };
  return <section className="mx-auto max-w-5xl space-y-5">
    <header>
      <h1 className="text-2xl font-semibold">Insumos y artículos</h1>
      <p className="mt-1 text-slate-600">Insumos: envases, vasos, tapas, cucharas y todo lo que producción almacena y reparte; el mínimo avisa en el inicio cuando producción tiene menos. Hielitos (uno por sabor), cereales y extras solo se controlan en las sucursales: se envían en traspasos sin descontar de producción. Todo se cuenta en piezas; el paquete solo ayuda a capturar.</p>
    </header>
    <form aria-label="Nuevo insumo" onSubmit={enviar} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[9rem_minmax(0,1fr)_10rem_11rem_auto] sm:items-end">
      <label className="grid min-w-0 gap-1 text-sm font-medium">Tipo<select aria-label="Tipo" value={clase} onChange={(e) => { setClase(e.currentTarget.value as ClaseInsumo); setSaborId(''); }} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3">
        {(Object.keys(NOMBRE_CLASE) as ClaseInsumo[]).map((c) => <option key={c} value={c}>{NOMBRE_CLASE[c]}</option>)}
      </select></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Nombre<input aria-label="Nombre del insumo" value={nombre} onChange={(e) => setNombre(e.currentTarget.value)} placeholder={clase === 'INSUMO' ? 'Envase de litro' : clase === 'CEREAL' ? 'Granola chica' : clase === 'EXTRA' ? 'Botella de agua' : 'Hielito fresa'} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3" /></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Piezas por paquete<input aria-label="Piezas por paquete" inputMode="numeric" value={paquete} aria-invalid={!valido(paquete, 1)} onChange={(e) => setPaquete(e.currentTarget.value)} placeholder="30" className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 aria-[invalid=true]:border-red-700" /></label>
      {clase === 'INSUMO' ? <label className="grid min-w-0 gap-1 text-sm font-medium">Mínimo en producción<input aria-label="Mínimo en producción" inputMode="numeric" value={minimo} aria-invalid={!valido(minimo)} onChange={(e) => setMinimo(e.currentTarget.value)} placeholder="Piezas" className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 aria-[invalid=true]:border-red-700" /></label> : clase === 'HIELITO' ? <label className="grid min-w-0 gap-1 text-sm font-medium">Sabor<select aria-label="Sabor del hielito" value={saborId} onChange={(e) => elegirSabor(e.currentTarget.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3">
        <option value="">Seleccionar sabor</option>
        {saboresLibres.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
      </select></label> : <span className="text-sm text-slate-600 sm:pb-3">Sin inventario en producción</span>}
      <button type="submit" disabled={!ok || crear.isPending} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-50">Agregar</button>
      {crear.error && <p role="alert" className="text-sm text-red-800 sm:col-span-5">{crear.error.message}</p>}
    </form>
    {lista.isPending && <p role="status" className="text-slate-600">Cargando insumos…</p>}
    {lista.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">{lista.error.message}</p>}
    {sabores.error && <p role="alert" className="text-sm text-red-800">{sabores.error.message}</p>}
    {lista.data && <ul aria-label="Catálogo de insumos" className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {!lista.data.length && <li className="px-4 py-3 text-slate-600">Todavía no hay insumos. Agrega el primero arriba.</li>}
      {lista.data.map((insumo) => <FilaInsumo key={`${insumo.id}:${insumo.updatedAt}`} insumo={insumo} />)}
    </ul>}
  </section>;
}
