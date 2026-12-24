import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Cliente } from '../../shared/api/clientes';
import { existenciasApi, type ExistenciaItem, type RegistroExistencias } from '../../shared/api/existencias';
import type { Repartidor } from '../../shared/api/repartidores';
import { ApiError } from '../../shared/api/request';
import { stockObjetivoApi, type StockObjetivo } from '../../shared/api/stock-objetivo';
import { visitasApi, type VisitaHoy, type VisitasHoy } from '../../shared/api/visitas';
import { EntregaForm } from './EntregaForm';
import { ExistenciasForm } from './ExistenciasForm';
import { FlowHeader, Notice } from './componentes';
import { VisitasDeHoy } from './VisitasDeHoy';

/** Sin respuesta o con error del servidor no se sabe si la operación se guardó. */
const resultadoIncierto = (error: unknown) => (error instanceof ApiError ? error.status >= 500 : error instanceof TypeError);

function SurtidoResumen({ stock }: { stock: StockObjetivo[] }) {
  return (
    <>
      {stock.length === 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
          <h3 className="text-lg font-bold">Sin surtido operativo</h3>
          <p className="mt-2">Este cliente no tiene combinaciones disponibles. No puede iniciarse el levantamiento.</p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Surtido operativo">
          {stock.map((item) => (
            <li key={`${item.saborId}:${item.presentacionId}`} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-5 shadow-sm">
              <div>
                <p className="text-lg font-bold text-slate-900">{item.sabor.nombre}</p>
                <p className="mt-1 inline-block rounded-full bg-fuchsia-100 px-3 py-1 text-sm font-semibold text-fuchsia-900">
                  {item.presentacion.nombre}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Stock objetivo</p>
                <p className="text-2xl font-bold text-fuchsia-900">{item.cantidad} <span className="text-sm font-medium">envases</span></p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type Props = {
  repartidor: Repartidor;
  cliente: Cliente;
  onCambiarCliente: () => void;
  /** Ausente en las cuentas REPARTIDOR: operan siempre con su propia ficha. */
  onCambiarRepartidor?: () => void;
};

/**
 * Una tienda y sus visitas de hoy. El avance (llegada, levantamiento, entrega) se lee siempre del servidor: recargar,
 * reconectar o volver a la tienda continúa en el paso pendiente. Aquí solo vive lo que aún no se guarda.
 */
export function VisitaTienda({ repartidor, cliente, onCambiarCliente, onCambiarRepartidor }: Props) {
  const queryClient = useQueryClient();
  const [visitaElegidaId, setVisitaElegidaId] = useState<number | null>(null);
  const [captura, setCaptura] = useState<{ visitaId: number; stock: StockObjetivo[] } | null>(null);
  const [corrigiendoId, setCorrigiendoId] = useState<number | null>(null);
  const surtidoHeading = useRef<HTMLHeadingElement>(null);
  const llegadaHeading = useRef<HTMLHeadingElement>(null);
  const llegadaPendiente = useRef(false);

  const hoyKey = ['visitas-hoy', repartidor.id, cliente.id];
  const hoy = useQuery({ queryKey: hoyKey, queryFn: () => visitasApi.hoy(cliente.id, repartidor.id), refetchOnMount: 'always' });
  const visitas = hoy.data?.visitas ?? [];
  const visita = visitas.find((item) => item.id === visitaElegidaId) ?? visitas[visitas.length - 1] ?? null;
  const registroId = visita?.registroVigenteId ?? null;
  const registroKey = (id: number | null) => ['registro-existencias', id];
  const consultaRegistro = useQuery({
    queryKey: registroKey(registroId), queryFn: () => existenciasApi.get(cliente.id, registroId ?? 0), enabled: registroId !== null,
  });
  const registro = registroId === null ? null : consultaRegistro.data ?? null;
  const stock = useQuery({
    queryKey: ['surtido-operativo', cliente.id], queryFn: () => stockObjetivoApi.getOperativo(cliente.id), refetchOnMount: 'always',
  });

  /** Refleja lo que el servidor acaba de confirmar; cancela una consulta en curso que traería el estado anterior. */
  async function actualizarVisitas(cambio: (visitas: VisitaHoy[]) => VisitaHoy[]) {
    await queryClient.cancelQueries({ queryKey: hoyKey });
    queryClient.setQueryData<VisitasHoy>(hoyKey, (previo) => previo && { ...previo, visitas: cambio(previo.visitas) });
  }
  async function registroGuardado(nuevo: RegistroExistencias) {
    queryClient.setQueryData(registroKey(nuevo.id), nuevo);
    await actualizarVisitas((lista) => lista.map((item) => item.id !== nuevo.visitaClienteId ? item
      : { ...item, registroVigenteId: nuevo.id, estado: item.estado === 'ENTREGADA' ? item.estado : 'LEVANTADA' }));
  }

  const llegada = useMutation({
    // Sin señal falla de inmediato en lugar de quedar en espera: repetirla no duplica la visita.
    networkMode: 'always',
    mutationFn: (numero: number) => visitasApi.registrarLlegada(cliente.id, repartidor.id, numero),
    onSuccess: (nueva) => actualizarVisitas((lista) => [...lista.filter((item) => item.id !== nueva.id), nueva]
      .sort((a, b) => a.numeroDelDia - b.numeroDelDia)),
    // La llegada pudo guardarse aunque la respuesta se perdiera: el servidor dice cuáles visitas hay.
    onError: () => { void hoy.refetch(); },
    onSettled: () => { llegadaPendiente.current = false; },
  });
  const guardar = useMutation({
    mutationFn: ({ visitaId, items }: { visitaId: number; items: ExistenciaItem[] }) =>
      existenciasApi.create(cliente.id, repartidor.id, visitaId, items),
    onSuccess: registroGuardado,
    onError: () => { void hoy.refetch(); },
  });
  const corregir = useMutation({
    mutationFn: ({ registroId: id, items }: { registroId: number; items: ExistenciaItem[]; teniaPedido: boolean }) =>
      existenciasApi.correct(cliente.id, id, items),
    onSuccess: async (nuevo) => { await registroGuardado(nuevo); void stock.refetch(); },
    onError: () => { void hoy.refetch(); },
  });

  // La captura y la corrección solo siguen abiertas mientras la visita del servidor siga en ese paso.
  const capturando = captura && visita?.id === captura.visitaId && registroId === null ? captura : null;
  const corrigiendo = registro !== null && corrigiendoId === registro.id;
  const enCurso = llegada.isPending || guardar.isPending || corregir.isPending;
  const llegadaConfirmada = llegada.isError && visitas.length >= (llegada.variables ?? 1);
  const comprobandoLlegada = llegada.isError && !llegadaConfirmada && hoy.isFetching;
  const guardadoRecuperado = guardar.isError && registro !== null && guardar.variables?.visitaId === visita?.id;
  const correccionGuardada = registro !== null && corregir.data?.id === registro.id;
  const correccionRecuperada = registro !== null && corregir.isError && corregir.variables?.registroId !== registro.id;
  const teniaPedido = correccionGuardada && Boolean(corregir.variables?.teniaPedido);
  const paso = capturando || registroId !== null ? 5 : visita ? 4 : 3;

  useEffect(() => {
    if (paso === 4) llegadaHeading.current?.focus();
    else surtidoHeading.current?.focus();
  }, [paso]);

  function registrarLlegada(numero: number) {
    if (llegadaPendiente.current) return;
    llegadaPendiente.current = true;
    setVisitaElegidaId(null); setCaptura(null); setCorrigiendoId(null); guardar.reset(); corregir.reset();
    llegada.mutate(numero);
  }

  function retomar(visitaId: number) {
    setVisitaElegidaId(visitaId); setCaptura(null); setCorrigiendoId(null); llegada.reset(); guardar.reset(); corregir.reset();
  }

  const titulo = registroId !== null ? 'Existencias guardadas' : capturando ? `Levantamiento de ${cliente.nombre}` : `Surtido de ${cliente.nombre}`;
  const enlace = 'min-h-11 underline underline-offset-4 disabled:opacity-50';

  return (
    <>
      <FlowHeader step={paso} />
      <section aria-labelledby="resumen-surtido" className="mx-auto w-full max-w-3xl space-y-4">
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm font-semibold text-fuchsia-800">
          {onCambiarRepartidor && <button type="button" disabled={enCurso} onClick={onCambiarRepartidor} className={enlace}>← Cambiar repartidor</button>}
          <button type="button" disabled={enCurso} onClick={onCambiarCliente} className={enlace}>← Cambiar cliente</button>
        </div>
        <p className="text-sm text-slate-600">Repartidor: <strong>{repartidor.nombre}</strong></p>
        <h2 id="resumen-surtido" ref={surtidoHeading} tabIndex={-1} className="text-2xl font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">{titulo}</h2>
        <div className="rounded-2xl bg-white p-5 text-sm shadow-sm">
          {cliente.celular && <p><strong>Celular:</strong> {cliente.celular}</p>}
          <p className="mt-1"><strong>Dirección:</strong> {cliente.direccion}</p>
        </div>

        {visita && hoy.data && (
          <VisitasDeHoy tienda={cliente.nombre} timezone={hoy.data.timezone} visitas={visitas} actual={visita}
            recienRegistrada={llegada.data?.id === visita.id && !llegada.data.retomada} ocupada={enCurso || Boolean(capturando) || corrigiendo}
            headingRef={llegadaHeading} onRetomar={retomar} onRegistrarOtra={registrarLlegada} />
        )}
        {llegadaConfirmada && visita?.estado === 'LLEGADA' && !capturando && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-950">Tu llegada sí quedó registrada. Continúa con la visita.</p>}
        {visita && llegada.isError && !llegadaConfirmada && !comprobandoLlegada && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{resultadoIncierto(llegada.error)
          ? `El servidor no confirmó la otra visita (${llegada.error.message}). Vuelve a pedirla con «Registrar otra visita»: si ya se había guardado, se retoma y no se duplica.`
          : `No se registró otra visita: ${llegada.error.message}`}</p>}

        {!hoy.data ? (
          hoy.isError ? <Notice message={`No se pudieron consultar tus visitas de hoy: ${hoy.error.message}`} onRetry={() => { void hoy.refetch(); }} />
            : <p role="status">{hoy.fetchStatus === 'paused' ? 'Sin conexión. Tus visitas de hoy se consultarán en cuanto vuelva la señal.' : 'Consultando tus visitas de hoy…'}</p>
        ) : registroId !== null && !registro ? (
          consultaRegistro.isError ? <Notice message={`No se pudo cargar el levantamiento guardado: ${consultaRegistro.error.message}`} onRetry={() => { void consultaRegistro.refetch(); }} />
            : <p role="status">Cargando el levantamiento guardado…</p>
        ) : registro && corrigiendo ? (
          <>
            <button type="button" disabled={corregir.isPending} onClick={() => { setCorrigiendoId(null); corregir.reset(); }}
              className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4 disabled:opacity-50">← Volver al registro</button>
            <h3 className="text-lg font-bold">Corregir existencias del registro #{registro.id}</h3>
            <p className="text-sm text-slate-600">Se conservará el registro original y se recalculará el pedido con las cantidades corregidas.</p>
            {stock.isError && <Notice message={`No se pudo comprobar el surtido actual: ${stock.error.message}`} onRetry={() => { void stock.refetch(); }} />}
            <ExistenciasForm key={`correccion-${registro.id}`} initialStock={[]} currentStock={stock.data ?? []}
              correctionDetails={registro.detalles} initialValues={registro.detalles} submitLabel="Guardar corrección" isSaving={corregir.isPending}
              isStockUnavailable={stock.isPending || stock.isFetching || stock.isError}
              saveError={corregir.error?.message ?? null}
              saveOutcomeUncertain={resultadoIncierto(corregir.error)}
              requestId={corregir.error instanceof ApiError ? corregir.error.requestId : null}
              onSave={(items) => corregir.mutate({ registroId: registro.id, items, teniaPedido: Boolean(registro.pedidoProduccion) })}
              onReload={() => { setCorrigiendoId(null); void stock.refetch(); corregir.reset(); }} />
          </>
        ) : registro ? (
          <>
            {guardadoRecuperado && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">Este levantamiento ya estaba guardado en el servidor y no se registró otro. Revisa las cantidades; si no son las correctas, usa «Corregir existencias».</p>}
            {correccionRecuperada && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">El servidor ya tiene una versión más reciente de este levantamiento. Revisa las cantidades antes de volver a corregir.</p>}
            <div role="status" className="rounded-2xl border border-green-200 bg-green-50 p-5 text-green-950">
              <p className="text-lg font-bold">{correccionGuardada ? 'Corrección guardada correctamente'
                : guardar.data?.id === registro.id ? 'Registro de existencias guardado correctamente' : 'Levantamiento guardado'}</p>
              {registro.corrigeRegistroExistenciasId && <p>Corrige el registro #{registro.corrigeRegistroExistenciasId}</p>}
              <p className="mt-2">Cliente: {registro.cliente.nombre}</p>
              <p>Repartidor: {registro.repartidor.nombre}</p>
              <p>Fecha y hora: {new Date(registro.createdAt).toLocaleString('es-MX', { timeZone: hoy.data.timezone })}</p>
              <p>Combinaciones registradas: {registro.detalles.length}</p>
              <ul className="mt-3 space-y-1" aria-label="Existencias contadas">
                {registro.detalles.map((detalle) => (
                  <li key={`${detalle.saborId}:${detalle.presentacionId}`} className="flex flex-wrap justify-between gap-2">
                    <span>{detalle.sabor.nombre} · {detalle.presentacion.nombre}</span>
                    <span>Había <strong>{detalle.cantidad}</strong></span>
                  </li>
                ))}
              </ul>
              {registro.pedidoProduccion ? (
                <div className="mt-5 border-t border-green-300 pt-4">
                  <p className="font-bold">{teniaPedido ? 'Pedido actualizado para producción' : 'Pedido de producción generado'}</p>
                  <p className="mt-1 text-sm">Este registro no confirma una entrega física a tiendas.</p>
                  <p className="mt-1">Pedido #{registro.pedidoProduccion.id}</p>
                  <ul className="mt-3 space-y-2" aria-label="Cantidades a producir">
                    {registro.pedidoProduccion.detalles.map((detalle) => (
                      <li key={`${detalle.saborId}:${detalle.presentacionId}`} className="flex flex-wrap justify-between gap-2">
                        <span>{detalle.sabor.nombre} · {detalle.presentacion.nombre}</span>
                        <strong>{detalle.cantidadSolicitada} envases</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : <div className="mt-4 font-bold">{teniaPedido && <p>El pedido anterior fue sustituido.</p>}<p>Este cliente no requiere producción.</p></div>}
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={onCambiarCliente} className="min-h-12 rounded-full border border-fuchsia-800 bg-white px-6 font-bold text-fuchsia-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Elegir otra tienda</button>
                <Link to="/" className="inline-flex min-h-12 items-center justify-center rounded-full bg-fuchsia-700 px-6 text-center font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Volver al inicio</Link>
                {registro.vigente !== false && <button type="button" onClick={() => { setCorrigiendoId(registro.id); corregir.reset(); void stock.refetch(); }}
                  className="min-h-12 rounded-full border border-fuchsia-800 bg-white px-6 font-bold text-fuchsia-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Corregir existencias</button>}
              </div>
            </div>
            {registro.vigente !== false && <EntregaForm key={`entrega-${registro.visitaClienteId}`} registro={registro}
              onGuardada={(entregaId) => actualizarVisitas((lista) => lista.map((item) => item.id === registro.visitaClienteId ? { ...item, entregaVigenteId: entregaId, estado: 'ENTREGADA' } : item))} />}
          </>
        ) : capturando ? (
          <>
            <button type="button" disabled={guardar.isPending} onClick={() => { setCaptura(null); guardar.reset(); }} className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4 disabled:opacity-50">← Volver al surtido</button>
            {stock.isError && <Notice message={`No se pudo comprobar el surtido actual: ${stock.error.message}`} onRetry={() => { void stock.refetch(); }} />}
            <ExistenciasForm initialStock={capturando.stock} currentStock={stock.data ?? capturando.stock}
              isSaving={guardar.isPending} isStockUnavailable={stock.isError || stock.isFetching}
              saveError={guardar.error?.message ?? null}
              saveOutcomeUncertain={resultadoIncierto(guardar.error)}
              requestId={guardar.error instanceof ApiError ? guardar.error.requestId : null}
              onSave={(items) => guardar.mutate({ visitaId: capturando.visitaId, items })}
              onReload={() => { setCaptura(null); guardar.reset(); void stock.refetch(); }} />
          </>
        ) : stock.isPending || stock.isFetching ? <p role="status">Cargando surtido…</p>
          : stock.isError ? <Notice message={`No se pudo cargar el surtido: ${stock.error.message}`} onRetry={() => { void stock.refetch(); }} />
          : (
            <>
              <SurtidoResumen stock={stock.data} />
              {/* El levantamiento falló y la visita ya no es de hoy: se explica por qué se pide otra llegada. */}
              {!visita && guardar.isError && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{resultadoIncierto(guardar.error) ? 'El servidor no confirmó el levantamiento' : 'No se guardó el levantamiento'}: {guardar.error.message}</p>}
              {!visita && (
                <button type="button" disabled={llegada.isPending || comprobandoLlegada} onClick={() => registrarLlegada(1)}
                  className="min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
                  {llegada.isPending ? 'Registrando llegada…' : comprobandoLlegada ? 'Comprobando tu llegada…' : 'Llegué a la tienda'}
                </button>
              )}
              {!visita && llegada.isError && !comprobandoLlegada && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{resultadoIncierto(llegada.error)
                ? `El servidor no confirmó tu llegada (${llegada.error.message}). Vuelve a tocar «Llegué a la tienda»: si ya se había guardado, se retoma y no se duplica.`
                : `No se pudo registrar la llegada: ${llegada.error.message}`}</p>}
              <button type="button" disabled={!visita || stock.data.length === 0} onClick={() => { if (visita) setCaptura({ visitaId: visita.id, stock: stock.data }); guardar.reset(); }}
                className="min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
                Continuar al levantamiento
              </button>
            </>
          )}
      </section>
    </>
  );
}
