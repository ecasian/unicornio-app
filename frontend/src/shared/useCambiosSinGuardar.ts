import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker, type Location } from 'react-router';
import { protegerSalidas } from './antes-de-salir';

/**
 * Al detener Atrás, el navegador guarda para la página anterior la posición de esta captura y luego la restaura. Después de
 * eso se muestra el inicio de esa página y lo que haya recibido el foco.
 */
function mostrarDestino() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.scrollTo(0, 0);
    document.activeElement?.scrollIntoView({ block: 'nearest' });
  }));
}

/**
 * Protege lo escrito y sin guardar. Mientras haya cambios (o un envío sin desenlace, `enviando`), navegar, usar Atrás o
 * ejecutar una acción con `proteger` pide confirmación; recargar o cerrar la pestaña muestra el aviso propio del
 * navegador. Sin cambios no pregunta nada. No cubre que el sistema cierre el navegador por la fuerza ni una sesión
 * vencida: no se guarda nada en el equipo.
 */
export function useCambiosSinGuardar(enviando: boolean) {
  const [escrito, marcar] = useState<boolean | 'enviado'>(false);
  const sucio = Boolean(escrito) || enviando;
  const [pendiente, setPendiente] = useState<{ accion: () => void } | null>(null);
  const conAtras = useRef(false);
  const blocker = useBlocker(useCallback(({ currentLocation: a, nextLocation: b, historyAction }: { currentLocation: Location; nextLocation: Location; historyAction: string }) => {
    conAtras.current = historyAction === 'POP';
    // Una sesión vencida lleva a /login y ya no hay con qué guardar.
    return sucio && b.pathname !== '/login' && (a.pathname !== b.pathname || a.search !== b.search);
  }, [sucio]));

  const proteger = useCallback((accion: () => void) => { if (sucio) setPendiente({ accion }); else accion(); }, [sucio]);
  useEffect(() => protegerSalidas(proteger), [proteger]);
  const tocado = useRef<Element | null>(null);
  useEffect(() => {
    const anotar = (event: Event) => { tocado.current = event.target instanceof Element ? event.target.closest('button, a') : null; };
    document.addEventListener('click', anotar, true);
    return () => document.removeEventListener('click', anotar, true);
  }, []);
  useEffect(() => {
    if (!sucio) return;
    const avisar = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [sucio]);

  return {
    sucio, marcar, proteger,
    /** Lo escrito ya se envió y no se sabe si quedó guardado. */
    porVerificar: enviando || escrito === 'enviado',
    confirmando: pendiente !== null || blocker.state === 'blocked',
    /** Último botón o enlace tocado: pudo ser el que pidió salir. */
    tocado,
    seguir: () => { setPendiente(null); if (blocker.state === 'blocked') blocker.reset(); },
    // Las cantidades siguen protegidas hasta que la acción cierre la captura: cerrar sesión sin señal no la cierra.
    descartar: () => {
      setPendiente(null);
      if (blocker.state !== 'blocked') { pendiente?.accion(); return; }
      if (conAtras.current) window.addEventListener('popstate', mostrarDestino, { once: true });
      blocker.proceed();
    },
  };
}
