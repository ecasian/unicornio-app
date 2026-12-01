import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { queProducirApi } from '../../shared/api/que-producir';

const fechaLarga = (fecha: string) => new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${fecha}T12:00:00Z`));
const fechaCorta = (fecha: string) => new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${fecha}T12:00:00Z`));
const litros = (valor: string) => `${valor} L`;
const nombresOmitidos = { tiendas: 'pedidos de tiendas', sucursales: 'abastecimiento de sucursales', anticipados: 'pedidos anticipados' };

function Resumen({ titulo, valor, detalle, enlace }: { titulo: string; valor: string; detalle: string; enlace: { to: string; texto: string } }) {
  return <div className="rounded-xl border border-slate-200 bg-white p-4">
    <p className="text-xs font-medium text-slate-500">{titulo}</p>
    <p className="mt-1 text-xl font-semibold text-slate-900">{valor}</p>
    <p className="text-sm text-slate-600">{detalle}</p>
    <Link to={enlace.to} className="mt-2 inline-block text-sm font-semibold text-fuchsia-800 hover:underline">{enlace.texto} →</Link>
  </div>;
}

/**
 * Qué producir el día elegido (hoy por defecto): pedidos de tiendas visitadas el día anterior,
 * abastecimiento aprobado de sucursales para ese día y pedidos anticipados que se entregan al día
 * siguiente. Solo lectura: cada detalle se revisa o se decide en su propia pantalla.
 */
export function QueProducirPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const fecha = searchParams.get('fecha') ?? undefined;
  const consulta = useQuery({ queryKey: ['que-producir', fecha ?? 'hoy'], queryFn: () => queProducirApi.get(fecha), refetchInterval: 60_000 });
  const datos = consulta.data;
  const elegirFecha = (valor: string) => setSearchParams(valor ? { fecha: valor } : {}, { replace: true });
  return <section className="mx-auto max-w-6xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">¿Qué producir?</h1>
        {datos && <p className="mt-1 text-slate-600 first-letter:uppercase">{fechaLarga(datos.fecha)}</p>}
      </div>
      <label className="grid gap-1 text-sm font-medium">Día de producción
        <input type="date" value={fecha ?? datos?.fecha ?? ''} onChange={(event) => elegirFecha(event.currentTarget.value)} className="min-h-11 rounded-lg border border-slate-300 px-3" />
      </label>
    </header>
    {consulta.isPending && <p role="status" className="text-slate-600">Calculando qué producir…</p>}
    {consulta.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
      <span>No se pudo calcular qué producir. {consulta.error.message}</span>
      <button type="button" onClick={() => void consulta.refetch()} className="min-h-10 rounded-lg border border-red-200 px-3 text-sm font-semibold">Reintentar</button>
    </div>}
    {datos && <>
      <p className="text-sm text-slate-600">
        Junta los pedidos de tiendas visitadas el {fechaCorta(datos.fechaVisitasTiendas)}, el abastecimiento aprobado de sucursales para el {fechaCorta(datos.fecha)} y los pedidos anticipados que se entregan el {fechaCorta(datos.fechaEntregaAnticipados)}.
      </p>
      {datos.omitidos.length > 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        Tu cuenta no puede ver {datos.omitidos.map((clave) => nombresOmitidos[clave]).join(' ni ')}; el total no los incluye.
      </p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {datos.tiendas && <Resumen titulo="Pedidos de tiendas" valor={litros(datos.tiendas.litros)} detalle={`${datos.tiendas.tiendas} ${datos.tiendas.tiendas === 1 ? 'tienda' : 'tiendas'} con pedido`} enlace={{ to: `/produccion?fecha=${datos.fechaVisitasTiendas}`, texto: 'Ver por tienda' }} />}
        {datos.sucursales && <Resumen titulo="Abastecimiento de sucursales" valor={litros(datos.sucursales.litros)}
          detalle={`${datos.sucursales.aprobadas} aprobadas · ${datos.sucursales.pendientes + datos.sucursales.requiereRevision} por revisar · ${datos.sucursales.sinPropuesta} sin propuesta`}
          enlace={{ to: `/produccion/abastecimiento-sucursales?fecha=${datos.fecha}`, texto: 'Ver por sucursal' }} />}
        {datos.anticipados && <Resumen titulo="Pedidos anticipados" valor={`${datos.anticipados.pedidos} ${datos.anticipados.pedidos === 1 ? 'pedido' : 'pedidos'}`}
          detalle={datos.anticipados.porConfirmar ? `${datos.anticipados.porConfirmar} por confirmar para esa entrega` : 'Todos confirmados'}
          enlace={{ to: '/produccion/pedidos-anticipados', texto: 'Ver calendario' }} />}
      </div>
      <section aria-labelledby="total-por-sabor" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 id="total-por-sabor" className="border-b border-slate-200 px-5 py-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Total por sabor</h2>
        {datos.totalPorSabor.length === 0 ? <p className="px-5 py-4 text-slate-600">No hay pedidos de tiendas ni abastecimiento aprobado para este día.</p> : <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr><th className="px-5 py-2 font-medium">Sabor</th><th className="px-3 py-2 text-right font-medium">Tiendas 1 L</th><th className="px-3 py-2 text-right font-medium">Tiendas ½ L</th><th className="px-3 py-2 text-right font-medium">Tiendas</th><th className="px-3 py-2 text-right font-medium">Sucursales</th><th className="px-5 py-2 text-right font-medium">Total</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {datos.totalPorSabor.map((fila) => <tr key={fila.saborId}>
                <td className="px-5 py-2 font-medium text-slate-900">{fila.sabor}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fila.tiendasLitro}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fila.tiendasMedioLitro}</td>
                <td className="px-3 py-2 text-right tabular-nums">{litros(fila.tiendasLitros)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{litros(fila.sucursalesLitros)}</td>
                <td className="px-5 py-2 text-right font-semibold tabular-nums">{litros(fila.totalLitros)}</td>
              </tr>)}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50"><tr><td colSpan={5} className="px-5 py-2 font-semibold">Total</td><td className="px-5 py-2 text-right font-semibold tabular-nums">{litros(datos.totalLitros)}</td></tr></tfoot>
          </table>
        </div>}
      </section>
      {datos.anticipados && <section aria-labelledby="anticipados-por-producto" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 id="anticipados-por-producto" className="border-b border-slate-200 px-5 py-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Pedidos anticipados confirmados · aparte del total</h2>
        {datos.anticipados.productos.length === 0 ? <p className="px-5 py-4 text-slate-600">No hay pedidos anticipados confirmados para esa entrega.</p> : <ul className="divide-y divide-slate-100">
          {datos.anticipados.productos.map((p) => <li key={`${p.producto}:${p.sabor ?? ''}`} className="flex justify-between gap-3 px-5 py-2 text-sm">
            <span>{p.producto}{p.sabor ? ` · ${p.sabor}` : ''}</span><span className="font-semibold tabular-nums">{p.cantidad}</span>
          </li>)}
        </ul>}
      </section>}
    </>}
  </section>;
}
