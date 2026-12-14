import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { inventarioProduccionApi } from '../../shared/api/traspasos';
import { ubicacionSiRequiere } from '../../shared/ubicacion';

const LITROS = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;
const fecha = (value: string) => new Date(value).toLocaleString('es-MX');

export function InventarioProduccionPage() {
  const user = useOutletContext<AuthUser | undefined>();
  const puedeContar = Boolean(user?.permissions?.includes('inventario-produccion:manage'));
  const client = useQueryClient();
  const inventario = useQuery({ queryKey: ['inventario-produccion'], queryFn: inventarioProduccionApi.get });
  const [contando, setContando] = useState(false);
  const [valores, setValores] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState('');
  const activos = inventario.data?.saldos.filter((item) => item.activo) ?? [];
  const capturados = activos.filter(({ saborId }) => (valores[saborId] ?? '') !== '');
  const validos = capturados.every(({ saborId }) => LITROS.test(valores[saborId]));
  const conteo = useMutation({
    mutationFn: async () => inventarioProduccionApi.registrarConteo(capturados.map(({ saborId }) => ({ saborId, litros: valores[saborId] })), await ubicacionSiRequiere(user)),
    onSuccess: () => {
      setContando(false); setValores({});
      setNotice('Conteo guardado. El inventario quedó igual a lo que contaste; la diferencia quedó registrada en los movimientos.');
      void client.invalidateQueries({ queryKey: ['inventario-produccion'] });
    },
  });
  const error = (inventario.error ?? conteo.error) as Error | null;

  return <section className="mx-auto max-w-4xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Inventario de producción</h1>
      <p className="mt-1 text-slate-600">Litros de yogurt terminado por sabor en producción. Sube con cada saborizado y baja con cada traspaso a sucursal. Un conteo físico deja el saldo igual a lo contado.</p>
    </header>
    {inventario.isPending && <p role="status" className="rounded bg-white p-4">Cargando inventario…</p>}
    {error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{error.message}</p>}
    {notice && <p role="status" className="rounded bg-emerald-100 p-4 text-emerald-900">{notice}</p>}
    {inventario.data && !inventario.data.conteoInicialRegistrado && <p className="rounded bg-amber-50 p-4 text-amber-950">Todavía no hay conteo inicial. Cuenta físicamente cada sabor y regístralo para empezar desde un número real.</p>}
    {inventario.data && <section className="space-y-4 rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">Saldo actual</h2>
        {puedeContar && !contando && <button type="button" onClick={() => { setContando(true); setNotice(''); }} className="min-h-11 rounded bg-fuchsia-800 px-4 font-semibold text-white">{inventario.data.conteoInicialRegistrado ? 'Registrar conteo físico' : 'Registrar conteo inicial'}</button>}
      </div>
      {inventario.data.ultimoConteo && <p className="text-sm text-slate-600">Último conteo: {fecha(inventario.data.ultimoConteo.fecha)} por {inventario.data.ultimoConteo.actor}.</p>}
      {contando && <p className="rounded bg-amber-50 p-3 text-sm text-amber-950">Escribe los litros que hay físicamente. Deja vacío un sabor que no contaste; ese sabor no cambia.</p>}
      <ul className="divide-y rounded border">
        {inventario.data.saldos.map((item) => {
          const value = valores[item.saborId] ?? '';
          return <li key={item.saborId} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_10rem_12rem] sm:items-center">
            <span className="font-medium">{item.sabor}{!item.activo && <span className="ml-2 text-xs text-slate-500">(inactivo)</span>}</span>
            <span className={`text-lg font-semibold ${Number(item.litros) < 0 ? 'text-red-800' : ''}`}>{item.litros} L</span>
            {contando && item.activo && <input aria-label={`Litros contados de ${item.sabor}`} inputMode="decimal" placeholder="Litros contados" value={value} aria-invalid={value !== '' && !LITROS.test(value)}
              onChange={(event) => { const next = event.currentTarget.value.trim().replace(',', '.'); setValores((current) => ({ ...current, [item.saborId]: next })); }}
              className="min-h-11 rounded border px-3 aria-[invalid=true]:border-red-700" />}
          </li>;
        })}
      </ul>
      {inventario.data.saldos.some((item) => Number(item.litros) < 0) && <p className="text-sm text-red-800">Un saldo negativo indica que salió más de lo registrado. Haz un conteo físico de ese sabor.</p>}
      {contando && <div className="flex flex-wrap gap-3">
        <button type="button" disabled={!capturados.length || !validos || conteo.isPending} onClick={() => conteo.mutate()} className="min-h-11 rounded bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50">{conteo.isPending ? 'Guardando…' : `Guardar conteo (${capturados.length} sabores)`}</button>
        <button type="button" disabled={conteo.isPending} onClick={() => { setContando(false); setValores({}); }} className="min-h-11 rounded border px-5 font-semibold">Cancelar</button>
      </div>}
    </section>}
    {inventario.data && inventario.data.movimientos.length > 0 && <section className="rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold">Últimos movimientos</h2>
      <ul className="mt-3 divide-y text-sm">
        {inventario.data.movimientos.map((item) => <li key={item.id} className="flex flex-wrap justify-between gap-2 py-2">
          <span>{fecha(item.fecha)} · {item.descripcion}{item.traspasoId ? ` #${item.traspasoId}` : ''}{item.tienda ? ` · ${item.tienda}` : ''} · {item.sabor}{item.actor ? ` · ${item.actor}` : ''}</span>
          <span className={`font-semibold ${item.litros.startsWith('-') ? 'text-red-800' : 'text-emerald-800'}`}>{item.litros.startsWith('-') ? '' : '+'}{item.litros} L</span>
        </li>)}
      </ul>
    </section>}
  </section>;
}
