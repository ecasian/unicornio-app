import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { erroresServidorApi, PERIODOS_ERRORES, type ErrorServidor } from '../../shared/api/errores-servidor';

const etiquetaPeriodo = (dias: number) => (dias === 1 ? 'Últimas 24 h' : `${dias} días`);

function quien(error: ErrorServidor) {
  const partes: string[] = [];
  if (error.usuario) partes.push(error.usuario.nombre ?? `Usuario ${error.usuario.id}`);
  if (error.terminalId) partes.push(`terminal ${error.terminalId}`);
  return partes.length ? partes.join(' · ') : 'Sin sesión';
}

/** Errores internos del servidor (respuestas 5xx), solo lectura, para el superadministrador. */
export function ErroresServidorPage() {
  const [dias, setDias] = useState<number>(7);
  const lista = useQuery({ queryKey: ['errores-servidor', dias], queryFn: () => erroresServidorApi.list(dias), refetchInterval: 60_000 });
  return <section className="mx-auto max-w-5xl space-y-4">
    <header>
      <h1 className="text-2xl font-semibold">Errores del servidor</h1>
      <p className="mt-1 text-sm text-slate-600">Fallas internas del sistema (respuestas 5xx). Se guarda la ruta, quién hizo la petición, el tipo de error y dónde ocurrió; nunca lo que se capturó.</p>
    </header>
    <div role="group" aria-label="Periodo" className="inline-flex rounded-lg bg-slate-200/70 p-0.5">
      {PERIODOS_ERRORES.map((periodo) => <button key={periodo} type="button" aria-pressed={dias === periodo} onClick={() => setDias(periodo)}
        className={`min-h-10 rounded-md px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700 ${dias === periodo ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600'}`}>{etiquetaPeriodo(periodo)}</button>)}
    </div>
    {lista.isPending && <p role="status">Cargando errores…</p>}
    {lista.error && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
      <p>No se pudieron cargar los errores. {lista.error.message}</p>
      <button type="button" className="mt-2 min-h-10 rounded-lg border border-red-200 px-3 text-sm font-semibold" onClick={() => void lista.refetch()}>Reintentar</button>
    </div>}
    {lista.data && <>
      <p className="text-sm text-slate-700">
        {lista.data.total === 0 ? 'Sin errores en este periodo.' : `${lista.data.total} ${lista.data.total === 1 ? 'error' : 'errores'} en este periodo`}
        {lista.data.mostrados < lista.data.total && ` (se muestran los ${lista.data.mostrados} más recientes)`}
      </p>
      {lista.data.errores.map((error) => <article key={error.id} className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="font-semibold text-slate-900"><span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-800">{error.status}</span> {error.tipo}</h2>
          <time className="text-sm text-slate-600" dateTime={error.createdAt}>{new Date(error.createdAt).toLocaleString('es-MX')}</time>
        </div>
        <p className="mt-1 break-all font-mono text-xs text-slate-700">{error.metodo} {error.ruta}</p>
        <p className="mt-1 text-sm text-slate-800">{error.detalle}</p>
        <p className="mt-1 text-xs text-slate-500">{quien(error)}{error.requestId && ` · Solicitud ${error.requestId}`}</p>
        {error.pila && <details className="mt-2">
          <summary className="cursor-pointer text-sm font-semibold text-fuchsia-800">Dónde ocurrió</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-50 p-2 text-xs text-slate-700">{error.pila}</pre>
        </details>}
      </article>)}
    </>}
  </section>;
}
