import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { sucursalesApi } from '../../shared/api/sucursales';
import { ubicacionSiRequiere } from '../../shared/ubicacion';
import { pedidosAnticipadosApi, sumarDias } from '../../shared/api/pedidos-anticipados';
import { ESTADO_TRASPASO, FORMATOS, inventarioProduccionApi, traspasosApi, type EstadoTraspaso, type FormatoTraspaso, type ResolucionTraspaso, type Traspaso } from '../../shared/api/traspasos';

type Linea = { key: number; saborId: number | ''; formato: FormatoTraspaso; cantidad: string };
const fecha = (value: string | null) => (value ? new Date(value).toLocaleString('es-MX') : '');
const litrosFormato = (formato: FormatoTraspaso) => FORMATOS.find((item) => item.value === formato)!.litros;
let nextKey = 1;
const lineaNueva = (): Linea => ({ key: nextKey++, saborId: '', formato: 'CUBETA_10', cantidad: '1' });

export function TraspasosPage() {
  const user = useOutletContext<AuthUser | undefined>();
  const permisos = user?.permissions ?? [];
  const puedeEnviar = permisos.includes('traspasos:manage');
  const puedeResolver = permisos.includes('traspasos:resolve');
  const puedeCancelar = permisos.includes('traspasos:cancel');
  const esAdmin = Boolean(user?.roles?.includes('ADMIN_GENERAL'));
  const client = useQueryClient();
  const [filtro, setFiltro] = useState<EstadoTraspaso | ''>('');
  const lista = useQuery({ queryKey: ['traspasos', filtro], queryFn: () => traspasosApi.list(filtro || undefined) });
  const sucursales = useQuery({ queryKey: ['sucursales'], queryFn: sucursalesApi.list, enabled: puedeEnviar });
  const inventario = useQuery({ queryKey: ['inventario-produccion'], queryFn: inventarioProduccionApi.get, enabled: puedeEnviar });
  const [sucursalId, setSucursalId] = useState<number | ''>('');
  const [lineas, setLineas] = useState<Linea[]>([lineaNueva()]);
  const [nota, setNota] = useState('');
  // La nota es opcional: el campo solo aparece al marcar la casilla.
  const [conNota, setConNota] = useState(false);
  const [notice, setNotice] = useState('');
  const [pedidoIds, setPedidoIds] = useState<number[]>([]);
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
  const confirmados = useQuery({
    queryKey: ['pedidos-anticipados', 'confirmados', hoy], enabled: puedeEnviar && permisos.includes('pedidos-anticipados:read'),
    queryFn: async () => (await pedidosAnticipadosApi.calendario(sumarDias(hoy, -14), sumarDias(hoy, 48))).pedidos.filter((p) => p.estado === 'CONFIRMADO'),
  });
  const pedidosSucursal = confirmados.data?.filter((p) => p.sucursal.id === sucursalId) ?? [];
  const sinConteoInicial = inventario.data?.conteoInicialRegistrado === false;
  const sabores = inventario.data?.saldos.filter((item) => item.activo) ?? [];
  const saldo = (saborId: number) => Number(sabores.find((item) => item.saborId === saborId)?.litros ?? 0);
  const litrosPorSabor = new Map<number, number>();
  for (const linea of lineas) if (linea.saborId && /^[1-9]\d*$/.test(linea.cantidad)) {
    litrosPorSabor.set(linea.saborId, (litrosPorSabor.get(linea.saborId) ?? 0) + litrosFormato(linea.formato) * Number(linea.cantidad));
  }
  const excedidos = [...litrosPorSabor].filter(([saborId, litros]) => litros > saldo(saborId));
  const claves = lineas.map((linea) => `${linea.saborId}:${linea.formato}`);
  const duplicadas = new Set(claves).size !== claves.length;
  const completas = lineas.every((linea) => linea.saborId && /^[1-9]\d*$/.test(linea.cantidad)) && (lineas.length > 0 || pedidoIds.length > 0);
  const totalLitros = [...litrosPorSabor.values()].reduce((sum, litros) => sum + litros, 0);
  const update = (key: number, change: Partial<Linea>) => setLineas((current) => current.map((linea) => (linea.key === key ? { ...linea, ...change } : linea)));

  const enviar = useMutation({
    mutationFn: async () => traspasosApi.enviar({
      sucursalId: Number(sucursalId), nota: nota.trim() || undefined, ubicacion: await ubicacionSiRequiere(user), pedidoIds: pedidoIds.length ? pedidoIds : undefined,
      detalles: lineas.map((linea) => ({ saborId: Number(linea.saborId), formato: linea.formato, cantidad: Number(linea.cantidad) })),
    }),
    onSuccess: (traspaso) => {
      setNotice(`Traspaso #${traspaso.id} enviado a ${traspaso.sucursal.nombre}: ${traspaso.litrosEnviados} L. Se descontó de producción y queda en camino hasta que la sucursal lo reciba.`);
      setLineas([lineaNueva()]); setNota(''); setConNota(false); setPedidoIds([]);
      void client.invalidateQueries({ queryKey: ['pedidos-anticipados'] });
      void client.invalidateQueries({ queryKey: ['traspasos'] });
      void client.invalidateQueries({ queryKey: ['inventario-produccion'] });
    },
  });
  const error = [lista.error, sucursales.error, inventario.error, enviar.error].find(Boolean) as Error | undefined;

  return <section className="mx-auto max-w-5xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Traspasos a sucursales</h1>
      <p className="mt-1 text-slate-600">Producción envía cubetas o litros sueltos; la empleada de la sucursal registra lo que realmente llegó. Si algo no coincide, el administrador decide qué pasó.</p>
    </header>
    {error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{error.message}</p>}
    {notice && <p role="status" className="rounded bg-emerald-100 p-4 text-emerald-900">{notice}</p>}

    {puedeEnviar && <section className="space-y-4 rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold">Nuevo traspaso</h2>
      {sinConteoInicial && <p role="alert" className="rounded bg-amber-50 p-3 text-amber-950">Producción todavía no registra su conteo inicial. Regístralo en Inventario de producción antes de enviar traspasos.</p>}
      <label className="grid gap-1 text-sm sm:max-w-sm">Sucursal destino
        <select value={sucursalId} onChange={(event) => { setSucursalId(event.currentTarget.value ? Number(event.currentTarget.value) : ''); setPedidoIds([]); }} className="min-h-11 rounded border px-3">
          <option value="">Seleccionar sucursal</option>
          {sucursales.data?.filter((item) => item.activo).map((item) => <option key={item.id} value={item.id}>{item.nombre}</option>)}
        </select>
      </label>
      <ul className="space-y-3">
        {lineas.map((linea, index) => <li key={linea.key} className="grid gap-2 rounded border p-3 sm:grid-cols-[minmax(0,1fr)_10rem_6rem_auto] sm:items-end">
          <label className="grid min-w-0 gap-1 text-sm">Sabor
            <select aria-label={`Sabor de la línea ${index + 1}`} value={linea.saborId} onChange={(event) => update(linea.key, { saborId: event.currentTarget.value ? Number(event.currentTarget.value) : '' })} className="min-h-11 w-full min-w-0 rounded border px-3">
              <option value="">Seleccionar sabor</option>
              {sabores.map((item) => <option key={item.saborId} value={item.saborId}>{item.sabor} · hay {item.litros} L</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm">Formato
            <select aria-label={`Formato de la línea ${index + 1}`} value={linea.formato} onChange={(event) => update(linea.key, { formato: event.currentTarget.value as FormatoTraspaso })} className="min-h-11 w-full min-w-0 rounded border px-3">
              {FORMATOS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm">Cantidad
            <input aria-label={`Cantidad de la línea ${index + 1}`} inputMode="numeric" value={linea.cantidad} onChange={(event) => update(linea.key, { cantidad: event.currentTarget.value.trim() })} className="min-h-11 w-full min-w-0 rounded border px-3" />
          </label>
          {(lineas.length > 1 || pedidoIds.length > 0) && <button type="button" onClick={() => setLineas((current) => current.filter((item) => item.key !== linea.key))} className="min-h-11 rounded px-3 text-red-800 underline">Quitar</button>}
        </li>)}
      </ul>
      <button type="button" onClick={() => setLineas((current) => [...current, lineaNueva()])} className="min-h-11 rounded border border-fuchsia-800 px-4 font-semibold text-fuchsia-900">Agregar sabor</button>
      {pedidosSucursal.length > 0 && <fieldset className="space-y-1 rounded border p-3">
        <legend className="px-1 text-sm font-semibold">Pedidos anticipados confirmados de esta sucursal</legend>
        {pedidosSucursal.map((p) => <label key={p.id} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={pedidoIds.includes(p.id)} onChange={(event) => { const marcado = event.currentTarget.checked; setPedidoIds((actual) => (marcado ? [...actual, p.id] : actual.filter((id) => id !== p.id))); }} />
          #{p.id} · entrega {p.fechaEntrega} · {p.clienteNombre} · {p.detalles.map((d) => `${d.cantidad} × ${d.producto}${d.sabor ? ` ${d.sabor}` : ''}`).join(', ')}
        </label>)}
      </fieldset>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-5" checked={conNota} onChange={(event) => { const marcado = event.currentTarget.checked; setConNota(marcado); if (!marcado) setNota(''); }} />
        Agregar nota para la sucursal
      </label>
      {conNota && <label className="grid gap-1 text-sm">Nota para la sucursal
        <input value={nota} maxLength={500} autoFocus onChange={(event) => setNota(event.currentTarget.value)} className="min-h-11 rounded border px-3" />
      </label>}
      {duplicadas && <p className="text-sm text-amber-900">Hay dos líneas con el mismo sabor y formato; súmalas en una sola.</p>}
      {excedidos.length > 0 && <p className="text-sm text-red-800">No alcanza el inventario de producción para: {excedidos.map(([saborId, litros]) => `${sabores.find((item) => item.saborId === saborId)?.sabor} (se envían ${litros} L, hay ${saldo(saborId)} L)`).join('; ')}.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={sinConteoInicial || !sucursalId || !completas || duplicadas || excedidos.length > 0 || enviar.isPending} onClick={() => enviar.mutate()} className="min-h-11 rounded bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50">{enviar.isPending ? 'Enviando…' : 'Enviar traspaso'}</button>
        <span className="text-sm text-slate-600">Total: {totalLitros} L</span>
      </div>
    </section>}

    <section className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-xl font-bold">Traspasos registrados</h2>
        <label className="grid gap-1 text-sm">Mostrar
          <select value={filtro} onChange={(event) => setFiltro(event.currentTarget.value as EstadoTraspaso | '')} className="min-h-11 rounded border px-3">
            <option value="">Todos</option>
            {(Object.keys(ESTADO_TRASPASO) as EstadoTraspaso[]).map((estado) => <option key={estado} value={estado}>{ESTADO_TRASPASO[estado]}</option>)}
          </select>
        </label>
      </div>
      {lista.isPending && <p role="status">Cargando traspasos…</p>}
      {lista.data?.length === 0 && <p className="text-slate-600">No hay traspasos con este filtro.</p>}
      <ul className="space-y-3">{lista.data?.map((traspaso) => <TraspasoCard key={traspaso.id} traspaso={traspaso} puedeResolver={puedeResolver} puedeCancelar={puedeCancelar && (esAdmin || traspaso.enviadoPor.id === user?.id)} />)}</ul>
    </section>
  </section>;
}

function TraspasoCard({ traspaso, puedeResolver, puedeCancelar }: { traspaso: Traspaso; puedeResolver: boolean; puedeCancelar: boolean }) {
  const client = useQueryClient();
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const cancelar = useMutation({
    mutationFn: () => traspasosApi.cancelar(traspaso.id, motivo.trim()),
    onSuccess: () => { setCancelando(false); void client.invalidateQueries({ queryKey: ['traspasos'] }); void client.invalidateQueries({ queryKey: ['inventario-produccion'] }); },
  });
  const [resolucion, setResolucion] = useState<ResolucionTraspaso | ''>('');
  const [nota, setNota] = useState('');
  const resolver = useMutation({
    mutationFn: () => traspasosApi.resolver(traspaso.id, { resolucion: resolucion as ResolucionTraspaso, nota: nota.trim() }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['traspasos'] }); void client.invalidateQueries({ queryKey: ['inventario-produccion'] }); },
  });
  const color = traspaso.estado === 'CON_DIFERENCIA' ? 'border-red-300 bg-red-50' : traspaso.estado === 'ENVIADO' ? 'border-amber-300 bg-amber-50' : traspaso.estado === 'CANCELADO' ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-slate-200';
  return <li className={`space-y-2 rounded border p-4 ${color}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold">#{traspaso.id} · {traspaso.sucursal.nombre}</p>
      <span className="rounded-full bg-white px-3 py-1 text-sm font-semibold">{ESTADO_TRASPASO[traspaso.estado]}</span>
    </div>
    <p className="text-sm">Envió {traspaso.enviadoPor.nombre} · {fecha(traspaso.enviadoAt)} · {traspaso.litrosEnviados} L{traspaso.notaEnvio ? ` · “${traspaso.notaEnvio}”` : ''}</p>
    {traspaso.recibidoPor && <p className="text-sm">Recibió {traspaso.recibidoPor.nombre} · {fecha(traspaso.recibidoAt)} · {traspaso.litrosRecibidos} L{traspaso.notaRecepcion ? ` · “${traspaso.notaRecepcion}”` : ''}</p>}
    <ul className="divide-y rounded border bg-white text-sm">
      {traspaso.detalles.map((linea) => {
        const diferente = linea.cantidadRecibida !== null && linea.cantidadRecibida !== linea.cantidadEnviada;
        return <li key={`${linea.saborId}-${linea.formato}`} className={`flex flex-wrap justify-between gap-2 px-3 py-2 ${diferente ? 'font-semibold text-red-800' : ''}`}>
          <span>{linea.sabor} · {linea.formatoNombre}</span>
          <span>Enviado {linea.cantidadEnviada}{linea.cantidadRecibida !== null ? ` · recibido ${linea.cantidadRecibida}` : ''}</span>
        </li>;
      })}
    </ul>
    {traspaso.pedidos && traspaso.pedidos.length > 0 && <ul className="rounded border bg-white text-sm">
      {traspaso.pedidos.map((p) => <li key={p.id} className="px-3 py-2">Pedido #{p.id} · {p.clienteNombre} · entrega {p.fechaEntrega}: {p.detalles.join(', ')}</li>)}
    </ul>}
    {traspaso.estado === 'CANCELADO' && <p className="text-sm">Canceló {traspaso.canceladoPor?.nombre} · {fecha(traspaso.canceladoAt)} · “{traspaso.motivoCancelacion}”. Los litros regresaron a producción.</p>}
    {traspaso.estado === 'ENVIADO' && puedeCancelar && !cancelando && <button type="button" onClick={() => setCancelando(true)} className="min-h-11 rounded border border-red-700 px-4 font-semibold text-red-800">Cancelar traspaso</button>}
    {traspaso.estado === 'ENVIADO' && puedeCancelar && cancelando && <div className="space-y-2 rounded border bg-white p-3">
      <p className="text-sm font-semibold">Solo se cancela mientras va en camino. Los litros regresan completos a producción y la sucursal ya no podrá recibirlo.</p>
      <input aria-label={`Motivo de cancelación del traspaso ${traspaso.id}`} value={motivo} maxLength={500} placeholder="Ejemplo: se cargó el sabor equivocado" onChange={(event) => setMotivo(event.currentTarget.value)} className="min-h-11 w-full rounded border px-3" />
      {cancelar.error && <p role="alert" className="text-sm text-red-800">{cancelar.error.message}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={motivo.trim().length < 3 || cancelar.isPending} onClick={() => cancelar.mutate()} className="min-h-11 rounded bg-red-700 px-4 font-semibold text-white disabled:opacity-50">{cancelar.isPending ? 'Cancelando…' : 'Confirmar cancelación'}</button>
        <button type="button" disabled={cancelar.isPending} onClick={() => { setCancelando(false); setMotivo(''); }} className="min-h-11 rounded border px-4 font-semibold">Volver</button>
      </div>
    </div>}
    {traspaso.estado === 'RESUELTO' && <p className="text-sm">Resolvió {traspaso.resueltoPor?.nombre} · {traspaso.resolucion === 'AJUSTAR_PRODUCCION' ? 'Se ajustó producción a lo recibido' : 'Se registró como pérdida'} · “{traspaso.notaResolucion}”</p>}
    {traspaso.estado === 'CON_DIFERENCIA' && puedeResolver && <div className="space-y-2 rounded border bg-white p-3">
      <p className="text-sm font-semibold">¿Qué pasó con la diferencia? Puedes preguntar a la sucursal y a producción antes de decidir.</p>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name={`resolucion-${traspaso.id}`} checked={resolucion === 'AJUSTAR_PRODUCCION'} onChange={() => setResolucion('AJUSTAR_PRODUCCION')} />No salió de producción (o salió de más): ajustar producción a lo recibido</label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name={`resolucion-${traspaso.id}`} checked={resolucion === 'PERDIDA'} onChange={() => setResolucion('PERDIDA')} />Sí salió y se perdió: registrar como pérdida</label>
      <input aria-label={`Explicación de la resolución del traspaso ${traspaso.id}`} value={nota} maxLength={500} placeholder="Explica qué pasó" onChange={(event) => setNota(event.currentTarget.value)} className="min-h-11 w-full rounded border px-3" />
      {resolver.error && <p role="alert" className="text-sm text-red-800">{resolver.error.message}</p>}
      <button type="button" disabled={!resolucion || nota.trim().length < 3 || resolver.isPending} onClick={() => resolver.mutate()} className="min-h-11 rounded bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-50">{resolver.isPending ? 'Guardando…' : 'Resolver diferencia'}</button>
    </div>}
  </li>;
}
