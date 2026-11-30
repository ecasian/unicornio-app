import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { ESTADO_PEDIDO, pedidosAnticipadosApi, sumarDias, type PedidoAnticipado } from '../../shared/api/pedidos-anticipados';

const pesos = (valor: string) => `$${Number(valor).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const hoyLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const nombreMes = (mes: string) => new Date(`${mes}-01T12:00:00Z`).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fechaLarga = (fecha: string) => new Date(`${fecha}T12:00:00Z`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
function rangoMes(mes: string) {
  const desde = `${mes}-01`;
  const [anio, numero] = mes.split('-').map(Number);
  const hasta = new Date(Date.UTC(anio!, numero!, 0)).toISOString().slice(0, 10);
  return { desde, hasta };
}
function moverMes(mes: string, delta: number) {
  const [anio, numero] = mes.split('-').map(Number);
  return new Date(Date.UTC(anio!, numero! - 1 + delta, 1)).toISOString().slice(0, 7);
}
const COLOR: Record<string, string> = {
  PENDIENTE: 'border-amber-300 bg-amber-50', CONFIRMADO: 'border-emerald-300 bg-emerald-50', RECHAZADO: 'border-red-200 bg-red-50 text-slate-600',
  CANCELADO: 'border-slate-200 bg-slate-50 text-slate-600', EN_CAMINO: 'border-sky-300 bg-sky-50', EN_SUCURSAL: 'border-sky-300 bg-sky-50', ENTREGADO: 'border-slate-200',
};

/**
 * Calendario de pedidos anticipados para producción (fase 7). Los pedidos llegan de la tablet de cada sucursal
 * en cuanto se capturan; producción los confirma o rechaza y los envía ligados a un traspaso.
 */
export function PedidosAnticipadosPage() {
  const user = useOutletContext<AuthUser | undefined>();
  const puedeGestionar = Boolean(user?.permissions.includes('pedidos-anticipados:manage'));
  const hoy = hoyLocal();
  const [mes, setMes] = useState(hoy.slice(0, 7));
  const [dia, setDia] = useState(hoy);
  const { desde, hasta } = rangoMes(mes);
  const calendario = useQuery({ queryKey: ['pedidos-anticipados', desde, hasta], queryFn: () => pedidosAnticipadosApi.calendario(desde, hasta), refetchInterval: 60_000 });
  const porConfirmar = useQuery({
    queryKey: ['pedidos-anticipados', 'por-confirmar', hoy], refetchInterval: 60_000,
    queryFn: async () => (await pedidosAnticipadosApi.calendario(sumarDias(hoy, -7), sumarDias(hoy, 55))).pedidos.filter((p) => p.estado === 'PENDIENTE'),
  });
  const primerDia = (new Date(`${desde}T12:00:00Z`).getUTCDay() + 6) % 7;
  const delDia = calendario.data?.pedidos.filter((p) => p.fechaEntrega === dia) ?? [];
  const error = (calendario.error ?? porConfirmar.error) as Error | null;

  return <section className="mx-auto max-w-6xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Pedidos anticipados</h1>
      <p className="mt-1 text-slate-600">Las sucursales capturan los pedidos en la tablet con anticipo y llegan aquí al momento. Confírmalos o recházalos; los confirmados se envían en un traspaso a su sucursal.</p>
    </header>
    {error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{error.message}</p>}

    {porConfirmar.data && porConfirmar.data.length > 0 && <section className="space-y-3 rounded-xl border-2 border-amber-300 bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold">Por confirmar ({porConfirmar.data.length})</h2>
      <ul className="space-y-3">{porConfirmar.data.map((p) => <PedidoCard key={p.id} pedido={p} puedeGestionar={puedeGestionar} mostrarFecha />)}</ul>
    </section>}

    <section className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => setMes(moverMes(mes, -1))} className="min-h-11 rounded border px-4 font-semibold" aria-label="Mes anterior">←</button>
        <h2 className="text-xl font-bold capitalize">{nombreMes(mes)}</h2>
        <button type="button" onClick={() => setMes(moverMes(mes, 1))} className="min-h-11 rounded border px-4 font-semibold" aria-label="Mes siguiente">→</button>
      </div>
      {calendario.data && <p className="text-sm text-slate-600">Cupo de natas: {calendario.data.cupoNatasKgDia} kg por día.</p>}
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500">{DIAS_SEMANA.map((d) => <span key={d}>{d}</span>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: primerDia }, (_, i) => <span key={`v${i}`} />)}
        {calendario.data?.dias.map((d) => {
          const pendientes = calendario.data.pedidos.filter((p) => p.fechaEntrega === d.fecha && p.estado === 'PENDIENTE').length;
          return <button key={d.fecha} type="button" onClick={() => setDia(d.fecha)} aria-pressed={dia === d.fecha} aria-label={`${fechaLarga(d.fecha)}: ${d.pedidos} pedidos`}
            className={`min-h-20 rounded border p-1 text-left text-xs ${dia === d.fecha ? 'border-fuchsia-800 ring-2 ring-fuchsia-800' : ''} ${d.fecha === hoy ? 'bg-fuchsia-50' : 'bg-white'}`}>
            <span className="block text-sm font-bold">{Number(d.fecha.slice(8))}</span>
            {d.pedidos > 0 && <span className="block font-semibold">{d.pedidos} pedido{d.pedidos === 1 ? '' : 's'}</span>}
            {pendientes > 0 && <span className="block font-semibold text-amber-800">{pendientes} por confirmar</span>}
            {Number(d.natasKg) > 0 && <span className={`block ${Number(d.natasLibresKg) === 0 ? 'text-red-700' : 'text-slate-600'}`}>Natas {d.natasKg}/{calendario.data.cupoNatasKgDia} kg</span>}
          </button>;
        })}
      </div>
    </section>

    <section className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold capitalize">{fechaLarga(dia)}</h2>
      {calendario.isPending && <p role="status">Cargando pedidos…</p>}
      {calendario.data && delDia.length === 0 && <p className="text-slate-600">No hay pedidos para este día.</p>}
      <ul className="space-y-3">{delDia.map((p) => <PedidoCard key={p.id} pedido={p} puedeGestionar={puedeGestionar} />)}</ul>
    </section>

    {puedeGestionar && calendario.data && <CupoNatas actual={calendario.data.cupoNatasKgDia} />}
  </section>;
}

function PedidoCard({ pedido, puedeGestionar, mostrarFecha = false }: { pedido: PedidoAnticipado; puedeGestionar: boolean; mostrarFecha?: boolean }) {
  const client = useQueryClient();
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const refrescar = () => { void client.invalidateQueries({ queryKey: ['pedidos-anticipados'] }); };
  const confirmar = useMutation({ mutationFn: () => pedidosAnticipadosApi.confirmar(pedido.id), onSuccess: refrescar });
  const rechazar = useMutation({ mutationFn: () => pedidosAnticipadosApi.rechazar(pedido.id, motivo.trim()), onSuccess: () => { setRechazando(false); refrescar(); } });
  const error = (confirmar.error ?? rechazar.error) as Error | null;
  return <li className={`space-y-2 rounded border p-4 ${COLOR[pedido.estado]}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold">#{pedido.id} · {pedido.sucursal.nombre} · {pedido.clienteNombre}{pedido.clienteCelular ? ` · ${pedido.clienteCelular}` : ''}</p>
      <span className="rounded-full bg-white px-3 py-1 text-sm font-semibold">{ESTADO_PEDIDO[pedido.estado]}</span>
    </div>
    {mostrarFecha && <p className="text-sm font-semibold capitalize">Entrega: {fechaLarga(pedido.fechaEntrega)}</p>}
    <ul className="text-sm">{pedido.detalles.map((d, i) => <li key={i}>{d.cantidad} × {d.producto}{d.sabor ? ` · ${d.sabor}` : ''}</li>)}</ul>
    <p className="text-sm text-slate-700">Total {pesos(pedido.total)} · anticipo {pesos(pedido.anticipo)}{Number(pedido.kgNatas) > 0 ? ` · ${pedido.kgNatas} kg de natas` : ''} · capturó {pedido.creadoPor.nombre}</p>
    {pedido.nota && <p className="text-sm">“{pedido.nota}”</p>}
    {pedido.motivoRechazo && <p className="text-sm">Rechazado por {pedido.revisadoPor?.nombre}: “{pedido.motivoRechazo}”</p>}
    {pedido.motivoCancelacion && <p className="text-sm">Cancelado por el cliente: “{pedido.motivoCancelacion}”</p>}
    {pedido.traspasoId && <p className="text-sm">Traspaso #{pedido.traspasoId}</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error.message}</p>}
    {puedeGestionar && (pedido.estado === 'PENDIENTE' || pedido.estado === 'CONFIRMADO') && !rechazando && <div className="flex flex-wrap gap-2">
      {pedido.estado === 'PENDIENTE' && <button type="button" disabled={confirmar.isPending} onClick={() => confirmar.mutate()} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{confirmar.isPending ? 'Confirmando…' : 'Confirmar pedido'}</button>}
      <button type="button" onClick={() => setRechazando(true)} className="min-h-11 rounded border border-red-700 px-4 font-semibold text-red-800">Rechazar</button>
    </div>}
    {rechazando && <div className="space-y-2 rounded border bg-white p-3">
      <p className="text-sm font-semibold">La sucursal verá el motivo y devolverá el anticipo al cliente.</p>
      <input aria-label={`Motivo del rechazo del pedido ${pedido.id}`} value={motivo} maxLength={300} placeholder="Ejemplo: no alcanzan las natas ese día" onChange={(event) => setMotivo(event.currentTarget.value)} className="min-h-11 w-full rounded border px-3" />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={motivo.trim().length < 3 || rechazar.isPending} onClick={() => rechazar.mutate()} className="min-h-11 rounded bg-red-700 px-4 font-semibold text-white disabled:opacity-50">{rechazar.isPending ? 'Rechazando…' : 'Confirmar rechazo'}</button>
        <button type="button" onClick={() => { setRechazando(false); setMotivo(''); }} className="min-h-11 rounded border px-4 font-semibold">Volver</button>
      </div>
    </div>}
  </li>;
}

function CupoNatas({ actual }: { actual: string }) {
  const client = useQueryClient();
  const [valor, setValor] = useState(actual);
  const guardar = useMutation({ mutationFn: () => pedidosAnticipadosApi.configurar(valor.trim()), onSuccess: () => { void client.invalidateQueries({ queryKey: ['pedidos-anticipados'] }); } });
  return <section className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
    <h2 className="text-xl font-bold">Cupo diario de natas</h2>
    <p className="text-sm text-slate-600">La tablet no deja pedir natas para un día que ya llegó al cupo y propone el siguiente día con espacio.</p>
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm">Kilos por día
        <input aria-label="Kilos de natas por día" inputMode="decimal" value={valor} onChange={(event) => setValor(event.currentTarget.value)} className="min-h-11 w-32 rounded border px-3" />
      </label>
      <button type="button" disabled={!/^\d{1,2}(?:\.\d{1,3})?$/.test(valor.trim()) || guardar.isPending} onClick={() => guardar.mutate()} className="min-h-11 rounded bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar cupo'}</button>
    </div>
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    {guardar.isSuccess && <p role="status" className="text-sm text-emerald-800">Cupo guardado.</p>}
  </section>;
}
