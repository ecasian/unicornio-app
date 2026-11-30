import { Link, useOutletContext } from 'react-router';
import type { AuthUser } from '../shared/api/auth';
import { gruposConfiguracion, itemsPermitidos } from './navigation';

// Índice de configuración: catálogos y ajustes que se tocan pocas veces.
export function ConfiguracionPage() {
  const user = useOutletContext<AuthUser>();
  const items = itemsPermitidos(user.permissions).filter((item) => item.seccion === 'configuracion');
  const grupos = gruposConfiguracion.map((grupo) => ({ grupo, items: items.filter((item) => item.grupo === grupo) })).filter((grupo) => grupo.items.length);
  return <section className="mx-auto max-w-3xl space-y-6">
    <header>
      <h1 className="text-2xl font-semibold">Configuración</h1>
      <p className="mt-1 text-slate-600">Catálogos y ajustes que se cambian pocas veces.</p>
    </header>
    {grupos.length === 0 && <p className="rounded-xl border bg-white p-5 text-slate-700">Tu cuenta no tiene ajustes disponibles.</p>}
    {grupos.map(({ grupo, items: enlaces }) => <section key={grupo} aria-label={grupo}>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{grupo}</h2>
      <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {enlaces.map((item) => <li key={item.to}>
          <Link to={item.to} className="flex items-center justify-between px-5 py-3 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-fuchsia-700">
            <span>{item.label}</span><span aria-hidden="true" className="text-slate-400">→</span>
          </Link>
        </li>)}
      </ul>
    </section>)}
  </section>;
}
