import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Cliente } from '../../shared/api/clientes';
import { anotarDiagnostico, mensajeDeError, resultadoIncierto } from '../../shared/api/errores';
import { existenciasApi, type ExistenciaItem, type RegistroExistencias } from '../../shared/api/existencias';
import type { Repartidor } from '../../shared/api/repartidores';
import { consultarSolicitud } from '../../shared/api/solicitudes';
import { stockObjetivoApi, type StockObjetivo } from '../../shared/api/stock-objetivo';
import { visitasApi, type VisitaHoy, type VisitasHoy } from '../../shared/api/visitas';
import { useRecuperarFoco } from '../../shared/foco';
import { useCambiosSinGuardar } from '../../shared/useCambiosSinGuardar';
import { avanzar, entregaVigenteQuery } from './avance';
import { AvisoEnvio, botonAviso } from './AvisoEnvio';
import { AvisoConflicto, AvisoCorreccion } from './Comparacion';
import { ConfirmarDescarte } from './ConfirmarDescarte';
import { EntregaForm } from './EntregaForm';
import { ExistenciasForm } from './ExistenciasForm';
import { RegistroGuardado } from './RegistroGuardado';
import { FlowHeader, Notice } from './componentes';
import { diaYMes, fechaYHora, soloHora } from './fechas';
import { useEnvioVerificado } from './useEnvioVerificado';
import { useVisitasDeTienda } from './useVisitasDeTienda';
import { VisitasDeHoy } from './VisitasDeHoy';

function SurtidoResumen({ stock }: { stock: StockObjetivo[] }) {
  return (
    <>
      {stock.length === 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
          <h3 className="text-lg font-bold">Sin surtido operativo</h3>
          <p className="mt-2">Esta tienda no tiene combinaciones disponibles. No puede iniciarse el levantamiento.</p>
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
                <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Objetivo</p>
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
 * Captura abierta, con la visita y la versión que había al abrirla. No depende de lo que el servidor informe después: una
 * actualización, el cambio de día u otro equipo no la cierran ni la reemplazan.
 */
type Captura =
  | { tipo: 'levantamiento'; visita: VisitaHoy; stock: StockObjetivo[] }
  | { tipo: 'correccion'; visita: VisitaHoy; registro: RegistroExistencias; propuestas?: ExistenciaItem[] }
  | { tipo: 'entrega'; visita: VisitaHoy; registro: RegistroExistencias };
type CapturaExistencias = Exclude<Captura, { tipo: 'entrega' }>;

const baseDe = (captura: CapturaExistencias) => (captura.tipo === 'correccion' ? captura.registro.id : null);
const comparar = (registro: RegistroExistencias, escrito: Record<string, string>) => registro.detalles.map((d) => {
  const id = `${d.saborId}:${d.presentacionId}`;
  return { id, nombre: `${d.sabor.nombre} · ${d.presentacion.nombre}`, campos: [{ etiqueta: 'Había', mio: escrito[id] ?? '', sistema: d.cantidad }] };
});

/**
 * Una tienda y sus visitas. El avance (llegada, levantamiento, entrega) se lee siempre del servidor: recargar,
 * reconectar o volver a la tienda continúa en el paso pendiente. Aquí solo vive lo que aún no se guarda.
 */
export function VisitaTienda({ repartidor, cliente, onCambiarCliente, onCambiarRepartidor }: Props) {
  const queryClient = useQueryClient();
  const [visitaElegidaId, setVisitaElegidaId] = useState<number | null>(null);
  const [captura, setCaptura] = useState<Captura | null>(null);
  const [resultado, setResultado] = useState<{ registroId: number; tipo: Captura['tipo']; recuperado: boolean; corregidoDespues: boolean; teniaPedido: boolean } | null>(null);
  const surtidoHeading = useRef<HTMLHeadingElement>(null);
  const llegadaHeading = useRef<HTMLHeadingElement>(null);
  const correccionHeading = useRef<HTMLHeadingElement>(null);
  const botonLlegada = useRef<HTMLButtonElement>(null);
  const llegadaPendiente = useRef(false);

  const { queryKey: hoyKey, consulta: hoy, datos, enPlazo } = useVisitasDeTienda(cliente.id, repartidor.id);
  const deHoy = datos?.visitas ?? [];
  const deAyer = datos?.diaAnterior.visitas ?? [];
  const pendientesDeAyer = enPlazo ? deAyer.filter((item) => item.estado !== 'ENTREGADA') : [];
  const sinTerminar = datos && !enPlazo ? deAyer.filter((item) => item.estado !== 'ENTREGADA') : [];
  const elegida = [...deHoy, ...deAyer].find((item) => item.id === visitaElegidaId && (item.fecha === datos?.fecha || enPlazo || item.estado === 'ENTREGADA'));
  const consultada: VisitaHoy | null = captura
    ? [...deHoy, ...deAyer].find((item) => item.id === captura.visita.id) ?? captura.visita
    : elegida ?? deHoy.at(-1) ?? pendientesDeAyer.at(-1) ?? null;
  // Una entrega puede conocerse antes por su propia consulta (`EntregaForm`): el encabezado y la captura siempre dicen lo mismo.
  const entregaId = useQuery({ ...entregaVigenteQuery(cliente.id, consultada?.id ?? 0), enabled: false }).data?.entrega?.id ?? null;
  const visita = consultada && avanzar(consultada, { entregaVigenteId: entregaId });

  const registroId = visita?.registroVigenteId ?? null;
  const registroKey = (id: number | null) => ['registro-existencias', id];
  const consultaRegistro = useQuery({
    queryKey: registroKey(registroId), queryFn: () => existenciasApi.get(cliente.id, registroId ?? 0), enabled: registroId !== null,
  });
  const registro = registroId === null ? null : consultaRegistro.data ?? null;
  const stock = useQuery({
    queryKey: ['surtido-operativo', cliente.id], queryFn: () => stockObjetivoApi.getOperativo(cliente.id), refetchOnMount: 'always',
  });

  /** Anota lo que el servidor acaba de confirmar. Una respuesta anterior que llegue después no lo borra (`fusionarVisitas`). */
  function actualizarVisitas(cambio: (visitas: VisitaHoy[], fecha: string) => VisitaHoy[]) {
    queryClient.setQueryData<VisitasHoy>(hoyKey, (previo) => previo && {
      ...previo, visitas: cambio(previo.visitas, previo.fecha),
      diaAnterior: { ...previo.diaAnterior, visitas: cambio(previo.diaAnterior.visitas, previo.diaAnterior.fecha) },
    });
  }
  const anotarAvance = (id: number | null, sabido: Parameters<typeof avanzar>[1]) =>
    actualizarVisitas((lista) => lista.map((item) => (item.id === id ? avanzar(item, sabido) : item)));
  // Queda anotada en las visitas del día, también para cuando se abra otra.
  const anotarEntrega = useEffectEvent(() => { if (visita && consultada?.entregaVigenteId !== visita.entregaVigenteId) anotarAvance(visita.id, { entregaVigenteId: entregaId }); });
  useEffect(() => { if (entregaId !== null) anotarEntrega(); }, [entregaId]);

  const llegada = useMutation({
    // Sin señal falla de inmediato en lugar de quedar en espera: repetirla no duplica la visita.
    networkMode: 'always',
    mutationFn: ({ fecha, numero }: { fecha: string; numero: number }) => visitasApi.registrarLlegada(cliente.id, repartidor.id, fecha, numero),
    onSuccess: (nueva) => {
      actualizarVisitas((lista, fecha) => (fecha !== nueva.fecha ? lista
        : [...lista.filter((item) => item.id !== nueva.id), nueva].sort((a, b) => a.numeroDelDia - b.numeroDelDia)));
      setVisitaElegidaId(nueva.id);
    },
    // La llegada pudo guardarse aunque la respuesta se perdiera: el servidor dice cuáles visitas hay.
    onError: (error) => { anotarDiagnostico('llegada', error); void hoy.refetch(); },
    onSettled: () => { llegadaPendiente.current = false; },
  });

  /** El conteo que el servidor acaba de informar como vigente. */
  function mostrarVigente(nuevo: RegistroExistencias) {
    queryClient.setQueryData(registroKey(nuevo.id), nuevo);
    anotarAvance(nuevo.visitaClienteId, { registroVigenteId: nuevo.id });
  }

  const envio = useEnvioVerificado<{ captura: CapturaExistencias; items: ExistenciaItem[] }, RegistroExistencias>({
    operacion: 'levantamiento',
    identidad: ({ captura: c, items }) => [c.visita.id, baseDe(c), items],
    enviar: ({ captura: c, items }, clave) => (c.tipo === 'correccion' ? existenciasApi.correct(cliente.id, c.registro.id, items, clave)
      : existenciasApi.create(cliente.id, repartidor.id, c.visita.id, items, clave)),
    consultar: async ({ captura: c }, clave) => {
      const solicitud = await consultarSolicitud(cliente.id, c.visita.id, clave);
      return solicitud.estado === 'GUARDADA' ? solicitud.existencias : null;
    },
    alConfirmar: async (nuevo, recuperado) => {
      const teniaPedido = captura?.tipo === 'correccion' && Boolean(captura.registro.pedidoProduccion);
      // Se guardó, pero después alguien lo corrigió: el que vale lo dice el servidor.
      const sustituido = nuevo.vigente === false && (await hoy.refetch()).isSuccess;
      if (!sustituido) mostrarVigente(nuevo);
      setResultado({ registroId: nuevo.id, tipo: captura?.tipo ?? 'levantamiento', recuperado, corregidoDespues: nuevo.vigente === false, teniaPedido });
      setCaptura(null);
      if (captura?.tipo === 'correccion') void stock.refetch();
    },
    // El otro equipo pudo registrar también la entrega: se consulta una vez cómo va la visita.
    alConflicto: (vigente) => { mostrarVigente(vigente); void hoy.refetch(); },
    alRechazar: () => { void hoy.refetch(); },
  });

  const cambios = useCambiosSinGuardar(envio.pendiente);
  const fueraDePlazo = visita !== null && datos !== undefined && visita.fecha !== datos.fecha && !(visita.fecha === datos.diaAnterior.fecha && enPlazo);
  const vencida = captura !== null && fueraDePlazo;
  // Otro equipo guardó una versión distinta de la que había al abrir. Si aquí no se escribió nada, se muestra la del servidor.
  const conflicto = captura !== null && captura.tipo !== 'entrega' && !envio.pendiente && registroId !== baseDe(captura);
  const intacta = !cambios.sucio && envio.estado.fase === 'listo';
  const abierta = captura !== null && !((conflicto || vencida) && intacta) ? captura : null;
  const existencias = abierta && abierta.tipo !== 'entrega' ? abierta : null;
  // Con la entrega abierta, el conteo solo cambia por otro ya cargado y vigente: la captura nunca se queda sin él.
  const registroVisible = abierta?.tipo === 'entrega' && (!registro || registro.vigente === false) ? abierta.registro : registro;
  const enCurso = llegada.isPending || envio.enCurso;

  const pedida = llegada.variables;
  const llegadaConfirmada = llegada.isError && pedida !== undefined && [...deHoy, ...deAyer].some((item) => item.fecha === pedida.fecha && item.numeroDelDia === pedida.numero);
  const comprobandoLlegada = llegada.isError && !llegadaConfirmada && hoy.isFetching;
  const paso = existencias || registroVisible || registroId !== null ? 5 : visita ? 4 : 3;
  const nota = resultado && registro && resultado.registroId === registro.id ? resultado : null;

  useEffect(() => {
    if (paso === 4) llegadaHeading.current?.focus();
    else surtidoHeading.current?.focus();
  }, [paso]);
  // Si el control que se usó ya no está, el foco sigue en lo que apareció en su lugar y no al inicio de la página.
  useRecuperarFoco(() => llegadaHeading.current, String(visita?.id));
  useRecuperarFoco(() => correccionHeading.current ?? surtidoHeading.current, existencias ? `${existencias.tipo}-${baseDe(existencias)}` : String(abierta !== null));
  useRecuperarFoco(() => botonLlegada.current, String(llegada.isPending || comprobandoLlegada));

  const { proteger, marcar } = cambios;
  const cerrarCaptura = () => { setCaptura(null); envio.limpiar(); };
  function abrirCaptura(nueva: Captura) {
    // La visita queda elegida: al terminarla de madrugada la pantalla no salta a otra.
    setVisitaElegidaId(nueva.visita.id); setResultado(null); envio.limpiar(); setCaptura(nueva);
  }
  function registrarLlegada(numero: number) {
    if (llegadaPendiente.current || !datos) return;
    llegadaPendiente.current = true;
    setVisitaElegidaId(null); setCaptura(null); setResultado(null); envio.limpiar();
    llegada.mutate({ fecha: datos.fecha, numero });
  }
  function retomar(visitaId: number) {
    setVisitaElegidaId(visitaId); setCaptura(null); setResultado(null); llegada.reset(); envio.limpiar();
  }
  const limite = datos ? soloHora(datos.diaAnterior.limite, datos.timezone) : '';
  const textoVencida = (falta: string) => visita && `El plazo para terminar la visita del ${diaYMes(visita.fecha)} venció a las ${limite} y ya no se puede registrar ${falta}. Lo que ya estaba guardado se conserva. ${captura ? 'Anota las cantidades que ves aquí y avisa' : 'Avisa'} a un administrador. Para trabajar hoy en la tienda, registra una llegada nueva.`;
  const titulo = existencias?.tipo === 'levantamiento' ? `Levantamiento de ${cliente.nombre}` : registroVisible || registroId !== null ? 'Existencias guardadas' : `Surtido de ${cliente.nombre}`;
  async function entregaGuardada(visitaId: number, entregaId: number, conteoId: number | null) {
    // Si el conteo cambió mientras se capturaba, se carga antes de mostrarlo para no perder el aviso. Sin señal se verá después.
    const conteo = conteoId !== null && conteoId !== registroId
      ? await queryClient.fetchQuery({ queryKey: registroKey(conteoId), queryFn: () => existenciasApi.get(cliente.id, conteoId) }).catch(() => null) : null;
    anotarAvance(visitaId, { entregaVigenteId: entregaId, registroVigenteId: conteo?.id });
  }
  const enlace = 'min-h-11 underline underline-offset-4 disabled:opacity-50';

  return (
    <>
      <FlowHeader step={paso} />
      {cambios.confirmando && <ConfirmarDescarte onSeguir={cambios.seguir} onDescartar={cambios.descartar} tocado={cambios.tocado} respaldo={surtidoHeading}
        titulo={cambios.porVerificar ? '¿Salir sin saber si se guardó?' : '¿Salir sin guardar?'}
        detalle={cambios.porVerificar ? `Todavía no confirmamos si lo que enviaste de ${cliente.nombre} se guardó. Si sales, dejarás de ver tus cantidades; lo que ya se haya guardado no se cancela.`
          : `Las cantidades que escribiste en ${cliente.nombre} todavía no se confirman en el sistema. Si sales, se pierden de esta pantalla.`} />}
      <section aria-labelledby="resumen-surtido" className="mx-auto w-full max-w-3xl space-y-4">
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm font-semibold text-fuchsia-800">
          {onCambiarRepartidor && <button type="button" disabled={enCurso} onClick={onCambiarRepartidor} className={enlace}>← Cambiar repartidor</button>}
          <button type="button" disabled={enCurso} onClick={onCambiarCliente} className={enlace}>← Cambiar tienda</button>
        </div>
        <p className="text-sm text-slate-600">Repartidor: <strong>{repartidor.nombre}</strong></p>
        <h2 id="resumen-surtido" ref={surtidoHeading} tabIndex={-1} className="text-2xl font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">{titulo}</h2>
        <div className="rounded-2xl bg-white p-5 text-sm shadow-sm">
          {cliente.celular && <p><strong>Celular:</strong> {cliente.celular}</p>}
          <p className="mt-1"><strong>Dirección:</strong> {cliente.direccion}</p>
        </div>

        {visita && datos && (
          <VisitasDeHoy tienda={cliente.nombre} timezone={datos.timezone} hoy={datos.fecha} limite={datos.diaAnterior.limite} visitas={deHoy} deAyer={pendientesDeAyer} actual={visita}
            recienRegistrada={llegada.data?.id === visita.id && !llegada.data.retomada} guardando={enCurso} capturando={abierta !== null}
            headingRef={llegadaHeading} onRetomar={(id) => proteger(() => retomar(id))} onRegistrarOtra={registrarLlegada} />
        )}
        {visita && datos && (hoy.isError || hoy.fetchStatus === 'paused') && (
          <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p>No pudimos comprobar si esta visita cambió. Lo que ves es lo último que confirmó el sistema{abierta && '; tus cantidades siguen aquí'}.</p>
            {hoy.fetchStatus !== 'paused' && <button type="button" disabled={hoy.isFetching} className="mt-1 min-h-11 font-semibold underline underline-offset-4 disabled:opacity-50"
              onClick={() => { void hoy.refetch().then(({ isSuccess }) => { if (isSuccess) llegadaHeading.current?.focus(); }); }}>Comprobar ahora</button>}
          </div>
        )}
        {!visita && sinTerminar.length > 0 && <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          Tu visita del {diaYMes(sinTerminar[0].fecha)} a esta tienda quedó sin {sinTerminar.some((item) => item.estado === 'LLEGADA') ? 'levantamiento' : 'entrega registrada'}. El plazo para terminarla venció a las {limite} y ya no se puede completar. Lo guardado se conserva; si dejaste producto y no lo registraste, avisa a un administrador.</p>}
        {llegadaConfirmada && visita?.estado === 'LLEGADA' && !abierta && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-950">Confirmado: tu llegada sí quedó registrada. Continúa con la visita.</p>}
        {visita && llegada.isError && !llegadaConfirmada && !comprobandoLlegada && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{resultadoIncierto(llegada.error)
          ? 'Por verificar: se cortó la conexión y no sabemos si la otra visita quedó registrada. Cuando tengas señal, pídela de nuevo: si ya se había guardado, se retoma y no se duplica.'
          : `No se registró otra visita. ${mensajeDeError(llegada.error)}`}</p>}

        {!datos ? (
          hoy.isError ? <Notice message={`No pudimos consultar tus visitas a esta tienda, así que todavía no puedes registrar tu llegada. ${mensajeDeError(hoy.error)}`} onRetry={() => { void hoy.refetch(); }} />
            : <p role="status">{hoy.fetchStatus === 'paused' ? 'Sin conexión. Consultaremos tus visitas en cuanto vuelva la señal.' : 'Consultando tus visitas…'}</p>
        ) : existencias ? (
          <>
            <button type="button" disabled={envio.enCurso} onClick={() => proteger(cerrarCaptura)} className="min-h-11 font-semibold text-fuchsia-800 underline underline-offset-4 disabled:opacity-50">{existencias.tipo === 'correccion' ? '← Volver al registro' : '← Volver al surtido'}</button>
            {existencias.tipo === 'correccion' && <>
              <h3 ref={correccionHeading} tabIndex={-1} className="text-lg font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">Corregir existencias del registro #{existencias.registro.id}</h3>
              <p className="text-sm text-slate-600">Se conservará el registro original y se recalculará el pedido con las cantidades corregidas.</p>
              {!existencias.propuestas && <p className="text-sm text-slate-600">Conteo que vas a corregir: guardado el {fechaYHora(existencias.registro.createdAt, datos.timezone)}</p>}
            </>}
            {stock.isError && <Notice message={`No pudimos comprobar el surtido actual. ${mensajeDeError(stock.error)} Tus cantidades siguen aquí.`} onRetry={() => { void stock.refetch(); }} />}
            <ExistenciasForm key={`${existencias.tipo}-${existencias.visita.id}-${baseDe(existencias) ?? 'nuevo'}`}
              {...(existencias.tipo === 'correccion'
                ? { initialStock: [], currentStock: stock.data ?? [], correctionDetails: existencias.registro.detalles, initialValues: existencias.propuestas ?? existencias.registro.detalles, submitLabel: 'Guardar corrección' }
                : { initialStock: existencias.stock, currentStock: stock.data ?? existencias.stock })}
              isSaving={envio.enCurso} isStockUnavailable={stock.isPending || stock.isFetching || stock.isError}
              isBlocked={conflicto || envio.pendiente || (vencida && existencias.tipo === 'levantamiento')}
              saveError={envio.estado.fase === 'rechazado' ? envio.estado.mensaje : null}
              aviso={(cantidades, escrito) => (conflicto ? (registro ? (
                <AvisoConflicto titulo={existencias.tipo === 'levantamiento' ? 'Esta visita ya tiene un conteo guardado' : 'El conteo cambió mientras lo corregías'} que="el conteo"
                  fecha={fechaYHora(registro.createdAt, datos.timezone)} renglones={comparar(registro, escrito)} enfocar={envio.estado.fase === 'conflicto'}
                  onConservar={() => proteger(cerrarCaptura)} onContinuar={cerrarCaptura}
                  onCorregir={cantidades ? () => { envio.limpiar(); setCaptura({ tipo: 'correccion', visita: existencias.visita, registro, propuestas: cantidades }); } : undefined}
                  sinCorregir="Para corregirlo con tus cantidades, primero completa las que faltan." />
              ) : consultaRegistro.isError ? <Notice message={`Esta visita ya tiene otro conteo guardado y no pudimos cargarlo. ${mensajeDeError(consultaRegistro.error)} Tus cantidades siguen aquí.`} onRetry={() => { void consultaRegistro.refetch(); }} />
                : <p role="status">Esta visita ya tiene otro conteo guardado. Cargándolo…</p>
              ) : existencias.tipo === 'correccion' && existencias.propuestas && envio.estado.fase === 'listo' ? <AvisoCorreccion titulo={`Vas a corregir el conteo guardado el ${fechaYHora(existencias.registro.createdAt, datos.timezone)}`}
                  consecuencias="Al guardar, valdrán estas cantidades y se recalculará el pedido. El conteo anterior se conserva en el historial." renglones={comparar(existencias.registro, escrito)} />
                : vencida && existencias.tipo === 'levantamiento' && !envio.pendiente ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">{textoVencida('el levantamiento')}</p>
                : <AvisoEnvio estado={envio.estado} que={existencias.tipo === 'correccion' ? 'tu corrección' : 'tu levantamiento'} guardado={existencias.tipo === 'correccion' ? 'guardada' : 'guardado'}
                    onRevisar={() => { void envio.revisar(); }} onRepetir={() => { void envio.repetir(); }} />)}
              onDirtyChange={marcar}
              onSave={(items) => { void envio.guardar({ captura: existencias, items }); }}
              onReload={() => proteger(() => { cerrarCaptura(); void stock.refetch(); })} />
          </>
        ) : registroVisible ? (
          <>
            {resultado?.corregidoDespues && <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
              <p>Tu conteo sí se guardó, pero después se corrigió. {registroVisible.vigente === false ? 'Abajo ves el tuyo: no pudimos consultar el que vale ahora.' : 'Abajo está el que vale ahora.'}</p>
              {registroVisible.vigente === false && <button type="button" disabled={hoy.isFetching} onClick={() => { void hoy.refetch(); }} className={`${botonAviso} mt-3 border border-amber-900 bg-white disabled:opacity-50`}>Consultar el que vale ahora</button>}
            </div>}
            {nota?.recuperado && !nota.corregidoDespues && <p role="status" className="rounded-xl border border-green-300 bg-green-50 p-4 text-green-950">Confirmado: el sistema tiene guardadas exactamente las cantidades que capturaste.</p>}
            <RegistroGuardado registro={registroVisible} timezone={datos.timezone} fechaVisita={visita?.fecha ?? datos.fecha} teniaPedido={nota?.teniaPedido ?? false}
              titulo={nota?.tipo === 'correccion' ? 'Corrección guardada correctamente' : nota ? 'Registro de existencias guardado correctamente' : 'Levantamiento guardado'}
              corregible={registroVisible.vigente !== false && !abierta} onElegirOtra={onCambiarCliente}
              onCorregir={() => { if (visita) abrirCaptura({ tipo: 'correccion', visita, registro: registroVisible }); void stock.refetch(); }} />
            {(registroVisible.vigente !== false || abierta?.tipo === 'entrega') && visita && <EntregaForm key={`entrega-${visita.id}`} registro={registroVisible} timezone={datos.timezone} puedeCorregir={visita.fecha === datos.fecha} vigenteId={visita.entregaVigenteId}
              vencida={fueraDePlazo ? textoVencida('la entrega') : null} proteger={proteger} onDirtyChange={marcar}
              onAbierta={(si) => { if (si) abrirCaptura({ tipo: 'entrega', visita, registro: registroVisible }); else setCaptura(null); }}
              onRechazada={() => { void hoy.refetch(); }}
              onGuardada={(entregaId, registroVigenteId) => entregaGuardada(visita.id, entregaId, registroVigenteId)} />}
          </>
        ) : registroId !== null ? (
          consultaRegistro.isError ? <Notice message={`No pudimos cargar el levantamiento guardado. ${mensajeDeError(consultaRegistro.error)}`} onRetry={() => { void consultaRegistro.refetch(); }} />
            : <p role="status">Cargando el levantamiento guardado…</p>
        ) : stock.isPending ? <p role="status">Cargando surtido…</p>
          : !stock.data ? <Notice message={`No pudimos cargar el surtido. ${mensajeDeError(stock.error)}`} onRetry={() => { void stock.refetch(); }} />
          : (
            <>
              <SurtidoResumen stock={stock.data} />
              {!visita && (
                <button ref={botonLlegada} type="button" disabled={llegada.isPending || comprobandoLlegada} onClick={() => registrarLlegada(1)}
                  className="min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
                  {llegada.isPending ? 'Registrando llegada…' : comprobandoLlegada ? 'Comprobando tu llegada…' : 'Llegué a la tienda'}
                </button>
              )}
              {!visita && llegada.isError && !comprobandoLlegada && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{resultadoIncierto(llegada.error)
                ? 'Por verificar: se cortó la conexión y no sabemos si tu llegada quedó registrada. Vuelve a tocar «Llegué a la tienda»: si ya se había guardado, se retoma y no se duplica.'
                : `No se registró tu llegada. ${mensajeDeError(llegada.error)}`}</p>}
              <button type="button" disabled={!visita || stock.data.length === 0 || stock.isFetching} onClick={() => { if (visita) abrirCaptura({ tipo: 'levantamiento', visita, stock: stock.data }); }}
                className="min-h-12 w-full rounded-full bg-fuchsia-700 px-6 font-bold text-white disabled:opacity-50">
                Continuar al levantamiento
              </button>
            </>
          )}
      </section>
    </>
  );
}
