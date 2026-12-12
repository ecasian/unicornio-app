import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useOutletContext } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { comprasApi, unidadCorta, type InventarioMateriasPrimas } from '../../shared/api/compras';

const formato = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 });
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const DECIMAL = /^\d{1,8}(\.\d{1,3})?$/;

/** Conteo físico: se envían solo las materias primas con cantidad capturada. */
function Conteo({ saldos, onListo }: { saldos: InventarioMateriasPrimas['saldos']; onListo: (aviso: string) => void }) {
  const client = useQueryClient();
  const [valores, setValores] = useState<Record<number, string>>({});
  const [nota, setNota] = useState('');
  const capturados = saldos.filter((s) => (valores[s.materiaPrimaId] ?? '') !== '');
  const validos = capturados.every((s) => DECIMAL.test(valores[s.materiaPrimaId]));
  const guardar = useMutation({
    mutationFn: () => comprasApi.conteoMaterias(capturados.map((s) => ({ materiaPrimaId: s.materiaPrimaId, cantidad: Number(valores[s.materiaPrimaId]) })), nota.trim() || null),
    onSuccess: () => { setValores({}); setNota(''); onListo('Conteo guardado: las diferencias quedaron registradas.'); void client.invalidateQueries({ queryKey: ['materias-primas', 'inventario'] }); },
  });
  const enviar = (e: FormEvent) => { e.preventDefault(); if (capturados.length && validos) guardar.mutate(); };
  return <form aria-label="Conteo físico de materias primas" onSubmit={enviar} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
    <h2 className="font-semibold">Conteo físico</h2>
    <p className="text-sm text-slate-600">Captura lo que hay realmente en producción; las que dejes vacías no se cuentan. El sistema registra la diferencia contra lo que tenía.</p>
    <ul className="grid gap-2 sm:grid-cols-2">
      {saldos.map((s) => <li key={s.materiaPrimaId}>
        <label className="grid gap-1 text-sm">{s.materiaPrima} ({unidadCorta(s.unidad)})
          <input aria-label={`Cantidad contada de ${s.materiaPrima}`} inputMode="decimal" value={valores[s.materiaPrimaId] ?? ''} aria-invalid={(valores[s.materiaPrimaId] ?? '') !== '' && !DECIMAL.test(valores[s.materiaPrimaId])} onChange={(e) => { const v = e.currentTarget.value.replace(',', '.'); setValores((old) => ({ ...old, [s.materiaPrimaId]: v })); }} className="min-h-11 rounded-lg border border-slate-300 px-3 aria-[invalid=true]:border-red-700" />
        </label>
      </li>)}
    </ul>
    <label className="grid gap-1 text-sm">Nota (opcional)<input aria-label="Nota del conteo" value={nota} maxLength={500} onChange={(e) => setNota(e.currentTarget.value)} className="min-h-11 rounded-lg border border-slate-300 px-3" /></label>
    <button type="submit" disabled={!capturados.length || !validos || guardar.isPending} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-50">Guardar conteo</button>
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
  </form>;
}

/**
 * Inventario de materias primas de producción (solo administradores): arranca en cero, suma con las compras,
 * descuenta la leche de cada lote de YogurtBase y la receta de cada saborizado, y se ajusta con conteos físicos.
 */
export function InventarioMateriasPrimasPage() {
  const user = useOutletContext<AuthUser | undefined>();
  const puedeContar = Boolean(user?.permissions?.includes('compras:manage'));
  const inventario = useQuery({ queryKey: ['materias-primas', 'inventario'], queryFn: comprasApi.inventarioMaterias });
  const [contando, setContando] = useState(false);
  const [aviso, setAviso] = useState('');
  const datos = inventario.data;
  return <section className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Inventario de materias primas</h1>
        <p className="mt-1 text-slate-600">Suma con cada compra y descuenta la leche de cada lote de YogurtBase y la receta de cada saborizado. Puede quedar en negativo si falta registrar una compra: un conteo lo corrige.</p>
      </div>
      {puedeContar && <span className="flex gap-2">
        <Link to="/produccion/compras" className="min-h-11 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold">Registrar compra</Link>
        <button type="button" onClick={() => { setContando((v) => !v); setAviso(''); }} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 text-sm font-semibold text-white">{contando ? 'Cerrar conteo' : 'Registrar conteo'}</button>
      </span>}
    </header>
    {aviso && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-emerald-900">{aviso}</p>}
    {inventario.isPending && <p role="status" className="text-slate-600">Cargando inventario…</p>}
    {inventario.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">{inventario.error.message}</p>}
    {datos && <>
      {contando && puedeContar && datos.saldos.length > 0 && <Conteo saldos={datos.saldos} onListo={(texto) => { setAviso(texto); setContando(false); }} />}
      <section aria-label="Saldos de materias primas" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 className="border-b border-slate-100 px-4 py-3 font-semibold">Existencia en producción</h2>
        {!datos.saldos.length && <p className="px-4 py-3 text-slate-600">Todavía no hay materias primas. Dalas de alta en Configuración → Materias primas.</p>}
        <ul className="divide-y divide-slate-100">
          {datos.saldos.map((s) => <li key={s.materiaPrimaId} className="flex justify-between gap-3 px-4 py-3">
            <span>{s.materiaPrima}{!s.activo && <span className="ml-2 text-xs text-slate-500">(inactiva)</span>}</span>
            <span className={`tabular-nums font-semibold ${s.negativo ? 'text-red-700' : ''}`}>{formato.format(s.cantidad)} {unidadCorta(s.unidad)}{s.negativo && <span className="ml-2 text-xs font-normal">(negativo: falta una compra o un conteo)</span>}</span>
          </li>)}
        </ul>
        <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">{datos.ultimoConteo ? `Último conteo: ${fechaHora(datos.ultimoConteo.fecha)} por ${datos.ultimoConteo.actor}` : 'Todavía no hay conteos físicos; el inventario arrancó en cero.'}</p>
      </section>
      <section aria-label="Movimientos de materias primas" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 className="border-b border-slate-100 px-4 py-3 font-semibold">Movimientos recientes</h2>
        {!datos.movimientos.length && <p className="px-4 py-3 text-slate-600">Sin movimientos todavía.</p>}
        <ul className="divide-y divide-slate-100 text-sm">
          {datos.movimientos.map((m) => <li key={m.id} className="grid gap-1 px-4 py-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <span><span className="font-medium">{m.nombreTipo}</span> · {m.materiaPrima}{m.nota && <span className="text-slate-600"> · {m.nota}</span>}<span className="block text-xs text-slate-500">{fechaHora(m.fecha)}{m.actor && ` · ${m.actor}`}</span></span>
            <span className={`tabular-nums font-semibold ${m.cantidad < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{m.cantidad > 0 ? '+' : ''}{formato.format(m.cantidad)} {unidadCorta(m.unidad)}</span>
          </li>)}
        </ul>
      </section>
    </>}
  </section>;
}
