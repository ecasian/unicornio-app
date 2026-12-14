import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { cancelacionesRemotasApi, ESTADO_SOLICITUD, type SolicitudCancelacion } from '../../shared/api/cancelaciones-remotas';

const pesos = (valor: string) => `$${Number(valor).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hora = (valor: string | null) => (valor ? new Date(valor).toLocaleTimeString('es-MX', { timeStyle: 'short' }) : '—');
const METODO: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA_CREDITO: 'Crédito', TARJETA_DEBITO: 'Débito', TRANSFERENCIA: 'Transferencia' };

const ESTILO_ESTADO: Record<SolicitudCancelacion['estado'], string> = {
  PENDIENTE: 'bg-amber-100 text-amber-950', APROBADA: 'bg-emerald-100 text-emerald-900', RECHAZADA: 'bg-red-100 text-red-900', VENCIDA: 'bg-slate-100 text-slate-700',
};

function Venta({ solicitud }: { solicitud: SolicitudCancelacion }) {
  const { venta } = solicitud;
  return <div className="space-y-1 text-sm">
    <ul className="space-y-0.5">
      {venta.renglones.map((r, i) => <li key={i} className="flex justify-between gap-3">
        <span>{r.cantidad} × {r.producto}{r.sabor ? ` · ${r.sabor}${r.sabor2 ? ` / ${r.sabor2}` : ''}` : ''}{r.esRegalo ? ' (regalo)' : ''}</span>
        <span className="tabular-nums">{pesos(r.importe)}</span>
      </li>)}
    </ul>
    {Number(venta.descuento) > 0 && <p className="flex justify-between"><span>Promoción 2x1 hielitos</span><span className="tabular-nums">−{pesos(venta.descuento)}</span></p>}
    <p className="flex justify-between font-semibold"><span>Total</span><span className="tabular-nums">{pesos(venta.total)}</span></p>
    <p className="text-slate-600">Pagó con {venta.pagos.map((p) => `${METODO[p.metodo] ?? p.metodo} ${pesos(p.monto)}`).join(' + ')}</p>
  </div>;
}

function Pendiente({ solicitud }: { solicitud: SolicitudCancelacion }) {
  const client = useQueryClient();
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const refrescar = () => {
    void client.invalidateQueries({ queryKey: ['cancelaciones-remotas'] });
    void client.invalidateQueries({ queryKey: ['inicio'] });
  };
  const aprobar = useMutation({ mutationFn: () => cancelacionesRemotasApi.aprobar(solicitud.id), onSettled: refrescar });
  const rechazar = useMutation({ mutationFn: () => cancelacionesRemotasApi.rechazar(solicitud.id, motivo.trim()), onSettled: refrescar });
  const error = aprobar.error ?? rechazar.error;
  const ocupado = aprobar.isPending || rechazar.isPending;
  return <article className="space-y-3 rounded-xl border-2 border-amber-300 bg-white p-5 shadow-sm" aria-label={`Cancelación del ticket ${solicitud.venta.folio}`}>
    <div>
      <h2 className="text-lg font-bold">{solicitud.sucursal.nombre} · ticket {solicitud.venta.folio}</h2>
      <p className="text-sm text-slate-600">La pidió {solicitud.solicitadaPor.nombre} a las {hora(solicitud.createdAt)} · venta de las {hora(solicitud.venta.vendidaAt)}</p>
    </div>
    <p className="rounded bg-slate-50 px-3 py-2"><span className="font-semibold">Motivo:</span> {solicitud.motivo}</p>
    <Venta solicitud={solicitud} />
    {Number(solicitud.efectivoDevuelto) > 0 && <p className="text-sm font-semibold text-amber-950">Si apruebas, la cajera devuelve {pesos(solicitud.efectivoDevuelto)} en efectivo.</p>}
    {error && <p role="alert" className="rounded bg-red-100 p-3 text-red-900">{error.message}</p>}
    {rechazando
      ? <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); rechazar.mutate(); }}>
        <label className="grid gap-1 text-sm">Por qué se rechaza
          <input value={motivo} onChange={(event) => setMotivo(event.currentTarget.value)} maxLength={200} className="min-h-11 rounded border px-3" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={ocupado || motivo.trim().length < 3} className="min-h-11 rounded bg-red-700 px-4 font-semibold text-white disabled:opacity-50">Rechazar cancelación</button>
          <button type="button" onClick={() => setRechazando(false)} className="min-h-11 rounded border px-4">Volver</button>
        </div>
      </form>
      : <div className="flex flex-wrap gap-2">
        <button type="button" disabled={ocupado} onClick={() => aprobar.mutate()} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{aprobar.isPending ? 'Aprobando…' : 'Aprobar cancelación'}</button>
        <button type="button" disabled={ocupado} onClick={() => setRechazando(true)} className="min-h-11 rounded border border-red-300 px-4 font-semibold text-red-800">Rechazar</button>
      </div>}
  </article>;
}

/**
 * Cancelaciones que las cajeras piden desde la tablet para que un administrador las apruebe a distancia. Se actualiza
 * sola cada 10 segundos: la cajera espera con el cliente enfrente. Aprobar cancela la venta igual que la contraseña en
 * la tablet; si el turno se cierra sin respuesta, la solicitud vence.
 */
export function CancelacionesRemotasPage() {
  const lista = useQuery({ queryKey: ['cancelaciones-remotas'], queryFn: cancelacionesRemotasApi.list, refetchInterval: 10_000 });
  return <section className="mx-auto max-w-3xl space-y-5 px-4 py-6">
    <header className="space-y-2 rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Cancelaciones por aprobar</h1>
      <p className="text-slate-600">Las cajeras las piden desde la tablet cuando no hay un administrador en la sucursal. Al aprobar, la venta se cancela y la tablet imprime el comprobante; si el turno se cierra sin respuesta, la solicitud vence y la venta queda como estaba.</p>
    </header>
    {lista.isPending && <p role="status" className="rounded bg-white p-4">Cargando…</p>}
    {lista.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{lista.error.message}</p>}
    {lista.data && !lista.data.pendientes.length && <p className="rounded bg-white p-4 text-slate-600">No hay cancelaciones esperando respuesta.</p>}
    {lista.data?.pendientes.map((s) => <Pendiente key={s.id} solicitud={s} />)}
    {lista.data && lista.data.respondidas.length > 0 && <section className="space-y-3">
      <h2 className="text-lg font-bold">Respondidas hoy</h2>
      {lista.data.respondidas.map((s) => <article key={s.id} className="space-y-1 rounded-xl bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{s.sucursal.nombre} · ticket {s.venta.folio} · {pesos(s.venta.total)}</p>
          <span className={`rounded px-2 py-0.5 text-sm font-semibold ${ESTILO_ESTADO[s.estado]}`}>{ESTADO_SOLICITUD[s.estado]}</span>
        </div>
        <p className="text-sm text-slate-600">Pidió {s.solicitadaPor.nombre}: {s.motivo}</p>
        <p className="text-sm text-slate-600">{s.respondidaPor ? `${s.estado === 'APROBADA' ? 'Aprobó' : 'Rechazó'} ${s.respondidaPor.nombre} a las ${hora(s.respondidaAt)}` : `A las ${hora(s.respondidaAt)}: el turno cerró o se canceló en la tablet`}{s.motivoRechazo ? ` · ${s.motivoRechazo}` : ''}</p>
      </article>)}
    </section>}
  </section>;
}
