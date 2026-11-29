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
        {terminal.estado !== 'REVOCADA' && <ImpresoraForm terminal={terminal} />}
      </article>)}
    </div>

    <DatosTicket />
  </section>;
}

const HOST_VALIDO = /^[A-Za-z0-9.-]{1,253}$/;

/** Dirección de la impresora de tickets en la red de la sucursal (puerto 9100 por defecto). */
function ImpresoraForm({ terminal }: { terminal: TerminalPos }) {
  const client = useQueryClient();
  const [host, setHost] = useState(terminal.impresoraHost ?? '');
  const [puerto, setPuerto] = useState(String(terminal.impresoraPuerto ?? 9100));
  const guardar = useMutation({
    mutationFn: () => posApi.configurarImpresora(terminal.id, host.trim() || null, Number(puerto)),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['pos', 'terminales'] }),
  });
  const valido = (!host.trim() || HOST_VALIDO.test(host.trim())) && /^\d+$/.test(puerto) && Number(puerto) >= 1 && Number(puerto) <= 65535;
  const cambios = host.trim() !== (terminal.impresoraHost ?? '') || Number(puerto) !== (terminal.impresoraPuerto ?? 9100);
  return <form className="flex w-full flex-wrap items-end gap-3 border-t pt-3" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <label className="grid gap-1 text-sm">Impresora de tickets (IP en la red de la sucursal)
      <input aria-label={`IP de la impresora de ${terminal.nombre}`} placeholder="192.168.1.50" value={host} onChange={(event) => setHost(event.currentTarget.value)} className="min-h-11 rounded border px-3" />
    </label>
    <label className="grid w-24 gap-1 text-sm">Puerto
      <input aria-label={`Puerto de la impresora de ${terminal.nombre}`} inputMode="numeric" value={puerto} onChange={(event) => setPuerto(event.currentTarget.value.trim())} className="min-h-11 rounded border px-3" />
    </label>
    <button type="submit" disabled={!valido || !cambios || guardar.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar impresora'}</button>
    {!terminal.impresoraHost && <p className="text-sm text-amber-900">Sin impresora: la caja mostrará el ticket en pantalla.</p>}
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
  </form>;
}

/** Mensaje común y dirección/teléfono de cada sucursal que se imprimen en el ticket. */
function DatosTicket() {
  const ticket = useQuery({ queryKey: ['pos', 'ticket'], queryFn: posApi.ticket });
  if (ticket.isPending) return <p role="status" className="rounded bg-white p-4">Cargando datos del ticket…</p>;
  if (ticket.error) return <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{ticket.error.message}</p>;
  return <DatosTicketForm key={JSON.stringify(ticket.data)} inicial={ticket.data} />;
}

function DatosTicketForm({ inicial }: { inicial: Awaited<ReturnType<typeof posApi.ticket>> }) {
  const client = useQueryClient();
  const visibles = inicial.sucursales.filter((item) => item.activo);
  const [mensaje, setMensaje] = useState(inicial.mensaje);
  const [datos, setDatos] = useState(() => Object.fromEntries(visibles.map((item) => [item.id, { direccion: item.direccionTicket ?? '', telefono: item.telefonoTicket ?? '' }])));
  const guardar = useMutation({
    mutationFn: () => posApi.configurarTicket(mensaje.trim(), visibles.map((item) => ({ sucursalId: item.id, ...datos[item.id] }))),
    onSuccess: (data) => client.setQueryData(['pos', 'ticket'], data),
  });
  const cambiar = (id: number, campo: 'direccion' | 'telefono', valor: string) => setDatos((previo) => ({ ...previo, [id]: { ...previo[id], [campo]: valor } }));
  return <form className="space-y-4 rounded-xl bg-white p-5 shadow-sm" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <h2 className="text-xl font-bold">Datos del ticket</h2>
    <label className="grid gap-1 text-sm">Mensaje al final del ticket (todas las sucursales)
      <input aria-label="Mensaje del ticket" maxLength={200} value={mensaje} onChange={(event) => setMensaje(event.currentTarget.value)} className="min-h-11 rounded border px-3" />
    </label>
    <div className="space-y-3">
      {visibles.map((sucursal) => <fieldset key={sucursal.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[2fr_1fr]">
        <legend className="px-1 font-semibold">{sucursal.nombre}</legend>
        <label className="grid gap-1 text-sm">Dirección
          <input aria-label={`Dirección de ${sucursal.nombre}`} maxLength={160} value={datos[sucursal.id]?.direccion ?? ''} onChange={(event) => cambiar(sucursal.id, 'direccion', event.currentTarget.value)} className="min-h-11 rounded border px-3" />
        </label>
        <label className="grid gap-1 text-sm">Teléfono
          <input aria-label={`Teléfono de ${sucursal.nombre}`} maxLength={30} inputMode="tel" value={datos[sucursal.id]?.telefono ?? ''} onChange={(event) => cambiar(sucursal.id, 'telefono', event.currentTarget.value)} className="min-h-11 rounded border px-3" />
        </label>
      </fieldset>)}
    </div>
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    {guardar.isSuccess && <p role="status" className="text-sm text-emerald-800">Guardado. Las cajas lo toman al actualizar su catálogo.</p>}
    <button type="submit" disabled={!mensaje.trim() || guardar.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar datos del ticket'}</button>
  </form>;
}
