import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { anotarDiagnostico, mensajeDeError, resultadoIncierto } from '../../shared/api/errores';
import { ApiError } from '../../shared/api/request';

/**
 * Estado de un guardado. «Por verificar» son `verificando`, `sin-respuesta`, `no-aparece` y `otra`: no hubo respuesta y
 * solo el servidor sabe qué pasó.
 */
export type EstadoEnvio =
  | { fase: 'listo' | 'guardando' | 'verificando' | 'sin-respuesta' | 'no-aparece' | 'otra' }
  | { fase: 'rechazado'; mensaje: string };

type Opciones<E, R> = {
  operacion: string;
  enviar: (entrada: E) => Promise<R>;
  /** Lo que el servidor tiene además de lo que ya había antes de enviar; nulo si no hay nada nuevo. */
  consultar: (entrada: E) => Promise<R | null>;
  /** Evidencia de que lo encontrado es lo enviado: mismas cantidades sobre la misma versión anterior. */
  coincide: (encontrado: R, entrada: E) => boolean;
  alConfirmar: (resultado: R, recuperado: boolean) => void | Promise<void>;
  alRechazar?: () => void;
};

/**
 * Guarda y, si la respuesta se pierde, pregunta al servidor antes de afirmar algo. Nunca reenvía por su cuenta: repetir
 * es siempre una acción de la persona y vuelve a consultar primero. Al recuperar la señal solo se consulta.
 */
export function useEnvioVerificado<E, R>(opciones: Opciones<E, R>) {
  const [estado, setEstado] = useState<EstadoEnvio>({ fase: 'listo' });
  const ocupado = useRef(false);
  const ultima = useRef<E | null>(null);

  async function verificar(entrada: E): Promise<EstadoEnvio['fase']> {
    setEstado({ fase: 'verificando' });
    let encontrado: R | null;
    try {
      encontrado = await opciones.consultar(entrada);
    } catch (error) {
      anotarDiagnostico(`${opciones.operacion}: verificar`, error);
      setEstado({ fase: 'sin-respuesta' });
      return 'sin-respuesta';
    }
    if (encontrado !== null && opciones.coincide(encontrado, entrada)) {
      await opciones.alConfirmar(encontrado, true);
      setEstado({ fase: 'listo' });
      return 'listo';
    }
    const fase = encontrado === null ? 'no-aparece' : 'otra';
    setEstado({ fase });
    return fase;
  }

  async function mandar(entrada: E, repetido: boolean) {
    setEstado({ fase: 'guardando' });
    let resultado: R;
    try {
      resultado = await opciones.enviar(entrada);
    } catch (error) {
      anotarDiagnostico(opciones.operacion, error);
      const incierto = resultadoIncierto(error);
      // Un 409 no prueba que no se guardó: al cortarse la conexión el navegador puede repetir solo el envío y el conflicto
      // sería con la primera copia. Lo mismo pasa cuando repite la persona.
      if (incierto || repetido || (error instanceof ApiError && error.status === 409)) {
        const fase = await verificar(entrada);
        if (incierto || fase === 'listo' || fase === 'sin-respuesta' || (repetido && fase === 'otra')) return;
      }
      setEstado({ fase: 'rechazado', mensaje: mensajeDeError(error) });
      opciones.alRechazar?.();
      return;
    }
    await opciones.alConfirmar(resultado, false);
    setEstado({ fase: 'listo' });
  }

  async function aSolas(tarea: () => Promise<unknown>) {
    if (ocupado.current) return;
    ocupado.current = true;
    try { await tarea(); } finally { ocupado.current = false; }
  }
  const conUltima = (tarea: (entrada: E) => Promise<unknown>) => aSolas(async () => { if (ultima.current !== null) await tarea(ultima.current); });

  const revisar = () => conUltima(verificar);
  const porVerificar = estado.fase === 'sin-respuesta' || estado.fase === 'no-aparece';
  const alVolver = useEffectEvent(() => { if (document.visibilityState !== 'hidden') void revisar(); });
  useEffect(() => {
    if (!porVerificar) return;
    window.addEventListener('online', alVolver);
    document.addEventListener('visibilitychange', alVolver);
    return () => { window.removeEventListener('online', alVolver); document.removeEventListener('visibilitychange', alVolver); };
  }, [porVerificar]);

  return {
    estado,
    /** Hay un envío sin desenlace conocido: no se edita ni se envía otra cosa. */
    pendiente: porVerificar || estado.fase === 'guardando' || estado.fase === 'verificando',
    enCurso: estado.fase === 'guardando' || estado.fase === 'verificando',
    guardar: (entrada: E) => aSolas(async () => { ultima.current = entrada; await mandar(entrada, false); }),
    revisar,
    repetir: () => conUltima(async (entrada) => { if ((await verificar(entrada)) === 'no-aparece') await mandar(entrada, true); }),
    limpiar: () => { ultima.current = null; setEstado({ fase: 'listo' }); },
  };
}
