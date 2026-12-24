import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { entregasApi, type DetalleEntrega } from '../../shared/api/entregas';
import type { RegistroExistencias } from '../../shared/api/existencias';

const clave = (d: { saborId: number; presentacionId: number }) => `${d.saborId}:${d.presentacionId}`;
const ENTERO = /^\d{1,6}$/;

/**
 * Entrega real y merma de la visita: después del levantamiento, por cada combinación contada, los envases que se
 * dejaron en la tienda y los que se retiraron por caducidad. Volver a guardar el mismo día crea una corrección.
 */
export function EntregaForm({ registro, onGuardada }: { registro: RegistroExistencias; onGuardada?: (entregaId: number) => void }) {
  const visitaId = registro.visitaClienteId;
  const queryClient = useQueryClient();
  const queryKey = ['entrega-visita', visitaId];
  const vigente = useQuery({
    queryKey, queryFn: () => entregasApi.vigente(registro.clienteId, visitaId ?? 0), enabled: Boolean(visitaId),
  });
  const [editando, setEditando] = useState(false);
  const [valores, setValores] = useState<Record<string, { entregado: string; merma: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const guardar = useMutation({
    mutationFn: (detalles: DetalleEntrega[]) => entregasApi.registrar(registro.clienteId, visitaId ?? 0, registro.repartidorId, detalles),
    onSuccess: (entrega) => { queryClient.setQueryData(queryKey, { entrega }); setEditando(false); onGuardada?.(entrega.id); },
  });
  if (!visitaId) return null;
  const faltante = new Map((registro.pedidoProduccion?.detalles ?? []).map((d) => [clave(d), d.cantidadSolicitada]));
  const entrega = vigente.data?.entrega ?? null;

  function abrir() {
    const previos = new Map((entrega?.detalles ?? []).map((d) => [clave(d), d]));
    setValores(Object.fromEntries(registro.detalles.map((d) => {
      const p = previos.get(clave(d));
      return [clave(d), { entregado: p ? String(p.entregado) : '', merma: p ? String(p.merma) : '0' }];
    })));
    setError(null); guardar.reset(); setEditando(true);
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const detalles: DetalleEntrega[] = [];
    for (const d of registro.detalles) {
      const v = valores[clave(d)];
      if (!v || !ENTERO.test(v.entregado) || !ENTERO.test(v.merma)) {
        setError(`Captura entregado y merma de ${d.sabor.nombre} · ${d.presentacion.nombre} (escribe 0 si no hubo).`);
        return;
      }
      detalles.push({ saborId: d.saborId, presentacionId: d.presentacionId, entregado: Number(v.entregado), merma: Number(v.merma) });
    }
    setError(null);
    guardar.mutate(detalles);
  }

  const total = (campo: 'entregado' | 'merma') => entrega?.detalles.reduce((s, d) => s + d[campo], 0) ?? 0;

  return (
    <section aria-labelledby="entrega-titulo" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 id="entrega-titulo" className="text-lg font-bold">Entrega y merma</h3>
      <p className="mt-1 text-sm text-slate-600">Registra lo que dejaste en la tienda y lo que retiraste por caducidad.</p>
      {vigente.isPending ? <p role="status" className="mt-3">Cargando entrega…</p>
        : vigente.isError ? <p role="alert" className="mt-3 rounded-xl bg-red-50 p-4 text-red-900">No se pudo cargar la entrega: {vigente.error.message}</p>
        : editando ? (
          <form onSubmit={enviar} noValidate className="mt-4 space-y-3">
            <ul className="space-y-3" aria-label="Captura de entrega">
              {registro.detalles.map((d) => {
                const id = `entrega-${d.saborId}-${d.presentacionId}`;
                const v = valores[clave(d)] ?? { entregado: '', merma: '0' };
                const cambiar = (campo: 'entregado' | 'merma', valor: string) => setValores((prev) => ({ ...prev, [clave(d)]: { ...v, [campo]: valor } }));
                return (
                  <li key={clave(d)} className="rounded-xl bg-slate-50 p-4">
                    <p className="font-bold">{d.sabor.nombre} · {d.presentacion.nombre}</p>
                    <p className="text-xs text-slate-500">Había {d.cantidad} · para el objetivo faltan {faltante.get(clave(d)) ?? 0}</p>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      <label htmlFor={`${id}-entregado`} className="text-sm font-semibold">Entregué
                        <input id={`${id}-entregado`} type="number" min="0" step="1" inputMode="numeric" value={v.entregado} disabled={guardar.isPending}
                          onChange={(e) => cambiar('entregado', e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-400 px-3 text-lg" />
                      </label>
                      <label htmlFor={`${id}-merma`} className="text-sm font-semibold">Retiré caducado
                        <input id={`${id}-merma`} type="number" min="0" step="1" inputMode="numeric" value={v.merma} disabled={guardar.isPending}
                          onChange={(e) => cambiar('merma', e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-400 px-3 text-lg" />
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
            {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{error}</p>}
            {guardar.isError && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">No se pudo guardar: {guardar.error.message}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" disabled={guardar.isPending} onClick={() => setEditando(false)} className="min-h-12 rounded-full border border-slate-400 bg-white px-6 font-bold">Cancelar</button>
              <button type="submit" disabled={guardar.isPending} className="min-h-12 rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
                {guardar.isPending ? 'Guardando entrega…' : entrega ? 'Guardar corrección' : 'Guardar entrega'}
              </button>
            </div>
          </form>
        ) : entrega ? (
          <div role="status" className="mt-3 space-y-2">
            <p className="font-semibold text-green-900">{entrega.corrigeEntregaId ? 'Entrega corregida' : 'Entrega guardada'}: {total('entregado')} envases entregados, {total('merma')} retirados.</p>
            <button type="button" onClick={abrir} className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4">Corregir entrega</button>
          </div>
        ) : (
          <button type="button" onClick={abrir} className="mt-4 min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white">Registrar entrega y merma</button>
        )}
    </section>
  );
}
