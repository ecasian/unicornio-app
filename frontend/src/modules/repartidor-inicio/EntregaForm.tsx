import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState, type FormEvent } from 'react';
import { entregasApi, type DetalleEntrega, type EntregaVisita } from '../../shared/api/entregas';
import { mensajeDeError } from '../../shared/api/errores';
import type { RegistroExistencias } from '../../shared/api/existencias';
import { AvisoConflicto, AvisoEnvio } from './AvisoEnvio';
import { useEnvioVerificado } from './useEnvioVerificado';

type Valores = Record<string, { entregado: string; merma: string }>;
const clave = (d: { saborId: number; presentacionId: number }) => `${d.saborId}:${d.presentacionId}`;
const ENTERO = /^\d{1,6}$/;
const suma = (entrega: EntregaVisita | null, campo: 'entregado' | 'merma') => entrega?.detalles.reduce((s, d) => s + d[campo], 0) ?? 0;

type Props = {
  registro: RegistroExistencias;
  /** La visita es de hoy; si es de ayer se registra la entrega que falta, pero ya no se corrige. */
  puedeCorregir?: boolean;
  /** Pasó el límite para terminar la visita. */
  vencida?: string | null;
  proteger?: (accion: () => void) => void;
  onAbierta?: (abierta: boolean) => void;
  /** `'enviado'`: se mandó a guardar y todavía no hay desenlace. */
  onDirtyChange?: (dirty: boolean | 'enviado') => void;
  onGuardada?: (entregaId: number) => void | Promise<void>;
};

/**
 * Entrega real y merma de la visita: después del levantamiento, por cada combinación contada, los envases que se
 * dejaron en la tienda y los que se retiraron por caducidad. Volver a guardar el mismo día crea una corrección.
 */
export function EntregaForm({ registro, puedeCorregir = true, vencida = null, proteger = (accion) => accion(), onAbierta, onDirtyChange, onGuardada }: Props) {
  const visitaId = registro.visitaClienteId;
  const queryClient = useQueryClient();
  const queryKey = ['entrega-visita', visitaId];
  const vigente = useQuery({
    queryKey, queryFn: () => entregasApi.vigente(registro.clienteId, visitaId ?? 0), enabled: Boolean(visitaId),
  });
  const entrega = vigente.data?.entrega ?? null;
  /** `base` es la entrega que había al abrir: permite notar si otro equipo guardó una y reconocer la propia. */
  const [captura, setCaptura] = useState<{ base: number | null; iniciales: Valores; valores: Valores } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recuperadaId, setRecuperadaId] = useState<number | null>(null);

  const envio = useEnvioVerificado<{ base: number | null; detalles: DetalleEntrega[] }, EntregaVisita>({
    operacion: 'entrega',
    enviar: ({ detalles }) => entregasApi.registrar(registro.clienteId, visitaId ?? 0, registro.repartidorId, detalles),
    consultar: async ({ base }) => {
      const actual = await entregasApi.vigente(registro.clienteId, visitaId ?? 0);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, actual);
      return actual.entrega && actual.entrega.id !== base ? actual.entrega : null;
    },
    // Que exista una entrega no basta: debe seguir a la que había al abrir y tener exactamente lo capturado.
    coincide: (encontrada, { base, detalles }) => encontrada.corrigeEntregaId === base && encontrada.detalles.length === detalles.length
      && detalles.every((d) => encontrada.detalles.some((e) => clave(e) === clave(d) && e.entregado === d.entregado && e.merma === d.merma)),
    alConfirmar: async (guardada, recuperado) => {
      // Una consulta que ya iba en camino traería la entrega anterior.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, { entrega: guardada });
      setRecuperadaId(recuperado ? guardada.id : null);
      await onGuardada?.(guardada.id);
      setCaptura(null); onAbierta?.(false);
    },
    alRechazar: () => { void vigente.refetch(); },
  });

  const cambio = captura !== null && registro.detalles.some((d) => {
    const v = captura.valores[clave(d)]; const i = captura.iniciales[clave(d)];
    return v?.entregado !== i?.entregado || v?.merma !== i?.merma;
  });
  const sucio = captura !== null && (envio.pendiente ? 'enviado' : cambio);
  useEffect(() => { onDirtyChange?.(sucio); }, [sucio, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const conflicto = captura !== null && !envio.pendiente && entrega !== null && entrega.id !== captura.base;
  // Sin nada escrito aquí no hay conflicto que resolver: se muestra lo que guardó el otro equipo.
  const reemplazada = conflicto && !cambio && envio.estado.fase === 'listo';
  const avisarCierre = useEffectEvent(() => onAbierta?.(false));
  useEffect(() => { if (reemplazada) avisarCierre(); }, [reemplazada]);

  if (!visitaId) return null;
  const faltante = new Map((registro.pedidoProduccion?.detalles ?? []).map((d) => [clave(d), d.cantidadSolicitada]));

  function abrir() {
    const previos = new Map((entrega?.detalles ?? []).map((d) => [clave(d), d]));
    const iniciales = Object.fromEntries(registro.detalles.map((d) => {
      const p = previos.get(clave(d));
      return [clave(d), { entregado: p ? String(p.entregado) : '', merma: p ? String(p.merma) : '0' }];
    }));
    setError(null); setRecuperadaId(null); envio.limpiar(); setCaptura({ base: entrega?.id ?? null, iniciales, valores: iniciales }); onAbierta?.(true);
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
    setError(null);
    void envio.guardar({ base: captura.base, detalles });
  }

  return (
    <section aria-labelledby="entrega-titulo" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 id="entrega-titulo" className="text-lg font-bold">Entrega y merma</h3>
      <p className="mt-1 text-sm text-slate-600">Registra lo que dejaste en la tienda y lo que retiraste por caducidad.</p>
      {captura && !reemplazada ? (
        <form onSubmit={enviar} noValidate className="mt-4 space-y-3">
          <ul className="space-y-3" aria-label="Captura de entrega">
            {registro.detalles.map((d) => {
              const id = `entrega-${d.saborId}-${d.presentacionId}`;
              const v = captura.valores[clave(d)] ?? { entregado: '', merma: '0' };
              const cambiar = (campo: 'entregado' | 'merma', valor: string) => setCaptura((previa) => previa && { ...previa, valores: { ...previa.valores, [clave(d)]: { ...v, [campo]: valor } } });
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
          {conflicto ? (
            <AvisoConflicto titulo={envio.estado.fase === 'otra' ? 'Por verificar: el sistema tiene otra entrega de esta visita' : 'Otro equipo guardó una entrega de esta visita'}
              guardado={<ul>{entrega.detalles.map((d) => <li key={clave(d)}>{d.sabor} · {d.presentacion}: entregado <strong>{d.entregado}</strong>, merma <strong>{d.merma}</strong></li>)}</ul>}
              onConservarGuardado={() => proteger(cerrar)}
              onUsarMias={puedeCorregir ? () => { envio.limpiar(); setCaptura({ ...captura, base: entrega.id }); } : undefined}>
              {envio.estado.fase === 'otra' && <p className="mt-2">No sabemos si la tuya también llegó a guardarse. La que vale es la que se muestra.</p>}
              {!puedeCorregir && <p className="mt-2">La visita es de un día anterior y su entrega ya no se corrige aquí. Si está mal, avisa a un administrador.</p>}
            </AvisoConflicto>
          ) : vencida && !envio.pendiente ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">{vencida}</p>
            : <AvisoEnvio estado={envio.estado} que="tu entrega" guardado="guardada" onRevisar={() => { void envio.revisar(); }} onRepetir={() => { void envio.repetir(); }} />}
          {!puedeCorregir && !conflicto && !vencida && envio.estado.fase === 'listo' && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Revisa bien las cantidades: como la visita es de ayer, después de guardar ya no podrás corregirlas.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" disabled={envio.enCurso} onClick={() => proteger(cerrar)} className="min-h-12 rounded-full border border-slate-400 bg-white px-6 font-bold disabled:opacity-50">Cancelar</button>
            <button type="submit" disabled={envio.pendiente || conflicto || Boolean(vencida)} className="min-h-12 rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
              {envio.estado.fase === 'guardando' ? 'Guardando entrega…' : captura.base ? 'Guardar corrección' : 'Guardar entrega'}
            </button>
          </div>
        </form>
      ) : vigente.isPending ? <p role="status" className="mt-3">Cargando entrega…</p>
        : !vigente.data ? (
          <div role="alert" className="mt-3 rounded-xl bg-red-50 p-4 text-red-900">
            <p>No pudimos consultar la entrega. {mensajeDeError(vigente.error)}</p>
            <button type="button" onClick={() => { void vigente.refetch(); }} className="mt-3 min-h-11 rounded-full bg-red-800 px-5 font-semibold text-white">Reintentar</button>
          </div>
        ) : entrega ? (
          <div role="status" className="mt-3 space-y-2">
            {recuperadaId === entrega.id && <p className="rounded-xl border border-green-300 bg-green-50 p-3 text-green-950">Confirmado: se cortó la conexión, pero el sistema tiene guardadas exactamente las cantidades que capturaste.</p>}
            <p className="font-semibold text-green-900">{entrega.corrigeEntregaId ? 'Entrega corregida' : 'Entrega guardada'}: {suma(entrega, 'entregado')} envases entregados, {suma(entrega, 'merma')} retirados.</p>
            {puedeCorregir ? <button type="button" onClick={abrir} className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4">Corregir entrega</button>
              : <p className="text-sm text-slate-600">La visita es de un día anterior: si la entrega está mal, avisa a un administrador.</p>}
          </div>
        ) : vencida ? <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">{vencida}</p> : (
          <button type="button" onClick={abrir} className="mt-4 min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white">Registrar entrega y merma</button>
        )}
    </section>
  );
}
