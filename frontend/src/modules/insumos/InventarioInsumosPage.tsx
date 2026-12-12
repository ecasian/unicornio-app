import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useOutletContext } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { insumosApi } from '../../shared/api/insumos';
import { requiereUbicacion, ubicacionSiRequiere } from '../../shared/ubicacion';

const ENTERO = /^\d{1,7}$/;
const fecha = (valor: string) => new Date(valor).toLocaleString('es-MX');
const enPaquetes = (piezas: number, porPaquete: number | null) =>
  porPaquete && piezas > 0 ? ` · ${Math.floor(piezas / porPaquete)} paq.${piezas % porPaquete ? ` + ${piezas % porPaquete}` : ''}` : '';

/**
 * Inventario de insumos de producción en piezas: conteo inicial y conteos físicos; las entradas llegan
 * por Compras.
 * Registrar exige estar en producción (se pide la ubicación del celular), salvo al administrador general.
 */
export function InventarioInsumosPage() {
  const user = useOutletContext<AuthUser | undefined>();
  const puedeRegistrar = Boolean(user?.permissions?.includes('insumos:manage'));
  const client = useQueryClient();
  const inventario = useQuery({ queryKey: ['inventario-insumos'], queryFn: insumosApi.inventario });
  const [modo, setModo] = useState<'ver' | 'conteo'>('ver');
  const [valores, setValores] = useState<Record<number, string>>({});
  const [aviso, setAviso] = useState('');
  const datos = inventario.data;
  const activos = datos?.saldos.filter((i) => i.activo) ?? [];
  const capturados = activos.filter((i) => (valores[i.insumoId] ?? '') !== '');
  const validos = capturados.every((i) => ENTERO.test(valores[i.insumoId]));
  const conteo = useMutation({
    mutationFn: async () => insumosApi.conteo(capturados.map((i) => ({ insumoId: i.insumoId, piezas: Number(valores[i.insumoId]) })), await ubicacionSiRequiere(user)),
    onSuccess: () => {
      setModo('ver'); setValores({});
      setAviso('Conteo guardado. El inventario quedó igual a lo que contaste; la diferencia quedó en los movimientos.');
      void client.invalidateQueries({ queryKey: ['inventario-insumos'] });
    },
  });
  const cambiarModo = (siguiente: typeof modo) => { setModo(siguiente); setAviso(''); setValores({}); };

  return <section className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Insumos de producción</h1>
        <p className="mt-1 text-slate-600">Piezas en el almacén de producción. Suben con las compras de insumos (en Producción → Compras); un conteo físico deja el saldo igual a lo contado.</p>
      </div>
      {puedeRegistrar && datos && modo === 'ver' && <div className="flex flex-wrap gap-2">
        {datos.conteoInicialRegistrado && user?.permissions?.includes('compras:manage') && <Link to="/produccion/compras" className="inline-flex min-h-11 items-center rounded-lg bg-emerald-700 px-4 font-semibold text-white">Registrar compra</Link>}
        <button type="button" onClick={() => cambiarModo('conteo')} className="min-h-11 rounded-lg bg-fuchsia-800 px-4 font-semibold text-white">{datos.conteoInicialRegistrado ? 'Registrar conteo físico' : 'Registrar conteo inicial'}</button>
      </div>}
    </header>
    {puedeRegistrar && requiereUbicacion(user) && <p className="text-sm text-slate-500">Para registrar conteos debes estar en producción: se pedirá la ubicación de tu celular.</p>}
    {inventario.isPending && <p role="status" className="text-slate-600">Cargando inventario…</p>}
    {inventario.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">{inventario.error.message}</p>}
    {aviso && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900">{aviso}</p>}
    {datos && !datos.conteoInicialRegistrado && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Todavía no hay conteo inicial. Cuenta físicamente cada insumo y regístralo; después las compras de insumos se sumarán al inventario.</p>}
    {datos && !datos.saldos.length && <p className="rounded-lg bg-slate-50 p-3 text-slate-700">No hay insumos dados de alta. Agrégalos en Configuración → Insumos.</p>}

    {datos && datos.saldos.length > 0 && <section aria-label="Saldo de insumos" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      {modo === 'conteo' && <p className="border-b border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Escribe las piezas que hay físicamente. Deja vacío un insumo que no contaste; ese no cambia.</p>}
      <ul className="divide-y divide-slate-100">
        {datos.saldos.map((item) => {
          const valor = valores[item.insumoId] ?? '';
          return <li key={item.insumoId} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_12rem_11rem] sm:items-center">
            <span className="font-medium text-slate-900">{item.insumo}{!item.activo && <span className="ml-2 text-xs text-slate-500">(inactivo)</span>}
              {item.bajoMinimo && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Bajo el mínimo ({item.minimoProduccion})</span>}</span>
            <span className={`tabular-nums ${item.piezas < 0 ? 'font-semibold text-red-800' : 'text-slate-800'}`}><strong>{item.piezas}</strong> pzas<span className="text-sm text-slate-500">{enPaquetes(item.piezas, item.piezasPorPaquete)}</span></span>
            {modo === 'conteo' && item.activo && <input aria-label={`Piezas contadas de ${item.insumo}`} inputMode="numeric" placeholder="Piezas contadas" value={valor} aria-invalid={valor !== '' && !ENTERO.test(valor)}
              onChange={(e) => { const v = e.currentTarget.value.trim(); setValores((actual) => ({ ...actual, [item.insumoId]: v })); }}
              className="min-h-11 rounded-lg border border-slate-300 px-3 aria-[invalid=true]:border-red-700" />}
          </li>;
        })}
      </ul>
      {modo === 'conteo' && <div className="flex flex-wrap gap-3 border-t border-slate-200 p-4">
        <button type="button" disabled={!capturados.length || !validos || conteo.isPending} onClick={() => conteo.mutate()} className="min-h-11 rounded-lg bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50">{conteo.isPending ? 'Guardando…' : `Guardar conteo (${capturados.length} insumos)`}</button>
        <button type="button" disabled={conteo.isPending} onClick={() => cambiarModo('ver')} className="min-h-11 rounded-lg border border-slate-300 px-5 font-semibold">Cancelar</button>
        {conteo.error && <p role="alert" className="w-full text-sm text-red-800">{conteo.error.message}</p>}
      </div>}
    </section>}
    {datos?.ultimoConteo && <p className="text-sm text-slate-600">Último conteo: {fecha(datos.ultimoConteo.fecha)} por {datos.ultimoConteo.actor}.</p>}

    {datos && datos.movimientos.length > 0 && <section aria-label="Últimos movimientos de insumos" className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Últimos movimientos</h2>
      <ul className="mt-2 divide-y divide-slate-100 text-sm">
        {datos.movimientos.map((m) => <li key={m.id} className="flex flex-wrap justify-between gap-2 py-2">
          <span>{fecha(m.fecha)} · {m.descripcion}{m.traspasoId ? ` #${m.traspasoId}` : ''} · {m.insumo} · {m.actor}{m.nota ? ` · «${m.nota}»` : ''}</span>
          <span className={`font-semibold tabular-nums ${m.piezas < 0 ? 'text-red-800' : 'text-emerald-800'}`}>{m.piezas > 0 ? '+' : ''}{m.piezas} pzas</span>
        </li>)}
      </ul>
    </section>}
  </section>;
}
