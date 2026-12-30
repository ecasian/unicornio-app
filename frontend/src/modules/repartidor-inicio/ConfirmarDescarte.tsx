import { useLayoutEffect, useRef, type RefObject } from 'react';
import { devolverFoco, sinFoco } from '../../shared/foco';

type Props = {
  titulo: string;
  detalle: string;
  /** Lo último que se tocó: hay navegadores que no enfocan un botón al tocarlo. */
  tocado: RefObject<Element | null>;
  /** A dónde va el foco si lo que abrió el diálogo ya no se puede usar. */
  respaldo: RefObject<HTMLElement | null>;
  onSeguir: () => void;
  onDescartar: () => void;
};

/** Al seguir capturando, la persona regresa al control y al punto de la página donde estaba. Al descartar, el foco lo pone el destino. */
export function ConfirmarDescarte({ titulo, detalle, tocado, respaldo, onSeguir, onDescartar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const seguir = useRef<HTMLButtonElement>(null);
  const descartado = useRef(false);
  useLayoutEffect(() => {
    const d = dialogo.current;
    const origen = document.activeElement; const tocadoAntes = tocado.current; const alternativa = respaldo.current;
    const { scrollX, scrollY } = window;
    if (d && !d.open) d.showModal();
    seguir.current?.focus();
    return () => {
      d?.close();
      if (descartado.current) {
        (document.activeElement as HTMLElement | null)?.blur();
        // Si la salida no ocurre (cerrar sesión sin señal), la captura sigue aquí y el foco también.
        requestAnimationFrame(() => { if (sinFoco()) devolverFoco(alternativa); });
        return;
      }
      devolverFoco(origen, tocadoAntes, alternativa);
      window.scrollTo(scrollX, scrollY);
    };
  }, [tocado, respaldo]);
  const boton = 'min-h-12 rounded-full px-[min(1.5rem,4vw)] font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800';
  return (
    <dialog ref={dialogo} role="alertdialog" aria-labelledby="descarte-titulo" aria-describedby="descarte-detalle"
      onCancel={(event) => { event.preventDefault(); onSeguir(); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl bg-white p-[min(1.5rem,6vw)] text-slate-900 shadow-xl backdrop:bg-slate-900/60">
      <h2 id="descarte-titulo" className="text-xl font-bold">{titulo}</h2>
      <p id="descarte-detalle" className="mt-2">{detalle}</p>
      <div className="mt-5 grid grid-cols-1 gap-3">
        <button ref={seguir} type="button" onClick={onSeguir} className={`${boton} bg-fuchsia-700 text-white`}>Seguir capturando</button>
        <button type="button" onClick={() => { descartado.current = true; onDescartar(); }} className={`${boton} border border-red-800 bg-white text-red-900`}>Salir y descartar</button>
      </div>
    </dialog>
  );
}
