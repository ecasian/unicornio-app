import { useEffect, useRef } from 'react';

export function ConfirmarDescarte({ titulo, detalle, onSeguir, onDescartar }: { titulo: string; detalle: string; onSeguir: () => void; onDescartar: () => void }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dialogo.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  const boton = 'min-h-12 rounded-full px-6 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800';
  return (
    <dialog ref={dialogo} role="alertdialog" aria-labelledby="descarte-titulo" aria-describedby="descarte-detalle"
      onCancel={(event) => { event.preventDefault(); onSeguir(); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-900/60">
      <h2 id="descarte-titulo" className="text-xl font-bold">{titulo}</h2>
      <p id="descarte-detalle" className="mt-2">{detalle}</p>
      <div className="mt-5 grid gap-3">
        <button type="button" autoFocus onClick={onSeguir} className={`${boton} bg-fuchsia-700 text-white`}>Seguir capturando</button>
        <button type="button" onClick={onDescartar} className={`${boton} border border-red-800 bg-white text-red-900`}>Salir y descartar</button>
      </div>
    </dialog>
  );
}
