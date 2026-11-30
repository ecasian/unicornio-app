import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { inventarioSucursalesApi, type InventarioResumen, type TurnoInventario } from '../../shared/api/inventario-sucursales';

const LITROS = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;
const hora = (valor: string | null, timezone: string) => (valor ? new Date(valor).toLocaleTimeString('es-MX', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }) : '');
const conSigno = (litros: string) => (Number(litros) > 0 ? `+${litros}` : litros);
type Conteo = InventarioResumen['conteos'][number];

/**
 * Inventarios por fecha y turno de sucursal. Los conteos se hacen en la tablet al abrir y cerrar cada turno de
 * caja (fase 6): aquí se ve el inventario del turno (el cierre del último turno de caja), el consolidado y cada
 * conteo con la persona que lo hizo y su diferencia contra el saldo esperado.
 */
export function ConsultaInventarioPage() {
  const usuario = useOutletContext<AuthUser | undefined>();
  const puedeCorregir = Boolean(usuario?.permissions.includes('inventario-sucursales:correct'));
  const [searchParams, setSearchParams] = useSearchParams();
  const fecha = searchParams.get('fecha') ?? '';
  const turnoParam = searchParams.get('turno');
  const turno: TurnoInventario | '' = turnoParam === 'MATUTINO' || turnoParam === 'VESPERTINO' ? turnoParam : '';
  const sucursalId = Number(searchParams.get('sucursalId')) || null;
  const summary = useQuery({
    queryKey: ['inventario-sucursales', 'resumen', fecha, turno],
    queryFn: () => inventarioSucursalesApi.getSummary(turno as TurnoInventario, fecha || undefined),
    enabled: Boolean(turno),
  });
  const data = summary.data;

  useEffect(() => {
    if (!data || !sucursalId) return;
    const target = document.getElementById(`inventario-sucursal-${sucursalId}`);
    if (!target) return;
    target.scrollIntoView?.({ block: 'start' });
    target.focus({ preventScroll: true });
  }, [data, sucursalId]);

  function updateFilter(name: 'fecha' | 'turno', value: string) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete('sucursalId');
    next.delete('from');
    setSearchParams(next, { replace: true });
  }

  return <section className="space-y-5">
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <section className="rounded-xl bg-white p-5 shadow-sm"><h1 className="text-2xl font-bold">Inventarios por turno</h1><p className="mt-1 text-slate-600">Los conteos se hacen en la tablet de cada sucursal al abrir y cerrar cada turno de caja. El inventario del turno es el conteo de cierre de su último turno de caja.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">Fecha operativa<input type="date" value={fecha || data?.fecha || ''} onChange={(event) => updateFilter('fecha', event.currentTarget.value)} className="min-h-11 rounded border px-3" /></label><label className="grid gap-1 text-sm">Turno<select value={turno} onChange={(event) => updateFilter('turno', event.currentTarget.value)} className="min-h-11 rounded border px-3"><option value="">Seleccionar turno</option><option value="MATUTINO">Matutino</option><option value="VESPERTINO">Vespertino</option></select></label></div>
      </section>
      {Boolean(turno) && summary.isPending && <p role="status" className="rounded bg-white p-4">Cargando inventarios…</p>}
      {summary.error && <div role="alert" className="rounded bg-red-100 p-4 text-red-900"><p>{summary.error.message}</p><button type="button" onClick={() => void summary.refetch()} className="mt-2 min-h-11 rounded bg-red-800 px-4 font-semibold text-white">Reintentar</button></div>}
      {!turno && <p role="status" className="rounded bg-white p-4 text-slate-600">Selecciona un turno para consultar sus inventarios.</p>}
      {data && <>
        <section className="rounded-xl bg-white p-5 shadow-sm"><h2 className="text-lg font-bold">Sucursales sin cierre · {data.turno}</h2>{data.sucursalesPendientes.length ? <ul className="mt-3 grid gap-2 sm:grid-cols-2">{data.sucursalesPendientes.map((branch) => <li key={branch.id} className="rounded bg-amber-50 px-3 py-2 text-amber-950">{branch.nombre}{branch.activo ? '' : ' · inactiva'}</li>)}</ul> : <p className="mt-2 text-slate-600">Todas las sucursales tienen el cierre de este turno.</p>}</section>
        <section className="rounded-xl bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold">Conteos de la tablet · {data.turno}</h2>
          <p className="mt-1 text-sm text-slate-600">Cada conteo es a ciegas. La diferencia compara lo contado contra lo que el sistema esperaba con el conteo anterior, los traspasos y las ventas.</p>
          {data.conteos.length ? <div className="mt-3 grid gap-3">{data.conteos.map((conteo) => <ConteoCard key={conteo.id} conteo={conteo} timezone={data.timezone} puedeCorregir={puedeCorregir} />)}</div> : <p className="mt-2 text-slate-600">No hay conteos de la tablet en esta fecha y turno.</p>}
        </section>
        <section className="rounded-xl bg-white p-5 shadow-sm"><h2 className="text-xl font-bold">Inventario del turno por sucursal · {data.turno}</h2>{data.sucursales.length ? <div className="mt-3 grid gap-3">{data.sucursales.map((report) => <article id={`inventario-sucursal-${report.sucursalId}`} key={report.id} tabIndex={-1} className="scroll-mt-24 rounded-lg border p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-bold">{report.sucursal}</h3><span className="text-sm text-slate-600">{report.momento === 'CIERRE' ? 'Cierre de caja' : 'Cierre'} {hora(report.confirmadoAt, data.timezone)}{report.confirmadoPor ? ` · ${report.confirmadoPor.nombre}` : ''}</span></div><ul className="mt-2 divide-y">{report.detalles.map((detail) => <li key={detail.saborId} className="flex justify-between gap-3 py-2"><span>{detail.sabor}</span><strong>{detail.litros} L</strong></li>)}</ul></article>)}</div> : <p className="mt-2 text-slate-600">No hay cierres en esta fecha y turno.</p>}</section>
        <section className="rounded-xl bg-white p-5 shadow-sm"><h2 className="text-xl font-bold">Consolidado de litros por sabor · {data.turno}</h2>{data.consolidado.length ? <ul className="mt-3 divide-y">{data.consolidado.map((item) => <li key={item.saborId} className="flex justify-between gap-3 py-3"><span>{item.sabor}</span><strong>{item.litros} L</strong></li>)}</ul> : <p className="mt-2 text-slate-600">Sin litros en este turno.</p>}</section>
        <section className="rounded-xl bg-white p-5 shadow-sm"><h2 className="text-xl font-bold">Último inventario por sucursal · {data.turno}</h2><div className="mt-3 grid gap-3 sm:grid-cols-2">{data.ultimoInventarioConfirmadoPorSucursal.map((item) => <article key={item.sucursalId} className="rounded-lg border p-4"><h3 className="font-semibold">{item.sucursal}{item.activo ? '' : ' · inactiva'}</h3>{item.reporte ? <><p className="mt-1 text-sm text-slate-600">Fecha: {item.reporte.fecha}</p><ul className="mt-2">{item.reporte.detalles.map((detail) => <li key={detail.saborId} className="flex justify-between gap-3 py-1"><span>{detail.sabor}</span><strong>{detail.litros} L</strong></li>)}</ul></> : <p className="mt-1 text-sm text-slate-600">Sin inventario previo para este turno.</p>}</article>)}</div></section>
        {data.historicosAnterioresSinTurno.length > 0 && <section className="rounded-xl border border-slate-300 bg-slate-100 p-5"><h2 className="text-lg font-bold">Históricos anteriores sin turno</h2><ul className="mt-3 grid gap-3 sm:grid-cols-2">{data.historicosAnterioresSinTurno.map(({ sucursalId, sucursal, reporte }) => <li key={sucursalId} className="rounded bg-white p-3"><strong>{sucursal} · {reporte.fecha}</strong>{reporte.detalles.map((detail) => <p key={detail.saborId} className="mt-1 flex justify-between gap-3"><span>{detail.sabor}</span><span>{detail.litros} L</span></p>)}</li>)}</ul></section>}
      </>}
    </div>
  </section>;
}

function ConteoCard({ conteo, timezone, puedeCorregir }: { conteo: Conteo; timezone: string; puedeCorregir: boolean }) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  const diferencia = conteo.diferenciaLitros === null ? null : Number(conteo.diferenciaLitros);
  return <article aria-label={`Conteo de ${conteo.momento === 'APERTURA' ? 'apertura' : 'cierre'} de ${conteo.cajera?.nombre ?? 'sin cajera'} en ${conteo.sucursal}`} className="rounded-lg border p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="font-bold">{conteo.sucursal} · {conteo.momento === 'APERTURA' ? 'Apertura' : 'Cierre'} de {conteo.cajera?.nombre ?? '—'}</h3>
      <span className="text-sm text-slate-600">{hora(conteo.confirmadoAt, timezone)}{conteo.sinConexion ? ' · sin internet' : ''}{conteo.corrigeReporteId ? ` · corregido: ${conteo.motivoCorreccion ?? ''}` : ''}</span>
    </div>
    {conteo.inicial
      ? <p className="mt-1 text-sm text-slate-600">Primer conteo de la sucursal: arranca su inventario en vivo.</p>
      : diferencia !== null && <p className={`mt-1 text-sm font-semibold ${diferencia < 0 ? 'text-red-800' : diferencia > 0 ? 'text-amber-800' : 'text-emerald-800'}`}>Diferencia contra lo esperado: {conSigno(conteo.diferenciaLitros!)} L</p>}
    <ul className="mt-2 divide-y text-sm">{conteo.detalles.map((detail) => {
      const dif = conteo.diferencias.find((d) => d.saborId === detail.saborId);
      return <li key={detail.saborId} className="flex justify-between gap-3 py-1"><span>{detail.sabor}</span><span><strong>{detail.litros} L</strong>{dif && Number(dif.litros) !== 0 && <span className={Number(dif.litros) < 0 ? 'ml-2 text-red-800' : 'ml-2 text-amber-800'}>({conSigno(dif.litros)})</span>}</span></li>;
    })}</ul>
    {puedeCorregir && !corrigiendo && <button type="button" onClick={() => setCorrigiendo(true)} className="mt-3 min-h-11 rounded border px-3 font-semibold">Corregir conteo</button>}
    {corrigiendo && <CorreccionForm conteo={conteo} onDone={() => setCorrigiendo(false)} />}
  </article>;
}

function CorreccionForm({ conteo, onDone }: { conteo: Conteo; onDone: () => void }) {
  const client = useQueryClient();
  const [litros, setLitros] = useState<Record<number, string>>(Object.fromEntries(conteo.detalles.map((d) => [d.saborId, d.litros])));
  const [motivo, setMotivo] = useState('');
  const corregir = useMutation({
    mutationFn: () => inventarioSucursalesApi.correctReport(conteo.id, { detalles: conteo.detalles.map((d) => ({ saborId: d.saborId, litros: litros[d.saborId] ?? '' })), motivo: motivo.trim() }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['inventario-sucursales'] }); onDone(); },
  });
  const valido = Object.values(litros).every((valor) => LITROS.test(valor)) && motivo.trim().length >= 3;
  return <form className="mt-3 space-y-2 rounded border border-amber-300 bg-amber-50 p-3" onSubmit={(event) => { event.preventDefault(); corregir.mutate(); }}>
    <p className="text-sm">La corrección crea una versión nueva; la anterior queda en el historial. Si ya hay un conteo posterior, el saldo de la sucursal no cambia: solo cambia cuánto se atribuye a cada conteo.</p>
    {conteo.detalles.map((d) => <label key={d.saborId} className="flex items-center justify-between gap-3 text-sm">{d.sabor}<input aria-label={`Litros corregidos de ${d.sabor}`} inputMode="decimal" value={litros[d.saborId] ?? ''} onChange={(event) => { const valor = event.currentTarget.value.trim(); setLitros((previo) => ({ ...previo, [d.saborId]: valor })); }} className="min-h-11 w-28 rounded border px-3 text-right" /></label>)}
    <label className="grid gap-1 text-sm">Motivo<input aria-label="Motivo de la corrección" value={motivo} onChange={(event) => setMotivo(event.currentTarget.value)} maxLength={500} className="min-h-11 rounded border px-3" /></label>
    {corregir.error && <p role="alert" className="text-sm text-red-800">{corregir.error.message}</p>}
    <div className="flex gap-2">
      <button type="submit" disabled={!valido || corregir.isPending} className="min-h-11 rounded bg-amber-700 px-4 font-semibold text-white disabled:opacity-50">{corregir.isPending ? 'Guardando…' : 'Guardar corrección'}</button>
      <button type="button" onClick={onDone} className="min-h-11 rounded border px-4 font-semibold">Cancelar</button>
    </div>
  </form>;
}
