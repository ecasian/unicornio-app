import { useRef } from 'react';
import { useRecuperarFoco } from '../../shared/foco';
import type { EstadoEnvio } from './useEnvioVerificado';

export const botonAviso = 'min-h-12 rounded-full px-[min(1.5rem,4vw)] font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800';

type Props = {
  estado: EstadoEnvio;
  /** Con artículo o posesivo y en femenino o masculino, como se lee en la frase: «tu entrega», «tu levantamiento». */
  que: string;
  guardado: 'guardado' | 'guardada';
  onRevisar: () => void;
  onRepetir: () => void;
};

/** En qué quedó un guardado: guardando, rechazado o por verificar. Lo confirmado lo muestra la pantalla que sigue. */
export function AvisoEnvio({ estado, que, guardado, onRevisar, onRepetir }: Props) {
  const resultado = useRef<HTMLParagraphElement>(null);
  // El botón de guardar queda inactivo mientras se envía: el foco pasa al resultado.
  useRecuperarFoco(() => resultado.current, estado.fase);
  if (estado.fase === 'listo' || estado.fase === 'conflicto') return null;
  if (estado.fase === 'guardando') return <p role="status" className="rounded-xl bg-slate-100 p-4"><strong>Guardando…</strong> No cierres esta pantalla.</p>;
  if (estado.fase === 'verificando') return <p role="status" className="rounded-xl bg-slate-100 p-4"><strong>Por verificar.</strong> Revisando en el sistema si {que} quedó {guardado}…</p>;
  if (estado.fase === 'rechazado') {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
        <p ref={resultado} tabIndex={-1} className="font-bold">No se guardó {que}</p>
        <p className="mt-1">{estado.mensaje}</p>
        <p className="mt-1">Tus cantidades siguen en esta pantalla.</p>
      </div>
    );
  }
  const sinRespuesta = estado.fase === 'sin-respuesta';
  return (
    <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <p ref={resultado} tabIndex={-1} className="font-bold">Por verificar: no sabemos si {que} quedó {guardado}</p>
      <p className="mt-1">{sinRespuesta
        ? 'Se cortó la conexión y el sistema no responde. Tus cantidades siguen aquí: no cierres la pantalla. Lo revisaremos en cuanto vuelva la señal.'
        : `Se cortó la conexión y ${que} todavía no aparece en el sistema: puede venir en camino. Tus cantidades siguen aquí. Si ${guardado === 'guardada' ? 'la' : 'lo'} envías otra vez, no se duplica.`}</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button type="button" onClick={onRevisar} className={`${botonAviso} border border-amber-900 bg-white`}>Revisar ahora</button>
        {!sinRespuesta && <button type="button" onClick={onRepetir} className={`${botonAviso} bg-fuchsia-700 text-white`}>Enviar otra vez</button>}
      </div>
    </div>
  );
}
