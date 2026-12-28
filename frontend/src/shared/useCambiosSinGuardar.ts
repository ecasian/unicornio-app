import { useCallback, useEffect, useState } from 'react';
import { useBlocker, type Location } from 'react-router';
import { protegerSalidas } from './antes-de-salir';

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
  const blocker = useBlocker(useCallback(({ currentLocation: a, nextLocation: b }: { currentLocation: Location; nextLocation: Location }) =>
    // Una sesión vencida lleva a /login y ya no hay con qué guardar.
    sucio && b.pathname !== '/login' && (a.pathname !== b.pathname || a.search !== b.search), [sucio]));

  const proteger = useCallback((accion: () => void) => { if (sucio) setPendiente({ accion }); else accion(); }, [sucio]);
  useEffect(() => protegerSalidas(proteger), [proteger]);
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
    seguir: () => { setPendiente(null); if (blocker.state === 'blocked') blocker.reset(); },
    // Las cantidades siguen protegidas hasta que la acción cierre la captura: cerrar sesión sin señal no la cierra.
    descartar: () => { setPendiente(null); if (blocker.state === 'blocked') blocker.proceed(); else pendiente?.accion(); },
  };
}
