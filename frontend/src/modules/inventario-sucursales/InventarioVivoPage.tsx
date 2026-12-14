import { useQuery } from '@tanstack/react-query';
import { NOMBRE_CLASE } from '../../shared/api/insumos';
import { useSearchParams } from 'react-router';
import { inventarioSucursalesApi, type InventarioVivoDetalle, type TipoMovimientoVivo } from '../../shared/api/inventario-sucursales';

const ETIQUETA_MOVIMIENTO: Record<TipoMovimientoVivo, string> = {
  CONTEO_INICIAL: 'Conteo inicial',
  TRASPASO_RECIBIDO: 'Traspaso recibido',
  VENTA: 'Venta',
  CANCELACION_VENTA: 'Cancelación de venta',
  AJUSTE_CONTEO: 'Ajuste por conteo',
};
const fechaHora = (valor: string) => new Date(valor).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'short' });
const conSigno = (litros: string) => (Number(litros) > 0 ? `+${litros}` : litros);

function origen(mov: InventarioVivoDetalle['movimientos'][number]): string {
  if (mov.venta) return `Folio ${mov.venta.folio}${mov.venta.sinConexion ? ' · sin internet' : ''}${mov.tipo === 'AJUSTE_CONTEO' ? ' · llegó después del cierre' : ''}`;
  if (mov.traspasoId) return `Traspaso #${mov.traspasoId}`;
  if (mov.reporte) return `Cierre ${mov.reporte.fecha}${mov.reporte.turno ? ` · ${mov.reporte.turno === 'MATUTINO' ? 'matutino' : 'vespertino'}` : ''}`;
  return '';
}

/** Inventario de yogurt en tiempo real por sucursal: saldo por sabor, lo ocurrido desde el último cierre y movimientos. */
export function InventarioVivoPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const sucursalId = Number(searchParams.get('sucursalId')) || null;
  const resumen = useQuery({ queryKey: ['inventario-vivo'], queryFn: inventarioSucursalesApi.vivo, refetchInterval: 30_000 });
  const detalle = useQuery({
    queryKey: ['inventario-vivo', sucursalId], queryFn: () => inventarioSucursalesApi.vivoSucursal(sucursalId!), enabled: Boolean(sucursalId), refetchInterval: 30_000,
  });
  const error = (resumen.error || detalle.error) as Error | null;
  const elegir = (id: number) => setSearchParams(new URLSearchParams({ sucursalId: String(id) }), { replace: true });

  return <section className="mx-auto max-w-5xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Inventario en vivo</h1>
      <p className="mt-1 text-slate-600">Litros de yogurt por sabor en cada sucursal. Empieza con su primer cierre por turno; después suman los traspasos recibidos, restan las ventas de la caja y cada cierre ajusta contra lo contado. Se actualiza cada 30 segundos.</p>
    </header>
    {resumen.isPending && <p role="status" className="rounded bg-white p-4">Cargando inventario…</p>}
    {error && <div role="alert" className="rounded bg-red-100 p-4 text-red-900"><p>{error.message}</p><button type="button" onClick={() => { void resumen.refetch(); if (sucursalId) void detalle.refetch(); }} className="mt-2 min-h-11 rounded bg-red-800 px-4 font-semibold text-white">Reintentar</button></div>}
    {resumen.data && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {resumen.data.sucursales.map((sucursal) => <button key={sucursal.id} type="button" aria-pressed={sucursal.id === sucursalId} onClick={() => elegir(sucursal.id)}
        className={`rounded-xl border-2 bg-white p-4 text-left shadow-sm ${sucursal.id === sucursalId ? 'border-emerald-700' : 'border-transparent'}`}>
        <span className="block font-bold">{sucursal.nombre}</span>
        {sucursal.iniciado
          ? <span className="mt-1 block text-sm text-slate-600">{sucursal.totalLitros} L en total{sucursal.negativos || sucursal.enMinimo ? '' : ' · sin alertas'}</span>
          : <span className="mt-1 block text-sm text-amber-800">Arranca con su primer cierre por turno</span>}
        {sucursal.negativos > 0 && <span className="mt-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-900">{sucursal.negativos} {sucursal.negativos === 1 ? 'sabor' : 'sabores'} en negativo</span>}
        {(sucursal.enMinimo ?? 0) > 0 && <span className="ml-1 mt-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{sucursal.enMinimo} en el mínimo</span>}
      </button>)}
    </div>}
    {!sucursalId && resumen.data && <p role="status" className="rounded bg-white p-4 text-slate-600">Elige una sucursal para ver su detalle.</p>}
    {sucursalId && detalle.isPending && <p role="status" className="rounded bg-white p-4">Cargando sucursal…</p>}
    {detalle.data && <Detalle data={detalle.data} />}
  </section>;
}

function Insumos({ data }: { data: InventarioVivoDetalle }) {
  const { insumos } = data;
  if (!insumos.lista.length) return null;
  return <section aria-label="Insumos de la sucursal" className="rounded-xl bg-white p-5 shadow-sm">
    <h2 className="text-lg font-bold">Insumos y artículos (piezas)</h2>
    {!insumos.iniciado
      ? <p className="mt-1 text-sm text-amber-900">Los insumos arrancan con el primer conteo de insumos de un cierre de turno en la tablet.</p>
      : <p className="mt-1 text-sm text-slate-600">Cada venta descuenta la receta de sus productos y cada hielito el de su sabor; el conteo de cada cierre ajusta el saldo a lo contado.</p>}
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead><tr className="border-b text-left text-slate-600">
          <th className="py-2 pr-3 font-semibold">Insumo</th><th className="py-2 pr-3 text-right font-semibold">Último conteo</th><th className="py-2 pr-3 text-right font-semibold">Ajuste del conteo</th>
          <th className="py-2 pr-3 text-right font-semibold">Recibido</th><th className="py-2 pr-3 text-right font-semibold">Vendido</th><th className="py-2 pr-3 text-right font-semibold">Cancelado</th><th className="py-2 pr-3 text-right font-semibold">Mín. – máx.</th><th className="py-2 text-right font-semibold">Saldo</th>
        </tr></thead>
        <tbody>{insumos.lista.map((i) => <tr key={i.insumoId} className={`border-b ${i.negativo ? 'bg-red-50' : i.bajoMinimo ? 'bg-amber-50' : ''}`}>
          <td className="py-2 pr-3">{i.insumo}{i.clase !== 'INSUMO' && <span className="ml-2 rounded bg-slate-100 px-2 text-xs text-slate-700">{NOMBRE_CLASE[i.clase]}</span>}{i.bajoMinimo && <span className="ml-2 rounded bg-amber-100 px-2 text-xs font-semibold text-amber-900">En el mínimo</span>}{i.conteoAt && <span className="block text-xs text-slate-500">{fechaHora(i.conteoAt)}</span>}</td>
          <td className="py-2 pr-3 text-right">{i.contado ?? '—'}</td>
          <td className={`py-2 pr-3 text-right ${i.ajusteUltimoConteo < 0 ? 'text-red-800' : ''}`}>{i.ajusteUltimoConteo > 0 ? '+' : ''}{i.ajusteUltimoConteo}</td>
          <td className="py-2 pr-3 text-right">{i.recibido}</td>
          <td className="py-2 pr-3 text-right">{i.vendido}</td>
          <td className="py-2 pr-3 text-right">{i.cancelado}</td>
          <td className="py-2 pr-3 text-right">{i.minimo !== null ? `${i.minimo} – ${i.maximo}` : '—'}</td>
          <td className={`py-2 text-right font-bold ${i.negativo ? 'text-red-800' : ''}`}>{i.saldo}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

function Detalle({ data }: { data: InventarioVivoDetalle }) {
  if (!data.iniciado) {
    return <>
      <p role="status" className="rounded bg-amber-50 p-4 text-amber-950">{data.sucursal.nombre} todavía no tiene inventario en vivo: arranca cuando se confirme su primer cierre por turno.</p>
      <Insumos data={data} />
    </>;
  }
  return <>
    <section className="rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold">{data.sucursal.nombre}</h2>
      <p className="mt-1 text-sm text-slate-600">Inventario en vivo desde {data.inicioAt ? fechaHora(data.inicioAt) : ''}. Un saldo negativo no bloquea la venta: indica que falta registrar un traspaso o que el conteo fue menor.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="border-b text-left text-slate-600">
            <th className="py-2 pr-3 font-semibold">Sabor</th><th className="py-2 pr-3 text-right font-semibold">Último conteo</th><th className="py-2 pr-3 text-right font-semibold">Ajuste del conteo</th>
            <th className="py-2 pr-3 text-right font-semibold">Recibido</th><th className="py-2 pr-3 text-right font-semibold">Vendido</th><th className="py-2 pr-3 text-right font-semibold">Cancelado</th><th className="py-2 text-right font-semibold">Saldo</th>
          </tr></thead>
          <tbody>{data.sabores.map((sabor) => <tr key={sabor.saborId} className={`border-b ${sabor.negativo ? 'bg-red-50' : sabor.enMinimo ? 'bg-amber-50' : ''}`}>
            <td className="py-2 pr-3">{sabor.sabor}{sabor.enMinimo && <span className="ml-2 rounded bg-amber-100 px-2 text-xs font-semibold text-amber-900">En el mínimo ({sabor.minimoLitros} L)</span>}{sabor.conteoAt && <span className="block text-xs text-slate-500">{fechaHora(sabor.conteoAt)}</span>}</td>
            <td className="py-2 pr-3 text-right">{sabor.contado ?? '—'}</td>
            <td className={`py-2 pr-3 text-right ${Number(sabor.ajusteUltimoConteo) < 0 ? 'text-red-800' : ''}`}>{conSigno(sabor.ajusteUltimoConteo)}</td>
            <td className="py-2 pr-3 text-right">{sabor.recibido}</td>
            <td className="py-2 pr-3 text-right">{sabor.vendido}</td>
            <td className="py-2 pr-3 text-right">{sabor.cancelado}</td>
            <td className={`py-2 text-right font-bold ${sabor.negativo ? 'text-red-800' : ''}`}>{sabor.saldo} L{sabor.negativo && <span className="sr-only"> (negativo)</span>}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>
    <Insumos data={data} />
    <section className="rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold">Movimientos recientes</h2>
      <ul className="mt-2 divide-y">{data.movimientos.map((mov) => <li key={mov.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
        <span><strong>{ETIQUETA_MOVIMIENTO[mov.tipo]}</strong> · {mov.sabor.nombre}<span className="block text-xs text-slate-500">{fechaHora(mov.ocurridoAt)}{origen(mov) ? ` · ${origen(mov)}` : ''}</span></span>
        <span className={`font-semibold ${Number(mov.litros) < 0 ? 'text-red-800' : 'text-emerald-800'}`}>{conSigno(mov.litros)} L</span>
      </li>)}</ul>
    </section>
  </>;
}
