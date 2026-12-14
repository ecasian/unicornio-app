import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { sucursalesApi } from '../../shared/api/sucursales';
import { ubicacionSiRequiere } from '../../shared/ubicacion';
import { pedidosAnticipadosApi, sumarDias } from '../../shared/api/pedidos-anticipados';
import { NOMBRE_CLASE, insumosApi, type ClaseInsumo } from '../../shared/api/insumos';
import { propuestasAbastecimientoApi } from '../../shared/api/propuestas-abastecimiento';
import { ESTADO_REQUISICION, requisicionesApi, resumenRequisicion, type Requisicion } from '../../shared/api/requisiciones';
import { repartirLitros, repartirPiezas } from './precarga';
import { ESTADO_TRASPASO, FORMATOS, inventarioProduccionApi, traspasosApi, type EstadoTraspaso, type FormatoTraspaso, type ResolucionTraspaso, type Traspaso } from '../../shared/api/traspasos';

type Linea = { key: number; saborId: number | ''; formato: FormatoTraspaso; cantidad: string };
type LineaInsumo = { key: number; insumoId: number | ''; paquetes: string; sueltas: string };
const ENTERO = /^\d{1,7}$/;
const fecha = (value: string | null) => (value ? new Date(value).toLocaleString('es-MX') : '');
const litrosFormato = (formato: FormatoTraspaso) => FORMATOS.find((item) => item.value === formato)!.litros;
let nextKey = 1;
const lineaNueva = (): Linea => ({ key: nextKey++, saborId: '', formato: 'CUBETA_10', cantidad: '1' });
const insumoNuevo = (): LineaInsumo => ({ key: nextKey++, insumoId: '', paquetes: '', sueltas: '' });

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
  const [requisicionIds, setRequisicionIds] = useState<number[]>([]);
  // Fase C: requisiciones extraordinarias de las sucursales.
  const puedeVerRequisiciones = permisos.includes('requisiciones:read');
  const requisiciones = useQuery({ queryKey: ['requisiciones'], queryFn: () => requisicionesApi.list(), enabled: puedeVerRequisiciones });
  const [lineasInsumo, setLineasInsumo] = useState<LineaInsumo[]>([]);
  // Insumos (fase B2): solo quien puede ver el inventario de insumos de producción los agrega.
  const conInsumos = permisos.includes('insumos:read');
  const inventarioInsumos = useQuery({ queryKey: ['inventario-insumos'], queryFn: insumosApi.inventario, enabled: puedeEnviar && conInsumos });
  // Insumos con su saldo de producción (requieren su conteo inicial) y hielitos, cereales y extras sin saldo.
  const conConteoInsumos = inventarioInsumos.data?.conteoInicialRegistrado === true;
  const insumosActivos: { insumoId: number; insumo: string; clase: ClaseInsumo; piezasPorPaquete: number | null; piezas: number | null }[] = [
    ...(conConteoInsumos ? inventarioInsumos.data!.saldos.filter((i) => i.activo).map((i) => ({ ...i, clase: 'INSUMO' as const })) : []),
    ...(inventarioInsumos.data?.articulos ?? []).map((a) => ({ ...a, piezas: null })),
  ];
  const piezasDe = (linea: LineaInsumo) => {
    const insumo = insumosActivos.find((i) => i.insumoId === linea.insumoId);
    if (![linea.paquetes, linea.sueltas].every((v) => v === '' || ENTERO.test(v))) return null;
    return Number(linea.paquetes || 0) * (insumo?.piezasPorPaquete ?? 0) + Number(linea.sueltas || 0);
  };
  const insumosCompletos = lineasInsumo.every((l) => l.insumoId && (piezasDe(l) ?? 0) > 0);
  const insumosRepetidos = new Set(lineasInsumo.map((l) => l.insumoId)).size !== lineasInsumo.length;
  const insumosExcedidos = lineasInsumo.filter((l) => {
    const disponible = insumosActivos.find((i) => i.insumoId === l.insumoId)?.piezas;
    return l.insumoId && disponible !== null && (piezasDe(l) ?? 0) > (disponible ?? 0);
  });
  const actualizarInsumo = (key: number, cambio: Partial<LineaInsumo>) => setLineasInsumo((actual) => actual.map((l) => (l.key === key ? { ...l, ...cambio } : l)));
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
  const confirmados = useQuery({
    queryKey: ['pedidos-anticipados', 'confirmados', hoy], enabled: puedeEnviar && permisos.includes('pedidos-anticipados:read'),
    queryFn: async () => (await pedidosAnticipadosApi.calendario(sumarDias(hoy, -14), sumarDias(hoy, 48))).pedidos.filter((p) => p.estado === 'CONFIRMADO'),
  });
  const pedidosSucursal = confirmados.data?.filter((p) => p.sucursal.id === sucursalId) ?? [];
  // Fase B3: lo aprobado en la propuesta de abastecimiento de hoy para la sucursal se puede cargar al traspaso.
  const aprobada = useQuery({ queryKey: ['propuesta-aprobada', sucursalId, hoy], queryFn: () => propuestasAbastecimientoApi.aprobada(Number(sucursalId), hoy), enabled: puedeEnviar && Boolean(sucursalId) });
  const cargarAprobada = () => {
    const p = aprobada.data;
    if (!p) return;
    setLineas(p.sabores.flatMap((s) => repartirLitros(Number(s.litros)).map((l) => ({ key: nextKey++, saborId: s.saborId, formato: l.formato, cantidad: String(l.cantidad) }))));
    if (conInsumos) setLineasInsumo(p.insumos.map((i) => {
      const { paquetes, sueltas } = repartirPiezas(i.piezas, insumosActivos.find((x) => x.insumoId === i.insumoId)?.piezasPorPaquete ?? null);
      return { key: nextKey++, insumoId: i.insumoId, paquetes: paquetes ? String(paquetes) : '', sueltas: sueltas ? String(sueltas) : '' };
    }));
    setNotice('');
  };
  // Sin conteo inicial de yogurt solo se bloquean los sabores; un traspaso solo de insumos sí se puede enviar.
  const sinConteoInicial = inventario.data?.conteoInicialRegistrado === false && lineas.length > 0;
  const sabores = inventario.data?.saldos.filter((item) => item.activo) ?? [];
  const saldo = (saborId: number) => Number(sabores.find((item) => item.saborId === saborId)?.litros ?? 0);
  const litrosPorSabor = new Map<number, number>();
  for (const linea of lineas) if (linea.saborId && /^[1-9]\d*$/.test(linea.cantidad)) {
    litrosPorSabor.set(linea.saborId, (litrosPorSabor.get(linea.saborId) ?? 0) + litrosFormato(linea.formato) * Number(linea.cantidad));
  }
  const excedidos = [...litrosPorSabor].filter(([saborId, litros]) => litros > saldo(saborId));
  const claves = lineas.map((linea) => `${linea.saborId}:${linea.formato}`);
  const duplicadas = new Set(claves).size !== claves.length;
  const completas = lineas.every((linea) => linea.saborId && /^[1-9]\d*$/.test(linea.cantidad)) && insumosCompletos && (lineas.length > 0 || pedidoIds.length > 0 || lineasInsumo.length > 0);
  const totalLitros = [...litrosPorSabor.values()].reduce((sum, litros) => sum + litros, 0);
  const update = (key: number, change: Partial<Linea>) => setLineas((current) => current.map((linea) => (linea.key === key ? { ...linea, ...change } : linea)));

  const requisicionesSucursal = requisiciones.data?.requisiciones.filter((r) => r.estado === 'ABIERTA' && r.sucursal.id === sucursalId) ?? [];
  const elegidas = requisicionesSucursal.filter((r) => requisicionIds.includes(r.id));
  const pedidoPorSabor = new Map<number, number>();
  const pedidoPorInsumo = new Map<number, number>();
  for (const r of elegidas) {
    for (const s of r.sabores) pedidoPorSabor.set(s.saborId, (pedidoPorSabor.get(s.saborId) ?? 0) + Number(s.litros));
    for (const i of r.insumos) pedidoPorInsumo.set(i.insumoId, (pedidoPorInsumo.get(i.insumoId) ?? 0) + i.piezas);
  }
  const piezasPorInsumo = new Map<number, number>();
  for (const l of lineasInsumo) if (l.insumoId) piezasPorInsumo.set(Number(l.insumoId), (piezasPorInsumo.get(Number(l.insumoId)) ?? 0) + (piezasDe(l) ?? 0));
  // Si se surte menos de lo pedido, las requisiciones quedan atendidas parcialmente y la nota es obligatoria.
  const surteMenos = elegidas.length > 0 && ([...pedidoPorSabor].some(([saborId, litros]) => (litrosPorSabor.get(saborId) ?? 0) + 1e-9 < litros)
    || [...pedidoPorInsumo].some(([insumoId, piezas]) => (piezasPorInsumo.get(insumoId) ?? 0) < piezas));
  const faltaNota = surteMenos && nota.trim().length < 3;
  const cargarRequisiciones = () => {
    setLineas([...pedidoPorSabor].flatMap(([saborId, litros]) => repartirLitros(litros).map((l) => ({ key: nextKey++, saborId, formato: l.formato, cantidad: String(l.cantidad) }))));
    if (conInsumos) setLineasInsumo([...pedidoPorInsumo].map(([insumoId, piezas]) => {
      const { paquetes, sueltas } = repartirPiezas(piezas, insumosActivos.find((x) => x.insumoId === insumoId)?.piezasPorPaquete ?? null);
      return { key: nextKey++, insumoId, paquetes: paquetes ? String(paquetes) : '', sueltas: sueltas ? String(sueltas) : '' };
    }));
    setNotice('');
  };

  const enviar = useMutation({
    mutationFn: async () => traspasosApi.enviar({
      sucursalId: Number(sucursalId), nota: nota.trim() || undefined, ubicacion: await ubicacionSiRequiere(user), pedidoIds: pedidoIds.length ? pedidoIds : undefined,
      requisicionIds: requisicionIds.length ? requisicionIds : undefined,
      detalles: lineas.map((linea) => ({ saborId: Number(linea.saborId), formato: linea.formato, cantidad: Number(linea.cantidad) })),
      ...(lineasInsumo.length ? { insumos: lineasInsumo.map((l) => ({ insumoId: Number(l.insumoId), piezas: piezasDe(l)! })) } : {}),
    }),
    onSuccess: (traspaso) => {
      const piezas = (traspaso.insumos ?? []).reduce((suma, i) => suma + i.piezasEnviadas, 0);
      setNotice(`Traspaso #${traspaso.id} enviado a ${traspaso.sucursal.nombre}: ${traspaso.litrosEnviados} L${piezas ? ` y ${piezas} piezas de insumos y artículos` : ''}. Se descontó de producción y queda en camino hasta que la sucursal lo reciba.`);
      setLineas([lineaNueva()]); setLineasInsumo([]); setNota(''); setConNota(false); setPedidoIds([]); setRequisicionIds([]);
      void client.invalidateQueries({ queryKey: ['inventario-insumos'] });
      void client.invalidateQueries({ queryKey: ['pedidos-anticipados'] });
      void client.invalidateQueries({ queryKey: ['traspasos'] });
      void client.invalidateQueries({ queryKey: ['inventario-produccion'] });
      void client.invalidateQueries({ queryKey: ['requisiciones'] });
    },
  });
  const error = [lista.error, requisiciones.error, sucursales.error, inventario.error, inventarioInsumos.error, enviar.error].find(Boolean) as Error | undefined;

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
        <select value={sucursalId} onChange={(event) => { setSucursalId(event.currentTarget.value ? Number(event.currentTarget.value) : ''); setPedidoIds([]); setRequisicionIds([]); }} className="min-h-11 rounded border px-3">
          <option value="">Seleccionar sucursal</option>
          {sucursales.data?.filter((item) => item.activo).map((item) => <option key={item.id} value={item.id}>{item.nombre}</option>)}
        </select>
      </label>
      {aprobada.data && <div className="flex flex-wrap items-center gap-3 rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
        <span className="min-w-0 flex-1">Propuesta de abastecimiento aprobada para hoy (versión {aprobada.data.version}): {[...aprobada.data.sabores.map((s) => `${s.sabor} ${s.litros} L`), ...(conInsumos ? aprobada.data.insumos.map((i) => `${i.insumo} ${i.piezas} pzas`) : [])].join(' · ') || 'sin nada que surtir'}.</span>
        <button type="button" onClick={cargarAprobada} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white">Cargar lo aprobado</button>
      </div>}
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
          {(lineas.length > 1 || pedidoIds.length > 0 || lineasInsumo.length > 0) && <button type="button" onClick={() => setLineas((current) => current.filter((item) => item.key !== linea.key))} className="min-h-11 rounded px-3 text-red-800 underline">Quitar</button>}
        </li>)}
      </ul>
      <button type="button" onClick={() => setLineas((current) => [...current, lineaNueva()])} className="min-h-11 rounded border border-fuchsia-800 px-4 font-semibold text-fuchsia-900">Agregar sabor</button>
      {conInsumos && <fieldset className="space-y-3 rounded border p-3">
        <legend className="px-1 text-sm font-semibold">Insumos y artículos (piezas)</legend>
        {inventarioInsumos.data && !conConteoInsumos && <p className="text-sm text-amber-900">Producción todavía no registra el conteo inicial de insumos; regístralo en Producción → Insumos para enviarlos. Hielitos, cereales y extras sí se pueden enviar.</p>}
        {lineasInsumo.map((linea, index) => {
          const insumo = insumosActivos.find((i) => i.insumoId === linea.insumoId);
          const piezas = piezasDe(linea);
          return <div key={linea.key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_7rem_6rem_auto] sm:items-end">
            <label className="grid min-w-0 gap-1 text-sm">Insumo
              <select aria-label={`Insumo ${index + 1}`} value={linea.insumoId} onChange={(event) => actualizarInsumo(linea.key, { insumoId: event.currentTarget.value ? Number(event.currentTarget.value) : '', paquetes: '' })} className="min-h-11 w-full min-w-0 rounded border px-3">
                <option value="">Seleccionar insumo</option>
                {insumosActivos.map((i) => <option key={i.insumoId} value={i.insumoId}>{i.insumo} · {i.piezas === null ? NOMBRE_CLASE[i.clase] : `hay ${i.piezas}`}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm">Paquetes{insumo?.piezasPorPaquete ? ` de ${insumo.piezasPorPaquete}` : ''}
              <input aria-label={`Paquetes del insumo ${index + 1}`} inputMode="numeric" disabled={!insumo?.piezasPorPaquete} value={linea.paquetes} onChange={(event) => actualizarInsumo(linea.key, { paquetes: event.currentTarget.value.trim() })} className="min-h-11 w-full min-w-0 rounded border px-3 disabled:bg-slate-100" />
            </label>
            <label className="grid min-w-0 gap-1 text-sm">Piezas sueltas
              <input aria-label={`Piezas sueltas del insumo ${index + 1}`} inputMode="numeric" value={linea.sueltas} onChange={(event) => actualizarInsumo(linea.key, { sueltas: event.currentTarget.value.trim() })} className="min-h-11 w-full min-w-0 rounded border px-3" />
            </label>
            <span className="pb-3 text-sm font-semibold">{piezas ? `${piezas} pzas` : ''}</span>
            <button type="button" onClick={() => setLineasInsumo((actual) => actual.filter((l) => l.key !== linea.key))} className="min-h-11 rounded px-3 text-red-800 underline">Quitar</button>
          </div>;
        })}
        <button type="button" disabled={!insumosActivos.length} onClick={() => setLineasInsumo((actual) => [...actual, insumoNuevo()])} className="min-h-11 rounded border border-slate-500 px-4 font-semibold text-slate-800 disabled:opacity-50">Agregar insumo o artículo</button>
        {insumosRepetidos && <p className="text-sm text-amber-900">Hay dos líneas con el mismo insumo; súmalas en una sola.</p>}
        {insumosExcedidos.length > 0 && <p className="text-sm text-red-800">No alcanzan los insumos de producción: {insumosExcedidos.map((l) => { const i = insumosActivos.find((x) => x.insumoId === l.insumoId)!; return `${i.insumo} (se envían ${piezasDe(l)}, hay ${i.piezas})`; }).join('; ')}.</p>}
      </fieldset>}
      {pedidosSucursal.length > 0 && <fieldset className="space-y-1 rounded border p-3">
        <legend className="px-1 text-sm font-semibold">Pedidos anticipados confirmados de esta sucursal</legend>
        {pedidosSucursal.map((p) => <label key={p.id} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={pedidoIds.includes(p.id)} onChange={(event) => { const marcado = event.currentTarget.checked; setPedidoIds((actual) => (marcado ? [...actual, p.id] : actual.filter((id) => id !== p.id))); }} />
          #{p.id} · entrega {p.fechaEntrega} · {p.clienteNombre} · {p.detalles.map((d) => `${d.cantidad} × ${d.producto}${d.sabor ? ` ${d.sabor}` : ''}`).join(', ')}
        </label>)}
      </fieldset>}
      {requisicionesSucursal.length > 0 && <fieldset className="space-y-1 rounded border border-amber-300 bg-amber-50 p-3">
        <legend className="px-1 text-sm font-semibold">Requisiciones abiertas de esta sucursal</legend>
        {requisicionesSucursal.map((r) => <label key={r.id} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={requisicionIds.includes(r.id)} onChange={(event) => { const marcado = event.currentTarget.checked; setRequisicionIds((actual) => (marcado ? [...actual, r.id] : actual.filter((id) => id !== r.id))); }} />
          <span>#{r.id} · {r.solicitadaPor.nombre} · {fecha(r.creadaAt)} · {resumenRequisicion(r)}{r.nota ? ` · “${r.nota}”` : ''}</span>
        </label>)}
        {elegidas.length > 0 && <button type="button" onClick={cargarRequisiciones} className="min-h-11 rounded bg-amber-700 px-4 font-semibold text-white">Cargar lo pedido</button>}
        {surteMenos && <p role="alert" className="text-sm text-amber-950">El traspaso surte menos de lo pedido: las requisiciones quedarán atendidas parcialmente. Explica en la nota qué faltó.</p>}
      </fieldset>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-5" checked={conNota || surteMenos} onChange={(event) => { const marcado = event.currentTarget.checked; setConNota(marcado); if (!marcado) setNota(''); }} />
        Agregar nota para la sucursal
      </label>
      {(conNota || surteMenos) && <label className="grid gap-1 text-sm">Nota para la sucursal
        <input value={nota} maxLength={500} autoFocus onChange={(event) => setNota(event.currentTarget.value)} className="min-h-11 rounded border px-3" />
      </label>}
      {duplicadas && <p className="text-sm text-amber-900">Hay dos líneas con el mismo sabor y formato; súmalas en una sola.</p>}
      {excedidos.length > 0 && <p className="text-sm text-red-800">No alcanza el inventario de producción para: {excedidos.map(([saborId, litros]) => `${sabores.find((item) => item.saborId === saborId)?.sabor} (se envían ${litros} L, hay ${saldo(saborId)} L)`).join('; ')}.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={sinConteoInicial || !sucursalId || !completas || duplicadas || excedidos.length > 0 || insumosRepetidos || insumosExcedidos.length > 0 || faltaNota || enviar.isPending} onClick={() => enviar.mutate()} className="min-h-11 rounded bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50">{enviar.isPending ? 'Enviando…' : 'Enviar traspaso'}</button>
        <span className="text-sm text-slate-600">Total: {totalLitros} L</span>
      </div>
    </section>}

    {puedeVerRequisiciones && <RequisicionesSeccion lista={requisiciones.data?.requisiciones ?? []} puedeCancelar={permisos.includes('requisiciones:cancel')} />}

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
    {traspaso.insumos?.length > 0 && <ul aria-label={`Insumos del traspaso ${traspaso.id}`} className="divide-y rounded border bg-white text-sm">
      {traspaso.insumos.map((linea) => {
        const diferente = linea.piezasRecibidas !== null && linea.piezasRecibidas !== linea.piezasEnviadas;
        return <li key={linea.insumoId} className={`flex flex-wrap justify-between gap-2 px-3 py-2 ${diferente ? 'font-semibold text-red-800' : ''}`}>
          <span>{linea.insumo}</span>
          <span>Enviado {linea.piezasEnviadas} pzas{linea.piezasRecibidas !== null ? ` · recibido ${linea.piezasRecibidas}` : ''}</span>
        </li>;
      })}
    </ul>}
    {traspaso.pedidos && traspaso.pedidos.length > 0 && <ul className="rounded border bg-white text-sm">
      {traspaso.pedidos.map((p) => <li key={p.id} className="px-3 py-2">Pedido #{p.id} · {p.clienteNombre} · entrega {p.fechaEntrega}: {p.detalles.join(', ')}</li>)}
    </ul>}
    {traspaso.estado === 'CANCELADO' && <p className="text-sm">Canceló {traspaso.canceladoPor?.nombre} · {fecha(traspaso.canceladoAt)} · “{traspaso.motivoCancelacion}”. Los litros y las piezas regresaron a producción.</p>}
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

/** Requisiciones de las sucursales: abiertas primero y las de los últimos 31 días; el administrador las cancela con motivo. */
function RequisicionesSeccion({ lista, puedeCancelar }: { lista: Requisicion[]; puedeCancelar: boolean }) {
  const abiertas = lista.filter((r) => r.estado === 'ABIERTA');
  const recientes = lista.filter((r) => r.estado !== 'ABIERTA').slice(0, 20);
  return <section className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
    <h2 className="text-xl font-bold">Requisiciones de sucursales</h2>
    <p className="text-sm text-slate-600">Las levanta la empleada en la tablet. Se atienden marcándolas en «Nuevo traspaso»; si se surte menos, quedan atendidas parcialmente con la nota.</p>
    {abiertas.length === 0 ? <p className="text-slate-600">No hay requisiciones abiertas.</p> : <ul className="space-y-2">{abiertas.map((r) => <RequisicionItem key={r.id} requisicion={r} puedeCancelar={puedeCancelar} />)}</ul>}
    {recientes.length > 0 && <details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Atendidas y canceladas (últimos 31 días)</summary>
      <ul className="space-y-2">{recientes.map((r) => <RequisicionItem key={r.id} requisicion={r} puedeCancelar={false} />)}</ul>
    </details>}
  </section>;
}

function RequisicionItem({ requisicion: r, puedeCancelar }: { requisicion: Requisicion; puedeCancelar: boolean }) {
  const client = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const cancelar = useMutation({
    mutationFn: () => requisicionesApi.cancelar(r.id, motivo.trim()),
    onSuccess: () => { setAbierto(false); void client.invalidateQueries({ queryKey: ['requisiciones'] }); },
  });
  return <li className="rounded border p-3 text-sm">
    <p className="font-semibold">#{r.id} · {r.sucursal.nombre} · {ESTADO_REQUISICION[r.estado]}</p>
    <p>{resumenRequisicion(r)}</p>
    <p className="text-slate-600">Pidió {r.solicitadaPor.nombre} · {fecha(r.creadaAt)}{r.nota ? ` · “${r.nota}”` : ''}</p>
    {r.traspasoId && <p className="text-slate-600">Traspaso #{r.traspasoId}{r.notaAtencion ? ` · “${r.notaAtencion}”` : ''}</p>}
    {r.estado === 'CANCELADA' && <p className="text-slate-600">Canceló {r.canceladaPor?.nombre} · {fecha(r.canceladaAt)}{r.motivoCancelacion ? ` · “${r.motivoCancelacion}”` : ''}</p>}
    {puedeCancelar && !abierto && <button type="button" onClick={() => setAbierto(true)} className="mt-1 min-h-11 rounded px-2 text-red-800 underline">Cancelar requisición</button>}
    {abierto && <div className="mt-2 flex flex-wrap items-center gap-2">
      <input aria-label={`Motivo de cancelación de la requisición ${r.id}`} value={motivo} maxLength={500} placeholder="Motivo" onChange={(event) => setMotivo(event.currentTarget.value)} className="min-h-11 min-w-0 flex-1 rounded border px-3" />
      <button type="button" disabled={motivo.trim().length < 3 || cancelar.isPending} onClick={() => cancelar.mutate()} className="min-h-11 rounded bg-red-800 px-4 font-semibold text-white disabled:opacity-50">Confirmar cancelación</button>
      <button type="button" onClick={() => { setAbierto(false); setMotivo(''); }} className="min-h-11 rounded border px-4">Volver</button>
    </div>}
    {cancelar.error && <p role="alert" className="text-red-800">{(cancelar.error as Error).message}</p>}
  </li>;
}
