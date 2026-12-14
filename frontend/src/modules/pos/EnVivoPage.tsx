import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { enVivoApi, NOMBRE_METODO, type DetalleEnVivo, type MetodoPago, type SucursalEnVivo } from '../../shared/api/en-vivo';

const pesos = (valor: string) => `$${Number(valor).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hora = (valor: string | null) => (valor ? new Date(valor).toLocaleTimeString('es-MX', { timeStyle: 'short' }) : '—');
const TURNO = { MATUTINO: 'matutino', VESPERTINO: 'vespertino' } as const;
const ACTUALIZAR_MS = 30_000;

/** «hace 3 min», «hace 2 h» o la hora si fue hace más de un día. */
function hace(valor: string | null, ahora: number) {
  if (!valor) return null;
  const minutos = Math.max(0, Math.round((ahora - new Date(valor).getTime()) / 60_000));
  if (minutos < 1) return 'hace un momento';
  if (minutos < 60) return `hace ${minutos} min`;
  if (minutos < 24 * 60) return `hace ${Math.floor(minutos / 60)} h`;
  return new Date(valor).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
}

function EstadoTablet({ fila, ahora }: { fila: SucursalEnVivo; ahora: number }) {
  if (!fila.tablet) return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Sin tablet</span>;
  return fila.tablet.enLinea
    ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Tablet en línea</span>
    : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">Tablet sin contacto{fila.tablet.ultimoUsoAt ? ` desde ${hace(fila.tablet.ultimoUsoAt, ahora)}` : ''}</span>;
}

function Avisos({ fila }: { fila: SucursalEnVivo }) {
  const avisos: Array<{ texto: string; to: string; urgente?: boolean }> = [];
  if (fila.cancelacionesPorAprobar) avisos.push({ texto: `${fila.cancelacionesPorAprobar} ${fila.cancelacionesPorAprobar === 1 ? 'cancelación por aprobar' : 'cancelaciones por aprobar'}`, to: '/sucursales/cancelaciones', urgente: true });
  const minimos = fila.enMinimo.sabores + fila.enMinimo.insumos;
  if (minimos) avisos.push({ texto: `${minimos} en el mínimo`, to: '/inventario-sucursales/vivo' });
  if (fila.pedidos.porConfirmar) avisos.push({ texto: `${fila.pedidos.porConfirmar} ${fila.pedidos.porConfirmar === 1 ? 'pedido' : 'pedidos'} por confirmar`, to: '/produccion/pedidos-anticipados' });
  if (fila.pedidos.entreganHoy) avisos.push({ texto: `${fila.pedidos.entreganHoy} ${fila.pedidos.entreganHoy === 1 ? 'pedido' : 'pedidos'} para hoy`, to: '/produccion/pedidos-anticipados' });
  if (!avisos.length) return null;
  return <ul className="flex flex-wrap gap-2">
    {avisos.map((aviso) => <li key={aviso.texto}>
      <Link to={aviso.to} onClick={(event) => event.stopPropagation()} className={`inline-flex min-h-9 items-center rounded-full px-3 text-sm font-semibold ${aviso.urgente ? 'bg-red-100 text-red-900' : 'bg-sky-50 text-sky-900'}`}>{aviso.texto}</Link>
    </li>)}
  </ul>;
}

function Caja({ fila, ahora }: { fila: SucursalEnVivo; ahora: number }) {
  if (!fila.caja) return <p className="text-sm text-slate-600">Caja cerrada{fila.hoy.ultimaVentaAt ? ` · última venta ${hace(fila.hoy.ultimaVentaAt, ahora)}` : ''}</p>;
  const { caja } = fila;
  const tarde = caja.cierreProgramadoAt && new Date(caja.cierreProgramadoAt).getTime() < ahora;
  return <div className="space-y-1 text-sm">
    <p><span className="font-semibold">{caja.cajera.nombre}</span>{caja.turnoSucursal ? ` · turno ${TURNO[caja.turnoSucursal]}` : ''} · abrió {hora(caja.abiertoAt)}</p>
    <p className="flex justify-between gap-3"><span>Efectivo que debería haber</span><span className="font-bold tabular-nums">{pesos(caja.efectivoEsperado)}</span></p>
    <p className="text-slate-600">{caja.ventas} {caja.ventas === 1 ? 'venta' : 'ventas'} en el turno · {pesos(caja.totalVentas)}{fila.hoy.ultimaVentaAt ? ` · última ${hace(fila.hoy.ultimaVentaAt, ahora)}` : ''}</p>
    {tarde && <p className="font-semibold text-amber-900">El turno terminó a las {hora(caja.cierreProgramadoAt)} y falta el corte.</p>}
  </div>;
}

function Tarjeta({ fila, ahora, onAbrir }: { fila: SucursalEnVivo; ahora: number; onAbrir: () => void }) {
  return <article className="flex flex-col gap-3 rounded-xl bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h2 className="text-lg font-bold">{fila.sucursal.nombre}</h2>
      <EstadoTablet fila={fila} ahora={ahora} />
    </div>
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-sm text-slate-600">Venta de hoy · {fila.hoy.tickets} {fila.hoy.tickets === 1 ? 'ticket' : 'tickets'}</span>
      <span className="text-2xl font-bold tabular-nums">{pesos(fila.hoy.ventaNeta)}</span>
    </div>
    <Caja fila={fila} ahora={ahora} />
    <Avisos fila={fila} />
    <button type="button" onClick={onAbrir} className="mt-auto min-h-11 rounded border border-slate-300 font-semibold">Ver detalle</button>
  </article>;
}

function Detalle({ sucursalId, onVolver }: { sucursalId: number; onVolver: () => void }) {
  const detalle = useQuery({ queryKey: ['en-vivo', sucursalId], queryFn: () => enVivoApi.detalle(sucursalId), refetchInterval: ACTUALIZAR_MS });
  // «hace N min» se cuenta desde la última actualización de la consulta.
  const ahora = detalle.dataUpdatedAt;
  const d: DetalleEnVivo | undefined = detalle.data;
  return <section className="mx-auto max-w-3xl space-y-4 px-4 py-6">
    <button type="button" onClick={onVolver} className="min-h-11 rounded border px-4 font-semibold">← Todas las sucursales</button>
    {detalle.isPending && <p role="status" className="rounded bg-white p-4">Cargando…</p>}
    {detalle.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{detalle.error.message}</p>}
    {d && <>
      <header className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h1 className="text-2xl font-bold">{d.sucursal.nombre}</h1>
          <EstadoTablet fila={d} ahora={ahora} />
        </div>
        <Caja fila={d} ahora={ahora} />
        <Avisos fila={d} />
      </header>
      <section className="space-y-2 rounded-xl bg-white p-5 shadow-sm" aria-label="Venta de hoy">
        <h2 className="text-lg font-bold">Venta de hoy</h2>
        <p className="flex justify-between text-lg"><span>{d.hoy.tickets} {d.hoy.tickets === 1 ? 'ticket' : 'tickets'}</span><span className="font-bold tabular-nums">{pesos(d.hoy.ventaNeta)}</span></p>
        <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          {(Object.keys(NOMBRE_METODO) as MetodoPago[]).map((m) => <li key={m} className="rounded bg-slate-50 p-2"><span className="block text-slate-600">{NOMBRE_METODO[m]}</span><span className="font-semibold tabular-nums">{pesos(d.hoy.porMetodo[m])}</span></li>)}
        </ul>
        {d.hoy.canceladas > 0 && <p className="text-sm text-slate-600">{d.hoy.canceladas} {d.hoy.canceladas === 1 ? 'cancelada' : 'canceladas'} por {pesos(d.hoy.totalCancelado)} (no cuentan en la venta)</p>}
        <Link to="/sucursales/reporte-ventas" className="inline-block text-sm font-semibold text-sky-800 underline">Ver el reporte de ventas</Link>
      </section>
      {(d.minimos.sabores.length > 0 || d.minimos.insumos.length > 0) && <section className="space-y-2 rounded-xl bg-white p-5 shadow-sm" aria-label="En el mínimo">
        <h2 className="text-lg font-bold">En el mínimo</h2>
        <ul className="space-y-1 text-sm">
          {d.minimos.sabores.map((s) => <li key={s.sabor} className="flex justify-between"><span>{s.sabor}</span><span className="tabular-nums">{Number(s.saldo)} L (mínimo {Number(s.minimo)})</span></li>)}
          {d.minimos.insumos.map((i) => <li key={i.insumo} className="flex justify-between"><span>{i.insumo}</span><span className="tabular-nums">{i.saldo} pzas (mínimo {i.minimo})</span></li>)}
        </ul>
      </section>}
      <section className="space-y-3" aria-label="Últimos tickets">
        <h2 className="text-lg font-bold">Últimos tickets de hoy</h2>
        {!d.ultimosTickets.length && <p className="rounded bg-white p-4 text-slate-600">Todavía no hay ventas hoy.</p>}
        {d.ultimosTickets.map((t) => <article key={t.id} className={`space-y-1 rounded-xl bg-white p-4 text-sm shadow-sm ${t.cancelada ? 'opacity-70' : ''}`}>
          <div className="flex flex-wrap justify-between gap-2">
            <p className="font-semibold">Ticket {t.folio} · {hora(t.vendidaAt)} · {t.cajera}{t.sinConexion ? ' · sin internet' : ''}</p>
            <p className={`font-bold tabular-nums ${t.cancelada ? 'line-through' : ''}`}>{pesos(t.total)}</p>
          </div>
          <ul>
            {t.renglones.map((r, i) => <li key={i} className="flex justify-between gap-3"><span>{r.cantidad} × {r.producto}{r.sabor ? ` · ${r.sabor}${r.sabor2 ? ` / ${r.sabor2}` : ''}` : ''}{r.esRegalo ? ' (regalo)' : ''}</span><span className="tabular-nums">{pesos(r.importe)}</span></li>)}
          </ul>
          {Number(t.descuento) > 0 && <p className="text-slate-600">Promoción 2x1 hielitos −{pesos(t.descuento)}</p>}
          <p className="text-slate-600">{t.pagos.map((p) => `${NOMBRE_METODO[p.metodo]} ${pesos(p.monto)}`).join(' + ')}</p>
          {t.cancelada && <p className="font-semibold text-red-900">Cancelada: {t.motivoCancelacion}</p>}
        </article>)}
      </section>
    </>}
  </section>;
}

/**
 * Vista remota de los dueños: cada sucursal ahora mismo (tablet, caja abierta con el efectivo que debería haber, venta
 * del día y avisos), con el detalle de una sucursal y sus últimos tickets. Solo lectura; se actualiza cada 30 segundos.
 */
export function EnVivoPage() {
  const [params, setParams] = useSearchParams();
  const sucursalId = Number(params.get('sucursal')) || null;
  const resumen = useQuery({ queryKey: ['en-vivo'], queryFn: enVivoApi.resumen, refetchInterval: ACTUALIZAR_MS, enabled: !sucursalId });
  const ahora = resumen.dataUpdatedAt;
  if (sucursalId) return <Detalle sucursalId={sucursalId} onVolver={() => setParams({})} />;
  const total = (resumen.data?.sucursales ?? []).reduce((suma, fila) => suma + Number(fila.hoy.ventaNeta), 0);
  return <section className="mx-auto max-w-6xl space-y-5 px-4 py-6">
    <header className="space-y-1 rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-2xl font-bold">Sucursales en vivo</h1>
        {resumen.data && <p className="text-lg">Hoy: <span className="font-bold tabular-nums">{pesos(total.toFixed(2))}</span></p>}
      </div>
      <p className="text-sm text-slate-600">Lo que pasa ahora en cada sucursal. Se actualiza sola cada 30 segundos{resumen.data ? ` · ${hora(resumen.data.actualizadoAt)}` : ''}. La venta de hoy no incluye las canceladas.</p>
    </header>
    {resumen.isPending && <p role="status" className="rounded bg-white p-4">Cargando…</p>}
    {resumen.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{resumen.error.message}</p>}
    {resumen.data && !resumen.data.sucursales.length && <p className="rounded bg-white p-4 text-slate-600">No hay sucursales activas.</p>}
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {resumen.data?.sucursales.map((fila) => <Tarjeta key={fila.sucursal.id} fila={fila} ahora={ahora} onAbrir={() => setParams({ sucursal: String(fila.sucursal.id) })} />)}
    </div>
  </section>;
}
