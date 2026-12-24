import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { clientesApi } from '../../shared/api/clientes';
import { repartidoresApi } from '../../shared/api/repartidores';
import { FlowHeader, Notice } from './componentes';
import { VisitaTienda } from './VisitaTienda';

/**
 * Selección de repartidor y tienda. Viaja en la dirección (`?repartidor=1&tienda=3`), así que recargar o usar el botón
 * Atrás del celular conserva la tienda abierta; el avance de la visita lo devuelve el servidor.
 */
export function RepartidorInicioPage() {
  const user = useOutletContext<AuthUser>();
  const isScopedCourier = user.roles.includes('REPARTIDOR') && !user.roles.includes('ADMIN_GENERAL');
  const [params, setParams] = useSearchParams();
  const idEnUrl = (nombre: string) => { const valor = params.get(nombre) ?? ''; return /^\d+$/.test(valor) ? Number(valor) : null; };
  const repartidorId = isScopedCourier ? user.repartidorId : idEnUrl('repartidor');
  const clienteId = idEnUrl('tienda');
  const clienteHeading = useRef<HTMLHeadingElement>(null);
  const repartidores = useQuery({
    queryKey: ['repartidores', 'activos', isScopedCourier ? user.id : 'all'], queryFn: repartidoresApi.listActive,
    enabled: !isScopedCourier || Boolean(user.repartidorId), refetchOnMount: 'always',
  });
  const repartidor = repartidores.data?.find((item) => item.id === repartidorId && item.activo);
  const clientes = useQuery({
    queryKey: ['clientes', 'activos'], queryFn: clientesApi.listActive, enabled: Boolean(repartidor), refetchOnMount: 'always',
  });
  const cliente = clientes.data?.find((item) => item.id === clienteId && item.activo);
  const repartidorEnUrl: Record<string, string> = isScopedCourier || !repartidor ? {} : { repartidor: String(repartidor.id) };
  const eligiendoCliente = Boolean(repartidor) && !cliente;

  useEffect(() => { if (eligiendoCliente) clienteHeading.current?.focus(); }, [eligiendoCliente]);

  if (repartidor && cliente) {
    return (
      <section className="space-y-5 text-slate-900">
        <VisitaTienda key={`${repartidor.id}:${cliente.id}`} repartidor={repartidor} cliente={cliente}
          onCambiarCliente={() => setParams(repartidorEnUrl)} onCambiarRepartidor={isScopedCourier ? undefined : () => setParams({})} />
      </section>
    );
  }

  return (
    <section className="space-y-5 text-slate-900">
      <FlowHeader step={repartidor ? 2 : 1} />
      <div className="mx-auto w-full max-w-3xl space-y-4">
        {isScopedCourier && !user.repartidorId ? <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950" role="alert">
          <h2 className="text-xl font-bold">Tu cuenta no tiene una ficha vinculada</h2>
          <p className="mt-2">Solicita a una persona ADMIN_GENERAL que revise la asignación de la ficha. La administración actual permite asignarla al crear la cuenta.</p>
        </section> : null}
        {isScopedCourier && user.repartidorId && repartidores.isPending ? <p role="status">Cargando tu ficha de repartidor…</p> : null}
        {isScopedCourier && user.repartidorId && repartidores.isError ? <Notice message={`No se pudo cargar tu ficha vinculada: ${repartidores.error.message}`} onRetry={() => { void repartidores.refetch(); }} /> : null}
        {isScopedCourier && user.repartidorId && repartidores.isSuccess && !repartidor ? <p role="alert" className="rounded-2xl bg-amber-50 p-5 text-amber-950">La ficha vinculada no está disponible para operar. Consulta con ADMIN_GENERAL.</p> : null}
        {!isScopedCourier && !repartidor ? (
          <section aria-labelledby="seleccionar-repartidor" className="space-y-4">
            <h2 id="seleccionar-repartidor" className="text-2xl font-bold">¿Quién realiza la visita?</h2>
            <p className="text-slate-600">Selecciona tu nombre para continuar.</p>
            {repartidores.isPending ? <p role="status">Cargando repartidores…</p>
              : repartidores.isError ? <Notice message={`No se pudieron cargar los repartidores: ${repartidores.error.message}`} onRetry={() => { void repartidores.refetch(); }} />
              : repartidores.data.filter((item) => item.activo).length === 0 ? <p className="rounded-2xl bg-white p-5">No hay repartidores activos disponibles.</p>
              : <ul className="space-y-3">{repartidores.data.filter((item) => item.activo).map((item) => <li key={item.id}>
                  <button type="button" aria-label={`Seleccionar repartidor ${item.nombre}`} onClick={() => setParams({ repartidor: String(item.id) })}
                  className="flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl bg-white px-5 py-4 text-left text-lg font-semibold shadow-sm focus-visible:outline-4 focus-visible:outline-fuchsia-600">
                  <span>{item.nombre}</span><span aria-hidden="true" className="text-fuchsia-700">→</span>
                </button>
              </li>)}</ul>}
          </section>
        ) : repartidor ? (
          <section aria-labelledby="seleccionar-cliente" className="space-y-4">
            {!isScopedCourier && <button type="button" onClick={() => setParams({})} className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4">← Cambiar repartidor</button>}
            <p className="text-sm text-slate-600">Repartidor: <strong>{repartidor.nombre}</strong></p>
            <h2 id="seleccionar-cliente" ref={clienteHeading} tabIndex={-1} className="text-2xl font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">Selecciona el cliente</h2>
            {clientes.isPending ? <p role="status">Cargando clientes…</p>
              : clientes.isError ? <Notice message={`No se pudieron cargar los clientes: ${clientes.error.message}`} onRetry={() => { void clientes.refetch(); }} />
              : clientes.data.filter((item) => item.activo).length === 0 ? <p className="rounded-2xl bg-white p-5">No hay clientes activos disponibles.</p>
              : <ul className="space-y-3">{clientes.data.filter((item) => item.activo).map((item) => <li key={item.id}>
                <button type="button" aria-label={`Seleccionar cliente ${item.nombre}. Dirección: ${item.direccion}`} onClick={() => setParams({ ...repartidorEnUrl, tienda: String(item.id) })}
                  className="block min-h-24 w-full rounded-2xl bg-white px-5 py-4 text-left shadow-sm focus-visible:outline-4 focus-visible:outline-fuchsia-600">
                  <span className="block text-lg font-bold">{item.nombre}</span>
                  {item.celular && <span className="mt-2 block text-sm text-slate-600">Celular: {item.celular}</span>}
                  <span className="mt-1 block text-sm text-slate-600">Dirección: {item.direccion}</span>
                </button>
              </li>)}</ul>}
          </section>
        ) : null}
      </div>
    </section>
  );
}
