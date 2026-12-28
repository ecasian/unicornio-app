// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
type Registro = { id: number; cantidad: number; corrige: number | null; at: number };
type Entrega = { id: number; corrigeEntregaId: number | null; detalles: Detalle[] };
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
const vistaEntrega = (v: Visita) => { const e = v.entregas.at(-1); return e ? { ...e, visitaClienteId: v.id, createdAt: '', vigente: true, detalles: e.detalles.map((d) => ({ ...d, sabor: 'Fresa', presentacion: '1 litro' })) } : null; };
/** HOY, CONTINUIDAD (de ayer, antes de las 06:00) o VENCIDA. */
function plazo(v: Visita) {
  const hoy = dia(ahora());
  if (dia(v.llegada) === hoy) return 'HOY';
  return dia(v.llegada) === dia(medianoche(hoy) - 1) && ahora() < medianoche(hoy) + 6 * HORA ? 'CONTINUIDAD' : 'VENCIDA';
}
const nuevaVisita = (clienteId: number, llegada = ahora()) => { const v: Visita = { id: ++ids, clienteId, llegada, registros: [], entregas: [] }; visitas.push(v); return v; };
const nuevoRegistro = (v: Visita, cantidad: number) => { const r: Registro = { id: ++ids, cantidad, corrige: v.registros.at(-1)?.id ?? null, at: ahora() }; v.registros.push(r); return r; };
const nuevaEntrega = (v: Visita, entregado: number, merma = 0) => v.entregas.push({ id: ++ids, corrigeEntregaId: v.entregas.at(-1)?.id ?? null, detalles: [{ saborId: 7, presentacionId: 1, entregado, merma }] });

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
  const deRegistro = /\/registros-existencias\/(\d+)(\/correcciones)?$/.exec(ruta);
  if (deRegistro) {
    const v = visitas.find((x) => x.registros.some((r) => r.id === Number(deRegistro[1])));
    const r = v?.registros.find((x) => x.id === Number(deRegistro[1]));
    if (!v || !r) return json({ message: 'No encontrado' }, 404);
    if (!deRegistro[2]) return json(vistaRegistro(v, r));
    if (v.registros.at(-1) !== r) return json({ message: 'Este levantamiento ya fue corregido. Recarga la información antes de continuar.' }, 409);
    return json(vistaRegistro(v, nuevoRegistro(v, (cuerpo.existencias as { cantidad: number }[])[0]!.cantidad)), 201);
  }
  if (ruta.endsWith('/registros-existencias') && metodo === 'POST') {
    const v = visitas.find((x) => x.id === cuerpo.visitaClienteId)!;
    if (v.registros.length) return json({ message: 'Esta visita ya tiene un levantamiento.' }, 409);
    if (plazo(v) === 'VENCIDA') return json({ message: 'Ya no se puede registrar el levantamiento: el plazo para terminar una visita del día anterior venció a las 6:00 a. m.' }, 409);
    return json(vistaRegistro(v, nuevoRegistro(v, (cuerpo.existencias as { cantidad: number }[])[0]!.cantidad)), 201);
  }
  const deEntrega = /\/visitas\/(\d+)\/entrega$/.exec(ruta);
  if (deEntrega) {
    const v = visitas.find((x) => x.id === Number(deEntrega[1]))!;
    if (metodo === 'GET') return json({ entrega: vistaEntrega(v) });
    if (plazo(v) === 'VENCIDA' || (plazo(v) === 'CONTINUIDAD' && v.entregas.length)) return json({ message: 'Ya no se puede registrar la entrega.' }, 409);
    v.entregas.push({ id: ++ids, corrigeEntregaId: v.entregas.at(-1)?.id ?? null, detalles: cuerpo.detalles as Detalle[] });
    return json(vistaEntrega(v), 201);
  }
  return json({ message: `Cannot ${metodo} ${ruta}` }, 404);
}

let container: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;
const ubicacion = () => router.state.location.pathname + router.state.location.search;
const texto = () => container.textContent ?? '';
const TECNICO = /failed to fetch|network ?error|internal server|service unavailable|typeerror|\bHTTP\b|\b50\d\b|cannot (get|post)|ADMIN_GENERAL|undefined|null\b|NaN/i;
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
    expect(alerta()).toContain('Otro equipo guardó un conteo de esta visita');
    expect(alerta()).toContain('Había 4');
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
    expect(alerta()).toContain('Otro equipo guardó una entrega');
    expect(alerta()).toContain('entregado 5, merma 1');
    expect(buscar('Guardar entrega')?.disabled).toBe(true);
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

  it('entrega guardada con la respuesta perdida: la confirma porque coincide', async () => {
    perderRespuesta = /\/entrega$/;
    await entregar('8');
    expect(texto()).toContain('Confirmado: el sistema tiene guardadas exactamente');
    expect(texto()).toContain('Entrega guardada: 8 envases');
    expect(enviosA('/entrega')).toHaveLength(1);
  });

  it('entrega que no llegó: queda por verificar, conserva cantidades y solo reenvía la persona', async () => {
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
    perderPeticion = /\/entrega$/;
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
    expect(alerta()).toContain('Por verificar: el sistema tiene otra entrega');
    expect(alerta()).toContain('entregado 5');
    expect(texto()).not.toContain('Confirmado');
    expect(entregas()).toEqual([5]);
    await tocar('Corregir con mis cantidades');
    expect(entregas()).toEqual([5]);
    await guardarEntrega();
    expect(entregas()).toEqual([5, 8]);
  });

  it('antes de reenviar revisa de nuevo: si la primera llegó tarde no la duplica', async () => {
    perderPeticion = /\/entrega$/;
    await entregar('8');
    nuevaEntrega(visitas[0]!, 8);
    await tocar('Enviar otra vez');
    expect(entregas()).toEqual([8]);
    expect(enviosA('/entrega')).toHaveLength(1);
  });

  it('si el navegador repite el envío por su cuenta, el rechazo de la copia no se anuncia como fallo', async () => {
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

  it('si otro equipo se adelantó, el rechazo muestra lo suyo como de otro equipo', async () => {
    await tocar('← Cambiar tienda'); await irA('Punto Sur'); await tocar('Llegué a la tienda');
    await tocar('Continuar al levantamiento'); await escribir('existencia-7-1', '3'); await tocar('Revisar registro');
    nuevoRegistro(visitas[1]!, 5);
    await tocar('Confirmar y guardar registro');
    expect(alerta()).toContain('Otro equipo guardó un conteo de esta visita');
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
