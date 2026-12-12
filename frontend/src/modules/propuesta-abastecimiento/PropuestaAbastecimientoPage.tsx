import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { sucursalesApi } from '../../shared/api/sucursales';
import { propuestasAbastecimientoApi, type PropuestaAbastecimiento } from '../../shared/api/propuestas-abastecimiento';

const proposalKey = (fecha: string) => ['propuestas-abastecimiento', fecha] as const;
const decisionesDe = (p: PropuestaAbastecimiento) => Object.fromEntries(p.detalles.map((item) => [item.saborId, item.decisionLitros ?? '']));
const decisionesInsumoDe = (p: PropuestaAbastecimiento) => Object.fromEntries((p.insumos ?? []).map((item) => [item.insumoId, item.decisionPiezas === null ? '' : String(item.decisionPiezas)]));
const PIEZAS = /^\d{1,7}$/;

export function PropuestaAbastecimientoPage() {
  const user = useOutletContext<AuthUser | null>();
  const client = useQueryClient();
  const [searchParams] = useSearchParams();
  const linkedProposalId = Number(searchParams.get('propuestaId'));
  const [ignoreLinkedProposal, setIgnoreLinkedProposal] = useState(false);
  const [fecha, setFecha] = useState(() => searchParams.get('fecha') ?? '');
  const [sucursalId, setSucursalId] = useState<number | ''>('');
  const [propuesta, setPropuesta] = useState<PropuestaAbastecimiento | null>(null);
  const [decisiones, setDecisiones] = useState<Record<number, string>>({});
  const [decisionesInsumo, setDecisionesInsumo] = useState<Record<number, string>>({});
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const branches = useQuery({ queryKey: ['sucursales'], queryFn: sucursalesApi.list });
  const list = useQuery({ queryKey: proposalKey(fecha), queryFn: () => propuestasAbastecimientoApi.list(fecha), enabled: Boolean(fecha) });
  const linkedProposal = !ignoreLinkedProposal && Number.isInteger(linkedProposalId) && linkedProposalId > 0 ? list.data?.propuestas.find((item) => item.id === linkedProposalId) ?? null : null;
  const currentProposal = propuesta ?? linkedProposal;
  const selectedBranchId = sucursalId === '' ? linkedProposal?.sucursalId ?? '' : sucursalId;
  const queryKey = ['propuesta-abastecimiento', currentProposal?.id] as const;
  const detail = useQuery({ queryKey, queryFn: () => propuestasAbastecimientoApi.get(currentProposal!.id), enabled: Boolean(currentProposal?.id) });
  const current = detail.data ?? currentProposal;
  const draftExists = list.data?.propuestas.some((item) => item.sucursalId === selectedBranchId && item.estado === 'BORRADOR') ?? false;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const refresh = async (result: PropuestaAbastecimiento) => {
    setPropuesta(result); setDecisiones(decisionesDe(result)); setDecisionesInsumo(decisionesInsumoDe(result)); setDirty(false); setNotice('');
    await Promise.all([client.invalidateQueries({ queryKey: proposalKey(fecha) }), client.invalidateQueries({ queryKey: ['propuesta-abastecimiento', result.id] })]);
  };
  const create = useMutation({ mutationFn: () => propuestasAbastecimientoApi.create(Number(sucursalId), fecha), onSuccess: (result) => { void refresh(result); } });
  const save = useMutation({ mutationFn: () => propuestasAbastecimientoApi.decisions(current!.id, current!.detalles.filter((item) => item.saborActivo).map((item) => { const value = (decisiones[item.saborId] ?? '').trim(); return { saborId: item.saborId, decisionLitros: value === '' ? null : value }; }), (current!.insumos ?? []).filter((item) => item.insumoActivo).map((item) => { const value = (decisionesInsumo[item.insumoId] ?? '').trim(); return { insumoId: item.insumoId, decisionPiezas: value === '' ? null : Number(value) }; })), onSuccess: async (result) => { await refresh(result); setNotice('Decisiones guardadas en el borrador.'); }, onError: () => { void detail.refetch(); } });
  const recalculate = useMutation({ mutationFn: () => propuestasAbastecimientoApi.recalculate(current!.id), onSuccess: async (result) => { await refresh(result); setNotice('Nueva versión creada con la fuente vigente; revisa y vuelve a capturar decisiones manuales.'); } });
  const confirm = useMutation({ mutationFn: () => propuestasAbastecimientoApi.confirm(current!.id), onSuccess: async (result) => { await refresh(result); setNotice('Propuesta confirmada e inmutable.'); }, onError: () => { void detail.refetch(); } });
  const error = (branches.error || list.error || detail.error || create.error || save.error || recalculate.error || confirm.error) as Error | null;

  function pickProposal(item: PropuestaAbastecimiento) {
    if (dirty && !window.confirm('Hay decisiones sin guardar. ¿Descartarlas?')) return;
    setIgnoreLinkedProposal(true);
    setPropuesta(item); setDecisiones(decisionesDe(item)); setDecisionesInsumo(decisionesInsumoDe(item)); setDirty(false); setNotice('');
  }

  return <section className="space-y-5">
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <section className="rounded-xl bg-white p-5 shadow-sm"><h1 className="text-2xl font-bold">Propuesta de abastecimiento diario</h1><p className="mt-1 text-slate-600">La referencia es el cierre vespertino confirmado del día anterior (yogurt e insumos) contra el mínimo y el máximo de la sucursal. Lo que está en el mínimo o debajo se propone hasta el máximo; lo que solo está debajo del máximo aparece como opcional en cero. Los insumos se proponen en paquetes completos. No modifica inventarios: lo aprobado se puede cargar al armar el traspaso.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3"><label className="grid gap-1 text-sm">Fecha de abastecimiento<input type="date" value={fecha} onChange={(event) => { if (dirty && !window.confirm('Descartar decisiones sin guardar?')) return; setIgnoreLinkedProposal(true); setFecha(event.currentTarget.value); setPropuesta(null); setSucursalId(''); setDirty(false); setNotice(''); }} className="min-h-11 rounded border px-3" /></label><label className="grid gap-1 text-sm">Sucursal<select value={selectedBranchId} onChange={(event) => { if (dirty && !window.confirm('Descartar decisiones sin guardar?')) return; setIgnoreLinkedProposal(true); setSucursalId(event.currentTarget.value ? Number(event.currentTarget.value) : ''); setPropuesta(null); setDirty(false); setNotice(''); }} className="min-h-11 rounded border px-3"><option value="">Seleccionar sucursal</option>{branches.data?.map((branch) => <option key={branch.id} value={branch.id}>{branch.nombre}{branch.activo ? '' : ' · inactiva'}</option>)}</select></label><button type="button" disabled={!fecha || !selectedBranchId || list.isPending || draftExists || create.isPending || !branches.data?.find((item) => item.id === selectedBranchId)?.activo} onClick={() => create.mutate()} className="min-h-11 self-end rounded bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-50">{create.isPending ? 'Preparando…' : 'Crear / nueva versión'}</button></div>
      </section>
      {(branches.isPending || list.isPending || detail.isPending) && <p role="status" aria-live="polite" className="rounded bg-white p-4">Cargando sucursales y propuestas…</p>}
      {error && <div role="alert" className="rounded bg-red-100 p-4 text-red-900"><p>{error.message}</p><button type="button" onClick={() => { void branches.refetch(); if (fecha) void list.refetch(); if (propuesta) void detail.refetch(); }} className="mt-2 min-h-11 rounded bg-red-800 px-4 text-white">Reintentar</button></div>}
      {fecha && list.data && <section className="rounded-xl bg-white p-5 shadow-sm"><h2 className="text-xl font-bold">Resumen del día · {fecha}</h2>{list.data.propuestas.length ? <><div className="mt-3 space-y-2">{list.data.propuestas.map((item) => <button key={item.id} type="button" onClick={() => pickProposal(item)} className={`min-h-11 w-full rounded border p-3 text-left ${current?.id === item.id ? 'border-fuchsia-700 bg-fuchsia-50' : ''}`}>{item.sucursal.nombre} · versión {item.version} · {item.estado}{item.obsoleta ? ' · fuente obsoleta' : ''}</button>)}</div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[32rem] border-collapse text-left text-sm"><thead><tr className="border-b"><th className="p-2">Sucursal</th><th className="p-2">Sabor</th><th className="p-2">Cantidad decidida</th><th className="p-2">Estado</th></tr></thead><tbody>{list.data.propuestas.flatMap((item) => item.detalles.map((row) => <tr key={`${item.id}:${row.saborId}`} className="border-b"><td className="p-2">{item.sucursal.nombre}</td><th className="p-2 font-medium">{row.sabor}</th><td className="p-2">{row.decisionLitros === null ? 'Sin decidir' : `${row.decisionLitros} L`}</td><td className="p-2">{item.estado}</td></tr>))}</tbody></table></div></> : <p className="mt-2 text-slate-600">Aún no hay propuestas para esta fecha.</p>}</section>}
      {current && <section className="rounded-xl bg-white p-5 shadow-sm"><h2 className="text-xl font-bold">{current.sucursal.nombre} · {current.fecha} · versión {current.version}</h2><p className="mt-1 text-sm text-slate-600">Estado: {current.estado}. Fuente: {current.fuente.reporteId ? `inventario #${current.fuente.reporteId}, vespertino confirmado ${current.fuente.fecha}${current.fuente.confirmadoAt ? ` a las ${current.fuente.confirmadoAt} UTC` : ''}` : 'sin inventario vespertino confirmado'} · Zona operativa: {current.timezone}</p>
        {current.obsoleta && <div role="alert" className="mt-3 rounded bg-amber-100 p-3 text-amber-950">La referencia cambió. No se puede confirmar esta versión. Recalcula para crear una nueva y vuelve a revisar las cantidades.</div>}
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[48rem] border-collapse text-left text-sm"><thead><tr className="border-b"><th className="p-2">Sabor</th><th className="p-2">Mínimo · máximo</th><th className="p-2">Existencia origen</th><th className="p-2">Sugerencia</th><th className="p-2">Cantidad decidida</th><th className="p-2">Referencia</th></tr></thead><tbody>{current.detalles.map((item) => <tr key={item.saborId} className="border-b"><th className="p-2 font-medium">{item.sabor}{item.saborActivo ? '' : ' · inactivo'}</th><td className="p-2">{item.objetivoLitros === null ? 'Sin dato' : <><span>{item.minimoLitros === null ? 'sin mínimo' : `${item.minimoLitros} L`} · {item.objetivoLitros} L</span>{item.objetivoActualizadoAt && <span className="block text-xs text-slate-500">Objetivo actualizado {item.objetivoActualizadoAt} UTC</span>}</>}</td><td className="p-2">{item.existenciaLitros === null ? 'Sin dato' : `${item.existenciaLitros} L`}</td><td className="p-2">{item.sugerenciaLitros === null ? 'SIN DATOS' : <>{item.sugerenciaLitros} L{item.opcional && <span className="ml-2 rounded bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900">Opcional</span>}</>}</td><td className="p-2"><div className="flex min-w-36 items-center gap-2"><input aria-label={`Cantidad decidida en litros para ${item.sabor}`} type="number" inputMode="decimal" min="0" step="0.001" value={decisiones[item.saborId] ?? ''} disabled={current.estado !== 'BORRADOR' || current.obsoleta || !item.saborActivo || save.isPending} onChange={(event) => { const value = event.currentTarget.value; setDecisiones((values) => ({ ...values, [item.saborId]: value })); setDirty(true); setNotice(''); }} className="min-h-10 w-full min-w-0 rounded border px-2" /><span>L</span></div></td><td className="p-2">{item.estadoReferencia === 'SIN_DATOS' ? 'SIN DATOS' : `Inventario ${current.fuente.fecha} · VESPERTINO`}</td></tr>)}</tbody></table></div>
        {current.detalles.length === 0 && <p className="mt-3 text-slate-600">No hay sabores activos o referencias para proponer.</p>}
        {(current.insumos ?? []).length > 0 && <><h3 className="mt-5 font-semibold">Insumos</h3><p className="text-sm text-slate-600">Conteo de insumos del mismo cierre contra el mínimo y el máximo de piezas de la sucursal. Sin conteo, captura cuántas enviar (o 0).</p><div className="mt-2 overflow-x-auto"><table className="w-full min-w-[48rem] border-collapse text-left text-sm"><thead><tr className="border-b"><th className="p-2">Insumo</th><th className="p-2">Mínimo · máximo</th><th className="p-2">Existencia origen</th><th className="p-2">Sugerencia</th><th className="p-2">Piezas decididas</th></tr></thead><tbody>{current.insumos.map((item) => { const valor = decisionesInsumo[item.insumoId] ?? ''; return <tr key={item.insumoId} className="border-b"><th className="p-2 font-medium">{item.insumo}{item.insumoActivo ? '' : ' · inactivo'}{item.piezasPorPaquete ? <span className="block text-xs font-normal text-slate-500">Paquete de {item.piezasPorPaquete}</span> : null}</th><td className="p-2">{item.minimo} · {item.maximo} pzas</td><td className="p-2">{item.existenciaPiezas === null ? 'Sin conteo' : `${item.existenciaPiezas} pzas`}</td><td className="p-2">{item.sugerenciaPiezas === null ? 'SIN DATOS' : <>{item.sugerenciaPiezas} pzas{item.opcional && <span className="ml-2 rounded bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900">Opcional</span>}</>}</td><td className="p-2"><div className="flex min-w-36 items-center gap-2"><input aria-label={`Piezas decididas de ${item.insumo}`} inputMode="numeric" value={valor} aria-invalid={valor !== '' && !PIEZAS.test(valor)} disabled={current.estado !== 'BORRADOR' || current.obsoleta || !item.insumoActivo || save.isPending} onChange={(event) => { const value = event.currentTarget.value; setDecisionesInsumo((values) => ({ ...values, [item.insumoId]: value })); setDirty(true); setNotice(''); }} className="min-h-10 w-full min-w-0 rounded border px-2 aria-[invalid=true]:border-red-700" /><span>pzas</span></div></td></tr>; })}</tbody></table></div></>}
        <div className="mt-4 flex flex-wrap gap-3">
          {notice && <p role="status" aria-live="polite" className="basis-full rounded bg-emerald-100 p-3 text-emerald-900">{notice}</p>}
          {confirm.isSuccess && confirm.data?.id === current.id && <div className="basis-full rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-950"><p className="font-semibold">La propuesta quedó confirmada para {confirm.data.fecha}.</p>{user?.permissions.includes('abastecimiento:read') && <Link to={`/produccion/abastecimiento-sucursales?fecha=${encodeURIComponent(confirm.data.fecha)}`} className="mt-3 inline-flex min-h-11 items-center rounded bg-fuchsia-800 px-4 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Ver abastecimiento aprobado de esta fecha</Link>}<Link to="/" className="ml-3 mt-3 inline-flex min-h-11 items-center rounded border border-fuchsia-800 px-4 font-semibold text-fuchsia-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Volver al inicio</Link></div>}
          {current.estado === 'BORRADOR' && <>
            <button type="button" disabled={!dirty || current.obsoleta || save.isPending || Object.values(decisionesInsumo).some((v) => v !== '' && !PIEZAS.test(v))} onClick={() => save.mutate()} className="min-h-11 rounded bg-fuchsia-800 px-5 font-semibold text-white disabled:opacity-50">{save.isPending ? 'Guardando…' : 'Guardar borrador'}</button>
            <button type="button" disabled={dirty || current.obsoleta || confirm.isPending || current.detalles.some((item) => item.saborActivo && (decisiones[item.saborId] ?? '') === '') || (current.insumos ?? []).some((item) => item.insumoActivo && (decisionesInsumo[item.insumoId] ?? '') === '')} onClick={() => confirm.mutate()} className="min-h-11 rounded bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50">Confirmar propuesta</button>
            {current.obsoleta && <button type="button" disabled={recalculate.isPending} onClick={() => { if (dirty && !window.confirm('La nueva versión reinicia las decisiones manuales sin guardar. ¿Continuar?')) return; recalculate.mutate(); }} className="min-h-11 rounded border border-amber-700 px-4 text-amber-950">{recalculate.isPending ? 'Recalculando…' : 'Crear versión recalculada'}</button>}
            {dirty && <button type="button" onClick={() => { setDecisiones(decisionesDe(current)); setDecisionesInsumo(decisionesInsumoDe(current)); setDirty(false); setNotice(''); }} className="min-h-11 rounded border px-4">Descartar cambios</button>}
          </>}
        </div>
      </section>}
    </div>
  </section>;
}
