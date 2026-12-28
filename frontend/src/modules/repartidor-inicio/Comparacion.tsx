import { useEffect, useRef } from 'react';
import { botonAviso } from './AvisoEnvio';

/** Una combinación con lo escrito aquí (`''` si falta) y lo guardado (nulo si esa combinación no está guardada). */
export type RenglonComparado = { id: string; nombre: string; campos: { etiqueta: string; mio: string; sistema: number | null }[] };

const ENTERO = /^\d+$/;
const difieren = ({ mio, sistema }: RenglonComparado['campos'][number]) => !ENTERO.test(mio) || sistema === null || Number(mio) !== sistema;
const sonIguales = (renglones: RenglonComparado[]) => renglones.every((r) => !r.campos.some(difieren));

function diferencia({ mio, sistema }: RenglonComparado['campos'][number]) {
  if (!ENTERO.test(mio)) return 'Sin escribir';
  if (sistema === null) return 'No está guardado';
  const resta = Number(mio) - sistema;
  return `Diferente: escribiste ${Math.abs(resta)} ${resta > 0 ? 'más' : 'menos'}`;
}

/** Lo escrito contra lo guardado, por sabor y presentación. Lo distinto se dice con texto, no solo con color. */
export function TablaComparacion({ renglones }: { renglones: RenglonComparado[] }) {
  return (
    <div className="mt-3 overflow-x-auto rounded-lg">
      <table className="w-full bg-white text-left text-slate-900">
        <caption className="sr-only">Lo que escribiste y lo que está en el sistema</caption>
        <thead>
          <tr className="border-b border-slate-300 text-xs">
            <th scope="col" className="p-2"><span className="sr-only">Dato</span></th>
            <th scope="col" className="w-20 p-2 text-center">Tú escribiste</th>
            <th scope="col" className="w-20 p-2 text-center">En el sistema</th>
          </tr>
        </thead>
        {renglones.map((r) => (
          <tbody key={r.id} className="border-b border-slate-200 last:border-0">
            <tr><th scope="rowgroup" colSpan={3} className="px-2 pt-2 font-bold">{r.nombre}</th></tr>
            {r.campos.map((campo) => {
              const distinto = difieren(campo);
              return (
                <tr key={campo.etiqueta} className={distinto ? 'bg-amber-100' : undefined}>
                  <th scope="row" className="p-2 text-sm font-normal">{campo.etiqueta}
                    {distinto && <span className="block text-xs font-bold text-amber-950">{diferencia(campo)}</span>}
                  </th>
                  <td className={`p-2 text-center text-lg ${distinto ? 'font-bold' : ''}`}>{campo.mio || '—'}</td>
                  <td className={`p-2 text-center text-lg ${distinto ? 'font-bold' : ''}`}>{campo.sistema ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** Lleva la vista y el foco a un aviso que aparece por algo que la persona acaba de tocar. */
function useLlevarAtencion(activo: boolean, motivo: string) {
  const elemento = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!activo) return;
    elemento.current?.focus({ preventScroll: true });
    elemento.current?.scrollIntoView({ block: 'start' });
  }, [activo, motivo]);
  return elemento;
}

/** Qué se va a corregir y qué pasará al guardar. Con `renglones`, viene de comparar con lo que guardó otro equipo. */
export function AvisoCorreccion({ titulo, consecuencias, renglones }: { titulo: string; consecuencias: string; renglones?: RenglonComparado[] }) {
  const encabezado = useLlevarAtencion(renglones !== undefined, titulo);
  return (
    <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 text-sm">
      <p ref={encabezado} tabIndex={-1} className="font-bold">{titulo}</p>
      <p className="mt-1">{consecuencias}</p>
      {renglones && <TablaComparacion renglones={renglones} />}
    </div>
  );
}

type Props = {
  titulo: string;
  /** Con artículo, como se lee en la frase: «la entrega», «el conteo». */
  que: 'la entrega' | 'el conteo';
  /** Cuándo se guardó lo vigente. */
  fecha: string;
  renglones: RenglonComparado[];
  /** Se intentó guardar: lleva la atención al aviso. Si solo se detectó mientras se escribía, no interrumpe. */
  enfocar: boolean;
  onConservar: () => void;
  onContinuar: () => void;
  /** Pasa a corregir lo vigente con lo escrito; todavía no guarda. Ausente si no se puede. */
  onCorregir?: () => void;
  /** Por qué no se ofrece corregir. */
  sinCorregir?: string;
};

/** Ya hay otra versión guardada: se comparan y la persona decide. Nada se reemplaza solo. */
export function AvisoConflicto({ titulo, que, fecha, renglones, enfocar, onConservar, onContinuar, onCorregir, sinCorregir }: Props) {
  const encabezado = useLlevarAtencion(enfocar, fecha);
  const femenino = que === 'la entrega';
  if (sonIguales(renglones)) {
    return (
      <div role="status" className="rounded-xl border border-green-300 bg-green-50 p-4 text-green-950">
        <p ref={encabezado} tabIndex={-1} className="font-bold">El sistema ya tiene estas mismas cantidades</p>
        <p className="mt-1">{femenino ? 'La entrega' : 'El conteo'} de esta visita ya estaba {femenino ? 'registrada' : 'registrado'} ({fecha}) con exactamente lo que escribiste. No hace falta guardar otra vez y no cambiamos nada.</p>
        <button type="button" onClick={onContinuar} className={`${botonAviso} mt-3 w-full bg-fuchsia-700 text-white`}>Continuar</button>
      </div>
    );
  }
  return (
    <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <p ref={encabezado} tabIndex={-1} className="font-bold">{titulo}</p>
      <p className="mt-1">Última actualización: <strong>{fecha}</strong></p>
      <p className="mt-1">Lo que escribiste no se ha guardado y sigue aquí. Tampoco cambiamos lo que está en el sistema. Compara antes de seguir:</p>
      <TablaComparacion renglones={renglones} />
      {onCorregir && <p className="mt-3">Si eliges corregir, primero podrás revisar tus cantidades. No se guarda nada hasta que toques «Guardar corrección».</p>}
      {!onCorregir && sinCorregir && <p className="mt-3">{sinCorregir}</p>}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button type="button" onClick={onConservar} className={`${botonAviso} border border-amber-900 bg-white`}>Dejar lo del sistema</button>
        {onCorregir && <button type="button" onClick={onCorregir} className={`${botonAviso} border border-amber-900 bg-white`}>Corregir con mis cantidades</button>}
      </div>
    </div>
  );
}
