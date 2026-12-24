import { useState, type RefObject } from 'react';
import type { EstadoVisita, VisitaHoy } from '../../shared/api/visitas';

const ESTADOS: Record<EstadoVisita, { hecho: string; falta: string | null }> = {
  LLEGADA: { hecho: 'Llegada registrada', falta: 'Falta el levantamiento' },
  LEVANTADA: { hecho: 'Levantamiento guardado', falta: 'Falta la entrega' },
  ENTREGADA: { hecho: 'Entrega registrada', falta: null },
};

type Props = {
  tienda: string;
  timezone: string;
  visitas: VisitaHoy[];
  actual: VisitaHoy;
  /** La visita se registró en esta pantalla; si no, se recuperó del servidor. */
  recienRegistrada: boolean;
  /** Hay una captura abierta o un guardado en curso: no se cambia de visita. */
  ocupada: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onRetomar: (visitaId: number) => void;
  onRegistrarOtra: (numeroDelDia: number) => void;
};

/** Qué visita está abierta, en qué va y cuáles otras hubo hoy. Retomar no registra nada; otra visita se confirma. */
export function VisitasDeHoy({ tienda, timezone, visitas, actual, recienRegistrada, ocupada, headingRef, onRetomar, onRegistrarOtra }: Props) {
  const [confirmando, setConfirmando] = useState(false);
  const hora = (visita: VisitaHoy) => new Date(visita.llegadaAt).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone });
  const { hecho, falta } = ESTADOS[actual.estado];
  const otras = visitas.filter((visita) => visita.id !== actual.id);
  const ultima = visitas[visitas.length - 1] ?? actual;
  const siguiente = visitas.length + 1;
  const titulo = recienRegistrada ? `Visita ${actual.numeroDelDia} de hoy`
    : falta ? `Retomaste la visita ${actual.numeroDelDia} de hoy` : `Ya visitaste esta tienda hoy (visita ${actual.numeroDelDia})`;

  return (
    <section aria-labelledby="visita-actual" className={`rounded-2xl border p-5 ${falta ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-green-200 bg-green-50 text-green-950'}`}>
      <h3 id="visita-actual" ref={headingRef} tabIndex={-1} className="text-lg font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">{titulo}</h3>
      <p className="mt-1">Llegada: <strong>{hora(actual)}</strong></p>
      <p className="mt-1">{hecho}{falta && <> · <strong>{falta}</strong></>}</p>

      {otras.length > 0 && (
        <ul aria-label="Otras visitas de hoy" className="mt-4 space-y-2 border-t border-current/20 pt-3">
          {otras.map((visita) => (
            <li key={visita.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span className="text-sm">Visita {visita.numeroDelDia} · {hora(visita)} · {ESTADOS[visita.estado].falta ?? ESTADOS[visita.estado].hecho}</span>
              <button type="button" disabled={ocupada} onClick={() => { setConfirmando(false); onRetomar(visita.id); }}
                className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4 disabled:opacity-50">Retomar visita {visita.numeroDelDia}</button>
            </li>
          ))}
        </ul>
      )}

      {ultima.estado !== 'LLEGADA' && !ocupada && (confirmando ? (
        <div role="group" aria-labelledby="confirmar-otra-visita" className="mt-4 rounded-xl border border-slate-300 bg-white p-4 text-slate-900">
          <p id="confirmar-otra-visita" className="font-bold">¿Volviste a {tienda}?</p>
          <p className="mt-2 text-sm">Se registrará la visita {siguiente} con una llegada nueva y tendrás que contar otra vez. Su pedido se suma al de la visita anterior.</p>
          <p className="mt-2 text-sm">Si solo quieres cambiar cantidades, cancela y corrige la visita que ya tienes.</p>
          {ultima.estado === 'LEVANTADA' && <p className="mt-2 text-sm font-semibold text-amber-900">La visita {ultima.numeroDelDia} no tiene entrega registrada. Si dejaste producto, regístrala antes.</p>}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => setConfirmando(false)} className="min-h-12 rounded-full border border-slate-400 bg-white px-6 font-bold">Cancelar</button>
            <button type="button" onClick={() => { setConfirmando(false); onRegistrarOtra(siguiente); }} className="min-h-12 rounded-full bg-fuchsia-700 px-6 font-bold text-white">Sí, registrar la visita {siguiente}</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirmando(true)} className="mt-3 min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4">Registrar otra visita</button>
      ))}
    </section>
  );
}
