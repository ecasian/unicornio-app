// @vitest-environment happy-dom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '../../app/router';
import { withCsrfMock } from '../../test-utils';

const ZONA = 'America/Mexico_City';
const HORA = 3_600_000;
const sabor = { id: 7, nombre: 'Fresa', activo: true };
const presentacion = { id: 1, nombre: '1 litro', litrosEquivalentes: 1 };

/** Servidor simulado con las reglas de la API y su propio reloj, que avanza aunque el del dispositivo esté mal. */
type Detalle = { saborId: number; presentacionId: number; entregado: number; merma: number };
type Registro = { id: number; cantidad: number; corrige: number | null; at: number; clave?: string };
type Entrega = { id: number; corrigeEntregaId: number | null; at: number; detalles: Detalle[]; clave?: string };
type Visita = { id: number; clienteId: number; llegada: number; registros: Registro[]; entregas: Entrega[] };
let tiendas: Record<string, unknown>[];
let visitas: Visita[];
let ids: number;
let inicio: { servidor: number; real: number };
let perderRespuesta: RegExp | null; // se guarda, pero la respuesta no llega
let perderPeticion: RegExp | null; // nunca llega al servidor
let repiteNavegador: RegExp | null; // el navegador reenvía solo tras perder la conexión y entrega la segunda respuesta
let sinRed: boolean;
let fallarHoy: boolean;
let envios: { ruta: string; cuerpo: Record<string, unknown> }[];

const relojReal = Date.now;
const ahora = () => inicio.servidor + performance.now() - inicio.real;
const ponerHora = (local: string) => { inicio = { servidor: Date.parse(`${local}-06:00`), real: performance.now() }; };
const dia = (ms: number) => new Date(ms - 6 * HORA).toISOString().slice(0, 10);
const medianoche = (fecha: string) => Date.parse(`${fecha}T00:00:00.000-06:00`);
const iso = (ms: number) => new Date(ms).toISOString();

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const del = (clienteId: number, fecha: string) => visitas.filter((v) => v.clienteId === clienteId && dia(v.llegada) === fecha);
const vista = (v: Visita) => ({
  id: v.id, clienteId: v.clienteId, repartidorId: 1, llegadaAt: iso(v.llegada), fecha: dia(v.llegada),
  numeroDelDia: del(v.clienteId, dia(v.llegada)).indexOf(v) + 1,
  estado: v.entregas.length ? 'ENTREGADA' : v.registros.length ? 'LEVANTADA' : 'LLEGADA',
  registroVigenteId: v.registros.at(-1)?.id ?? null, entregaVigenteId: v.entregas.at(-1)?.id ?? null,
});
const vistaRegistro = (v: Visita, r: Registro) => ({
  id: r.id, clienteId: v.clienteId, repartidorId: 1, visitaClienteId: v.id, corrigeRegistroExistenciasId: r.corrige, vigente: v.registros.at(-1) === r,
  createdAt: iso(r.at), cliente: { id: v.clienteId, nombre: tiendas.find((t) => t.id === v.clienteId)?.nombre ?? '' }, repartidor: { id: 1, nombre: 'Jonathan' },
  detalles: [{ registroExistenciasId: r.id, saborId: 7, presentacionId: 1, cantidad: r.cantidad, sabor, presentacion }],
  requiereProduccion: true, pedidoProduccion: { id: 500 + r.id, detalles: [{ saborId: 7, presentacionId: 1, cantidadSolicitada: 10 - r.cantidad, sabor, presentacion }] },
});
const vistaEntrega = (v: Visita, e = v.entregas.at(-1)) => (e ? { id: e.id, corrigeEntregaId: e.corrigeEntregaId, visitaClienteId: v.id, createdAt: iso(e.at), vigente: v.entregas.at(-1) === e, descuentaProduccion: true,
  detalles: e.detalles.map((d) => ({ ...d, sabor: 'Fresa', presentacion: '1 litro' })) } : null);
/** HOY, CONTINUIDAD (de ayer, antes de las 06:00) o VENCIDA. */
function plazo(v: Visita) {
  const hoy = dia(ahora());
  if (dia(v.llegada) === hoy) return 'HOY';
  return dia(v.llegada) === dia(medianoche(hoy) - 1) && ahora() < medianoche(hoy) + 6 * HORA ? 'CONTINUIDAD' : 'VENCIDA';
}
const nuevaVisita = (clienteId: number, llegada = ahora()) => { const v: Visita = { id: ++ids, clienteId, llegada, registros: [], entregas: [] }; visitas.push(v); return v; };
const nuevoRegistro = (v: Visita, cantidad: number, clave?: string) => { const r: Registro = { id: ++ids, cantidad, corrige: v.registros.at(-1)?.id ?? null, at: ahora(), clave }; v.registros.push(r); return r; };
const nuevaEntrega = (v: Visita, entregado: number, merma = 0, clave?: string) => { const e: Entrega = { id: ++ids, corrigeEntregaId: v.entregas.at(-1)?.id ?? null, at: ahora(), detalles: [{ saborId: 7, presentacionId: 1, entregado, merma }], clave }; v.entregas.push(e); return e; };
const conflicto = (codigo: string, vigente: unknown, correccionPermitida = true) => json({ statusCode: 409, codigo, message: 'La versión guardada es otra.', vigente, correccionPermitida }, 409);
/** Como la API: la misma clave con lo mismo devuelve lo guardado; con otra cosa se rechaza. */
function repetida(clave: unknown, corrige: number | null, cantidades: number[]): Response | null {
  for (const v of visitas) {
    const r = v.registros.find((x) => x.clave === clave); const e = v.entregas.find((x) => x.clave === clave);
    if (!r && !e) continue;
    const guardado = r ? [r.corrige, r.cantidad] : [e!.corrigeEntregaId, e!.detalles[0]!.entregado, e!.detalles[0]!.merma];
    if (JSON.stringify(guardado) !== JSON.stringify([corrige, ...cantidades])) return json({ codigo: 'CLAVE_EN_USO', message: 'Este envío no coincide con el que ya se había recibido.' }, 409);
    return json({ ...(r ? vistaRegistro(v, r) : vistaEntrega(v, e)), repetida: true });
  }
  return null;
}

function responder(ruta: string, metodo: string, cuerpo: Record<string, unknown>): Response {
  if (ruta.endsWith('/repartidores?activo=true')) return json([{ id: 1, nombre: 'Jonathan', activo: true, createdAt: '', updatedAt: '' }]);
  if (ruta.endsWith('/clientes?activo=true')) return json(tiendas);
  const clienteId = Number(/\/clientes\/(\d+)/.exec(ruta)?.[1]);
  if (ruta.endsWith('/surtido-operativo')) return json([{ clienteId, saborId: 7, presentacionId: 1, cantidad: 10, sabor, presentacion }]);
  const hoy = dia(ahora()); const ayer = dia(medianoche(hoy) - 1);
  if (ruta.includes('/visitas/hoy')) {
    if (fallarHoy) return json({ statusCode: 503, message: 'Service Unavailable' }, 503);
    return json({ fecha: hoy, timezone: ZONA, ahora: iso(ahora()), terminaAt: iso(medianoche(hoy) + 24 * HORA), visitas: del(clienteId, hoy).map(vista),
      diaAnterior: { fecha: ayer, limite: iso(medianoche(hoy) + 6 * HORA), visitas: del(clienteId, ayer).map(vista) } });
  }
  if (ruta.endsWith('/visitas') && metodo === 'POST') {
    const previas = del(clienteId, String(cuerpo.fecha));
    const existente = previas[Number(cuerpo.numeroDelDia) - 1];
    if (existente && plazo(existente) !== 'VENCIDA') return json({ ...vista(existente), retomada: true });
    if (cuerpo.fecha !== hoy) return json({ message: 'Empezó otro día. Vuelve a cargar la tienda: ahí verás lo que quedó registrado y podrás registrar tu llegada de hoy.' }, 409);
    return json({ ...vista(nuevaVisita(clienteId)), retomada: false }, 201);
  }
  const deSolicitud = /\/visitas\/(\d+)\/solicitudes\/([0-9a-f-]{36})$/.exec(ruta);
  if (deSolicitud) {
    const v = visitas.find((x) => x.id === Number(deSolicitud[1]))!;
    const r = v.registros.find((x) => x.clave === deSolicitud[2]); const e = v.entregas.find((x) => x.clave === deSolicitud[2]);
    return json(r || e ? { estado: 'GUARDADA', operacion: 'X', existencias: r ? vistaRegistro(v, r) : null, entrega: e ? vistaEntrega(v, e) : null } : { estado: 'SIN_CONFIRMAR' });
  }
  const cantidad = (cuerpo.existencias as { cantidad: number }[] | undefined)?.[0]?.cantidad ?? 0;
  const claveSolicitud = String(cuerpo.claveSolicitud);
  if (metodo === 'POST') expect(claveSolicitud, 'Toda captura lleva su clave').toMatch(/^[0-9a-f-]{36}$/);
  const deRegistro = /\/registros-existencias\/(\d+)(\/correcciones)?$/.exec(ruta);
  if (deRegistro) {
    const v = visitas.find((x) => x.registros.some((r) => r.id === Number(deRegistro[1])));
    const r = v?.registros.find((x) => x.id === Number(deRegistro[1]));
    if (!v || !r) return json({ message: 'No encontrado' }, 404);
    if (!deRegistro[2]) return json(vistaRegistro(v, r));
    const previa = repetida(claveSolicitud, r.id, [cantidad]);
    if (previa) return previa;
    if (v.registros.at(-1) !== r) return conflicto('VERSION_ANTERIOR', vistaRegistro(v, v.registros.at(-1)!));
    return json({ ...vistaRegistro(v, nuevoRegistro(v, cantidad, claveSolicitud)), repetida: false }, 201);
  }
  if (ruta.endsWith('/registros-existencias') && metodo === 'POST') {
    const v = visitas.find((x) => x.id === cuerpo.visitaClienteId)!;
    const previa = repetida(claveSolicitud, null, [cantidad]);
    if (previa) return previa;
    if (v.registros.length) return conflicto('YA_REGISTRADA', vistaRegistro(v, v.registros.at(-1)!));
    if (plazo(v) === 'VENCIDA') return json({ message: 'Ya no se puede registrar el levantamiento: el plazo para terminar una visita del día anterior venció a las 6:00 a. m.' }, 409);
    return json({ ...vistaRegistro(v, nuevoRegistro(v, cantidad, claveSolicitud)), repetida: false }, 201);
  }
  const deEntrega = /\/visitas\/(\d+)\/entrega(?:\/(\d+)\/correcciones)?$/.exec(ruta);
  if (deEntrega) {
    const v = visitas.find((x) => x.id === Number(deEntrega[1]))!;
    if (metodo === 'GET') return json({ entrega: vistaEntrega(v) });
    const { entregado, merma } = (cuerpo.detalles as Detalle[])[0]!;
    const esperada = deEntrega[2] ? Number(deEntrega[2]) : null;
    const previa = repetida(claveSolicitud, esperada, [entregado, merma]);
    if (previa) return previa;
    const vigente = v.entregas.at(-1);
    if ((vigente?.id ?? null) !== esperada) return conflicto(esperada === null ? 'YA_REGISTRADA' : 'VERSION_ANTERIOR', vistaEntrega(v), plazo(v) === 'HOY');
    if (plazo(v) === 'VENCIDA' || (plazo(v) === 'CONTINUIDAD' && vigente)) return json({ codigo: 'PLAZO_VENCIDO', message: 'Ya no se puede registrar la entrega.' }, 409);
    return json({ ...vistaEntrega(v, nuevaEntrega(v, entregado, merma, claveSolicitud)), repetida: false, registroVigenteId: v.registros.at(-1)?.id }, 201);
  }
  return json({ message: `Cannot ${metodo} ${ruta}` }, 404);
}

let container: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;
const ubicacion = () => router.state.location.pathname + router.state.location.search;
const texto = () => container.textContent ?? '';
const TECNICO = /failed to fetch|network ?error|internal server|service unavailable|typeerror|\bHTTP\b|\b50\d\b|cannot (get|post)|\b4[0-2]\d\b|[a-z]_[a-z]|[0-9a-f]{8}-[0-9a-f]{4}|claveSolicitud|undefined|null\b|NaN/i;
/** Deja asentar la pantalla. En ningún momento, en ninguna prueba, debe verse un mensaje técnico. */
const flush = async () => {
  for (let i = 0; i < 8; i++) { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); expect(texto()).not.toMatch(TECNICO); }
};
const esperar = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
const botones = () => [...container.querySelectorAll('button')];
const nombreDe = (b: Element) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '';
const buscar = (nombre: string) => botones().find((b) => nombreDe(b).startsWith(nombre));
async function tocar(nombre: string) {
  const b = buscar(nombre);
  if (!b || b.disabled) throw new Error(`No se puede tocar «${nombre}». Hay: ${botones().map((x) => nombreDe(x) + (x.disabled ? ' (inactivo)' : '')).join(' | ')}`);
  await act(async () => { b.click(); });
  await flush();
}
const campo = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`);
async function escribir(id: string, valor: string) {
  const input = campo(id);
  if (!input) throw new Error(`No está el campo ${id}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, valor);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function abrir(ruta: string) {
  root = createRoot(container);
  router = createMemoryRouter([{ path: '*', element: <AppRouter /> }], { initialEntries: [ruta] });
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>);
  });
  await flush();
}
/** Recargar: se pierde toda la memoria de la página y solo queda su dirección. */
async function recargar() {
  await act(async () => { root.unmount(); });
  await abrir(ubicacion());
}
/** Volver a la aplicación (desbloquear el celular, cambiar de pestaña): las consultas se actualizan solas. */
const volverALaPantalla = async () => { await act(async () => { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); }); await flush(); };
const recuperarSenal = async () => { sinRed = false; await act(async () => { window.dispatchEvent(new Event('online')); }); await flush(); };
const irA = (nombre: string) => tocar(`Seleccionar tienda ${nombre}`);
const enviosA = (final: string) => envios.filter((e) => e.ruta.endsWith(final));
const llegadas = () => enviosA('/visitas');
async function levantar(cantidad: string) {
  await tocar('Continuar al levantamiento');
  await escribir('existencia-7-1', cantidad);
  await tocar('Revisar registro');
  await tocar('Confirmar y guardar registro');
}
async function capturarEntrega(cantidad: string) {
  await tocar(buscar('Corregir entrega') ? 'Corregir entrega' : 'Registrar entrega y merma');
  await escribir('entrega-7-1-entregado', cantidad);
}
const guardarEntrega = () => tocar(buscar('Guardar corrección') ? 'Guardar corrección' : 'Guardar entrega');
const entregar = async (cantidad: string) => { await capturarEntrega(cantidad); await guardarEntrega(); };
const dialogo = () => container.querySelector('dialog[open]');
/** Renglones de la comparación: dato, lo escrito y lo guardado. */
const comparado = () => [...container.querySelectorAll('table tbody tr')].filter((f) => f.children.length === 3)
  .map((f) => [...f.children].map((c) => [...c.childNodes].map((n) => n.textContent?.trim()).join(' ')).join(' | '));
const alerta = () => [...container.querySelectorAll('[role="alert"]')].map((n) => n.textContent).join(' ');

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  tiendas = [{ id: 3, nombre: 'Punto Fresco' }, { id: 4, nombre: 'Punto Sur' }]
    .map((t) => ({ ...t, celular: null, direccion: 'Calle 1', manejaMedioLitro: false, activo: true, createdAt: '', updatedAt: '' }));
  visitas = []; ids = 10; perderRespuesta = null; perderPeticion = null; repiteNavegador = null; sinRed = false; fallarHoy = false; envios = [];
  ponerHora('2026-12-24T10:15:00');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  localStorage.clear(); sessionStorage.clear();
  const servidor = withCsrfMock(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const ruta = String(entrada);
    const metodo = init?.method ?? 'GET';
    const cuerpo = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (metodo !== 'GET') envios.push({ ruta, cuerpo });
    if (metodo !== 'GET' && perderPeticion?.test(ruta)) { perderPeticion = null; throw new TypeError('Failed to fetch'); }
    if (metodo !== 'GET' && repiteNavegador?.test(ruta)) { repiteNavegador = null; responder(ruta, metodo, cuerpo); }
    const respuesta = responder(ruta, metodo, cuerpo);
    if (metodo !== 'GET' && perderRespuesta?.test(ruta)) { perderRespuesta = null; throw new TypeError('Failed to fetch'); }
    return respuesta;
  }, { id: 7, username: 'jonathan', nombre: 'Jonathan', repartidorId: 1, roles: ['REPARTIDOR'], permissions: ['auth:session', 'reparto:operate'] });
  vi.stubGlobal('fetch', async (entrada: RequestInfo | URL, init?: RequestInit) => { if (sinRed) throw new TypeError('Failed to fetch'); return servidor(entrada, init); });
  container = document.createElement('div'); document.body.append(container);
  await abrir('/repartidor');
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe('visita recuperable del repartidor', () => {
  it('recargar después de la llegada conserva la visita y sigue en el levantamiento', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    await recargar();
    expect(ubicacion()).toContain('tienda=3');
    expect(texto()).toContain('Falta el levantamiento');
    expect(buscar('Llegué a la tienda')).toBeUndefined();
    await levantar('2');
    expect(visitas).toHaveLength(1);
    expect(llegadas().map((e) => e.cuerpo)).toEqual([{ repartidorId: 1, fecha: '2026-12-24', numeroDelDia: 1 }]);
  });

  it('recargar después del levantamiento muestra lo guardado y permite registrar la entrega', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2');
    await recargar();
    expect(texto()).toContain('Falta la entrega');
    expect(texto()).toContain('8 envases');
    await entregar('8');
    expect(texto()).toContain('Entrega guardada: 8 envases entregados');
    await recargar();
    expect(texto()).toContain('Entrega registrada');
    expect(texto()).toContain('Entrega guardada: 8 envases entregados');
    expect(envios.map((e) => e.ruta.split('/').at(-1))).toEqual(['visitas', 'registros-existencias', 'entrega']);
  });

  it('cambiar de tienda y regresar recupera la visita de cada una', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    await tocar('← Cambiar tienda'); await irA('Punto Sur');
    await tocar('Llegué a la tienda'); await levantar('4');
    await tocar('← Cambiar tienda'); await irA('Punto Fresco');
    expect(texto()).toContain('Falta el levantamiento');
    await tocar('← Cambiar tienda'); await irA('Punto Sur');
    expect(texto()).toContain('Falta la entrega');
    expect(visitas).toHaveLength(2);
  });

  it('una llegada cuya respuesta se perdió se recupera sola, sin registrar otra', async () => {
    await irA('Punto Fresco');
    perderRespuesta = /\/visitas$/;
    await tocar('Llegué a la tienda');
    expect(texto()).toContain('Confirmado: tu llegada sí quedó registrada');
    expect(visitas).toHaveLength(1);
    expect(llegadas()).toHaveLength(1);
    await levantar('2');
    expect(texto()).not.toContain('tu llegada sí quedó registrada');
  });

  it('si la llegada queda por verificar no afirma que falló, y repetirla retoma la misma', async () => {
    await irA('Punto Fresco');
    perderRespuesta = /\/visitas$/; fallarHoy = true;
    await tocar('Llegué a la tienda');
    expect(alerta()).toContain('Por verificar');
    expect(alerta()).toContain('no se duplica');
    expect(buscar('Continuar al levantamiento')?.disabled).toBe(true);
    fallarHoy = false;
    await tocar('Llegué a la tienda');
    expect(texto()).toContain('Falta el levantamiento');
    expect(visitas).toHaveLength(1);
  });

  it('si la segunda visita queda por verificar, repetirla no la duplica', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2');
    perderRespuesta = /\/visitas$/; fallarHoy = true;
    await tocar('Registrar otra visita'); await tocar('Sí, registrar la visita 2');
    expect(alerta()).toContain('Por verificar');
    expect(texto()).not.toContain('No se registró otra visita');
    fallarHoy = false;
    await tocar('Registrar otra visita'); await tocar('Sí, registrar la visita 2');
    expect(texto()).toContain('Retomaste la visita 2 de hoy');
    expect(visitas).toHaveLength(2);
  });

  it('no ofrece registrar la llegada mientras no pueda comprobar las visitas', async () => {
    fallarHoy = true;
    await irA('Punto Fresco');
    expect(alerta()).toContain('No pudimos consultar tus visitas');
    expect(buscar('Llegué a la tienda')).toBeUndefined();
    fallarHoy = false;
    await tocar('Reintentar');
    expect(buscar('Llegué a la tienda')).toBeTruthy();
  });

  it('un doble toque envía una sola llegada', async () => {
    await irA('Punto Fresco');
    await act(async () => { const b = buscar('Llegué a la tienda'); b?.click(); b?.click(); });
    await flush();
    expect(llegadas()).toHaveLength(1);
  });

  it('muestra fecha, hora y estado de la visita anterior y pide confirmar la segunda', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2'); await entregar('8');
    await recargar();
    expect(texto()).toContain(new Date(visitas[0]!.llegada).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: ZONA }));
    await tocar('Registrar otra visita');
    expect(texto()).toContain('¿Volviste a Punto Fresco?');
    await tocar('Cancelar');
    expect(visitas).toHaveLength(1);
    await tocar('Registrar otra visita');
    await act(async () => { const b = buscar('Sí, registrar la visita 2'); b?.click(); b?.click(); });
    await flush();
    expect(llegadas()[1]?.cuerpo).toEqual({ repartidorId: 1, fecha: '2026-12-24', numeroDelDia: 2 });
    expect(llegadas()).toHaveLength(2);
    // La visita 1 conserva su historial y se puede volver a abrir; la 2 sigue siendo la que se retoma al recargar.
    await tocar('Retomar visita 1 de hoy');
    expect(texto()).toContain('Entrega guardada: 8 envases entregados');
    await recargar();
    expect(texto()).toContain('Falta el levantamiento');
  });

  it('no permite otra visita mientras la actual no tenga levantamiento', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    expect(buscar('Registrar otra visita')).toBeUndefined();
    await levantar('2');
    await tocar('Registrar otra visita');
    expect(texto()).toContain('no tiene entrega registrada');
  });

  it('no guarda nada en el navegador', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2');
    await capturarEntrega('8');
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
  });
});

describe('V1: visitas de anoche hasta las 06:00', () => {
  it.each([
    ['de día', '2026-12-24T23:59:00', '2026-12-25T00:01:00', '24 de diciembre'],
    ['de mes', '2026-11-30T23:59:00', '2026-12-01T00:01:00', '30 de noviembre'],
    ['de año', '2026-12-31T23:59:00', '2027-01-01T00:01:00', '31 de diciembre'],
  ])('una visita de las 23:59 se retoma a las 00:01 aunque cambie %s', async (_caso, antes, despues, etiqueta) => {
    ponerHora(antes);
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    ponerHora(despues);
    await recargar();
    expect(texto()).toContain(`Retomaste la visita 1 del ${etiqueta}`);
    expect(texto()).toMatch(/antes de las 6:00\s*a\.\s*m\./);
    expect(buscar('Llegué a la tienda')).toBeUndefined();
    await levantar('2');
    expect(texto()).toContain('Avisa a producción');
    expect(texto()).toContain(`cuenta para el ${etiqueta}`);
    await capturarEntrega('8');
    expect(texto()).toContain('ya no podrás corregirlas');
    await guardarEntrega();
    expect(texto()).toContain('Entrega guardada: 8 envases');
    expect(buscar('Corregir entrega')).toBeUndefined();
    expect(visitas).toHaveLength(1);
  });

  it('desbloquear el celular después de medianoche conserva la entrega a medio escribir', async () => {
    ponerHora('2026-12-24T23:50:00');
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2'); await capturarEntrega('8');
    ponerHora('2026-12-25T00:10:00');
    await volverALaPantalla();
    expect(campo('entrega-7-1-entregado')?.value).toBe('8');
    expect(texto()).toContain('Ya empezó otro día');
    await guardarEntrega();
    expect(visitas[0]?.entregas.map((e) => e.detalles[0]?.entregado)).toEqual([8]);
  });

  it('a las 05:59 todavía se termina; a las 06:00 y 06:01 ya no y explica qué hacer', async () => {
    const v = nuevaVisita(3, Date.parse('2026-12-24T23:00:00-06:00')); nuevoRegistro(v, 2);
    ponerHora('2026-12-25T05:59:00');
    await irA('Punto Fresco');
    expect(buscar('Registrar entrega y merma')).toBeTruthy();
    for (const hora of ['2026-12-25T06:00:00', '2026-12-25T06:01:00']) {
      ponerHora(hora); await recargar();
      expect(texto()).toContain('Tu visita del 24 de diciembre a esta tienda quedó sin entrega registrada');
      expect(texto()).toContain('avisa a un administrador');
      expect(buscar('Registrar entrega y merma')).toBeUndefined();
      expect(buscar('Llegué a la tienda')?.disabled).toBe(false);
    }
    await tocar('Llegué a la tienda');
    expect(visitas.map((x) => [dia(x.llegada), x.registros.length])).toEqual([['2026-12-24', 1], ['2026-12-25', 0]]);
  });

  it('si el plazo vence con la captura abierta conserva las cantidades y no deja guardar, incluso sin señal', async () => {
    const v = nuevaVisita(3, Date.parse('2026-12-24T23:00:00-06:00')); nuevoRegistro(v, 2);
    ponerHora('2026-12-25T05:59:59.500');
    await irA('Punto Fresco'); await capturarEntrega('8');
    sinRed = true;
    await esperar(700);
    expect(campo('entrega-7-1-entregado')?.value).toBe('8');
    expect(alerta()).toContain('Anota las cantidades');
    expect(buscar('Guardar entrega')?.disabled).toBe(true);
    await recuperarSenal();
    expect(campo('entrega-7-1-entregado')?.value).toBe('8');
    expect(envios).toHaveLength(0);
  });

  it('el plazo sigue la hora del servidor aunque el reloj y la zona del dispositivo estén mal', async () => {
    const { env } = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process;
    const zona = env.TZ;
    env.TZ = 'Asia/Tokyo';
    vi.spyOn(Date, 'now').mockImplementation(() => relojReal() + 9 * HORA);
    try {
      const v = nuevaVisita(3, Date.parse('2026-12-24T23:59:00-06:00')); nuevoRegistro(v, 2);
      ponerHora('2026-12-25T05:30:00');
      await irA('Punto Fresco'); await esperar(100);
      expect(texto()).toMatch(/24 dic 2026,? 11:59\s*p\.\s*m\./);
      await entregar('8');
      expect(v.entregas).toHaveLength(1);
    } finally { if (zona === undefined) delete env.TZ; else env.TZ = zona; }
  });

  it('distingue la pendiente de ayer de una visita nueva de hoy y nunca crea otra por su cuenta', async () => {
    const v = nuevaVisita(3, Date.parse('2026-12-24T22:00:00-06:00')); nuevoRegistro(v, 2);
    ponerHora('2026-12-25T00:30:00');
    await irA('Punto Fresco');
    expect(llegadas()).toHaveLength(0);
    await tocar('Registrar una visita nueva de hoy');
    expect(texto()).toContain('La visita 1 del 24 de diciembre sigue sin terminar');
    await tocar('Sí, registrar la visita 1 de hoy');
    expect(llegadas().map((e) => e.cuerpo)).toEqual([{ repartidorId: 1, fecha: '2026-12-25', numeroDelDia: 1 }]);
    expect(texto()).toContain('Visita 1 de hoy');
    await tocar('Retomar visita 1 del 24 de diciembre');
    await entregar('8');
    expect(v.entregas).toHaveLength(1);
    expect(visitas).toHaveLength(2);
  });

  it('una llegada perdida justo antes de medianoche se reconoce después sin crear la del día nuevo', async () => {
    ponerHora('2026-12-24T23:59:59');
    await irA('Punto Fresco');
    perderRespuesta = /\/visitas$/; fallarHoy = true;
    await tocar('Llegué a la tienda');
    ponerHora('2026-12-25T00:00:30'); fallarHoy = false;
    await volverALaPantalla();
    expect(texto()).toContain('Confirmado: tu llegada sí quedó registrada');
    expect(texto()).toContain('Retomaste la visita 1 del 24 de diciembre');
    expect(visitas).toHaveLength(1);
  });
});

describe('V2: capturas sin guardar', () => {
  const empezarConteo = async () => { await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await tocar('Continuar al levantamiento'); await escribir('existencia-7-1', '6'); };

  it.each([
    ['cambiar de tienda', () => tocar('← Cambiar tienda')],
    ['volver al surtido', () => tocar('← Volver al surtido')],
    ['el botón Atrás', async () => { await act(async () => { await router.navigate(-1); }); await flush(); }],
    ['un enlace del menú', async () => { await act(async () => { container.querySelector<HTMLAnchorElement>('a[href="/"]')!.click(); }); await flush(); }],
    ['cerrar sesión', () => tocar('Cerrar sesión')],
  ])('%s pide confirmar y no pierde el conteo', async (_caso, salir) => {
    await empezarConteo();
    await salir();
    expect(dialogo()?.textContent).toContain('¿Salir sin guardar?');
    expect(dialogo()?.getAttribute('role')).toBe('alertdialog');
    await tocar('Seguir capturando');
    expect(dialogo()).toBeNull();
    expect(campo('existencia-7-1')?.value).toBe('6');
    await salir();
    await tocar('Salir y descartar');
    expect(campo('existencia-7-1')).toBeNull();
    expect(enviosA('/registros-existencias')).toHaveLength(0);
  });

  it('cambiar de visita y cancelar la entrega también piden confirmar', async () => {
    const primera = nuevaVisita(3); nuevoRegistro(primera, 1); nuevaEntrega(primera, 9);
    nuevoRegistro(nuevaVisita(3), 2);
    await irA('Punto Fresco'); await capturarEntrega('8');
    for (const salir of ['Retomar visita 1 de hoy', 'Cancelar']) {
      await tocar(salir);
      expect(dialogo()).not.toBeNull();
      await tocar('Seguir capturando');
      expect(campo('entrega-7-1-entregado')?.value).toBe('8');
    }
    await tocar('Retomar visita 1 de hoy'); await tocar('Salir y descartar');
    expect(texto()).toContain('Entrega guardada: 9 envases');
  });

  it('no pregunta nada si no se escribió nada o se regresó al valor inicial', async () => {
    await empezarConteo();
    await escribir('existencia-7-1', '');
    await tocar('← Cambiar tienda');
    expect(dialogo()).toBeNull();
    expect(buscar('Seleccionar tienda Punto Sur')).toBeTruthy();
  });

  it('recargar o cerrar la pestaña avisa solo cuando hay cantidades', async () => {
    const salir = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await tocar('Continuar al levantamiento');
    expect(salir()).toBe(false);
    await escribir('existencia-7-1', '6');
    expect(salir()).toBe(true);
  });

  it('las actualizaciones automáticas, con o sin respuesta, no tocan la captura', async () => {
    await empezarConteo();
    await volverALaPantalla();
    fallarHoy = true; await volverALaPantalla();
    sinRed = true; await volverALaPantalla(); await recuperarSenal();
    fallarHoy = false; tiendas = tiendas.slice(1); await volverALaPantalla();
    expect(campo('existencia-7-1')?.value).toBe('6');
    expect(texto()).toContain('Levantamiento de Punto Fresco');
  });

  it('si la revisión de la sesión falla por la señal no se cierra la pantalla', async () => {
    await empezarConteo();
    sinRed = true;
    vi.spyOn(Date, 'now').mockImplementation(() => relojReal() + 60_000); // la sesión se vuelve a revisar después de 30 s
    await volverALaPantalla();
    expect(texto()).not.toContain('No se pudo comprobar la sesión');
    expect(campo('existencia-7-1')?.value).toBe('6');
  });

  it('si otro equipo guardó el conteo conserva lo escrito, muestra ambos y deja elegir', async () => {
    await empezarConteo();
    nuevoRegistro(visitas[0]!, 4);
    await volverALaPantalla();
    expect(alerta()).toContain('Esta visita ya tiene un conteo guardado');
    expect(comparado()).toEqual(['Había Diferente: escribiste 2 más | 6 | 4']);
    expect(campo('existencia-7-1')?.value).toBe('6');
    expect(buscar('Revisar registro')?.disabled).toBe(true);
    await tocar('Corregir con mis cantidades');
    expect(campo('existencia-7-1')?.value).toBe('6');
    await tocar('Revisar registro'); await tocar('Guardar corrección');
    expect(visitas[0]?.registros.map((r) => r.cantidad)).toEqual([4, 6]);
  });

  it('si otro equipo guardó la entrega no la reemplaza sin decisión de la persona', async () => {
    nuevoRegistro(nuevaVisita(3), 2);
    await irA('Punto Fresco'); await capturarEntrega('8');
    nuevaEntrega(visitas[0]!, 5, 1);
    await volverALaPantalla();
    expect(alerta()).toContain('Esta visita ya tiene una entrega guardada');
    expect(comparado()).toEqual(['Entregado Diferente: escribiste 3 más | 8 | 5', 'Retirado por caducidad Diferente: escribiste 1 menos | 0 | 1']);
    expect(buscar('Guardar entrega')).toBeUndefined();
    await tocar('Dejar lo del sistema'); await tocar('Salir y descartar');
    expect(texto()).toContain('Entrega guardada: 5 envases');
    expect(envios).toHaveLength(0);
  });

  it('una captura abierta sin tocar se reemplaza por lo guardado sin preguntar', async () => {
    nuevoRegistro(nuevaVisita(3), 2);
    await irA('Punto Fresco'); await tocar('Registrar entrega y merma');
    nuevaEntrega(visitas[0]!, 5);
    await volverALaPantalla();
    expect(alerta()).toBe('');
    expect(texto()).toContain('Entrega guardada: 5 envases');
  });
});

describe('V3: resultados inciertos', () => {
  beforeEach(async () => { nuevoRegistro(nuevaVisita(3), 2); await irA('Punto Fresco'); });
  const entregas = () => visitas[0]!.entregas.map((e) => e.detalles[0]!.entregado);
  const claves = (final: string) => enviosA(final).map((e) => e.cuerpo.claveSolicitud);

  it('T21: entrega guardada con la respuesta perdida: la confirma por su clave, sin otro envío', async () => {
    perderRespuesta = /\/entrega$/;
    await entregar('8');
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente');
    expect(texto()).toContain('Entrega guardada: 8 envases');
    expect(enviosA('/entrega')).toHaveLength(1);
  });

  it('T22: entrega que no llegó: queda por verificar, conserva cantidades y solo reenvía la persona, con la misma clave', async () => {
    perderPeticion = /\/entrega$/;
    await entregar('8');
    expect(alerta()).toContain('Por verificar');
    expect(alerta()).toContain('todavía no aparece');
    expect(texto()).not.toContain('No se guardó');
    expect(campo('entrega-7-1-entregado')?.value).toBe('8');
    expect(buscar('Guardar entrega')?.disabled).toBe(true);
    await volverALaPantalla(); await recuperarSenal();
    expect(enviosA('/entrega')).toHaveLength(1);
    await tocar('← Cambiar tienda');
    expect(dialogo()?.textContent).toContain('¿Salir sin saber si se guardó?');
    await tocar('Seguir capturando');
    await tocar('Enviar otra vez');
    expect(entregas()).toEqual([8]);
    expect(new Set(claves('/entrega')).size).toBe(1);
    expect(texto()).toContain('Entrega guardada: 8 envases');
  });

  it('sin señal no afirma nada; al recuperarla solo consulta y confirma', async () => {
    await capturarEntrega('8');
    perderRespuesta = /\/entrega$/;
    const original = fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => { try { return await original(...args); } catch (error) { sinRed = true; throw error; } });
    await guardarEntrega();
    expect(alerta()).toContain('el sistema no responde');
    expect(buscar('Enviar otra vez')).toBeUndefined();
    await recuperarSenal();
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente');
    expect(enviosA('/entrega')).toHaveLength(1);
  });

  it('una entrega anterior distinta no se toma como confirmación', async () => {
    nuevaEntrega(visitas[0]!, 5); await recargar();
    perderPeticion = /\/correcciones$/;
    await entregar('8');
    expect(alerta()).toContain('Por verificar');
    expect(texto()).not.toContain('Confirmado');
    await tocar('Revisar ahora');
    expect(alerta()).toContain('todavía no aparece');
    expect(entregas()).toEqual([5]);
  });

  it('si aparece una entrega de otro equipo no la da por propia ni la corrige sola', async () => {
    await capturarEntrega('8');
    perderPeticion = /\/entrega$/;
    nuevaEntrega(visitas[0]!, 5);
    await guardarEntrega();
    expect(alerta()).toContain('Por verificar');
    await tocar('Enviar otra vez');
    expect(alerta()).toContain('Esta visita ya tiene una entrega guardada');
    expect(comparado()[0]).toBe('Entregado Diferente: escribiste 3 más | 8 | 5');
    expect(texto()).not.toContain('Confirmado');
    expect(entregas()).toEqual([5]);
    await tocar('Corregir con mis cantidades');
    expect(entregas()).toEqual([5]);
    await guardarEntrega();
    expect(entregas()).toEqual([5, 8]);
  });

  it('si la primera copia llegó tarde, enviar otra vez la reconoce y no la duplica', async () => {
    perderPeticion = /\/entrega$/;
    await entregar('8');
    nuevaEntrega(visitas[0]!, 8, 0, String(claves('/entrega')[0]));
    await tocar('Enviar otra vez');
    expect(entregas()).toEqual([8]);
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente');
  });

  it('T23: si el navegador repite el envío por su cuenta, se confirma y no se anuncia un fallo', async () => {
    await tocar('← Cambiar tienda'); await irA('Punto Sur'); await tocar('Llegué a la tienda');
    repiteNavegador = /\/registros-existencias$/;
    await levantar('3');
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente');
    expect(visitas[1]?.registros).toHaveLength(1);
    visitas[1]!.llegada = Date.parse('2026-12-24T23:50:00-06:00'); ponerHora('2026-12-25T00:10:00'); await recargar();
    repiteNavegador = /\/entrega$/;
    await entregar('7');
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente');
    expect(visitas[1]?.entregas).toHaveLength(1);
  });

  it('T08: si otro equipo se adelantó con el conteo, se comparan los dos', async () => {
    await tocar('← Cambiar tienda'); await irA('Punto Sur'); await tocar('Llegué a la tienda');
    await tocar('Continuar al levantamiento'); await escribir('existencia-7-1', '3'); await tocar('Revisar registro');
    nuevoRegistro(visitas[1]!, 5);
    await tocar('Confirmar y guardar registro');
    expect(alerta()).toContain('Esta visita ya tiene un conteo guardado');
    expect(comparado()).toEqual(['Había Diferente: escribiste 2 menos | 3 | 5']);
    expect(texto()).not.toContain('Confirmado');
    expect(campo('existencia-7-1')?.value).toBe('3');
  });

  it('un rechazo del servidor sí afirma que no se guardó y conserva las cantidades', async () => {
    await capturarEntrega('8');
    visitas[0]!.llegada -= 48 * HORA;
    await guardarEntrega();
    expect(alerta()).toMatch(/No se guardó tu entrega|venció/);
    expect(campo('entrega-7-1-entregado')?.value).toBe('8');
  });

  it('levantamiento y corrección con la respuesta perdida se confirman contra lo enviado', async () => {
    await tocar('← Cambiar tienda'); await irA('Punto Sur'); await tocar('Llegué a la tienda');
    perderRespuesta = /\/registros-existencias$/;
    await levantar('3');
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente');
    await tocar('Corregir existencias'); await escribir('existencia-7-1', '4');
    perderPeticion = /\/correcciones$/;
    await tocar('Revisar registro'); await tocar('Guardar corrección');
    expect(alerta()).toContain('Por verificar: no sabemos si tu corrección quedó guardada');
    await tocar('Enviar otra vez');
    expect(texto()).toContain('Corrección guardada correctamente');
    expect(visitas[1]?.registros.map((r) => r.cantidad)).toEqual([3, 4]);
  });
});

describe('V6: dos equipos en la misma visita', () => {
  beforeEach(async () => { nuevoRegistro(nuevaVisita(3), 2); await irA('Punto Fresco'); });
  const versiones = () => visitas[0]!.entregas.map((e) => [e.detalles[0]!.entregado, e.detalles[0]!.merma]);
  const claves = () => envios.map((e) => e.cuerpo.claveSolicitud);
  const V6 = 'Entregado Diferente: escribiste 1 menos | 7 | 8';

  it('T01 y T05: B guarda 8 y A intenta 7: queda 8, se comparan y corregir exige dos acciones', async () => {
    await capturarEntrega('7');
    nuevaEntrega(visitas[0]!, 8);
    await guardarEntrega();
    expect(versiones()).toEqual([[8, 0]]);
    expect(alerta()).toContain('Esta visita ya tiene una entrega guardada');
    expect(alerta()).toMatch(/Última actualización: 24 dic 2026,? 10:15/);
    expect(alerta()).toContain('Lo que escribiste no se ha guardado y sigue aquí');
    expect(comparado()).toEqual([V6, 'Retirado por caducidad | 0 | 0']);
    expect(document.activeElement?.textContent).toBe('Esta visita ya tiene una entrega guardada');
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    expect(buscar('Guardar entrega')).toBeUndefined();
    await tocar('Corregir con mis cantidades');
    expect(document.activeElement?.textContent).toContain('Vas a corregir la entrega guardada el');
    expect(versiones()).toEqual([[8, 0]]);
    expect(envios).toHaveLength(1);
    expect(texto()).toContain('Vas a corregir la entrega guardada el 24 dic 2026');
    expect(texto()).toContain('el inventario de producción se ajusta con la diferencia');
    expect(comparado()[0]).toBe(V6);
    await tocar('Guardar corrección');
    expect(versiones()).toEqual([[8, 0], [7, 0]]);
    expect(envios.at(-1)?.ruta).toBe(`/api/clientes/3/visitas/${visitas[0]!.id}/entrega/${visitas[0]!.entregas[0]!.id}/correcciones`);
    expect(new Set(claves()).size).toBe(2);
    expect(texto()).toContain('Entrega corregida: 7 envases');
  });

  /** Detiene las consultas (GET) que coinciden hasta soltarlas; así el orden de las respuestas no depende del equipo. */
  function detener(ruta: RegExp) {
    const original = fetch; const enEspera: (() => void)[] = []; let detenidas = true;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if (detenidas && !args[1]?.method && ruta.test(String(args[0]))) await new Promise<void>((r) => { enEspera.push(r); });
      return original(...args);
    });
    return async () => { detenidas = false; for (const soltar of enEspera) soltar(); await flush(); };
  }

  it('T02: con las consultas de A sin terminar tampoco se sustituye nada', async () => {
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8);
    const soltar = detener(/\/visitas\/hoy|\/entrega$/); await volverALaPantalla();
    await guardarEntrega();
    const revisar = () => { expect(versiones()).toEqual([[8, 0]]); expect(comparado()[0]).toBe(V6); expect(campo('entrega-7-1-entregado')?.value).toBe('7'); };
    revisar();
    await soltar();
    revisar();
  });

  it('T02: si ya se sabe que hay otra entrega y todavía no carga, espera a compararla y no deja guardar', async () => {
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8);
    const soltar = detener(/\/entrega$/); await volverALaPantalla();
    expect(texto()).toContain('Esta visita tiene una entrega guardada más recienteCargándola…');
    expect(buscar('Guardar entrega')).toBeUndefined();
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    await soltar();
    expect(comparado()[0]).toBe(V6);
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    expect(versiones()).toEqual([[8, 0]]);
    expect(envios).toHaveLength(0);
  });

  it('dejar lo del sistema conserva la vigente y pide confirmar antes de perder lo escrito', async () => {
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    await tocar('Dejar lo del sistema'); await tocar('Seguir capturando');
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    await tocar('Dejar lo del sistema'); await tocar('Salir y descartar');
    expect(texto()).toContain('Entrega guardada: 8 envases');
    expect(versiones()).toEqual([[8, 0]]);
  });

  it('T03 y T06: si la versión cambia mientras se compara o se corrige, se compara otra vez con la más reciente', async () => {
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    nuevaEntrega(visitas[0]!, 5);
    await volverALaPantalla();
    expect(comparado()[0]).toBe('Entregado Diferente: escribiste 2 más | 7 | 5');
    await tocar('Corregir con mis cantidades');
    nuevaEntrega(visitas[0]!, 6, 1);
    await tocar('Guardar corrección');
    expect(alerta()).toContain('La entrega cambió mientras la corregías');
    expect(comparado()).toEqual(['Entregado Diferente: escribiste 1 más | 7 | 6', 'Retirado por caducidad Diferente: escribiste 1 menos | 0 | 1']);
    expect(versiones()).toEqual([[8, 0], [5, 0], [6, 1]]);
    await tocar('Corregir con mis cantidades'); await tocar('Guardar corrección');
    expect(versiones().at(-1)).toEqual([7, 0]);
  });

  it('T38 y P4: con las mismas cantidades explica que ya están registradas, sin atribuirlas, y no crea otra versión', async () => {
    await capturarEntrega('8'); nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    expect(alerta()).toBe('');
    expect(texto()).toContain('El sistema ya tiene estas mismas cantidades');
    expect(texto()).toMatch(/ya estaba registrada \(24 dic 2026/);
    expect(texto()).not.toMatch(/Confirmado|tu entrega|la guardaste/i);
    expect(buscar('Corregir con mis cantidades')).toBeUndefined();
    await tocar('Continuar');
    expect(dialogo()).toBeNull();
    expect(texto()).toContain('Entrega guardada: 8 envases');
    expect(versiones()).toEqual([[8, 0]]);
  });

  it('T39: si solo cambia la merma, se muestra como diferencia', async () => {
    await capturarEntrega('8'); await escribir('entrega-7-1-merma', '2'); nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    expect(comparado()).toEqual(['Entregado | 8 | 8', 'Retirado por caducidad Diferente: escribiste 2 más | 2 | 0']);
  });

  it('una corrección igual a lo guardado no se envía', async () => {
    nuevaEntrega(visitas[0]!, 8); await recargar();
    await tocar('Corregir entrega'); await tocar('Guardar corrección');
    expect(alerta()).toContain('no hay nada que corregir');
    expect(envios).toHaveLength(0);
  });

  it('T12: si lo suyo se guardó y otro lo corrigió antes de la respuesta, dice ambas cosas', async () => {
    await capturarEntrega('8');
    perderRespuesta = /\/entrega$/;
    const original = fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      try { return await original(...args); } catch (error) { nuevaEntrega(visitas[0]!, 3); throw error; }
    });
    await guardarEntrega();
    expect(texto()).toContain('Tu entrega sí se guardó, pero después se corrigió');
    expect(texto()).toContain('Entrega corregida: 3 envases');
    expect(versiones()).toEqual([[8, 0], [3, 0]]);
  });

  it('T12: si no se pudo consultar la vigente, no afirma que la que muestra es la que vale', async () => {
    await capturarEntrega('8');
    perderRespuesta = /\/entrega$/;
    const original = fetch; let corregida = false;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if (corregida && String(args[0]).endsWith('/entrega')) throw new TypeError('Failed to fetch');
      try { return await original(...args); } catch (error) { nuevaEntrega(visitas[0]!, 3); corregida = true; throw error; }
    });
    await guardarEntrega();
    expect(texto()).toContain('Tu entrega sí se guardó, pero después se corrigió');
    expect(texto()).toContain('No pudimos cargarla');
    expect(texto()).toContain('Versión anterior: ya no es la que vale8 envases entregados');
    expect(texto()).not.toMatch(/Abajo está la que vale ahora|Entrega guardada: 8/);
    expect(buscar('Corregir entrega')).toBeUndefined();
    corregida = false;
    await tocar('Consultar la que vale ahora');
    expect(texto()).toContain('Entrega corregida: 3 envases');
    expect(texto()).not.toContain('Versión anterior');
  });

  it('T12: lo mismo con el conteo', async () => {
    await tocar('← Cambiar tienda'); await irA('Punto Sur'); await tocar('Llegué a la tienda');
    perderRespuesta = /\/registros-existencias$/;
    const original = fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      try { return await original(...args); } catch (error) { nuevoRegistro(visitas[1]!, 5); throw error; }
    });
    await levantar('3');
    expect(texto()).toContain('Tu conteo sí se guardó, pero después se corrigió');
    expect(texto()).toContain('Había 5');
  });

  it('T24: descartar y capturar otra cantidad usa otra clave; la primera copia ya no puede sustituirla', async () => {
    perderPeticion = /\/entrega$/;
    await entregar('8');
    await tocar('Cancelar'); await tocar('Salir y descartar');
    await entregar('6');
    const [perdida, segunda] = envios;
    expect(perdida!.cuerpo.claveSolicitud).not.toBe(segunda!.cuerpo.claveSolicitud);
    expect(responder(perdida!.ruta, 'POST', perdida!.cuerpo).status).toBe(409);
    expect(versiones()).toEqual([[6, 0]]);
  });

  it('T26: un doble toque en guardar envía una sola vez', async () => {
    await capturarEntrega('8');
    await act(async () => { const b = buscar('Guardar entrega'); b?.click(); b?.click(); });
    await flush();
    expect(envios).toHaveLength(1);
  });

  it('T33: de madrugada, si ya hay entrega de ayer, la compara sin ofrecer corregirla', async () => {
    visitas[0]!.llegada = Date.parse('2026-12-24T23:50:00-06:00'); ponerHora('2026-12-25T00:10:00'); await recargar();
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    expect(comparado()[0]).toBe(V6);
    expect(buscar('Corregir con mis cantidades')).toBeUndefined();
    expect(alerta()).toContain('avisa a un administrador');
  });

  it('P3: si cambia el conteo durante la entrega, lo informa, conserva lo escrito y guarda lo entregado', async () => {
    await capturarEntrega('7');
    nuevoRegistro(visitas[0]!, 6);
    await volverALaPantalla();
    expect(texto()).toContain('El conteo de la tienda cambió mientras capturabas');
    expect(texto()).toContain('Había 6 · para el objetivo faltan 4');
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    await guardarEntrega();
    expect(versiones()).toEqual([[7, 0]]);
  });

  it('P3: si la pantalla no se había enterado del nuevo conteo, lo dice al guardar', async () => {
    await capturarEntrega('7');
    nuevoRegistro(visitas[0]!, 6);
    await guardarEntrega();
    expect(versiones()).toEqual([[7, 0]]);
    expect(texto()).toContain('Tu entrega se guardó con las cantidades que escribiste');
    expect(texto()).toContain('Había 6');
  });

  it('T41: con el servidor anterior no guarda nada y lo explica sin tecnicismos', async () => {
    await capturarEntrega('7');
    const original = fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => (args[1]?.method === 'POST' ? json({ statusCode: 400, message: ['property claveSolicitud should not exist'], error: 'Bad Request' }, 400) : original(...args)));
    await guardarEntrega();
    expect(alerta()).toContain('El sistema cambió o se está actualizando');
    expect(texto()).not.toContain('claveSolicitud');
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
  });

  it('T08: dos correcciones del mismo conteo: la segunda compara y decide', async () => {
    await tocar('Corregir existencias'); await escribir('existencia-7-1', '4'); await tocar('Revisar registro');
    nuevoRegistro(visitas[0]!, 9);
    await tocar('Guardar corrección');
    expect(alerta()).toContain('El conteo cambió mientras lo corregías');
    expect(comparado()).toEqual(['Había Diferente: escribiste 5 menos | 4 | 9']);
    expect(visitas[0]!.registros.map((r) => r.cantidad)).toEqual([2, 9]);
    await tocar('Corregir con mis cantidades');
    expect(comparado()).toEqual(['Había Diferente: escribiste 5 menos | 4 | 9']);
    await tocar('Revisar registro'); await tocar('Guardar corrección');
    expect(visitas[0]!.registros.map((r) => r.cantidad)).toEqual([2, 9, 4]);
  });
});

describe('UX-01: el encabezado y la captura dicen lo mismo', () => {
  beforeEach(async () => { nuevoRegistro(nuevaVisita(3), 2); await irA('Punto Fresco'); });
  const encabezado = () => container.querySelector('[aria-labelledby="visita-actual"]')?.textContent ?? '';
  const ENTREGADA = /Entrega registrada/; const PENDIENTE = /Falta la entrega/;
  /** Intercepta las consultas (GET) que coinciden; `accion` decide qué pasa con cada una. */
  function interceptar(ruta: RegExp, accion: (pedir: () => Promise<Response>) => Promise<Response>) {
    const original = fetch;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => (!args[1]?.method && ruta.test(String(args[0])) ? accion(() => original(...args)) : original(...args)));
  }
  const sinSenal = () => Promise.reject(new TypeError('Failed to fetch'));

  it('si otro equipo ya registró la entrega, intentar guardar actualiza el encabezado sin recargar ni cambiar nada', async () => {
    expect(encabezado()).toMatch(PENDIENTE);
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    expect(encabezado()).toMatch(ENTREGADA);
    expect(texto()).not.toMatch(PENDIENTE);
    expect(comparado()[0]).toBe('Entregado Diferente: escribiste 1 menos | 7 | 8');
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    expect([envios.length, visitas[0]!.entregas.length]).toEqual([1, 1]);
    await tocar('Dejar lo del sistema'); await tocar('Salir y descartar');
    expect(encabezado()).toMatch(ENTREGADA);
    expect(texto()).toContain('Entrega guardada: 8 envases');
  });

  it('al volver a la pantalla, lo escrito se conserva y el encabezado y la comparación ya muestran la del otro equipo', async () => {
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8); await volverALaPantalla();
    expect(encabezado()).toMatch(ENTREGADA);
    expect(comparado()[0]).toBe('Entregado Diferente: escribiste 1 menos | 7 | 8');
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    expect(envios).toHaveLength(0);
  });

  it('si solo responde la consulta de la entrega, el encabezado también cambia y avisa que no pudo comprobar la visita', async () => {
    nuevaEntrega(visitas[0]!, 8); fallarHoy = true; await volverALaPantalla();
    expect(texto()).toContain('Entrega guardada: 8 envases');
    expect(encabezado()).toMatch(ENTREGADA);
  });

  it('si las visitas no responden, distingue lo último confirmado y se puede comprobar otra vez', async () => {
    fallarHoy = true; await volverALaPantalla();
    expect(texto()).toContain('Lo que ves es lo último que confirmó el sistema');
    fallarHoy = false; nuevaEntrega(visitas[0]!, 8);
    await tocar('Comprobar ahora');
    expect(texto()).not.toContain('lo último que confirmó');
    expect(encabezado()).toMatch(ENTREGADA);
    expect(document.activeElement?.id).toBe('visita-actual');
  });

  it('si se sabe de una entrega más reciente que no carga, no ofrece registrar otra ni presenta la anterior como vigente', async () => {
    nuevaEntrega(visitas[0]!, 5); await recargar();
    expect(texto()).toContain('Entrega guardada: 5 envases');
    let falla = true;
    interceptar(/\/entrega$/, (pedir) => (falla ? sinSenal() : pedir()));
    nuevaEntrega(visitas[0]!, 8); await volverALaPantalla();
    expect(alerta()).toContain('Esta visita tiene una entrega guardada más reciente');
    expect(texto()).toContain('Versión anterior: ya no es la que vale5 envases entregados');
    expect(texto()).not.toContain('Entrega guardada: 5');
    expect(buscar('Registrar entrega y merma') ?? buscar('Corregir entrega')).toBeUndefined();
    falla = false; await tocar('Consultar la que vale ahora');
    expect(texto()).toContain('Entrega corregida: 8 envases');
    expect(texto()).not.toContain('Versión anterior');
  });

  it('con una captura abierta y la vigente sin cargar, conserva lo escrito y no deja guardar encima', async () => {
    await capturarEntrega('7');
    let falla = true;
    interceptar(/\/entrega$/, (pedir) => (falla ? sinSenal() : pedir()));
    nuevaEntrega(visitas[0]!, 8); await volverALaPantalla();
    expect(encabezado()).toMatch(ENTREGADA);
    expect(alerta()).toContain('No pudimos cargarla. Tus cantidades siguen aquí.');
    expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    expect(buscar('Guardar entrega')).toBeUndefined();
    falla = false; await tocar('Consultar la que vale ahora');
    expect(comparado()[0]).toBe('Entregado Diferente: escribiste 1 menos | 7 | 8');
    expect(envios).toHaveLength(0);
  });

  it('una respuesta anterior que llega tarde no regresa el encabezado ni la entrega', async () => {
    await capturarEntrega('7');
    const soltar: (() => void)[] = [];
    // El servidor respondió antes de la entrega del otro equipo, pero la respuesta viene en camino.
    interceptar(/\/visitas\/hoy|\/entrega$/, async (pedir) => { const vieja = await pedir(); await new Promise<void>((r) => { soltar.push(r); }); return vieja; });
    await volverALaPantalla();
    expect(soltar).toHaveLength(2);
    nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    const revisar = () => { expect(encabezado()).toMatch(ENTREGADA); expect(comparado()[0]).toBe('Entregado Diferente: escribiste 1 menos | 7 | 8'); };
    revisar();
    for (const r of soltar) r();
    await flush();
    revisar();
  });

  it('si otro equipo hizo el conteo y la entrega, el conflicto del conteo ya no dice que falta la entrega', async () => {
    await tocar('← Cambiar tienda'); await irA('Punto Sur'); await tocar('Llegué a la tienda');
    await tocar('Continuar al levantamiento'); await escribir('existencia-7-1', '3'); await tocar('Revisar registro');
    nuevoRegistro(visitas[1]!, 5); nuevaEntrega(visitas[1]!, 6);
    await tocar('Confirmar y guardar registro');
    expect(comparado()).toEqual(['Había Diferente: escribiste 2 menos | 3 | 5']);
    expect(encabezado()).toMatch(ENTREGADA);
    expect(texto()).not.toMatch(PENDIENTE);
    expect(campo('existencia-7-1')?.value).toBe('3');
  });

  it('una entrega recuperada por su clave también actualiza el encabezado', async () => {
    perderRespuesta = /\/entrega$/; fallarHoy = true;
    await entregar('8');
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente las cantidades');
    expect(encabezado()).toMatch(ENTREGADA);
    expect(envios).toHaveLength(1);
  });

  it('al pasar a otra visita, la anterior conserva lo que ya se supo de ella', async () => {
    nuevoRegistro(nuevaVisita(3), 4); await recargar();
    await tocar('Retomar visita 1 de hoy');
    nuevaEntrega(visitas[0]!, 8); fallarHoy = true; await volverALaPantalla();
    expect(encabezado()).toMatch(ENTREGADA);
    await tocar('Retomar visita 2 de hoy');
    expect(container.querySelector('[aria-label="Otras visitas a esta tienda"]')?.textContent).toMatch(ENTREGADA);
  });

  it('no consulta por su cuenta mientras nadie toca nada', async () => {
    let consultas = 0;
    interceptar(/./, (pedir) => { consultas += 1; return pedir(); });
    await esperar(400);
    expect(consultas).toBe(0);
    await capturarEntrega('7'); nuevaEntrega(visitas[0]!, 8); await guardarEntrega();
    const trasConflicto = consultas;
    await esperar(400);
    expect(consultas).toBe(trasConflicto);
    expect(envios).toHaveLength(1);
  });
});

describe('UX-03: el foco vuelve a donde estaba', () => {
  beforeEach(async () => { nuevoRegistro(nuevaVisita(3), 2); await irA('Punto Fresco'); await capturarEntrega('7'); });
  const enfocado = () => (document.activeElement ? document.activeElement.id || nombreDe(document.activeElement) : '');
  /** Como un teclado o un toque en Chrome: el control recibe el foco y luego se activa. */
  async function usar(nombre: string) { await act(async () => { buscar(nombre)?.focus(); }); await tocar(nombre); }
  const escape = async () => { await act(async () => { dialogo()?.dispatchEvent(new Event('cancel', { cancelable: true })); }); await flush(); };

  it.each(['Cancelar', '← Cambiar tienda', 'Cerrar sesión'])('«%s»: al seguir capturando o con Escape regresa al mismo botón con los valores', async (nombre) => {
    for (const seguir of [() => tocar('Seguir capturando'), escape]) {
      await usar(nombre);
      expect(enfocado()).toBe('Seguir capturando');
      await seguir();
      expect(dialogo()).toBeNull();
      expect(enfocado()).toBe(nombre);
      expect(campo('entrega-7-1-entregado')?.value).toBe('7');
    }
  });

  it('con Atrás regresa al campo que se estaba llenando', async () => {
    await act(async () => { campo('entrega-7-1-merma')?.focus(); });
    await act(async () => { await router.navigate(-1); }); await flush();
    await escape();
    expect(enfocado()).toBe('entrega-7-1-merma');
    expect(ubicacion()).toContain('tienda=3');
  });

  it('si el navegador no enfoca los botones al tocarlos, usa lo último que se tocó', async () => {
    await act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });
    await tocar('Cancelar'); await tocar('Seguir capturando');
    expect(enfocado()).toBe('Cancelar');
  });

  it('si lo que abrió el diálogo ya no se puede usar, enfoca el título de la pantalla', async () => {
    await usar('Cancelar');
    await act(async () => { const b = buscar('Cancelar'); if (b) b.disabled = true; });
    await escape();
    expect(enfocado()).toBe('resumen-surtido');
  });

  it('conserva el punto de la página', async () => {
    const mover = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 640 });
    try { await usar('Cancelar'); await escape(); expect(mover).toHaveBeenLastCalledWith(0, 640); } finally { Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 }); }
  });

  it('al descartar, el foco queda en el destino', async () => {
    await usar('Cancelar'); await usar('Salir y descartar');
    expect(enfocado()).toBe('entrega-titulo');
    await capturarEntrega('7'); await usar('← Cambiar tienda'); await usar('Salir y descartar');
    expect(enfocado()).toBe('seleccionar-cliente');
    await irA('Punto Fresco'); await capturarEntrega('7'); await usar('Cerrar sesión');
    const original = fetch;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => (String(args[0]).endsWith('/auth/session') ? Promise.resolve(json({ message: 'Sin sesión' }, 401)) : original(...args)));
    await usar('Salir y descartar');
    expect(ubicacion()).toBe('/login');
    expect(enfocado()).toBe('Iniciar sesión');
  });

  it('si cerrar sesión se queda en espera por falta de señal, la captura y el foco siguen aquí', async () => {
    onlineManager.setOnline(false);
    try {
      await usar('Cerrar sesión'); await usar('Salir y descartar'); await esperar(40);
      expect(campo('entrega-7-1-entregado')?.value).toBe('7');
      expect(enfocado()).toBe('resumen-surtido');
    } finally { onlineManager.setOnline(true); }
  });

  it('guardar, corregir y registrar otra visita tampoco pierden el foco', async () => {
    await usar('Guardar entrega');
    expect(enfocado()).toBe('entrega-titulo');
    await usar('Registrar otra visita');
    expect(enfocado()).toBe('confirmar-otra-visita');
    await usar('Cancelar');
    expect(enfocado()).toBe('Registrar otra visita');
    await usar('Corregir existencias');
    expect(enfocado()).toContain('Corregir existencias del registro');
    await usar('Revisar registro');
    expect(enfocado()).toBe('Guardar corrección');
    await usar('Volver a editar');
    expect(enfocado()).toBe('Revisar registro');
    await usar('← Volver al registro');
    expect(enfocado()).toBe('resumen-surtido');
  });

  it('un rechazo o un envío por verificar llevan el foco al aviso', async () => {
    perderPeticion = /\/entrega$/; await usar('Guardar entrega');
    expect(enfocado()).toContain('Por verificar: no sabemos si tu entrega quedó guardada');
    await usar('Revisar ahora');
    expect(enfocado()).toContain('Por verificar');
  });

  it('no le quita el foco a quien está escribiendo cuando cambia el servidor', async () => {
    await act(async () => { campo('entrega-7-1-entregado')?.focus(); });
    nuevaEntrega(visitas[0]!, 8); await volverALaPantalla();
    expect(comparado()).toHaveLength(2);
    expect(enfocado()).toBe('entrega-7-1-entregado');
  });
});
