import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { descuentosApi, ESTADO_DESCUENTO, type SolicitudDescuento } from '../../shared/api/descuentos';

const pesos = (valor: string) => `$${Number(valor).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hora = (valor: string | null) => (valor ? new Date(valor).toLocaleTimeString('es-MX', { timeStyle: 'short' }) : '—');
const pedido = (s: SolicitudDescuento) => (s.tipo === 'PORCENTAJE' ? `${s.valor} %` : pesos(s.valor));

const ESTILO_ESTADO: Record<SolicitudDescuento['estado'], string> = {
  PENDIENTE: 'bg-amber-100 text-amber-950', APROBADA: 'bg-emerald-100 text-emerald-900', RECHAZADA: 'bg-red-100 text-red-900',
  RETIRADA: 'bg-slate-100 text-slate-700', VENCIDA: 'bg-slate-100 text-slate-700',
};

function Ticket({ solicitud }: { solicitud: SolicitudDescuento }) {
  return <div className="space-y-1 text-sm">
    <ul className="space-y-0.5">
      {solicitud.renglones.map((r, i) => <li key={i} className="flex justify-between gap-3">
        <span>{r.cantidad} × {r.producto}{r.sabor ? ` · ${r.sabor}${r.sabor2 ? ` / ${r.sabor2}` : ''}` : ''}{r.esRegalo ? ' (regalo)' : ''}</span>
        <span className="tabular-nums">{pesos((Number(r.precioUnitario) * r.cantidad).toFixed(2))}</span>
      </li>)}
    </ul>
    <p className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{pesos(solicitud.subtotal)}</span></p>
    <p className="flex justify-between text-amber-950"><span>Descuento ({pedido(solicitud)})</span><span className="tabular-nums">−{pesos(solicitud.descuento)}</span></p>
    <p className="flex justify-between font-semibold"><span>Total a cobrar</span><span className="tabular-nums">{pesos(solicitud.total)}</span></p>
  </div>;
}

function Pendiente({ solicitud }: { solicitud: SolicitudDescuento }) {
  const client = useQueryClient();
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const refrescar = () => {
    void client.invalidateQueries({ queryKey: ['descuentos-pos'] });
    void client.invalidateQueries({ queryKey: ['inicio'] });
  };
  const aprobar = useMutation({ mutationFn: () => descuentosApi.aprobar(solicitud.id), onSettled: refrescar });
  const rechazar = useMutation({ mutationFn: () => descuentosApi.rechazar(solicitud.id, motivo.trim()), onSettled: refrescar });
  const error = aprobar.error ?? rechazar.error;
  const ocupado = aprobar.isPending || rechazar.isPending;
  return <article className="space-y-3 rounded-xl border-2 border-amber-300 bg-white p-5 shadow-sm" aria-label={`Descuento pedido en ${solicitud.sucursal.nombre}`}>
    <div>
      <h2 className="text-lg font-bold">{solicitud.sucursal.nombre} · {pedido(solicitud)} de descuento</h2>
      <p className="text-sm text-slate-600">Lo pidió {solicitud.solicitadaPor.nombre} a las {hora(solicitud.createdAt)}</p>
    </div>
    <p className="rounded bg-slate-50 px-3 py-2"><span className="font-semibold">Motivo:</span> {solicitud.motivo}</p>
    <Ticket solicitud={solicitud} />
    {error && <p role="alert" className="rounded bg-red-100 p-3 text-red-900">{error.message}</p>}
    {rechazando
      ? <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); rechazar.mutate(); }}>
        <label className="grid gap-1 text-sm">Por qué se rechaza
          <input value={motivo} onChange={(event) => setMotivo(event.currentTarget.value)} maxLength={200} className="min-h-11 rounded border px-3" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={ocupado || motivo.trim().length < 3} className="min-h-11 rounded bg-red-700 px-4 font-semibold text-white disabled:opacity-50">Rechazar descuento</button>
          <button type="button" onClick={() => setRechazando(false)} className="min-h-11 rounded border px-4">Volver</button>
        </div>
      </form>
      : <div className="flex flex-wrap gap-2">
        <button type="button" disabled={ocupado} onClick={() => aprobar.mutate()} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{aprobar.isPending ? 'Aprobando…' : 'Aprobar descuento'}</button>
        <button type="button" disabled={ocupado} onClick={() => setRechazando(true)} className="min-h-11 rounded border border-red-300 px-4 font-semibold text-red-800">Rechazar</button>
      </div>}
  </article>;
}

/**
 * Descuentos que las cajeras piden desde la tablet para el ticket que están cobrando. Se actualiza sola cada 10 segundos:
 * la cajera espera con el cliente enfrente. El descuento aprobado reemplaza las promociones y sirve para una sola venta
 * de ese ticket; si el turno se cierra sin respuesta, vence.
 */
export function DescuentosPosPage() {
  const lista = useQuery({ queryKey: ['descuentos-pos'], queryFn: descuentosApi.list, refetchInterval: 10_000 });
  return <section className="mx-auto max-w-3xl space-y-5 px-4 py-6">
    <header className="space-y-2 rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Descuentos por aprobar</h1>
      <p className="text-slate-600">Las cajeras los piden desde la tablet para el ticket que están cobrando. El descuento aprobado reemplaza las promociones del ticket y sirve para una sola venta con esos mismos productos; si la cajera cambia el ticket, tiene que pedirlo de nuevo.</p>
    </header>
    {lista.isPending && <p role="status" className="rounded bg-white p-4">Cargando…</p>}
    {lista.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{lista.error.message}</p>}
    {lista.data && !lista.data.pendientes.length && <p className="rounded bg-white p-4 text-slate-600">No hay descuentos esperando respuesta.</p>}
    {lista.data?.pendientes.map((s) => <Pendiente key={s.id} solicitud={s} />)}
    {lista.data && lista.data.respondidas.length > 0 && <section className="space-y-3">
      <h2 className="text-lg font-bold">Respondidos hoy</h2>
      {lista.data.respondidas.map((s) => <article key={s.id} className="space-y-1 rounded-xl bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{s.sucursal.nombre} · {pedido(s)} · −{pesos(s.descuento)} de {pesos(s.subtotal)}</p>
          <span className={`rounded px-2 py-0.5 text-sm font-semibold ${ESTILO_ESTADO[s.estado]}`}>{ESTADO_DESCUENTO[s.estado]}</span>
        </div>
        <p className="text-sm text-slate-600">Pidió {s.solicitadaPor.nombre}: {s.motivo}</p>
        <p className="text-sm text-slate-600">{s.estado === 'APROBADA' ? 'Aprobó' : 'Rechazó'} {s.respondidaPor?.nombre ?? '—'} a las {hora(s.respondidaAt)}{s.motivoRechazo ? ` · ${s.motivoRechazo}` : ''}{s.folio ? ` · se usó en el ticket ${s.folio}` : s.estado === 'APROBADA' ? ' · aún no se cobra' : ''}</p>
      </article>)}
    </section>}
  </section>;
}
