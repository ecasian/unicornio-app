// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '../../app/router';
import { withCsrfMock } from '../../test-utils';

const ZONA = 'America/Mexico_City';
const tiendas = [{ id: 3, nombre: 'Punto Fresco' }, { id: 4, nombre: 'Punto Sur' }]
  .map((t) => ({ ...t, celular: null, direccion: 'Calle 1', manejaMedioLitro: false, activo: true, createdAt: '', updatedAt: '' }));
const sabor = { id: 7, nombre: 'Fresa', activo: true };
const presentacion = { id: 1, nombre: '1 litro', litrosEquivalentes: 1 };

/** Servidor simulado con las reglas de la API: conserva visitas, levantamientos y entregas entre recargas de la pantalla. */
type Visita = { id: number; clienteId: number; llegadaAt: string; cantidad: number | null; registroId: number | null; entrega: object | null };
let visitas: Visita[];
let ids: number;
let perderRespuesta: RegExp | null;
let sinRed: boolean;
let fallarHoy: boolean;
let envios: { ruta: string; cuerpo: Record<string, unknown> }[];

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const deTienda = (clienteId: number) => visitas.filter((v) => v.clienteId === clienteId);
const vista = (v: Visita) => ({
  id: v.id, clienteId: v.clienteId, repartidorId: 1, llegadaAt: v.llegadaAt, numeroDelDia: deTienda(v.clienteId).indexOf(v) + 1,
  estado: v.entrega ? 'ENTREGADA' : v.registroId ? 'LEVANTADA' : 'LLEGADA', registroVigenteId: v.registroId, entregaVigenteId: v.entrega ? 90 : null,
});
const registro = (v: Visita) => ({
  id: v.registroId, clienteId: v.clienteId, repartidorId: 1, visitaClienteId: v.id, corrigeRegistroExistenciasId: null, vigente: true,
  createdAt: v.llegadaAt, cliente: { id: v.clienteId, nombre: tiendas.find((t) => t.id === v.clienteId)?.nombre }, repartidor: { id: 1, nombre: 'Jonathan' },
  detalles: [{ registroExistenciasId: v.registroId, saborId: 7, presentacionId: 1, cantidad: v.cantidad, sabor, presentacion }],
  requiereProduccion: true, pedidoProduccion: { id: 50 + v.id, detalles: [{ saborId: 7, presentacionId: 1, cantidadSolicitada: 10 - (v.cantidad ?? 0), sabor, presentacion }] },
});

function responder(ruta: string, metodo: string, cuerpo: Record<string, unknown>): Response {
  if (ruta.endsWith('/repartidores?activo=true')) return json([{ id: 1, nombre: 'Jonathan', activo: true, createdAt: '', updatedAt: '' }]);
  if (ruta.endsWith('/clientes?activo=true')) return json(tiendas);
  const clienteId = Number(/\/clientes\/(\d+)/.exec(ruta)?.[1]);
  if (ruta.endsWith('/surtido-operativo')) return json([{ clienteId, saborId: 7, presentacionId: 1, cantidad: 10, sabor, presentacion }]);
  if (ruta.includes('/visitas/hoy')) return fallarHoy ? json({ message: 'Servicio no disponible' }, 503) : json({ fecha: '2026-12-24', timezone: ZONA, visitas: deTienda(clienteId).map(vista) });
  if (ruta.endsWith('/visitas') && metodo === 'POST') {
    const previas = deTienda(clienteId);
    const numero = typeof cuerpo.numeroDelDia === 'number' ? cuerpo.numeroDelDia : previas.length + 1; // sin número: la API anterior
    const existente = previas[numero - 1];
    if (existente) return json({ ...vista(existente), retomada: true });
    if (numero > previas.length + 1) return json({ message: 'Las visitas de hoy cambiaron. Vuelve a cargar la tienda.' }, 409);
    const nueva: Visita = { id: ++ids, clienteId, llegadaAt: `2026-12-24T${16 + previas.length}:15:00.000Z`, cantidad: null, registroId: null, entrega: null };
    visitas.push(nueva);
    return json({ ...vista(nueva), retomada: false }, 201);
  }
  const deRegistro = /\/registros-existencias\/(\d+)$/.exec(ruta);
  if (deRegistro) { const v = visitas.find((x) => x.registroId === Number(deRegistro[1])); return v ? json(registro(v)) : json({ message: 'No encontrado' }, 404); }
  if (ruta.endsWith('/registros-existencias') && metodo === 'POST') {
    const v = visitas.find((x) => x.id === cuerpo.visitaClienteId);
    if (!v) return json({ message: 'La llegada no es de hoy. Registra una nueva llegada antes del levantamiento.' }, 409);
    if (v.registroId) return json({ message: 'Esta visita ya tiene un levantamiento.' }, 409);
    v.registroId = ++ids; v.cantidad = (cuerpo.existencias as { cantidad: number }[])[0]?.cantidad ?? 0;
    return json(registro(v), 201);
  }
  const deEntrega = /\/visitas\/(\d+)\/entrega$/.exec(ruta);
  if (deEntrega) {
    const v = visitas.find((x) => x.id === Number(deEntrega[1]));
    if (!v) return json({ message: 'No encontrado' }, 404);
    if (metodo === 'POST') v.entrega = { id: 90, visitaClienteId: v.id, corrigeEntregaId: null, createdAt: '', vigente: true, detalles: cuerpo.detalles };
    return metodo === 'POST' ? json(v.entrega, 201) : json({ entrega: v.entrega });
  }
  return json({ message: `Sin simular: ${metodo} ${ruta}` }, 404);
}

let container: HTMLDivElement;
let root: Root;
let ubicacion: string;
const anotarUbicacion = (valor: string) => { ubicacion = valor; };
function Ubicacion() {
  const { pathname, search } = useLocation();
  useEffect(() => anotarUbicacion(pathname + search), [pathname, search]);
  return null;
}

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const texto = () => container.textContent ?? '';
const botones = () => [...container.querySelectorAll('button')];
const nombreDe = (b: Element) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '';
const buscar = (nombre: string) => botones().find((b) => nombreDe(b).startsWith(nombre));
async function tocar(nombre: string) {
  const b = buscar(nombre);
  if (!b) throw new Error(`No está el botón «${nombre}». Hay: ${botones().map(nombreDe).join(' | ')}`);
  await act(async () => { b.click(); });
  await flush();
}
async function escribir(id: string, valor: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`);
  if (!input) throw new Error(`No está el campo ${id}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, valor);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function abrir(ruta: string) {
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[ruta]}><AppRouter /><Ubicacion /></MemoryRouter>
      </QueryClientProvider>);
  });
  await flush();
}
/** Recargar: se pierde toda la memoria de la página y solo queda su dirección. */
async function recargar() {
  await act(async () => { root.unmount(); });
  await abrir(ubicacion);
}
/** Lleva a la tienda desde donde esté la pantalla (tras recargar, la anterior volvía a la lista). */
async function irA(nombre: string) {
  if (buscar(`Seleccionar cliente ${nombre}`)) await tocar(`Seleccionar cliente ${nombre}`);
}
const llegadas = () => envios.filter((e) => e.ruta.endsWith('/visitas'));
async function levantar(cantidad: string) {
  await tocar('Continuar al levantamiento');
  await escribir('existencia-7-1', cantidad);
  await tocar('Revisar registro');
  await tocar('Confirmar y guardar registro');
}
async function entregar(cantidad: string) {
  await tocar('Registrar entrega y merma');
  await escribir('entrega-7-1-entregado', cantidad);
  await tocar('Guardar entrega');
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  visitas = []; ids = 10; perderRespuesta = null; sinRed = false; fallarHoy = false; envios = [];
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('fetch', withCsrfMock(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const ruta = String(entrada);
    if (sinRed) throw new TypeError('Failed to fetch');
    const metodo = init?.method ?? 'GET';
    const cuerpo = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (metodo !== 'GET') envios.push({ ruta, cuerpo });
    const respuesta = responder(ruta, metodo, cuerpo);
    if (metodo !== 'GET' && perderRespuesta?.test(ruta)) { perderRespuesta = null; throw new TypeError('Failed to fetch'); }
    return respuesta;
  }, { id: 7, username: 'jonathan', nombre: 'Jonathan', repartidorId: 1, roles: ['REPARTIDOR'], permissions: ['auth:session', 'reparto:operate'] }));
  container = document.createElement('div'); document.body.append(container);
  await abrir('/repartidor');
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove(); vi.unstubAllGlobals();
});

describe('visita recuperable del repartidor', () => {
  it('recargar después de la llegada conserva la visita y sigue en el levantamiento', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    await recargar();
    expect(ubicacion).toContain('tienda=3');
    await irA('Punto Fresco');
    expect(texto()).toContain('Falta el levantamiento');
    expect(buscar('Llegué a la tienda')).toBeUndefined();
    await levantar('2');
    expect(visitas).toHaveLength(1);
    expect(llegadas()).toHaveLength(1);
  });

  it('recargar después del levantamiento muestra lo guardado y permite registrar la entrega', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2');
    await recargar(); await irA('Punto Fresco');
    expect(texto()).toContain('Falta la entrega');
    expect(texto()).toContain('8 envases');
    await entregar('8');
    expect(texto()).toContain('Entrega guardada: 8 envases entregados');
    await recargar(); await irA('Punto Fresco');
    expect(texto()).toContain('Entrega registrada');
    expect(texto()).toContain('Entrega guardada: 8 envases entregados');
    expect(visitas).toHaveLength(1);
    expect(envios.map((e) => e.ruta.split('/').at(-1))).toEqual(['visitas', 'registros-existencias', 'entrega']);
  });

  it('cambiar de tienda y regresar recupera la visita de cada una', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    await tocar('← Cambiar cliente'); await irA('Punto Sur');
    expect(buscar('Llegué a la tienda')).toBeTruthy();
    await tocar('Llegué a la tienda'); await levantar('4');
    await tocar('← Cambiar cliente'); await irA('Punto Fresco');
    expect(texto()).toContain('Falta el levantamiento');
    await tocar('← Cambiar cliente'); await irA('Punto Sur');
    expect(texto()).toContain('Falta la entrega');
    expect(visitas).toHaveLength(2);
  });

  it('una llegada cuya respuesta se perdió se recupera sola, sin registrar otra', async () => {
    await irA('Punto Fresco');
    perderRespuesta = /\/visitas$/;
    await tocar('Llegué a la tienda');
    expect(texto()).toContain('Tu llegada sí quedó registrada');
    expect(buscar('Continuar al levantamiento')?.disabled).toBe(false);
    expect(visitas).toHaveLength(1);
    expect(llegadas()).toHaveLength(1);
    await levantar('2');
    expect(texto()).not.toContain('Tu llegada sí quedó registrada');
  });

  it('si la segunda visita queda sin confirmar no afirma que no se registró, y repetirla no la duplica', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2');
    perderRespuesta = /\/visitas$/; fallarHoy = true;
    await tocar('Registrar otra visita'); await tocar('Sí, registrar la visita 2');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('no se duplica');
    expect(texto()).not.toContain('No se registró otra visita');
    perderRespuesta = null; fallarHoy = false;
    await tocar('Registrar otra visita'); await tocar('Sí, registrar la visita 2');
    expect(texto()).toContain('Retomaste la visita 2 de hoy');
    expect(visitas).toHaveLength(2);
  });

  it('sin conexión avisa que no hay confirmación y al reintentar retoma la misma llegada', async () => {
    await irA('Punto Fresco');
    perderRespuesta = /\/visitas$/;
    fallarHoy = true;
    await tocar('Llegué a la tienda');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('no se duplica');
    expect(buscar('Continuar al levantamiento')?.disabled).toBe(true);
    fallarHoy = false;
    await tocar('Llegué a la tienda');
    expect(texto()).toContain('Falta el levantamiento');
    expect(visitas).toHaveLength(1);
    expect(llegadas().map((e) => e.cuerpo)).toEqual([{ repartidorId: 1, numeroDelDia: 1 }, { repartidorId: 1, numeroDelDia: 1 }]);
  });

  it('no ofrece registrar la llegada mientras no pueda comprobar las visitas de hoy', async () => {
    fallarHoy = true;
    await irA('Punto Fresco');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Servicio no disponible');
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
    expect(visitas).toHaveLength(1);
  });

  it('muestra fecha, hora y estado de la visita anterior y pide confirmar la segunda', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2'); await entregar('8');
    await recargar(); await irA('Punto Fresco');
    const hora = new Date('2026-12-24T16:15:00.000Z').toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: ZONA });
    expect(texto()).toContain(hora);
    expect(texto()).toContain('Entrega registrada');
    await tocar('Registrar otra visita');
    expect(texto()).toContain('¿Volviste a Punto Fresco?');
    expect(llegadas()).toHaveLength(1);
    await tocar('Cancelar');
    expect(texto()).not.toContain('¿Volviste a Punto Fresco?');
    expect(visitas).toHaveLength(1);
    await tocar('Registrar otra visita');
    await act(async () => { const b = buscar('Sí, registrar la visita 2'); b?.click(); b?.click(); });
    await flush();
    expect(llegadas()).toHaveLength(2);
    expect(llegadas()[1]?.cuerpo).toEqual({ repartidorId: 1, numeroDelDia: 2 });
    expect(texto()).toContain('Falta el levantamiento');
    // La visita 1 conserva su historial y se puede volver a abrir; la 2 sigue siendo la que se retoma al recargar.
    await tocar('Retomar visita 1');
    expect(texto()).toContain('Entrega guardada: 8 envases entregados');
    await recargar(); await irA('Punto Fresco');
    expect(texto()).toContain('Falta el levantamiento');
    expect(visitas.map((v) => v.cantidad)).toEqual([2, null]);
  });

  it('no permite otra visita mientras la actual no tenga levantamiento', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    expect(buscar('Registrar otra visita')).toBeUndefined();
    await levantar('2');
    await tocar('Registrar otra visita');
    expect(texto()).toContain('no tiene entrega registrada');
  });

  it('un levantamiento cuya respuesta se perdió aparece guardado y pide revisarlo', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    perderRespuesta = /\/registros-existencias$/;
    await levantar('2');
    expect(texto()).toContain('ya estaba guardado');
    expect(buscar('Corregir existencias')).toBeTruthy();
    expect(buscar('Registrar entrega y merma')).toBeTruthy();
    expect(envios.filter((e) => e.ruta.endsWith('/registros-existencias'))).toHaveLength(1);
  });

  it('si cambió el día sale de la captura y pide una llegada nueva', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda');
    await tocar('Continuar al levantamiento'); await escribir('existencia-7-1', '2'); await tocar('Revisar registro');
    visitas = [];
    await tocar('Confirmar y guardar registro');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('La llegada no es de hoy');
    expect(buscar('Llegué a la tienda')).toBeTruthy();
  });

  it('no guarda nada en el navegador', async () => {
    await irA('Punto Fresco'); await tocar('Llegué a la tienda'); await levantar('2');
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
  });
});
