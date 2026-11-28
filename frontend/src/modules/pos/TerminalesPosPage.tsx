import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatoCodigo, posApi, type TerminalConCodigo, type TerminalPos } from '../../shared/api/pos';
import { sucursalesApi } from '../../shared/api/sucursales';

const fechaHora = (valor: string | null) => (valor ? new Date(valor).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const hora = (valor: string) => new Date(valor).toLocaleTimeString('es-MX', { timeStyle: 'short' });

const ETIQUETA_ESTADO: Record<TerminalPos['estado'], { texto: string; clase: string }> = {
  PENDIENTE: { texto: 'Esperando emparejar', clase: 'bg-amber-100 text-amber-950' },
  ACTIVA: { texto: 'Activa', clase: 'bg-emerald-100 text-emerald-900' },
  REVOCADA: { texto: 'Revocada', clase: 'bg-slate-200 text-slate-700' },
};

/** Alta, emparejamiento y revocación de la tablet de caja de cada sucursal. */
export function TerminalesPosPage() {
  const client = useQueryClient();
  const terminales = useQuery({ queryKey: ['pos', 'terminales'], queryFn: posApi.terminales });
  const sucursales = useQuery({ queryKey: ['sucursales'], queryFn: sucursalesApi.list });
  const [sucursalId, setSucursalId] = useState('');
  const [nombre, setNombre] = useState('');
  const [codigo, setCodigo] = useState<TerminalConCodigo | null>(null);
  const refrescar = () => void client.invalidateQueries({ queryKey: ['pos', 'terminales'] });

  const conTerminal = new Set((terminales.data ?? []).filter((item) => item.estado !== 'REVOCADA').map((item) => item.sucursal.id));
  const disponibles = (sucursales.data ?? []).filter((item) => item.activo && !conTerminal.has(item.id));

  const crear = useMutation({
    mutationFn: () => posApi.crearTerminal(Number(sucursalId), nombre.trim()),
    onSuccess: (creada) => { setCodigo(creada); setSucursalId(''); setNombre(''); refrescar(); },
  });
  const regenerar = useMutation({ mutationFn: posApi.regenerarCodigo, onSuccess: (terminal) => { setCodigo(terminal); refrescar(); } });
  const revocar = useMutation({ mutationFn: posApi.revocarTerminal, onSuccess: (terminal) => { if (codigo?.id === terminal.id) setCodigo(null); refrescar(); } });

  function confirmarRevocacion(terminal: TerminalPos) {
    if (window.confirm(`¿Revocar «${terminal.nombre}» de ${terminal.sucursal.nombre}? La tablet dejará de funcionar de inmediato y se cerrará la sesión de la cajera.`)) {
      revocar.mutate(terminal.id);
    }
  }

  const error = crear.error ?? regenerar.error ?? revocar.error;
  return <section className="mx-auto max-w-4xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Terminales de caja</h1>
      <p className="mt-1 text-slate-600">Cada sucursal tiene una sola tablet de caja. Para conectarla, registra la terminal aquí y captura el código en la app Unicornio POS de la tablet. El código sirve una sola vez y vence en 15 minutos.</p>
      <p className="mt-2 text-sm text-slate-600">Si la tablet se pierde o se reemplaza, genera un código nuevo para la tablet nueva (la anterior deja de funcionar al emparejar) o revoca la terminal.</p>
    </header>

    {codigo && <article role="status" className="rounded-xl border-2 border-fuchsia-800 bg-white p-5 text-center shadow-sm">
      <p className="font-semibold">Código para {codigo.nombre} · {codigo.sucursal.nombre}</p>
      <p className="my-3 font-mono text-4xl font-bold tracking-widest text-fuchsia-900" aria-label="Código de emparejamiento">{formatoCodigo(codigo.codigo)}</p>
      <p className="text-sm text-slate-600">Captúralo en la tablet antes de las {codigo.codigoVenceAt ? hora(codigo.codigoVenceAt) : ''}. No lo compartas por mensaje.</p>
      <button type="button" onClick={() => setCodigo(null)} className="mt-3 min-h-11 rounded border px-4 font-semibold">Listo, ocultar código</button>
    </article>}

    <form className="space-y-3 rounded-xl bg-white p-5 shadow-sm" onSubmit={(event) => { event.preventDefault(); crear.mutate(); }}>
      <h2 className="text-xl font-bold">Registrar terminal</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Sucursal
          <select aria-label="Sucursal de la terminal" value={sucursalId} onChange={(event) => setSucursalId(event.currentTarget.value)} className="min-h-11 rounded border px-3">
            <option value="">Selecciona…</option>
            {disponibles.map((item) => <option key={item.id} value={item.id}>{item.nombre}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Nombre
          <input aria-label="Nombre de la terminal" maxLength={60} placeholder="Caja Colibrí" value={nombre} onChange={(event) => setNombre(event.currentTarget.value)} className="min-h-11 rounded border px-3" />
        </label>
      </div>
      {sucursales.data && !disponibles.length && <p className="text-sm text-slate-600">Todas las sucursales activas ya tienen terminal.</p>}
      <button type="submit" disabled={!sucursalId || !nombre.trim() || crear.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{crear.isPending ? 'Registrando…' : 'Registrar y obtener código'}</button>
    </form>

    {error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{error.message}</p>}
    {terminales.isPending && <p role="status" className="rounded bg-white p-4">Cargando terminales…</p>}
    {terminales.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{terminales.error.message}</p>}
    {terminales.data && !terminales.data.length && <p className="rounded bg-white p-4 text-slate-600">Todavía no hay terminales registradas.</p>}

    <div className="space-y-3">
      {terminales.data?.map((terminal) => <article key={terminal.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm">
        <div>
          <h3 className="font-bold">{terminal.nombre} <span className="font-normal text-slate-600">· {terminal.sucursal.nombre}</span></h3>
          <p className="text-sm text-slate-600">Emparejada: {fechaHora(terminal.emparejadaAt)} · Último uso: {fechaHora(terminal.ultimoUsoAt)}</p>
          {terminal.estado !== 'REVOCADA' && terminal.codigoVenceAt && <p className="text-sm text-amber-900">Hay un código pendiente hasta las {hora(terminal.codigoVenceAt)}.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${ETIQUETA_ESTADO[terminal.estado].clase}`}>{ETIQUETA_ESTADO[terminal.estado].texto}</span>
          {terminal.estado !== 'REVOCADA' && <>
            <button type="button" disabled={regenerar.isPending} onClick={() => regenerar.mutate(terminal.id)} className="min-h-11 rounded border border-fuchsia-800 px-3 font-semibold text-fuchsia-900 disabled:opacity-50">{terminal.estado === 'ACTIVA' ? 'Código para reemplazar tablet' : 'Generar código nuevo'}</button>
            <button type="button" disabled={revocar.isPending} onClick={() => confirmarRevocacion(terminal)} className="min-h-11 rounded border border-red-700 px-3 font-semibold text-red-800 disabled:opacity-50">Revocar</button>
          </>}
        </div>
      </article>)}
    </div>
  </section>;
}
