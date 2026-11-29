import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { inventarioSucursalesApi, type InventarioReporte, type TurnoInventario } from '../../shared/api/inventario-sucursales';
import { ubicacionSiRequiere } from '../../shared/ubicacion';
import type { Closure } from './CierreQrPage';

type Valores = Record<number, string>;
const LITROS = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;
const valoresDe = (report: InventarioReporte | null | undefined): Valores =>
  Object.fromEntries((report?.detalles ?? []).map(({ saborId, litros }) => [saborId, litros]));
const formatoFecha = (value: string | null) => (value ? new Date(value).toLocaleString('es-MX') : '');

export function CapturaInventarioPage({ closure }: { closure?: Closure }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const user = useOutletContext<AuthUser | undefined>();
  const assignedBranchId = user?.sucursalId;
  const puedeCorregir = !closure && Boolean(user?.permissions?.includes('inventario-sucursales:correct'));
  const catalogs = useQuery({ queryKey: ['inventario-sucursales', 'catalogos', closure?.sucursalId ?? 'todas'], queryFn: inventarioSucursalesApi.captureCatalogs });
  const [fecha, setFecha] = useState('');
  const [turno, setTurno] = useState<TurnoInventario | ''>(closure?.turno ?? '');
  const [selectedBranchId, setSucursalId] = useState<number | ''>('');
  const sucursalId = closure?.sucursalId ?? assignedBranchId ?? selectedBranchId;
  const [borrador, setBorrador] = useState<Valores | null>(null);
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [notice, setNotice] = useState('');
  const fechaActiva = closure?.fecha ?? (fecha || catalogs.data?.fecha || '');
  const reportKey = ['inventario-sucursales', 'reporte', sucursalId, fechaActiva, turno] as const;
  const report = useQuery({ queryKey: reportKey, queryFn: () => inventarioSucursalesApi.getReport(Number(sucursalId), fechaActiva, turno as TurnoInventario), enabled: Boolean(sucursalId && fechaActiva && turno) });
  const saved = report.data?.reporte ?? null;
  const anteriores = report.data?.versionesAnteriores ?? [];
  const confirmado = saved?.estado === 'CONFIRMADO';
  const selectedBranch = catalogs.data?.sucursales.find((item) => item.id === sucursalId);
  const surtido = selectedBranch?.sabores ?? [];
  const guardados = valoresDe(saved);
  const valores = borrador ?? guardados;
  const editable = !confirmado || corrigiendo;
  const capturados = surtido.filter(({ id }) => (valores[id] ?? '') !== '');
  const formatoValido = capturados.every(({ id }) => LITROS.test(valores[id]));
  const completo = surtido.length > 0 && capturados.length === surtido.length && formatoValido;
  const dirty = surtido.some(({ id }) => (valores[id] ?? '') !== (guardados[id] ?? ''));
  const guardadoCompleto = surtido.length > 0 && surtido.every(({ id }) => (guardados[id] ?? '') !== '');
  const fueraDeSurtido = (saved?.detalles ?? []).filter(({ saborId }) => !surtido.some(({ id }) => id === saborId));
  const detallesCapturados = () => capturados.map(({ id }) => ({ saborId: id, litros: valores[id] }));
  const reiniciar = () => { setBorrador(null); setCorrigiendo(false); setMotivo(''); setNotice(''); };

  const save = useMutation({
    mutationFn: () => inventarioSucursalesApi.saveReport({ fecha: fechaActiva, sucursalId: Number(sucursalId), turno: turno as TurnoInventario, detalles: detallesCapturados() }),
    onSuccess: () => { setBorrador(null); setNotice('Borrador guardado. Revísalo y confirma cuando esté correcto.'); void client.invalidateQueries({ queryKey: reportKey }); },
  });
  const confirm = useMutation({
    mutationFn: async () => inventarioSucursalesApi.confirmReport(saved!.id, await ubicacionSiRequiere(user)),
    onSuccess: (confirmed) => {
      setNotice('Inventario confirmado. El reporte queda inmutable.');
      if (closure) {
        // El comprobante limpia la caché al montarse; limpiarla aquí haría que el layout pidiera la sesión ya revocada.
        navigate('/cierre/comprobante', { replace: true, state: {
          sucursal: closure.sucursal, turno: closure.turno, fecha: closure.fecha, confirmadoAt: confirmed.confirmadoAt,
          detalles: confirmed.detalles.map(({ sabor, litros }) => ({ sabor, litros })),
        } });
      } else {
        void client.invalidateQueries({ queryKey: reportKey });
        void client.invalidateQueries({ queryKey: ['inventario-sucursales', 'resumen'] });
      }
    },
  });
  const correct = useMutation({
    mutationFn: () => inventarioSucursalesApi.correctReport(saved!.id, { detalles: detallesCapturados(), motivo: motivo.trim() }),
    onSuccess: () => {
      reiniciar();
      setNotice('Corrección guardada. La versión anterior queda en el historial y la propuesta de abastecimiento deberá revisarse.');
      void client.invalidateQueries({ queryKey: reportKey });
      void client.invalidateQueries({ queryKey: ['inventario-sucursales', 'resumen'] });
    },
  });
  const error = [catalogs.error, report.error, save.error, confirm.error, correct.error].find(Boolean) as Error | undefined;
  const ocupado = save.isPending || confirm.isPending || correct.isPending;

  return <section className="space-y-5">
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <section className="rounded-xl bg-white p-5 shadow-sm">
        <h1 className="text-2xl font-bold">Inventario de sucursales por turno</h1>
        <p className="mt-1 text-slate-600">Registra los litros físicos de cada sabor de la sucursal. Para confirmar, todos los sabores deben tener litros, incluso cero.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-sm">Fecha operativa
            <input type="date" value={fechaActiva} disabled={Boolean(closure)} onChange={(event) => { setFecha(event.currentTarget.value); reiniciar(); }} className="min-h-11 rounded border px-3" />
          </label>
          <label className="grid gap-1 text-sm">Turno
            <select value={turno} disabled={Boolean(closure)} onChange={(event) => { setTurno((event.currentTarget.value || '') as TurnoInventario | ''); reiniciar(); }} className="min-h-11 rounded border px-3">
              <option value="">Seleccionar turno</option><option value="MATUTINO">Matutino</option><option value="VESPERTINO">Vespertino</option>
            </select>
          </label>
          {closure || assignedBranchId
            ? <p className="self-end rounded border bg-slate-50 px-3 py-2 text-sm">Sucursal: {closure?.sucursal ?? selectedBranch?.nombre ?? 'Cargando…'}</p>
            : <label className="grid gap-1 text-sm">Sucursal
              <select value={sucursalId} onChange={(event) => { setSucursalId(event.currentTarget.value ? Number(event.currentTarget.value) : ''); reiniciar(); }} className="min-h-11 rounded border px-3">
                <option value="">Seleccionar sucursal</option>
                {catalogs.data?.sucursales.map((branch) => <option key={branch.id} value={branch.id}>{branch.nombre}</option>)}
              </select>
            </label>}
        </div>
        {catalogs.data && !closure && <p className="mt-2 text-xs text-slate-500">Fecha operativa según {catalogs.data.timezone}</p>}
        {selectedBranch && turno && <p className="mt-2 rounded bg-blue-50 p-3 text-sm text-blue-950">Horario informativo: {selectedBranch.horarios?.[turno] ?? 'No definido en los horarios de operación.'}. La captura permanece disponible fuera de horario.</p>}
        {!closure && turno === 'MATUTINO' && <p className="mt-2 rounded bg-amber-50 p-3 text-sm text-amber-950">El conteo matutino ayuda a anticipar lo que hará falta en la tarde.</p>}
        {!closure && turno === 'VESPERTINO' && <p className="mt-2 rounded bg-indigo-50 p-3 text-sm text-indigo-950">El conteo vespertino es la base del abastecimiento del día siguiente. No se calculan ventas comparando inventarios.</p>}
      </section>
      {(catalogs.isPending || (Boolean(sucursalId && turno) && report.isPending)) && <p role="status" className="rounded bg-white p-4">Cargando sucursales, sabores e inventario…</p>}
      {error && <div role="alert" className="rounded bg-red-100 p-4 text-red-900"><p>{error.message}</p><button type="button" onClick={() => { void catalogs.refetch(); void report.refetch(); }} className="mt-2 min-h-11 rounded bg-red-800 px-4 font-semibold text-white">Reintentar</button></div>}
      {notice && !(confirmado && confirm.isSuccess) && <p role="status" className="rounded bg-emerald-100 p-4 text-emerald-900">{notice}</p>}
      {Boolean(sucursalId && turno && fechaActiva && report.data) && <section className="space-y-5 rounded-xl bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">{selectedBranch?.nombre} · {fechaActiva} · {turno}</h2>
          {saved && <span className={`rounded-full px-3 py-1 text-sm font-semibold ${confirmado ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'}`}>{confirmado ? (saved.corrigeReporteId ? 'Confirmado · versión corregida' : 'Confirmado · inmutable') : 'Borrador editable'}</span>}
        </div>

        {confirmado && saved && !corrigiendo && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
          <p className="font-semibold">{closure ? 'Este turno ya fue confirmado' : 'Inventario confirmado y conservado en el historial.'}</p>
          {saved.confirmadoPor && <p className="mt-1 text-sm">{saved.corrigeReporteId ? 'Corrigió' : 'Confirmó'} {saved.confirmadoPor.nombre}.</p>}
          {saved.motivoCorreccion && <p className="mt-1 text-sm">Motivo de la corrección: {saved.motivoCorreccion}</p>}
          {!closure && <div className="mt-3 flex flex-wrap gap-3">
            <Link to={`/inventario-sucursales/consulta?fecha=${encodeURIComponent(fechaActiva)}&turno=${encodeURIComponent(turno)}&sucursalId=${sucursalId}#inventario-sucursal-${sucursalId}`} className="inline-flex min-h-11 items-center rounded bg-fuchsia-800 px-4 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Consultar este inventario</Link>
            {puedeCorregir && saved.turno && <button type="button" onClick={() => { setCorrigiendo(true); setBorrador(guardados); setNotice(''); }} className="inline-flex min-h-11 items-center rounded border border-amber-700 bg-white px-4 font-semibold text-amber-900">Corregir cierre</button>}
            <Link to="/" className="inline-flex min-h-11 items-center rounded border border-fuchsia-800 px-4 font-semibold text-fuchsia-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Volver al inicio</Link>
          </div>}
        </div>}

        {corrigiendo && <p className="rounded bg-amber-50 p-3 text-sm text-amber-950">Estás corrigiendo un cierre confirmado. Se guardará como una versión nueva; la anterior queda en el historial con quien la confirmó.</p>}

        {surtido.length === 0
          ? <p role="alert" className="rounded bg-amber-50 p-4 text-amber-950">Esta sucursal no tiene sabores configurados. Un administrador debe definir su stock objetivo antes de capturar y confirmar cierres.</p>
          : <ul className="divide-y rounded border">
            {surtido.map((flavor) => {
              const value = valores[flavor.id] ?? '';
              const invalido = value !== '' && !LITROS.test(value);
              return <li key={flavor.id} className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)] sm:items-center">
                <label htmlFor={`litros-${flavor.id}`} className="min-w-0 break-words font-medium">{flavor.nombre}</label>
                <div className="grid gap-1">
                  <input id={`litros-${flavor.id}`} aria-label={`Litros de ${flavor.nombre}`} type="text" inputMode="decimal" placeholder="Litros" value={value} disabled={!editable || ocupado}
                    aria-invalid={invalido}
                    onChange={(event) => { const next = event.currentTarget.value.trim().replace(',', '.'); setBorrador((current) => ({ ...(current ?? guardados), [flavor.id]: next })); }}
                    className="box-border min-h-11 w-full min-w-0 rounded border px-3 aria-[invalid=true]:border-red-700" />
                  {invalido && <span className="text-xs text-red-800">Usa litros no negativos con hasta tres decimales.</span>}
                </div>
              </li>;
            })}
          </ul>}
        {fueraDeSurtido.length > 0 && editable && <p className="text-sm text-amber-900">El borrador tenía sabores que ya no pertenecen al surtido ({fueraDeSurtido.map(({ sabor }) => sabor).join(', ')}); no se incluirán al guardar.</p>}

        {!confirmado && surtido.length > 0 && <div className="flex flex-wrap gap-3">
          <button type="button" disabled={ocupado || confirm.isSuccess || !formatoValido || capturados.length === 0} onClick={() => save.mutate()} className="min-h-11 rounded bg-fuchsia-800 px-5 font-semibold text-white disabled:opacity-50">{save.isPending ? 'Guardando…' : 'Guardar borrador'}</button>
          {saved && <button type="button" disabled={dirty || !guardadoCompleto || ocupado || confirm.isSuccess} onClick={() => confirm.mutate()} className="min-h-11 rounded bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50">{confirm.isPending ? 'Confirmando…' : 'Confirmar inventario'}</button>}
        </div>}
        {saved && !confirmado && dirty && <p className="text-sm text-amber-900">Guarda los cambios y revisa el borrador antes de confirmar.</p>}
        {!confirmado && surtido.length > 0 && !dirty && !guardadoCompleto && <p className="text-sm text-amber-900">Para confirmar, captura y guarda los litros de todos los sabores ({capturados.length} de {surtido.length}), incluso cero.</p>}

        {corrigiendo && <div className="grid gap-3">
          <label className="grid gap-1 text-sm">Motivo de la corrección
            <textarea value={motivo} maxLength={500} rows={2} onChange={(event) => setMotivo(event.currentTarget.value)} className="rounded border px-3 py-2" placeholder="Ejemplo: se escaneó el QR de otra sucursal" />
          </label>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={!completo || motivo.trim().length < 3 || ocupado} onClick={() => correct.mutate()} className="min-h-11 rounded bg-amber-700 px-5 font-semibold text-white disabled:opacity-50">{correct.isPending ? 'Guardando…' : 'Guardar corrección'}</button>
            <button type="button" disabled={ocupado} onClick={reiniciar} className="min-h-11 rounded border px-5 font-semibold">Cancelar</button>
          </div>
        </div>}

        {anteriores.length > 0 && <details className="rounded border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Versiones anteriores ({anteriores.length})</summary>
          <ul className="mt-2 space-y-2">
            {anteriores.map((version) => <li key={version.id} className="rounded bg-slate-50 p-2">
              <p>Confirmó {version.confirmadoPor?.nombre ?? 'sin autor registrado'} · {formatoFecha(version.confirmadoAt)} · sustituida</p>
              <p className="text-slate-600">{version.detalles.map(({ sabor, litros }) => `${sabor}: ${litros} L`).join(' · ')}</p>
            </li>)}
          </ul>
        </details>}
      </section>}
    </div>
  </section>;
}
