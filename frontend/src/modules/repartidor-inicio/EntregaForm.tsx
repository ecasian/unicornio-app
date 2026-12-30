import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { entregasApi, type DetalleEntrega, type EntregaRecibida, type EntregaVisita } from '../../shared/api/entregas';
import { mensajeDeError } from '../../shared/api/errores';
import type { RegistroExistencias } from '../../shared/api/existencias';
import { consultarSolicitud } from '../../shared/api/solicitudes';
import { useRecuperarFoco } from '../../shared/foco';
import { entregaVigenteQuery } from './avance';
import { AvisoEnvio, botonAviso } from './AvisoEnvio';
import { AvisoConflicto, AvisoCorreccion, type RenglonComparado } from './Comparacion';
import { fechaYHora } from './fechas';
import { useEnvioVerificado } from './useEnvioVerificado';

type Valores = Record<string, { entregado: string; merma: string }>;
const clave = (d: { saborId: number; presentacionId: number }) => `${d.saborId}:${d.presentacionId}`;
const ENTERO = /^\d{1,6}$/;
const SIN_ESCRIBIR = { entregado: '', merma: '0' };
const suma = (entrega: EntregaVisita | null, campo: 'entregado' | 'merma') => entrega?.detalles.reduce((s, d) => s + d[campo], 0) ?? 0;

/**
 * Captura abierta. `base` es la entrega que se corrige (nula al registrar la primera) y `conteo`, el conteo que se veía al
 * abrir. `comparada`: se llegó a corregir desde la comparación con lo que guardó otro equipo.
 */
type Captura = { base: number | null; conteo: RegistroExistencias; iniciales: Valores; valores: Valores; comparada: boolean };

type Props = {
  registro: RegistroExistencias;
  timezone: string;
  /** Entrega vigente que ya se conoce de la visita; puede ser más reciente que la cargada aquí. */
  vigenteId?: number | null;
  /** La visita es de hoy; si es de ayer se registra la entrega que falta, pero ya no se corrige. */
  puedeCorregir?: boolean;
  /** Pasó el límite para terminar la visita. */
  vencida?: string | null;
  proteger?: (accion: () => void) => void;
  onAbierta?: (abierta: boolean) => void;
  /** `'enviado'`: se mandó a guardar y todavía no hay desenlace. */
  onDirtyChange?: (dirty: boolean | 'enviado') => void;
  /** Recibe también el conteo vigente que informó el servidor. */
  onGuardada?: (entregaId: number, registroVigenteId: number | null) => void | Promise<void>;
  /** El servidor no guardó: la visita pudo cambiar en otro equipo. */
  onRechazada?: () => void;
};

/**
 * Entrega real y merma de la visita: después del levantamiento, por cada combinación contada, los envases que se
 * dejaron en la tienda y los que se retiraron por caducidad. Registrar y corregir son acciones distintas: si otro equipo ya
 * guardó una entrega se comparan las dos, y corregirla es siempre una decisión de la persona.
 */
export function EntregaForm({ registro, timezone, vigenteId = null, puedeCorregir = true, vencida = null, proteger = (accion) => accion(), onAbierta, onDirtyChange, onGuardada, onRechazada }: Props) {
  const visitaId = registro.visitaClienteId;
  const queryClient = useQueryClient();
  const consultaVigente = entregaVigenteQuery(registro.clienteId, visitaId ?? 0);
  const vigente = useQuery({ ...consultaVigente, enabled: Boolean(visitaId) });
  const entrega = vigente.data?.entrega ?? null;
  const [captura, setCaptura] = useState<Captura | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Lo que conviene saber de lo que se acaba de guardar. */
  const [nota, setNota] = useState<{ entregaId: number; confirmada: boolean; corregidaDespues: boolean; cambioElConteo: boolean } | null>(null);

  /** Refleja lo que informó el servidor, aquí y en el encabezado de la visita. */
  const mostrar = (actual: EntregaVisita) => { queryClient.setQueryData(consultaVigente.queryKey, { entrega: actual }); };

  const envio = useEnvioVerificado<{ base: number | null; detalles: DetalleEntrega[] }, EntregaRecibida>({
    operacion: 'entrega',
    identidad: ({ base, detalles }) => [base, detalles],
    enviar: ({ base, detalles }, claveSolicitud) => {
      const cuerpo = { repartidorId: registro.repartidorId, detalles, claveSolicitud };
      return base === null ? entregasApi.registrar(registro.clienteId, visitaId ?? 0, cuerpo)
        : entregasApi.corregir(registro.clienteId, visitaId ?? 0, base, cuerpo);
    },
    consultar: async (_entrada, claveSolicitud) => {
      const solicitud = await consultarSolicitud(registro.clienteId, visitaId ?? 0, claveSolicitud);
      return solicitud.estado === 'GUARDADA' ? solicitud.entrega : null;
    },
    alConfirmar: async (guardada, recuperado) => {
      let actual: EntregaVisita = guardada;
      if (!guardada.vigente) {
        // Se guardó, pero después alguien la corrigió: la que vale es la vigente.
        actual = (await entregasApi.vigente(registro.clienteId, visitaId ?? 0).catch(() => null))?.entrega ?? guardada;
      }
      mostrar(actual);
      const conteoVigente = guardada.registroVigenteId ?? null;
      setNota({ entregaId: actual.id, confirmada: recuperado, corregidaDespues: !guardada.vigente,
        cambioElConteo: conteoVigente !== null && conteoVigente !== captura?.conteo.id });
      await onGuardada?.(actual.id, conteoVigente);
      setCaptura(null); onAbierta?.(false);
    },
    alConflicto: (actual) => { mostrar(actual); onRechazada?.(); },
    alRechazar: () => { void vigente.refetch(); onRechazada?.(); },
  });

  const cambio = captura !== null && Object.keys(captura.valores).some((id) => {
    const v = captura.valores[id]; const i = captura.iniciales[id] ?? SIN_ESCRIBIR;
    return v?.entregado !== i.entregado || v?.merma !== i.merma;
  });
  const sucio = captura !== null && (envio.pendiente ? 'enviado' : cambio);
  useEffect(() => { onDirtyChange?.(sucio); }, [sucio, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  /** La vigente según todo lo que se sabe. Si no es la que está cargada, esa es una versión anterior y se consulta otra vez. */
  const actualId = Math.max(entrega?.id ?? 0, vigenteId ?? 0) || null;
  const atrasada = vigente.data !== undefined && actualId !== null && (entrega?.id !== actualId || !entrega.vigente);
  const ponerAlDia = useEffectEvent(() => { void vigente.refetch(); });
  useEffect(() => { if (atrasada) ponerAlDia(); }, [atrasada, actualId]);

  const conflicto = captura !== null && !envio.pendiente && actualId !== null && actualId !== captura.base;
  // Sin nada escrito aquí no hay conflicto que resolver: se muestra lo que guardó el otro equipo.
  const reemplazada = conflicto && !cambio && envio.estado.fase === 'listo';
  const avisarCierre = useEffectEvent(() => onAbierta?.(false));
  useEffect(() => { if (reemplazada) avisarCierre(); }, [reemplazada]);
  const titulo = useRef<HTMLHeadingElement>(null);
  const botonGuardar = useRef<HTMLButtonElement>(null);
  useRecuperarFoco(() => titulo.current, captura && !reemplazada ? 'captura' : 'guardada');
  useRecuperarFoco(() => botonGuardar.current, error ?? '');

  if (!visitaId) return null;
  const faltante = new Map((registro.pedidoProduccion?.detalles ?? []).map((d) => [clave(d), d.cantidadSolicitada]));
  const corregible = puedeCorregir && (envio.estado.fase !== 'conflicto' || envio.estado.correccionPermitida);
  const guardadaEl = entrega ? fechaYHora(entrega.createdAt, timezone) : '';

  // El conteo se corrigió mientras se capturaba: no impide guardar, porque lo entregado ya se entregó.
  const cambioElConteo = captura !== null && captura.conteo.id !== registro.id;
  const contadas = new Set(registro.detalles.map(clave));
  const yaNoContadas = captura?.conteo.detalles.filter((d) => !contadas.has(clave(d))) ?? [];

  function comparar(): RenglonComparado[] {
    if (!captura || !entrega) return [];
    const guardadas = new Map(entrega.detalles.map((d) => [clave(d), d]));
    const filas = [...registro.detalles.map((d) => ({ ...d, nombre: `${d.sabor.nombre} · ${d.presentacion.nombre}` })),
      ...entrega.detalles.filter((d) => !contadas.has(clave(d))).map((d) => ({ ...d, nombre: `${d.sabor} · ${d.presentacion}` }))];
    return filas.map((d) => {
      const mia = captura.valores[clave(d)] ?? { entregado: '', merma: '' }; const suya = guardadas.get(clave(d));
      return { id: clave(d), nombre: d.nombre, campos: [
        { etiqueta: 'Entregado', mio: mia.entregado, sistema: suya?.entregado ?? null }, { etiqueta: 'Retirado por caducidad', mio: mia.merma, sistema: suya?.merma ?? null },
      ] };
    });
  }

  function abrir() {
    const previos = new Map((entrega?.detalles ?? []).map((d) => [clave(d), d]));
    const iniciales = Object.fromEntries(registro.detalles.map((d) => {
      const p = previos.get(clave(d));
      return [clave(d), p ? { entregado: String(p.entregado), merma: String(p.merma) } : SIN_ESCRIBIR];
    }));
    setError(null); setNota(null); envio.limpiar(); onAbierta?.(true);
    setCaptura({ base: entrega?.id ?? null, conteo: registro, iniciales, valores: iniciales, comparada: false });
  }
  function cerrar() { envio.limpiar(); setError(null); setCaptura(null); onAbierta?.(false); }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!captura || conflicto || vencida || envio.pendiente) return;
    const detalles: DetalleEntrega[] = [];
    for (const d of registro.detalles) {
      const v = captura.valores[clave(d)];
      if (!v || !ENTERO.test(v.entregado) || !ENTERO.test(v.merma)) {
        setError(`Captura entregado y merma de ${d.sabor.nombre} · ${d.presentacion.nombre} (escribe 0 si no hubo).`);
        return;
      }
      detalles.push({ saborId: d.saborId, presentacionId: d.presentacionId, entregado: Number(v.entregado), merma: Number(v.merma) });
    }
    const sinCambios = entrega !== null && entrega.detalles.length === detalles.length
      && detalles.every((d) => entrega.detalles.some((e) => clave(e) === clave(d) && e.entregado === d.entregado && e.merma === d.merma));
    if (captura.base !== null && sinCambios) {
      setError('Estas cantidades ya son las que están guardadas: no hay nada que corregir.');
      return;
    }
    setError(null);
    void envio.guardar({ base: captura.base, detalles });
  }

  const avisoMasReciente = (
    <div role={vigente.isFetching ? 'status' : 'alert'} className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <p className="font-bold">Esta visita tiene una entrega guardada más reciente</p>
      <p className="mt-1">{vigente.isFetching ? 'Cargándola…' : `No pudimos cargarla.${captura && !reemplazada ? ' Tus cantidades siguen aquí.' : ''}`}</p>
      {!vigente.isFetching && <button type="button" onClick={() => { void vigente.refetch(); }} className={`${botonAviso} mt-3 border border-amber-900 bg-white`}>Consultar la que vale ahora</button>}
    </div>
  );

  return (
    <section aria-labelledby="entrega-titulo" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 id="entrega-titulo" ref={titulo} tabIndex={-1} className="text-lg font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">Entrega y merma</h3>
      <p className="mt-1 text-sm text-slate-600">Registra lo que dejaste en la tienda y lo que retiraste por caducidad.</p>
      {captura && !reemplazada ? (
        <form onSubmit={enviar} noValidate className="mt-4 space-y-3">
          {cambioElConteo && (
            <div role="status" className="rounded-xl border border-sky-300 bg-sky-50 p-4 text-sky-950">
              <p className="font-bold">El conteo de la tienda cambió mientras capturabas</p>
              <p className="mt-1">Se guardó otro conteo ({fechaYHora(registro.createdAt, timezone)}). Aquí ya ves lo que había y lo que falta según ese conteo. Tus cantidades no cambiaron: guarda lo que realmente entregaste.</p>
              {yaNoContadas.map((d) => <p key={clave(d)} className="mt-1"><strong>{d.sabor.nombre} · {d.presentacion.nombre}</strong> ya no está en el conteo y no se guardará{captura.valores[clave(d)]?.entregado ? ` (escribiste ${captura.valores[clave(d)]?.entregado})` : ''}. Si lo entregaste, avisa a un administrador.</p>)}
            </div>
          )}
          {captura.base !== null && !conflicto && entrega && (
            <AvisoCorreccion titulo={`Vas a corregir la entrega guardada el ${guardadaEl}`} renglones={captura.comparada ? comparar() : undefined}
              consecuencias={`Al guardar, valdrán estas cantidades de entregado y merma. La anterior se conserva en el historial${entrega.descuentaProduccion ? ' y el inventario de producción se ajusta con la diferencia' : ''}.`} />
          )}
          <ul className="space-y-3" aria-label="Captura de entrega">
            {registro.detalles.map((d) => {
              const id = `entrega-${d.saborId}-${d.presentacionId}`;
              const v = captura.valores[clave(d)] ?? SIN_ESCRIBIR;
              const cambiar = (campo: 'entregado' | 'merma', valor: string) => { setError(null); setCaptura((previa) => previa && { ...previa, valores: { ...previa.valores, [clave(d)]: { ...v, [campo]: valor } } }); };
              return (
                <li key={clave(d)} className="rounded-xl bg-slate-50 p-4">
                  <p className="font-bold">{d.sabor.nombre} · {d.presentacion.nombre}</p>
                  <p className="text-xs text-slate-500">Había {d.cantidad} · para el objetivo faltan {faltante.get(clave(d)) ?? 0}</p>
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <label htmlFor={`${id}-entregado`} className="text-sm font-semibold">Entregué
                      <input id={`${id}-entregado`} type="number" min="0" step="1" inputMode="numeric" value={v.entregado} disabled={envio.pendiente}
                        onChange={(e) => cambiar('entregado', e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-400 px-3 text-lg" />
                    </label>
                    <label htmlFor={`${id}-merma`} className="text-sm font-semibold">Retiré caducado
                      <input id={`${id}-merma`} type="number" min="0" step="1" inputMode="numeric" value={v.merma} disabled={envio.pendiente}
                        onChange={(e) => cambiar('merma', e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-400 px-3 text-lg" />
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
          {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{error}</p>}
          {conflicto && (atrasada || !entrega) ? avisoMasReciente : conflicto && entrega ? (
            <AvisoConflicto titulo={captura.base === null ? 'Esta visita ya tiene una entrega guardada' : 'La entrega cambió mientras la corregías'} que="la entrega"
              fecha={guardadaEl} renglones={comparar()} enfocar={envio.estado.fase === 'conflicto'} onConservar={() => proteger(cerrar)} onContinuar={cerrar}
              onCorregir={corregible ? () => { envio.limpiar(); setError(null); setCaptura({ ...captura, base: entrega.id, comparada: true }); } : undefined}
              sinCorregir="La visita es de un día anterior y su entrega ya no se corrige aquí. Si está mal, avisa a un administrador." />
          ) : vencida && !envio.pendiente ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">{vencida}</p>
            : <AvisoEnvio estado={envio.estado} que="tu entrega" guardado="guardada" onRevisar={() => { void envio.revisar(); }} onRepetir={() => { void envio.repetir(); }} />}
          {!puedeCorregir && !conflicto && !vencida && envio.estado.fase === 'listo' && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Revisa bien las cantidades: como la visita es de ayer, después de guardar ya no podrás corregirlas.</p>}
          {!conflicto && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button type="button" disabled={envio.enCurso} onClick={() => proteger(cerrar)} className="min-h-12 rounded-full border border-slate-400 bg-white px-6 font-bold disabled:opacity-50">Cancelar</button>
            <button ref={botonGuardar} type="submit" disabled={envio.pendiente || Boolean(vencida)} className="min-h-12 rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
              {envio.estado.fase === 'guardando' ? 'Guardando entrega…' : captura.base !== null ? 'Guardar corrección' : 'Guardar entrega'}
            </button>
          </div>}
        </form>
      ) : vigente.isPending ? <p role="status" className="mt-3">Cargando entrega…</p>
        : !vigente.data ? (
          <div role="alert" className="mt-3 rounded-xl bg-red-50 p-4 text-red-900">
            <p>No pudimos consultar la entrega. {mensajeDeError(vigente.error)}</p>
            <button type="button" onClick={() => { void vigente.refetch(); }} className="mt-3 min-h-11 rounded-full bg-red-800 px-5 font-semibold text-white">Reintentar</button>
          </div>
        ) : atrasada ? (
          <div className="mt-3 space-y-3">
            {nota?.corregidaDespues && <p role="status">Tu entrega sí se guardó, pero después se corrigió.</p>}
            {avisoMasReciente}
            {entrega && <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 text-sm text-slate-700">
              <p className="font-bold">Versión anterior: ya no es la que vale</p>
              <p className="mt-1">{suma(entrega, 'entregado')} envases entregados, {suma(entrega, 'merma')} retirados · {guardadaEl}</p>
            </div>}
          </div>
        ) : entrega ? (
          <div role="status" className="mt-3 space-y-2">
            {nota?.corregidaDespues ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">Tu entrega sí se guardó, pero después se corrigió. Abajo está la que vale ahora.</p>
              : nota?.confirmada && nota.entregaId === entrega.id && <p className="rounded-xl border border-green-300 bg-green-50 p-3 text-green-950">Confirmado: el sistema tiene guardadas exactamente las cantidades que capturaste.</p>}
            {nota?.cambioElConteo && nota.entregaId === entrega.id && <p className="rounded-xl border border-sky-300 bg-sky-50 p-3 text-sky-950">El conteo de la tienda cambió mientras capturabas. Tu entrega se guardó con las cantidades que escribiste; arriba está el conteo que vale ahora.</p>}
            <p className="font-semibold text-green-900">{entrega.corrigeEntregaId ? 'Entrega corregida' : 'Entrega guardada'}: {suma(entrega, 'entregado')} envases entregados, {suma(entrega, 'merma')} retirados.</p>
            <p className="text-sm text-slate-600">Última actualización: {guardadaEl}</p>
            {puedeCorregir ? <button type="button" onClick={abrir} className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4">Corregir entrega</button>
              : <p className="text-sm text-slate-600">La visita es de un día anterior: si la entrega está mal, avisa a un administrador.</p>}
          </div>
        ) : vencida ? <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">{vencida}</p> : (
          <button type="button" onClick={abrir} className="mt-4 min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white">Registrar entrega y merma</button>
        )}
    </section>
  );
}
