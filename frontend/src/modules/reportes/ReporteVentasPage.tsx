import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { PERIODOS, rangoDePeriodo, type Periodo } from './periodos';
import { reporteVentasApi, type FiltrosReporteVentas, type MetodoPago, type ReporteVentas, type TicketResumen } from '../../shared/api/reporte-ventas';

const pesos = (valor: string | number) => Number(valor).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const METODOS: Record<MetodoPago, string> = { EFECTIVO: 'Efectivo', TARJETA_CREDITO: 'Tarjeta de crédito', TARJETA_DEBITO: 'Tarjeta de débito', TRANSFERENCIA: 'Transferencia' };
const ESTADOS: Record<string, string> = { PENDIENTE: 'Por confirmar', CONFIRMADO: 'Confirmado', RECHAZADO: 'Rechazado', EN_CAMINO: 'En camino', EN_SUCURSAL: 'En sucursal', ENTREGADO: 'Entregado', CANCELADO: 'Cancelado' };

const diasDelRango = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1;

function fechaHora(valor: string, timezone: string) {
  return new Intl.DateTimeFormat('es-MX', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(valor));
}
function etiquetaPeriodo(periodo: string, agrupacion: 'DIA' | 'MES') {
  const fecha = new Date(`${periodo}T12:00:00Z`);
  return agrupacion === 'DIA'
    ? new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(fecha)
    : new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(fecha);
}

function Tarjeta({ titulo, children, className = '' }: { titulo: string; children: ReactNode; className?: string }) {
  return <section aria-label={titulo} className={`overflow-hidden rounded-xl border border-slate-200 bg-white ${className}`}>
    <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{titulo}</h2>
    {children}
  </section>;
}

function Tabla({ columnas, filas, vacio = 'Sin ventas en el periodo.' }: { columnas: { titulo: string; derecha?: boolean }[]; filas: ReactNode[][]; vacio?: string }) {
  if (!filas.length) return <p className="px-4 py-3 text-sm text-slate-600">{vacio}</p>;
  return <div className="overflow-x-auto"><table className="w-full text-sm">
    <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>{columnas.map((c) => <th key={c.titulo} className={`px-4 py-2 font-medium ${c.derecha ? 'text-right' : ''}`}>{c.titulo}</th>)}</tr></thead>
    <tbody className="divide-y divide-slate-100">{filas.map((fila, i) => <tr key={i}>{fila.map((celda, j) => <td key={j} className={`px-4 py-2 ${columnas[j].derecha ? 'text-right tabular-nums' : ''}`}>{celda}</td>)}</tr>)}</tbody>
  </table></div>;
}

function Resumen({ datos }: { datos: ReporteVentas }) {
  const r = datos.resumen;
  const tarjetas: [string, string, string?][] = [
    ['Venta neta', pesos(r.ventaNeta)], ['Tickets', String(r.tickets)], ['Ticket promedio', pesos(r.ticketPromedio)],
    ['Descuentos por promociones', pesos(r.descuentos)], ['Descuentos autorizados', pesos(r.descuentosAutorizados.total), `${r.descuentosAutorizados.tickets} ${r.descuentosAutorizados.tickets === 1 ? 'ticket' : 'tickets'}`], ['Canceladas', `${r.canceladas.tickets}`, pesos(r.canceladas.total)], ['Pedidos anticipados', pesos(datos.pedidos.neto), 'cobrado neto, aparte'],
  ];
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
    {tarjetas.map(([titulo, valor, detalle]) => <div key={titulo} className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{titulo}</p>
      <p className="mt-1 text-xl font-semibold text-slate-900" aria-label={titulo}>{valor}</p>
      {detalle && <p className="text-xs text-slate-500">{detalle}</p>}
    </div>)}
  </div>;
}

function DetalleTicket({ id, timezone }: { id: number; timezone: string }) {
  const consulta = useQuery({ queryKey: ['reporte-ventas', 'ticket', id], queryFn: () => reporteVentasApi.ticket(id) });
  if (consulta.isPending) return <p role="status" className="text-sm text-slate-600">Cargando ticket…</p>;
  if (consulta.error) return <p role="alert" className="text-sm text-red-800">No se pudo cargar el ticket. {consulta.error.message}</p>;
  const t = consulta.data;
  return <div className="space-y-2 text-sm">
    <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
      {t.renglones.map((r) => <li key={r.renglon} className="flex justify-between gap-3 px-3 py-2">
        <span>{r.cantidad} × {r.producto}{r.sabor ? ` · ${r.sabor2 ? `½ ${r.sabor} + ½ ${r.sabor2}` : r.sabor}` : ''}{r.esRegalo ? ' · regalo' : ''} <span className="text-slate-500">({pesos(r.precioUnitario)} c/u)</span></span>
        <span className="tabular-nums">{pesos(r.importe)}</span>
      </li>)}
    </ul>
    <div className="grid gap-1 sm:grid-cols-2">
      <p>Subtotal {pesos(t.subtotal)}{t.promociones.map((p) => <span key={p.nombre}> · {p.nombre} −{pesos(p.descuento)}</span>)}{t.descuentoAutorizado && <span> · Descuento autorizado −{pesos(t.descuento)}</span>} · <strong>Total {pesos(t.total)}</strong></p>
      <p className="sm:text-right">{t.pagos.map((p) => `${METODOS[p.metodo]} ${pesos(p.monto)}`).join(' · ')}{t.efectivoRecibido && ` · recibió ${pesos(t.efectivoRecibido)}, cambio ${pesos(t.cambio)}`}</p>
    </div>
    {t.descuentoAutorizado && <p className="rounded-lg bg-amber-50 p-2 text-amber-950">Descuento autorizado{t.descuentoAutorizado.autorizo ? ` por ${t.descuentoAutorizado.autorizo}` : ''}: «{t.descuentoAutorizado.motivo}».</p>}
    {t.cancelacion && <p className="rounded-lg bg-red-50 p-2 text-red-900">Cancelada el {fechaHora(t.cancelacion.canceladaAt, timezone)}: «{t.cancelacion.motivo}». Autorizó {t.cancelacion.autorizo}.</p>}
  </div>;
}

function Tickets({ filtros, timezone }: { filtros: FiltrosReporteVentas; timezone: string }) {
  const [pagina, setPagina] = useState(1);
  const [abierto, setAbierto] = useState<number | null>(null);
  // El padre cambia la key al cambiar los filtros, así la página y el ticket abierto vuelven al inicio.
  const consulta = useQuery({ queryKey: ['reporte-ventas', 'tickets', JSON.stringify(filtros), pagina], queryFn: () => reporteVentasApi.tickets(filtros, pagina), placeholderData: keepPreviousData });
  const datos = consulta.data;
  return <Tarjeta titulo={`Tickets${datos ? ` (${datos.total})` : ''}`}>
    {consulta.error && <p role="alert" className="px-4 py-3 text-sm text-red-800">No se pudieron cargar los tickets. {consulta.error.message}</p>}
    {datos && !datos.tickets.length && <p className="px-4 py-3 text-sm text-slate-600">Sin tickets en el periodo.</p>}
    {datos && datos.tickets.length > 0 && <ul className="divide-y divide-slate-100">
      {datos.tickets.map((t: TicketResumen) => <li key={t.id}>
        <button type="button" aria-expanded={abierto === t.id} onClick={() => setAbierto(abierto === t.id ? null : t.id)}
          className="grid w-full gap-1 px-4 py-3 text-left text-sm hover:bg-slate-50 sm:grid-cols-[8rem_9rem_minmax(0,1fr)_7rem] sm:items-center sm:gap-3">
          <span className="font-semibold text-slate-900">{t.folio}</span>
          <span className="text-slate-600">{fechaHora(t.vendidaAt, timezone)}</span>
          <span className="min-w-0 truncate text-slate-700">{t.sucursal} · {t.cajera} · {t.productos}</span>
          <span className={`font-semibold tabular-nums sm:text-right ${t.cancelada ? 'text-red-700 line-through' : ''}`}>{pesos(t.total)}</span>
          {(t.cancelada || t.sinConexion || Number(t.descuento) > 0) && <span className="flex flex-wrap gap-1 sm:col-span-4">
            {t.cancelada && <span className="rounded bg-red-100 px-2 text-xs font-semibold text-red-900">Cancelada</span>}
            {t.promociones.map((p) => <span key={p.nombre} className="rounded bg-emerald-100 px-2 text-xs font-semibold text-emerald-900">{p.nombre} −{pesos(p.descuento)}</span>)}
            {t.descuentoAutorizado && <span className="rounded bg-amber-100 px-2 text-xs font-semibold text-amber-950">Descuento autorizado −{pesos(t.descuento)}</span>}
            {t.sinConexion && <span className="rounded bg-slate-100 px-2 text-xs font-semibold text-slate-700">Sin internet</span>}
          </span>}
        </button>
        {abierto === t.id && <div className="bg-slate-50 px-4 pb-4"><DetalleTicket id={t.id} timezone={timezone} /></div>}
      </li>)}
    </ul>}
    {datos && datos.paginas > 1 && <nav aria-label="Páginas de tickets" className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm">
      <button type="button" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)} className="min-h-10 rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40">Anteriores</button>
      <span>Página {datos.pagina} de {datos.paginas}</span>
      <button type="button" disabled={pagina >= datos.paginas} onClick={() => setPagina(pagina + 1)} className="min-h-10 rounded-lg border border-slate-300 px-3 font-medium disabled:opacity-40">Siguientes</button>
    </nav>}
  </Tarjeta>;
}

/**
 * Reporte de ventas del POS para administradores: periodo (hasta un año), sucursales marcadas,
 * cajera y producto; resúmenes, tickets con su detalle, cancelaciones y pedidos anticipados aparte,
 * con descarga en Excel y PDF.
 */
export function ReporteVentasPage() {
  const opciones = useQuery({ queryKey: ['reporte-ventas', 'opciones'], queryFn: reporteVentasApi.opciones });
  const [periodo, setPeriodo] = useState<Periodo>('HOY');
  const [rango, setRango] = useState<{ desde: string; hasta: string } | null>(null);
  const [sucursalIds, setSucursalIds] = useState<number[] | null>(null);
  const [cajeraId, setCajeraId] = useState('');
  const [productoId, setProductoId] = useState('');
  const datosOpciones = opciones.data;
  const hoy = datosOpciones?.hoy;
  const desde = rango?.desde ?? (hoy ?? '');
  const hasta = rango?.hasta ?? (hoy ?? '');
  const marcadas = useMemo(() => sucursalIds ?? datosOpciones?.sucursales.filter((s) => s.activo).map((s) => s.id) ?? [], [sucursalIds, datosOpciones]);
  const dias = desde && hasta ? diasDelRango(desde, hasta) : 0;
  const errorRango = !desde || !hasta ? 'Elige las fechas.' : dias < 1 ? 'La fecha inicial debe ser anterior o igual a la final.' : dias > 366 ? 'El reporte abarca máximo un año.' : !marcadas.length ? 'Marca al menos una sucursal.' : null;
  const filtros: FiltrosReporteVentas = { desde, hasta, sucursalIds: marcadas, ...(cajeraId ? { cajeraId: Number(cajeraId) } : {}), ...(productoId ? { productoId: Number(productoId) } : {}) };
  const reporte = useQuery({ queryKey: ['reporte-ventas', JSON.stringify(filtros)], queryFn: () => reporteVentasApi.reporte(filtros), enabled: Boolean(hoy) && !errorRango, placeholderData: keepPreviousData });

  const elegirPeriodo = (valor: Periodo) => {
    setPeriodo(valor);
    if (valor !== 'PERSONALIZADO' && hoy) setRango(rangoDePeriodo(valor, hoy));
  };
  const cambiarFecha = (campo: 'desde' | 'hasta', valor: string) => { setPeriodo('PERSONALIZADO'); setRango({ desde, hasta, [campo]: valor }); };
  const alternar = (id: number) => setSucursalIds(marcadas.includes(id) ? marcadas.filter((x) => x !== id) : [...marcadas, id]);
  const datos = reporte.data;
  const tz = datos?.filtros.timezone ?? datosOpciones?.timezone ?? 'America/Mexico_City';
  const campo = 'min-h-11 rounded-lg border border-slate-300 bg-white px-3';

  return <section className="mx-auto max-w-7xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Reporte de ventas</h1>
        <p className="mt-1 text-slate-600">Venta de mostrador de las sucursales; cancelaciones y pedidos anticipados van aparte.</p>
      </div>
      <div className="flex gap-2">
        {(['excel', 'pdf'] as const).map((formato) => errorRango || !hoy
          ? <span key={formato} aria-disabled="true" className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-4 font-semibold text-slate-400">{formato === 'excel' ? 'Descargar Excel' : 'Descargar PDF'}</span>
          : <a key={formato} href={reporteVentasApi.descarga(filtros, formato)} download className="inline-flex min-h-11 items-center rounded-lg border border-fuchsia-200 bg-white px-4 font-semibold text-fuchsia-800 hover:bg-fuchsia-50">{formato === 'excel' ? 'Descargar Excel' : 'Descargar PDF'}</a>)}
      </div>
    </header>

    {opciones.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">No se pudieron cargar los filtros. {opciones.error.message}</p>}
    {datosOpciones && <form aria-label="Filtros del reporte" onSubmit={(e) => e.preventDefault()} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium sm:col-span-3">Periodo
          <select aria-label="Periodo" value={periodo} onChange={(e) => elegirPeriodo(e.currentTarget.value as Periodo)} className={campo}>
            {PERIODOS.map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">Desde<input aria-label="Desde" type="date" value={desde} max={hoy} onChange={(e) => cambiarFecha('desde', e.currentTarget.value)} className={campo} /></label>
        <label className="grid gap-1 text-sm font-medium">Hasta<input aria-label="Hasta" type="date" value={hasta} max={hoy} onChange={(e) => cambiarFecha('hasta', e.currentTarget.value)} className={campo} /></label>
        <p className="self-end pb-3 text-sm text-slate-500">{dias > 0 ? `${dias} ${dias === 1 ? 'día' : 'días'}` : ''}</p>
        <label className="grid gap-1 text-sm font-medium sm:col-span-3 md:col-span-1">Cajera
          <select aria-label="Cajera" value={cajeraId} onChange={(e) => setCajeraId(e.currentTarget.value)} className={campo}>
            <option value="">Todas</option>
            {datosOpciones.cajeras.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium sm:col-span-3 md:col-span-2">Producto
          <select aria-label="Producto" value={productoId} onChange={(e) => setProductoId(e.currentTarget.value)} className={campo}>
            <option value="">Todos</option>
            {datosOpciones.productos.map((p) => <option key={p.id} value={p.id}>{p.nombre}{p.activo ? '' : ' (inactivo)'}</option>)}
          </select>
        </label>
      </div>
      <fieldset className="min-w-0">
        <legend className="flex w-full items-center justify-between gap-2 text-sm font-medium">Sucursales
          <span className="flex gap-2">
            <button type="button" onClick={() => setSucursalIds(datosOpciones.sucursales.map((s) => s.id))} className="rounded-lg px-2 py-1 text-sm font-semibold text-fuchsia-800 hover:bg-fuchsia-50">Todas</button>
            <button type="button" onClick={() => setSucursalIds([])} className="rounded-lg px-2 py-1 text-sm font-semibold text-fuchsia-800 hover:bg-fuchsia-50">Ninguna</button>
          </span>
        </legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {datosOpciones.sucursales.map((s) => <label key={s.id} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
            <input type="checkbox" checked={marcadas.includes(s.id)} onChange={() => alternar(s.id)} className="size-4" />
            <span className="min-w-0 truncate">{s.nombre}{s.activo ? '' : ' (inactiva)'}</span>
          </label>)}
        </div>
      </fieldset>
    </form>}

    {errorRango && datosOpciones && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{errorRango}</p>}
    {!errorRango && reporte.isPending && <p role="status" className="text-slate-600">Calculando el reporte…</p>}
    {reporte.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
      <span>No se pudo generar el reporte. {reporte.error.message}</span>
      <button type="button" onClick={() => void reporte.refetch()} className="min-h-10 rounded-lg border border-red-200 px-3 text-sm font-semibold">Reintentar</button>
    </div>}

    {datos && !errorRango && <div className={`space-y-5 ${reporte.isFetching ? 'opacity-60' : ''}`}>
      <Resumen datos={datos} />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Tarjeta titulo="Por sucursal">
          <Tabla columnas={[{ titulo: 'Sucursal' }, { titulo: 'Tickets', derecha: true }, { titulo: 'Venta neta', derecha: true }, { titulo: 'Promociones', derecha: true }, { titulo: 'Autorizados', derecha: true }]}
            filas={datos.porSucursal.map((s) => [s.nombre, s.tickets, pesos(s.venta), pesos(s.descuentos), pesos(s.descuentosAutorizados)])} />
        </Tarjeta>
        <Tarjeta titulo={datos.filtros.agrupacion === 'DIA' ? 'Por día' : 'Por mes'}>
          <div className="max-h-96 overflow-y-auto">
            <Tabla columnas={[{ titulo: datos.filtros.agrupacion === 'DIA' ? 'Día' : 'Mes' }, { titulo: 'Tickets', derecha: true }, { titulo: 'Venta neta', derecha: true }]}
              filas={datos.porPeriodo.map((p) => [<span key={p.periodo} className="first-letter:uppercase">{etiquetaPeriodo(p.periodo, datos.filtros.agrupacion)}</span>, p.tickets, pesos(p.venta)])} />
          </div>
        </Tarjeta>
        <Tarjeta titulo="Por producto">
          <Tabla columnas={[{ titulo: 'Producto' }, { titulo: 'Unidades', derecha: true }, { titulo: 'Importe', derecha: true }]}
            filas={datos.porProducto.map((p) => [p.nombre, p.unidades, pesos(p.importe)])} />
        </Tarjeta>
        <Tarjeta titulo="Por sabor">
          <Tabla columnas={[{ titulo: 'Sabor' }, { titulo: 'Litros', derecha: true }]} filas={datos.porSabor.map((s) => [s.nombre, `${Number(s.litros).toFixed(3)} L`])} />
        </Tarjeta>
        <Tarjeta titulo="Por promoción">
          <Tabla vacio="Sin promociones en el periodo." columnas={[{ titulo: 'Promoción' }, { titulo: 'Tickets', derecha: true }, { titulo: 'Unidades', derecha: true }, { titulo: 'Descuento', derecha: true }]}
            filas={datos.porPromocion.map((p) => [p.nombre, p.tickets, p.unidades, pesos(p.descuento)])} />
        </Tarjeta>
        <Tarjeta titulo="Métodos de pago">
          <Tabla columnas={[{ titulo: 'Método' }, { titulo: 'Monto', derecha: true }]} filas={datos.porMetodo.map((m) => [METODOS[m.metodo], pesos(m.monto)])} />
        </Tarjeta>
        <Tarjeta titulo="Por cajera">
          <Tabla columnas={[{ titulo: 'Cajera' }, { titulo: 'Tickets', derecha: true }, { titulo: 'Venta neta', derecha: true }]} filas={datos.porCajera.map((c) => [c.nombre, c.tickets, pesos(c.venta)])} />
        </Tarjeta>
      </div>

      <Tickets key={JSON.stringify(filtros)} filtros={filtros} timezone={tz} />

      <Tarjeta titulo={`Cancelaciones (${datos.cancelaciones.tickets})`}>
        <Tabla vacio="Sin cancelaciones en el periodo." columnas={[{ titulo: 'Folio' }, { titulo: 'Cancelada' }, { titulo: 'Sucursal · cajera' }, { titulo: 'Qué se canceló' }, { titulo: 'Motivo' }, { titulo: 'Autorizó' }, { titulo: 'Total', derecha: true }]}
          filas={datos.cancelaciones.lista.map((c) => [c.folio, fechaHora(c.canceladaAt, tz), `${c.sucursal} · ${c.cajera}`, c.productos, c.motivo, c.autorizo, pesos(c.total)])} />
        {datos.cancelaciones.truncado && <p className="px-4 pb-3 text-xs text-slate-500">Se muestran las primeras {datos.cancelaciones.lista.length}; el Excel las incluye todas.</p>}
      </Tarjeta>

      <Tarjeta titulo={`Pedidos anticipados (${datos.pedidos.pedidos}) · aparte de la venta`}>
        <div className="grid grid-cols-2 gap-3 border-b border-slate-200 p-4 text-sm md:grid-cols-4">
          <p>Anticipos<br /><strong>{pesos(datos.pedidos.anticipos.monto)}</strong> <span className="text-slate-500">({datos.pedidos.anticipos.pagos})</span></p>
          <p>Liquidaciones<br /><strong>{pesos(datos.pedidos.liquidaciones.monto)}</strong> <span className="text-slate-500">({datos.pedidos.liquidaciones.pagos})</span></p>
          <p>Devoluciones<br /><strong>{pesos(datos.pedidos.devoluciones.monto)}</strong> <span className="text-slate-500">({datos.pedidos.devoluciones.pagos})</span></p>
          <p>Cobrado neto<br /><strong>{pesos(datos.pedidos.neto)}</strong></p>
        </div>
        <Tabla vacio="Sin pedidos con pagos en el periodo." columnas={[{ titulo: 'Pedido' }, { titulo: 'Sucursal' }, { titulo: 'Cliente' }, { titulo: 'Entrega' }, { titulo: 'Estado' }, { titulo: 'Productos' }, { titulo: 'Cobrado', derecha: true }]}
          filas={datos.pedidos.lista.map((p) => [`#${p.id}`, p.sucursal, p.cliente, p.fechaEntrega, ESTADOS[p.estado] ?? p.estado, p.productos, pesos(p.cobradoEnPeriodo)])} />
        {datos.pedidos.truncado && <p className="px-4 pb-3 text-xs text-slate-500">Se muestran los primeros {datos.pedidos.lista.length}; el Excel los incluye todos.</p>}
      </Tarjeta>
    </div>}
  </section>;
}
