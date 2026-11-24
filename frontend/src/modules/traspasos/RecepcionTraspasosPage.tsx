import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useOutletContext, useParams } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { traspasosApi, type Traspaso } from '../../shared/api/traspasos';
import { ubicacionSiRequiere } from '../../shared/ubicacion';

/** Recepción en sucursal: la empleada abre esta pantalla con el QR de recepción de la sucursal. */
export function RecepcionTraspasosPage() {
  const { sucursalId } = useParams();
  const id = Number(sucursalId);
  const pendientes = useQuery({ queryKey: ['traspasos', 'recepcion', id], queryFn: () => traspasosApi.pendientes(id), enabled: Number.isInteger(id) && id > 0 });
  const [recibidos, setRecibidos] = useState<Traspaso[]>([]);
  if (!Number.isInteger(id) || id < 1) return <p role="alert" className="p-4">El QR no identifica una sucursal válida.</p>;
  return <section className="mx-auto max-w-xl space-y-4 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Recibir traspaso</h1>
      {pendientes.data && <p className="mt-1">Sucursal: <strong>{pendientes.data.sucursal.nombre}</strong></p>}
      <p className="mt-1 text-sm text-slate-600">Cuenta lo que llegó y corrige la cantidad si no coincide. A la sucursal solo se le suma lo que realmente recibiste.</p>
    </header>
    {pendientes.isPending && <p role="status" className="rounded bg-white p-4">Buscando traspasos en camino…</p>}
    {pendientes.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{pendientes.error.message}</p>}
    {recibidos.map((traspaso) => <p key={traspaso.id} role="status" className="rounded bg-emerald-100 p-4 text-emerald-900">
      Traspaso #{traspaso.id} recibido: {traspaso.litrosRecibidos} L.{traspaso.estado === 'CON_DIFERENCIA' ? ' Registramos la diferencia; el administrador la revisará con producción.' : ''}
    </p>)}
    {pendientes.data?.traspasos.length === 0 && <p className="rounded bg-white p-4 text-slate-600">No hay traspasos en camino para esta sucursal.</p>}
    {pendientes.data?.traspasos.map((traspaso) => <RecepcionCard key={traspaso.id} traspaso={traspaso} onRecibido={(item) => setRecibidos((current) => [item, ...current])} />)}
  </section>;
}

function RecepcionCard({ traspaso, onRecibido }: { traspaso: Traspaso; onRecibido: (traspaso: Traspaso) => void }) {
  const client = useQueryClient();
  const user = useOutletContext<AuthUser | undefined>();
  const clave = (linea: Traspaso['detalles'][number]) => `${linea.saborId}:${linea.formato}`;
  const [cantidades, setCantidades] = useState<Record<string, string>>(() => Object.fromEntries(traspaso.detalles.map((linea) => [clave(linea), String(linea.cantidadEnviada)])));
  const [nota, setNota] = useState('');
  const validas = traspaso.detalles.every((linea) => /^(?:0|[1-9]\d*)$/.test(cantidades[clave(linea)] ?? ''));
  const diferencias = traspaso.detalles.filter((linea) => validas && Number(cantidades[clave(linea)]) !== linea.cantidadEnviada);
  const recibir = useMutation({
    mutationFn: async () => traspasosApi.recibir(traspaso.id, {
      nota: nota.trim() || undefined, ubicacion: await ubicacionSiRequiere(user),
      detalles: traspaso.detalles.map((linea) => ({ saborId: linea.saborId, formato: linea.formato, cantidadRecibida: Number(cantidades[clave(linea)]) })),
    }),
    onSuccess: (item) => { onRecibido(item); void client.invalidateQueries({ queryKey: ['traspasos', 'recepcion'] }); },
  });
  return <article className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
    <p className="font-semibold">Traspaso #{traspaso.id} · envió {traspaso.enviadoPor.nombre}</p>
    <p className="text-sm text-slate-600">{new Date(traspaso.enviadoAt).toLocaleString('es-MX')}{traspaso.notaEnvio ? ` · “${traspaso.notaEnvio}”` : ''}</p>
    <ul className="divide-y rounded border">
      {traspaso.detalles.map((linea) => <li key={clave(linea)} className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-3 p-3">
        <label htmlFor={`recibido-${traspaso.id}-${clave(linea)}`} className="min-w-0">
          <span className="block font-medium">{linea.sabor}</span>
          <span className="text-sm text-slate-600">{linea.formatoNombre} · enviaron {linea.cantidadEnviada}</span>
        </label>
        <input id={`recibido-${traspaso.id}-${clave(linea)}`} aria-label={`Recibido de ${linea.sabor} en ${linea.formatoNombre}`} inputMode="numeric" value={cantidades[clave(linea)] ?? ''}
          onChange={(event) => { const value = event.currentTarget.value.trim(); setCantidades((current) => ({ ...current, [clave(linea)]: value })); }}
          className="min-h-11 w-full rounded border px-3 text-center text-lg" />
      </li>)}
    </ul>
    {diferencias.length > 0 && <p className="rounded bg-amber-50 p-3 text-sm text-amber-950">No coincide con lo enviado en: {diferencias.map((linea) => `${linea.sabor} (${linea.formatoNombre})`).join(', ')}. Se registrará la diferencia.</p>}
    <label className="grid gap-1 text-sm">Comentario (opcional)
      <input value={nota} maxLength={500} placeholder={diferencias.length ? 'Ejemplo: llegó una cubeta menos' : ''} onChange={(event) => setNota(event.currentTarget.value)} className="min-h-11 rounded border px-3" />
    </label>
    {recibir.error && <p role="alert" className="text-sm text-red-800">{recibir.error.message}</p>}
    <button type="button" disabled={!validas || recibir.isPending} onClick={() => recibir.mutate()} className="min-h-12 w-full rounded bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50">{recibir.isPending ? 'Comprobando ubicación y guardando…' : diferencias.length ? 'Confirmar recepción con diferencia' : 'Confirmar recepción'}</button>
  </article>;
}
