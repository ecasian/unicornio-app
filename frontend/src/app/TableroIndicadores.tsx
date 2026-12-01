import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { tableroApi, type LiderTablero, type PeriodoTablero } from '../shared/api/tablero';

const periodos: { id: PeriodoTablero; label: string }[] = [
  { id: 'HOY', label: 'Hoy' },
  { id: 'SIETE_DIAS', label: '7 días' },
  { id: 'MES', label: 'Mes' },
  { id: 'ANIO', label: 'Año' },
];

const pesos = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (valor: string) => pesos.format(Number(valor));
const litros = (valor: string) => `${valor} L`;
/** Zona horaria de negocio que devuelve el backend (BUSINESS_TIMEZONE), con nombre amigable para la de por defecto. */
const zonaLegible = (timezone: string) => (timezone === 'America/Mexico_City' ? 'hora de la Ciudad de México' : `hora de ${timezone.split('/').pop()?.replaceAll('_', ' ') ?? timezone} (${timezone})`);
const fechaCorta = (fecha: string) => new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${fecha}T00:00:00Z`));

function Indicador({ etiqueta, lider, formato, vacio }: { etiqueta: string; lider: LiderTablero; formato: (valor: string) => string; vacio: string }) {
  return <div className="min-w-0 rounded-lg bg-slate-50 px-4 py-3">
    <dt className="text-xs font-medium text-slate-500">{etiqueta}</dt>
    {lider ? <dd className="mt-1">
      <span className="block truncate font-semibold text-slate-900" title={lider.nombre}>{lider.nombre}</span>
      <span className="block text-sm text-slate-600">{formato(lider.valor)}</span>
    </dd> : <dd className="mt-1 text-sm text-slate-500">{vacio}</dd>}
  </div>;
}

/** Tablero del inicio (solo ADMIN_GENERAL): indicadores del periodo elegido, hoy por defecto. */
export function TableroIndicadores() {
  const [periodo, setPeriodo] = useState<PeriodoTablero>('HOY');
  const tablero = useQuery({ queryKey: ['tablero', periodo], queryFn: () => tableroApi.indicadores(periodo), refetchInterval: 60_000, placeholderData: (previo) => previo });
  const datos = tablero.data;
  return <section aria-labelledby="tablero-titulo" className="rounded-xl border border-slate-200 bg-white">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
      <h2 id="tablero-titulo" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Tablero</h2>
      <div role="group" aria-label="Periodo del tablero" className="inline-flex rounded-lg bg-slate-100 p-0.5">
        {periodos.map((opcion) => <button key={opcion.id} type="button" aria-pressed={periodo === opcion.id} onClick={() => setPeriodo(opcion.id)}
          className={`min-h-9 rounded-md px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700 ${periodo === opcion.id ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
          {opcion.label}
        </button>)}
      </div>
    </div>
    <div className="p-5">
      {tablero.isPending && <p role="status" className="text-slate-600">Calculando indicadores…</p>}
      {tablero.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-red-900">
        <span>No se pudo cargar el tablero. {tablero.error.message}</span>
        <button type="button" onClick={() => void tablero.refetch()} className="min-h-10 rounded-lg border border-red-200 px-3 text-sm font-semibold">Reintentar</button>
      </div>}
      {datos && <>
        <p className="text-xs text-slate-500">{datos.desde === datos.hasta ? fechaCorta(datos.hasta) : `${fechaCorta(datos.desde)} – ${fechaCorta(datos.hasta)}`} · {zonaLegible(datos.timezone)}</p>
        <dl className={`mt-3 grid gap-3 sm:grid-cols-2 ${tablero.isFetching && tablero.isPlaceholderData ? 'opacity-60' : ''}`}>
          <div className="rounded-lg bg-fuchsia-50 px-4 py-3">
            <dt className="text-xs font-medium text-fuchsia-900">Venta de sucursales</dt>
            <dd className="mt-1"><span className="block text-xl font-semibold text-fuchsia-950">{dinero(datos.ventaTotal)}</span><span className="block text-sm text-fuchsia-900">{datos.ventas} {datos.ventas === 1 ? 'venta' : 'ventas'}</span></dd>
          </div>
          <div className="rounded-lg bg-amber-50 px-4 py-3">
            <dt className="text-xs font-medium text-amber-900">Pedidos anticipados por entregar</dt>
            <dd className="mt-1"><span className="block text-xl font-semibold text-amber-950">{datos.pedidosPorEntregar.total}</span><span className="block text-sm text-amber-900">{datos.pedidosPorEntregar.paraHoy} para hoy</span></dd>
          </div>
          <Indicador etiqueta="Sucursal con más venta" lider={datos.sucursalMasVenta} formato={dinero} vacio="Sin sucursales con caja" />
          <Indicador etiqueta="Sucursal con menos venta" lider={datos.sucursalMenosVenta} formato={dinero} vacio="Se necesitan dos sucursales con caja" />
          <Indicador etiqueta="Cajera con más venta" lider={datos.cajeraMasVenta} formato={dinero} vacio="Sin ventas en el periodo" />
          <Indicador etiqueta="Sabor más vendido" lider={datos.saborMasVendido} formato={litros} vacio="Sin ventas en el periodo" />
          <Indicador etiqueta="Tienda con más reposición" lider={datos.tiendaMasReposicion} formato={litros} vacio="Sin visitas en el periodo" />
          <Indicador etiqueta="Tienda con menos reposición" lider={datos.tiendaMenosReposicion} formato={litros} vacio="Se necesitan dos tiendas visitadas" />
        </dl>
      </>}
    </div>
  </section>;
}
