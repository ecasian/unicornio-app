import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ExistenciaItem, RegistroExistencias } from '../../shared/api/existencias';
import type { StockObjetivo } from '../../shared/api/stock-objetivo';
import { useRecuperarFoco } from '../../shared/foco';

const key = (item: Pick<StockObjetivo, 'saborId' | 'presentacionId'>) => `${item.saborId}:${item.presentacionId}`;
const signature = (stock: StockObjetivo[]) => stock.map((item) => `${key(item)}:${item.cantidad}`).join('|');
const sameCombinations = (details: RegistroExistencias['detalles'], stock: StockObjetivo[]) => {
  const current = new Set(stock.map(key));
  return details.length === current.size && details.every((item) => current.has(key(item)));
};

type Props = {
  initialStock: StockObjetivo[];
  currentStock: StockObjetivo[];
  isSaving: boolean;
  isStockUnavailable: boolean;
  saveError: string | null;
  /** En qué quedó el guardado o por qué no se puede guardar; recibe las cantidades, o nulo si falta alguna, y lo escrito en cada campo. */
  aviso?: (cantidades: ExistenciaItem[] | null, escrito: Record<string, string>) => ReactNode;
  /** No se puede guardar esta captura (plazo vencido, conflicto o resultado por verificar). */
  isBlocked?: boolean;
  /** Avisa si hay cantidades escritas distintas de las iniciales. */
  onDirtyChange?: (dirty: boolean) => void;
  onSave: (items: ExistenciaItem[]) => void;
  onReload: () => void;
  /** Cantidades con las que abre; en una corrección pueden no ser las guardadas (`correctionDetails`). */
  initialValues?: ExistenciaItem[];
  submitLabel?: string;
  correctionDetails?: RegistroExistencias['detalles'];
};

export function ExistenciasForm({ initialStock, currentStock, isSaving, isStockUnavailable, saveError, aviso, isBlocked = false, onDirtyChange, onSave, onReload, initialValues, submitLabel, correctionDetails }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(
    (initialValues ?? []).map((item) => [key(item), String(item.cantidad)]),
  ));
  const [validation, setValidation] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState(false);
  const botonPrincipal = useRef<HTMLButtonElement>(null);
  useRecuperarFoco(() => botonPrincipal.current, `${reviewing}-${Object.keys(fieldErrors).join()}`);
  const changed = correctionDetails ? !sameCombinations(correctionDetails, currentStock)
    : signature(initialStock) !== signature(currentStock);
  const errorChanged = saveError?.includes('surtido operativo cambió');
  const rows = correctionDetails ?? initialStock;
  const saved = new Map((correctionDetails ?? []).map((item) => [key(item), String(item.cantidad)]));
  const dirty = rows.some((item) => (values[key(item)] ?? '') !== (saved.get(key(item)) ?? ''));
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const isValid = (value: string) => /^\d+$/.test(value) && Number(value) <= 2147483647;
  const complete = rows.every((item) => isValid(values[key(item)] ?? ''))
    ? rows.map((item) => ({ saborId: item.saborId, presentacionId: item.presentacionId, cantidad: Number(values[key(item)]) })) : null;
  const currentTargets = new Map(currentStock.map((item) => [key(item), item.cantidad]));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    for (const item of rows) {
      const value = values[key(item)] ?? '';
      if (!isValid(value)) {
        setFieldErrors({ ...fieldErrors, [key(item)]: 'Captura un entero no negativo. El campo vacío no equivale a cero.' });
        setValidation(null);
        return;
      }
    }
    setValidation(null);
    setFieldErrors({});
    setReviewing(true);
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (complete) onSave(complete);
  }

  return (
    <form onSubmit={reviewing ? confirm : submit} noValidate className="space-y-5">
      <p className="text-sm text-slate-600">Registra la existencia actual de cada presentación. Escribe 0 cuando no haya envases.</p>
      {((changed && !isStockUnavailable) || errorChanged) && (
        <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p>{correctionDetails
            ? 'El surtido de esta tienda cambió después del levantamiento. Este registro no puede corregirse con la configuración actual.'
            : 'La configuración del surtido cambió. Tus cantidades siguen aquí; recarga el levantamiento antes de guardar.'}</p>
          <button type="button" onClick={onReload} className="mt-3 min-h-11 font-semibold underline underline-offset-4">Recargar levantamiento</button>
        </div>
      )}
      <ul className="space-y-3" aria-label="Captura de existencias">
        {rows.map((item) => {
          const id = `existencia-${item.saborId}-${item.presentacionId}`;
          const objetivoActual = correctionDetails ? currentTargets.get(key(item)) : item.cantidad;
          return (
            <li key={key(item)} className="rounded-2xl bg-white p-5 shadow-sm">
              <label htmlFor={id} className="block text-lg font-bold text-slate-900">{item.sabor.nombre} · {item.presentacion.nombre}</label>
              <p className="mt-1 text-sm text-slate-600">{correctionDetails ? 'Objetivo actual' : 'Objetivo'}: {objetivoActual === undefined ? 'no disponible' : `${objetivoActual} envases`}</p>
              <input id={id} type="number" min="0" max="2147483647" step="1" inputMode="numeric" required aria-invalid={Boolean(fieldErrors[key(item)])}
                disabled={reviewing || isSaving}
                value={values[key(item)] ?? ''} onChange={(event) => { setValues((prior) => ({ ...prior, [key(item)]: event.target.value })); setFieldErrors((prior) => { const next = { ...prior }; delete next[key(item)]; return next; }); }}
                className="mt-3 min-h-12 w-full rounded-xl border border-slate-400 px-4 text-lg focus-visible:outline-4 focus-visible:outline-fuchsia-600"
                aria-describedby={`${id}-ayuda ${id}-error`} />
              <p id={`${id}-ayuda`} className="mt-1 text-xs text-slate-500">Existencia actual en envases</p>
              <p id={`${id}-error`} className="mt-1 text-sm text-red-800" role={fieldErrors[key(item)] ? 'alert' : undefined}>{fieldErrors[key(item)] ?? ''}</p>
              {reviewing && <p className="mt-2 rounded-lg bg-slate-50 p-3 font-semibold">A registrar: {values[key(item)] === '0' ? '0 (sin existencia)' : `${values[key(item)] || '—'} envases`}</p>}
            </li>
          );
        })}
      </ul>
      {validation && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{validation}</p>}
      {!errorChanged && aviso?.(complete, values)}
      {reviewing && <button type="button" disabled={isSaving || isBlocked} onClick={() => setReviewing(false)} className="min-h-12 w-full rounded-full border border-slate-400 bg-white px-6 font-bold">Volver a editar</button>}
      <button ref={botonPrincipal} type="submit" disabled={isSaving || isBlocked || isStockUnavailable || changed || Boolean(errorChanged)}
        className="min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
        {isSaving ? 'Guardando registro…' : reviewing ? submitLabel ?? 'Confirmar y guardar registro' : 'Revisar registro'}
      </button>
    </form>
  );
}
