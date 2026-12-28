import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { anotarDiagnostico, mensajeDeError, resultadoIncierto } from '../../shared/api/errores';
import { conflictoDeVersion, nuevaClave } from '../../shared/api/solicitudes';

/**
 * Estado de un guardado. «Por verificar» son `verificando`, `sin-respuesta` y `no-aparece`: no hubo respuesta y solo el
 * servidor sabe qué pasó. En `conflicto` el servidor aseguró que no guardó porque ya hay otra versión.
 */
export type EstadoEnvio =
  | { fase: 'listo' | 'guardando' | 'verificando' | 'sin-respuesta' | 'no-aparece' }
  | { fase: 'conflicto'; correccionPermitida: boolean }
  | { fase: 'rechazado'; mensaje: string };

type Opciones<E, R> = {
  operacion: string;
  /** Lo que hace única a esta intención: operación, versión que se corrige y cantidades. */
  identidad: (entrada: E) => unknown;
  enviar: (entrada: E, clave: string) => Promise<R & { repetida?: boolean }>;
  /** Lo que el servidor guardó con esa clave, o nulo si todavía no lo confirma. */
  consultar: (entrada: E, clave: string) => Promise<R | null>;
  alConfirmar: (resultado: R, recuperado: boolean) => void | Promise<void>;
  alConflicto: (vigente: R) => void | Promise<void>;
  alRechazar?: () => void;
};

/**
 * Guarda con una clave por intención y, si la respuesta se pierde, pregunta por ella antes de afirmar algo. Nunca reenvía
 * por su cuenta: repetir es siempre una acción de la persona y usa la misma clave, así que no se duplica aunque el primer
 * envío siga en camino. Otra cantidad u otra versión es otra intención y lleva otra clave.
 */
export function useEnvioVerificado<E, R>(opciones: Opciones<E, R>) {
  const [estado, setEstado] = useState<EstadoEnvio>({ fase: 'listo' });
  const ocupado = useRef(false);
  const ultimo = useRef<{ entrada: E; identidad: string; clave: string } | null>(null);

  async function confirmar(resultado: R, recuperado: boolean) {
    await opciones.alConfirmar(resultado, recuperado);
    setEstado({ fase: 'listo' });
  }

  async function verificar(entrada: E, clave: string) {
    setEstado({ fase: 'verificando' });
    let encontrado: R | null;
    try {
      encontrado = await opciones.consultar(entrada, clave);
    } catch (error) {
      anotarDiagnostico(`${opciones.operacion}: verificar`, error);
      setEstado({ fase: 'sin-respuesta' });
      return;
    }
    if (encontrado === null) setEstado({ fase: 'no-aparece' });
    else await confirmar(encontrado, true);
  }

  async function mandar(entrada: E, clave: string) {
    setEstado({ fase: 'guardando' });
    let resultado: R & { repetida?: boolean };
    try {
      resultado = await opciones.enviar(entrada, clave);
    } catch (error) {
      anotarDiagnostico(opciones.operacion, error);
      if (resultadoIncierto(error)) { await verificar(entrada, clave); return; }
      const conflicto = conflictoDeVersion<R>(error);
      if (conflicto) {
        await opciones.alConflicto(conflicto.vigente);
        setEstado({ fase: 'conflicto', correccionPermitida: conflicto.correccionPermitida });
        return;
      }
      setEstado({ fase: 'rechazado', mensaje: mensajeDeError(error) });
      opciones.alRechazar?.();
      return;
    }
    await confirmar(resultado, resultado.repetida === true);
  }

  async function aSolas(tarea: () => Promise<unknown>) {
    if (ocupado.current) return;
    ocupado.current = true;
    try { await tarea(); } finally { ocupado.current = false; }
  }
  const conUltimo = (tarea: (entrada: E, clave: string) => Promise<unknown>) =>
    aSolas(async () => { if (ultimo.current) await tarea(ultimo.current.entrada, ultimo.current.clave); });

  const revisar = () => conUltimo(verificar);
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
    guardar: (entrada: E) => aSolas(async () => {
      const identidad = JSON.stringify(opciones.identidad(entrada));
      const clave = ultimo.current?.identidad === identidad ? ultimo.current.clave : nuevaClave();
      ultimo.current = { entrada, identidad, clave };
      await mandar(entrada, clave);
    }),
    revisar,
    repetir: () => conUltimo(mandar),
    limpiar: () => { ultimo.current = null; setEstado({ fase: 'listo' }); },
  };
}
