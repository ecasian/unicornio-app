import { useEffect, useEffectEvent, useRef } from 'react';

/** Puede tener el foco: sigue en la página, está habilitado y se muestra (`checkVisibility` falta en iOS anterior a 17.4). */
const utilizable = (elemento: Element | null | undefined): elemento is HTMLElement => elemento instanceof HTMLElement
  && elemento !== document.body && elemento.isConnected && !elemento.matches(':disabled') && elemento.getClientRects().length > 0;

/** Nadie tiene el foco o lo tiene un control que ya no se puede usar: el siguiente Tab empezaría desde el inicio de la página. */
export const sinFoco = () => !utilizable(document.activeElement);

/** Enfoca el primero que se pueda usar sin mover la página. */
export function devolverFoco(...candidatos: (Element | null | undefined)[]) {
  const destino = candidatos.find(utilizable);
  if (!destino) return;
  // Un encabezado o una sección solo se enfocan por código; el atributo se quita al salir para que un toque no los enfoque.
  if (destino.tabIndex < 0 && !destino.hasAttribute('tabindex')) {
    destino.setAttribute('tabindex', '-1');
    destino.addEventListener('blur', () => destino.removeAttribute('tabindex'), { once: true });
  }
  destino.focus({ preventScroll: true });
}

/**
 * Cuando cambia `momento` y el control que se estaba usando desapareció o quedó inactivo, lleva el foco a `destino`. Si ya
 * estaba en `destino`, solo lo deja a la vista: lo que apareció pudo empujarlo. A quien está en otro control no se lo quita.
 */
export function useRecuperarFoco(destino: () => HTMLElement | null, momento: string, block: ScrollLogicalPosition = 'nearest') {
  const anterior = useRef(momento);
  const recuperar = useEffectEvent(() => {
    const elemento = destino();
    if (!elemento || (!sinFoco() && document.activeElement !== elemento)) return;
    devolverFoco(elemento);
    elemento.scrollIntoView({ block });
  });
  useEffect(() => {
    if (anterior.current === momento) return;
    anterior.current = momento;
    recuperar();
  }, [momento]);
}
