import { useRef, useState, type RefObject } from 'react';
import type { EstadoVisita, VisitaHoy } from '../../shared/api/visitas';
import { useRecuperarFoco } from '../../shared/foco';
import { diaYMes, fechaYHora, soloHora } from './fechas';

const ESTADOS: Record<EstadoVisita, { hecho: string; falta: string | null }> = {
  LLEGADA: { hecho: 'Llegada registrada', falta: 'Falta el levantamiento' },
  LEVANTADA: { hecho: 'Levantamiento guardado', falta: 'Falta la entrega' },
  ENTREGADA: { hecho: 'Entrega registrada', falta: null },
};

type Props = {
  tienda: string;
  timezone: string;
  /** Día operativo de hoy según el servidor. */
  hoy: string;
  /** Hasta cuándo se terminan las visitas de ayer. */
  limite: string;
  /** Visitas de hoy, en orden. */
  visitas: VisitaHoy[];
  /** Las de ayer que todavía se pueden terminar. */
  deAyer: VisitaHoy[];
  actual: VisitaHoy;
  /** La visita se registró en esta pantalla; si no, se recuperó del servidor. */
  recienRegistrada: boolean;
  /** Hay un guardado en curso: no se cambia de visita. */
  guardando: boolean;
  /** Hay una captura abierta: primero se termina o se cancela antes de registrar otra visita. */
  capturando: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onRetomar: (visitaId: number) => void;
  onRegistrarOtra: (numeroDelDia: number) => void;
};

/** Qué visita está abierta, de qué día es, en qué va y cuáles otras hay. Retomar no registra nada; otra visita se confirma. */
export function VisitasDeHoy({ tienda, timezone, hoy, limite, visitas, deAyer, actual, recienRegistrada, guardando, capturando, headingRef, onRetomar, onRegistrarOtra }: Props) {
  const [confirmando, setConfirmando] = useState(false);
  const pregunta = useRef<HTMLParagraphElement>(null);
  const otraVisita = useRef<HTMLButtonElement>(null);
  useRecuperarFoco(() => pregunta.current ?? otraVisita.current, String(confirmando));
  const hora = (visita: VisitaHoy) => fechaYHora(visita.llegadaAt, timezone);
  /** «2 de hoy» o «1 del 24 de diciembre». */
  const cual = (visita: VisitaHoy) => `${visita.numeroDelDia} ${visita.fecha === hoy ? 'de hoy' : `del ${diaYMes(visita.fecha)}`}`;
  const { hecho, falta } = ESTADOS[actual.estado];
  const deOtroDia = actual.fecha !== hoy;
  const otras = [...deAyer, ...visitas].filter((visita) => visita.id !== actual.id);
  const ultima = visitas[visitas.length - 1] ?? null;
  const siguiente = visitas.length + 1;
  const pendienteAyer = deAyer.find((visita) => visita.estado !== 'ENTREGADA');
  const titulo = recienRegistrada ? `Visita ${cual(actual)}`
    : falta ? `Retomaste la visita ${cual(actual)}` : `Ya visitaste esta tienda (visita ${cual(actual)})`;

  return (
    <section aria-labelledby="visita-actual" className={`rounded-2xl border p-5 ${falta ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-green-200 bg-green-50 text-green-950'}`}>
      <h3 id="visita-actual" ref={headingRef} tabIndex={-1} className="text-lg font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">{titulo}</h3>
      <p className="mt-1">Llegada: <strong>{hora(actual)}</strong></p>
      <p className="mt-1">{hecho}{falta && <> · <strong>{falta}</strong></>}</p>
      {deOtroDia && falta && <p className="mt-2">Ya empezó otro día. Puedes terminar esta visita antes de las <strong>{soloHora(limite, timezone)}</strong> y seguirá contando para el {diaYMes(actual.fecha)}.</p>}

      {otras.length > 0 && (
        <ul aria-label="Otras visitas a esta tienda" className="mt-4 space-y-2 border-t border-current/20 pt-3">
          {otras.map((visita) => (
            <li key={visita.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span className="text-sm">Visita {visita.numeroDelDia} · {hora(visita)} · {ESTADOS[visita.estado].falta ?? ESTADOS[visita.estado].hecho}</span>
              <button type="button" disabled={guardando} onClick={() => { setConfirmando(false); onRetomar(visita.id); }}
                className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4 disabled:opacity-50">Retomar visita {cual(visita)}</button>
            </li>
          ))}
        </ul>
      )}

      {ultima?.estado !== 'LLEGADA' && !guardando && !capturando && (confirmando ? (
        <div role="group" aria-labelledby="confirmar-otra-visita" className="mt-4 rounded-xl border border-slate-300 bg-white p-4 text-slate-900">
          <p id="confirmar-otra-visita" ref={pregunta} tabIndex={-1} className="font-bold">¿Volviste a {tienda}?</p>
          <p className="mt-2 text-sm">Se registrará la visita {siguiente} de hoy con una llegada nueva y tendrás que contar otra vez. Su pedido se suma al de la visita anterior.</p>
          {pendienteAyer
            ? <p className="mt-2 text-sm font-semibold text-amber-900">La visita {cual(pendienteAyer)} sigue sin terminar. Si es la misma visita, cancela y termínala.</p>
            : <p className="mt-2 text-sm">Si solo quieres cambiar cantidades, cancela y corrige la visita que ya tienes.</p>}
          {ultima?.estado === 'LEVANTADA' && <p className="mt-2 text-sm font-semibold text-amber-900">La visita {ultima.numeroDelDia} no tiene entrega registrada. Si dejaste producto, regístrala antes.</p>}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => setConfirmando(false)} className="min-h-12 rounded-full border border-slate-400 bg-white px-6 font-bold">Cancelar</button>
            <button type="button" onClick={() => { setConfirmando(false); onRegistrarOtra(siguiente); }} className="min-h-12 rounded-full bg-fuchsia-700 px-6 font-bold text-white">Sí, registrar la visita {siguiente} de hoy</button>
          </div>
        </div>
      ) : (
        <button ref={otraVisita} type="button" onClick={() => setConfirmando(true)} className="mt-3 min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4">{ultima ? 'Registrar otra visita' : 'Registrar una visita nueva de hoy'}</button>
      ))}
    </section>
  );
}
