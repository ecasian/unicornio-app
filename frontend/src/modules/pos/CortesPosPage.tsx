import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { posApi, type CorteCaja } from '../../shared/api/pos';
import { sucursalesApi } from '../../shared/api/sucursales';

const pesos = (valor: string) => `$${Number(valor).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hora = (valor: string | null) => (valor ? new Date(valor).toLocaleTimeString('es-MX', { timeStyle: 'short' }) : '—');
const METODOS: Array<[keyof CorteCaja['resumen']['porMetodo'], string]> = [
  ['EFECTIVO', 'Efectivo'], ['TARJETA_CREDITO', 'Crédito'], ['TARJETA_DEBITO', 'Débito'], ['TRANSFERENCIA', 'Transferencia'],
];

function estiloDiferencia(diferencia: string | null) {
  if (diferencia === null) return 'bg-slate-100 text-slate-700';
  const valor = Number(diferencia);
  if (valor < 0) return 'bg-red-100 text-red-900';
  if (valor > 0) return 'bg-amber-100 text-amber-950';
  return 'bg-emerald-100 text-emerald-900';
}

/** Consulta de cortes de caja del POS por día: ventas, movimientos y diferencias del corte a ciegas. */
export function CortesPosPage() {
  // El inicio enlaza a los cortes de un día con ?fecha=AAAA-MM-DD.
  const [searchParams] = useSearchParams();
  const [fecha, setFecha] = useState(() => searchParams.get('fecha') ?? '');
  const [sucursalId, setSucursalId] = useState('');
  const sucursales = useQuery({ queryKey: ['sucursales'], queryFn: sucursalesApi.list });
  const cortes = useQuery({ queryKey: ['pos', 'cortes', fecha, sucursalId], queryFn: () => posApi.cortes(fecha || undefined, sucursalId ? Number(sucursalId) : undefined) });
  return <section className="mx-auto max-w-5xl space-y-5 px-4 py-6">
    <header className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Cortes de caja</h1>
      <p className="text-slate-600">Cada empleada abre su turno con fondo y lo cierra con su corte a ciegas: captura lo que contó sin ver lo esperado. La diferencia negativa es faltante; la positiva, sobrante.</p>
      <div className="flex flex-wrap gap-3">
        <label className="grid gap-1 text-sm">Día
          <input type="date" aria-label="Día de los cortes" value={fecha} onChange={(event) => setFecha(event.currentTarget.value)} className="min-h-11 rounded border px-3" />
        </label>
        <label className="grid gap-1 text-sm">Sucursal
          <select aria-label="Sucursal de los cortes" value={sucursalId} onChange={(event) => setSucursalId(event.currentTarget.value)} className="min-h-11 rounded border px-3">
            <option value="">Todas</option>
            {(sucursales.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.nombre}</option>)}
          </select>
        </label>
      </div>
    </header>
    {cortes.isPending && <p role="status" className="rounded bg-white p-4">Cargando cortes…</p>}
    {cortes.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{cortes.error.message}</p>}
    {cortes.data && <p className="text-sm text-slate-600">Turnos abiertos el {cortes.data.fecha} ({cortes.data.timezone}).</p>}
    {cortes.data && !cortes.data.turnos.length && <p className="rounded bg-white p-4 text-slate-600">No hay turnos en ese día.</p>}
    {cortes.data?.turnos.map((turno) => <article key={turno.id} className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{turno.sucursal.nombre} · {turno.cajera.nombre}{turno.turnoSucursal ? ` · ${turno.turnoSucursal === 'MATUTINO' ? 'Matutino' : 'Vespertino'}` : ''}</h2>
          <p className="text-sm text-slate-600">Abrió {hora(turno.abiertoAt)} · {turno.estado === 'ABIERTO' ? 'Turno abierto' : `Cerró ${hora(turno.cerradoAt)}${turno.cerradoPor && turno.cerradoPor.id !== turno.cajera.id ? ` (cortó ${turno.cerradoPor.nombre})` : ''}`}</p>
          {turno.cierreProgramadoAt && <p className="text-sm text-slate-600">Corte a partir de las {hora(turno.cierreProgramadoAt)}</p>}
          {turno.cierreAnticipado
            ? <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-sm font-semibold text-amber-950">Cerró antes de la hora: {turno.motivoCierreAnticipado}{turno.cierreAutorizadoPor ? ` · autorizó ${turno.cierreAutorizadoPor.nombre}` : ''}</p>
            : turno.cierreAutorizadoPor && <p className="text-sm text-slate-600">Corte autorizado por {turno.cierreAutorizadoPor.nombre}</p>}
          {turno.conteos && <p className="text-sm text-slate-600">Conteos de inventario: {[
            turno.conteos.some((c) => c.momento === 'APERTURA') ? 'apertura' : 'sin apertura',
            turno.conteos.some((c) => c.momento === 'CIERRE') ? 'cierre' : turno.estado === 'ABIERTO' ? 'cierre pendiente' : 'sin cierre',
          ].join(' · ')}{turno.conteos.some((c) => c.corregido) ? ' · con corrección' : ''}</p>}
          {(turno.abiertoSinConexion || turno.cerradoSinConexion || Boolean(turno.ventasSinConexion)) && <p className="mt-1 inline-block rounded-full bg-sky-100 px-3 py-0.5 text-xs font-bold text-sky-900">
            Sin internet: {[turno.abiertoSinConexion && 'apertura', turno.cerradoSinConexion && 'corte', turno.ventasSinConexion ? `${turno.ventasSinConexion} ventas` : null].filter(Boolean).join(', ')}
          </p>}
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${estiloDiferencia(turno.diferencia)}`}>
          {turno.diferencia === null ? 'Sin corte' : Number(turno.diferencia) === 0 ? 'Cuadró' : `${Number(turno.diferencia) < 0 ? 'Faltante' : 'Sobrante'} ${pesos(String(Math.abs(Number(turno.diferencia))))}`}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-slate-500">Ventas</dt><dd className="font-bold">{turno.resumen.ventas} · {pesos(turno.resumen.totalVentas)}</dd></div>
        {METODOS.map(([clave, etiqueta]) => <div key={clave}><dt className="text-slate-500">{etiqueta}</dt><dd className="font-bold">{pesos(turno.resumen.porMetodo[clave])}</dd></div>)}
        {turno.resumen.descuentosAutorizados && turno.resumen.descuentosAutorizados.ventas > 0
          && <div><dt className="text-slate-500">Descuentos autorizados</dt><dd className="font-bold">{turno.resumen.descuentosAutorizados.ventas} · {pesos(turno.resumen.descuentosAutorizados.total)}</dd></div>}
        <div><dt className="text-slate-500">Cancelaciones</dt><dd className="font-bold">{turno.resumen.cancelaciones} · {pesos(turno.resumen.totalCancelado)}</dd></div>
        <div><dt className="text-slate-500">Fondo</dt><dd className="font-bold">{pesos(turno.resumen.fondoInicial)}</dd></div>
        <div><dt className="text-slate-500">Entradas / retiros</dt><dd className="font-bold">{pesos(turno.resumen.entradas)} / {pesos(turno.resumen.retiros)}</dd></div>
        {turno.resumen.pedidos && Number(turno.resumen.pedidos.anticipos) + Number(turno.resumen.pedidos.liquidaciones) + Number(turno.resumen.pedidos.devoluciones) > 0
          && <div><dt className="text-slate-500">Pedidos: anticipos / resto / devoluciones</dt><dd className="font-bold">{pesos(turno.resumen.pedidos.anticipos)} / {pesos(turno.resumen.pedidos.liquidaciones)} / {pesos(turno.resumen.pedidos.devoluciones)}</dd></div>}
        <div><dt className="text-slate-500">Efectivo esperado</dt><dd className="font-bold">{pesos(turno.resumen.efectivoEsperado)}</dd></div>
        <div><dt className="text-slate-500">Efectivo contado</dt><dd className="font-bold">{turno.efectivoContado === null ? '—' : pesos(turno.efectivoContado)}</dd></div>
        <div><dt className="text-slate-500">Aperturas sin venta</dt><dd className="font-bold">{turno.resumen.aperturasCajon}</dd></div>
      </dl>
      {turno.notaCierre && <p className="rounded bg-slate-50 p-3 text-sm">Nota del corte: {turno.notaCierre}</p>}
      {Boolean(turno.ventasConDiferencias?.length) && <div className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">
        <p className="font-semibold text-amber-950">Ventas sin internet que no coincidieron con el catálogo (se registraron como se cobraron):</p>
        <ul className="mt-1 list-disc pl-5 text-amber-950">
          {turno.ventasConDiferencias!.map((venta) => <li key={venta.folio}>Folio {venta.folio}: {venta.diferencias.map((d) => d.detalle).join('; ')}</li>)}
        </ul>
      </div>}
    </article>)}
  </section>;
}
