// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { AppRouter } from '../../app/router';
import type { Cliente } from '../../shared/api/clientes';
import type { RegistroExistencias } from '../../shared/api/existencias';
import type { Repartidor } from '../../shared/api/repartidores';
import type { StockObjetivo } from '../../shared/api/stock-objetivo';
import type { VisitaHoy } from '../../shared/api/visitas';

const repartidor: Repartidor = { id: 1, nombre: 'Jonathan', activo: true, createdAt: '', updatedAt: '' };
const cliente: Cliente = {
  id: 3, nombre: 'Punto Fresco', celular: '5551234567', direccion: 'Calle Norte 12',
  manejaMedioLitro: true, activo: true, createdAt: '', updatedAt: '',
};
const stockBase: StockObjetivo = {
  clienteId: 3, saborId: 7, presentacionId: 1, cantidad: 0,
  sabor: { id: 7, nombre: 'Fresa', activo: true },
  presentacion: { id: 1, nombre: '1 litro', litrosEquivalentes: 1 },
  createdAt: '', updatedAt: '',
};
const medioLitro: StockObjetivo = {
  ...stockBase, presentacionId: 2, cantidad: 6,
  presentacion: { id: 2, nombre: '1/2 litro', litrosEquivalentes: 0.5 },
};

let container: HTMLDivElement;
let root: Root;
let repartidores: Repartidor[];
let clientes: Cliente[];
let stock: StockObjetivo[];
let stockB: StockObjetivo[];
let fail: string | null;
let delayedStock: Promise<Response> | null;
let delayedStockB: Promise<Response> | null;
let delayedSave: Promise<Response> | null;
let saveFailure: string | null;
let saveNetworkFailure: boolean;
let arrivalFailure: string | null;
let delayedArrival: Promise<Response> | null;
let arrivalId: number;
let correctionFailure: string | null;
let correctionCount: number;
let historicalDetails: Map<number, RegistroExistencias['detalles']>;
let visitasDeHoy: VisitaHoy[];
let fetchMock: ReturnType<typeof vi.fn>;

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json' },
});
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((node) =>
    (node.getAttribute('aria-label') ?? node.textContent?.trim()) === name
    || node.getAttribute('aria-label')?.startsWith(`${name}. Dirección:`));
  if (!found) throw new Error(`No se encontró el botón ${name}`);
  return found;
}

async function click(name: string) {
  await act(async () => { button(name).click(); });
  for (let index = 0; index < 3; index++) await flush();
}

async function enter(label: string, value: string) {
  const input = [...container.querySelectorAll('input')].find((node) =>
    node.labels?.[0]?.textContent?.includes(label));
  if (!input) throw new Error(`No se encontró el campo ${label}`);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
}

async function renderFlow(session: Record<string, unknown> = {
  id: 2, username: 'admin', nombre: 'Admin Demo', repartidorId: null,
  roles: ['ADMIN_GENERAL'], permissions: ['auth:session', 'reparto:operate', 'clientes:read', 'repartidores:read'],
}) {
  vi.stubGlobal('fetch', withCsrfMock(fetchMock, session));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createMemoryRouter([{ path: '*', element: <AppRouter /> }], { initialEntries: ['/repartidor'] })} />
      </QueryClientProvider>,
    );
  });
  for (let index = 0; index < 3; index++) await flush();
  return queryClient;
}

async function openCapture() {
  const queryClient = await renderFlow();
  await click('Seleccionar repartidor Jonathan');
  await click('Seleccionar tienda Punto Fresco');
  await click('Llegué a la tienda');
  await click('Continuar al levantamiento');
  return queryClient;
}

async function save(label = 'Guardar existencias') {
  await click('Revisar registro');
  const confirmLabel = label === 'Guardar existencias' ? 'Confirmar y guardar registro' : label;
  if ([...container.querySelectorAll('button')].some((node) => node.textContent?.trim() === confirmLabel)) await click(confirmLabel);
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  repartidores = [repartidor];
  clientes = [cliente];
  stock = [stockBase, medioLitro];
  stockB = [];
  fail = null;
  delayedStock = null;
  delayedStockB = null;
  delayedSave = null;
  saveFailure = null;
  saveNetworkFailure = false;
  arrivalFailure = null;
  delayedArrival = null;
  arrivalId = 11;
  correctionFailure = null;
  correctionCount = 0;
  historicalDetails = new Map();
  visitasDeHoy = [];
  fetchMock = vi.fn(async (resource: string, init?: RequestInit) => {
    const correctionMatch = resource.match(/\/clientes\/3\/registros-existencias\/(\d+)\/correcciones$/);
    if (correctionMatch && init?.method === 'POST') {
      if (correctionFailure) return json({ message: correctionFailure }, 409);
      const payload = JSON.parse(String(init.body)) as { existencias: { saborId: number; presentacionId: number; cantidad: number }[] };
      const id = 20 + ++correctionCount;
      const previous = historicalDetails.get(Number(correctionMatch[1]))!;
      const detalles = payload.existencias.map((item) => {
        const label = previous.find((detail) => detail.saborId === item.saborId && detail.presentacionId === item.presentacionId)!;
        return { ...item, registroExistenciasId: id, sabor: label.sabor, presentacion: label.presentacion };
      });
      historicalDetails.set(id, detalles);
      visitasDeHoy = visitasDeHoy.map((item) => item.id === 11 ? { ...item, registroVigenteId: id } : item);
      const detallesPedido = payload.existencias.flatMap((existencia) => {
        const objetivo = stock.find((item) => item.saborId === existencia.saborId && item.presentacionId === existencia.presentacionId)!;
        const faltante = Math.max(objetivo.cantidad - existencia.cantidad, 0);
        return faltante ? [{ pedidoProduccionId: id + 100, saborId: existencia.saborId,
          presentacionId: existencia.presentacionId, cantidadSugerida: faltante, cantidadSolicitada: faltante,
          sabor: objetivo.sabor, presentacion: objetivo.presentacion }] : [];
      });
      return json({ id, clienteId: 3, repartidorId: 1, visitaClienteId: 11,
        corrigeRegistroExistenciasId: Number(correctionMatch[1]), corregidoPorRegistroExistenciasId: null, vigente: true,
        cliente: { id: 3, nombre: cliente.nombre }, repartidor: { id: 1, nombre: repartidor.nombre },
        createdAt: '2026-09-23T12:01:00.000Z', detalles,
        movimiento: { id: id + 200, tipo: 'REGISTRO_EXISTENCIAS' }, requiereProduccion: detallesPedido.length > 0,
        pedidoProduccion: detallesPedido.length ? { id: id + 100, clienteId: 3, repartidorId: 1,
          registroExistenciasId: id, estado: 'VIGENTE', detalles: detallesPedido,
          movimiento: { id: id + 300, tipo: 'PEDIDO_PRODUCCION' } } : null }, 201);
    }
    if (/\/clientes\/(3|4)\/visitas$/.test(resource) && init?.method === 'POST') {
      if (delayedArrival) return delayedArrival;
      if (arrivalFailure) return json({ message: arrivalFailure }, 500);
      const selectedClient = clientes.find((item) => resource.endsWith(`/clientes/${item.id}/visitas`))!;
      const payload = JSON.parse(String(init.body)) as { repartidorId: number };
      const visita: VisitaHoy = { id: arrivalId++, clienteId: selectedClient.id, repartidorId: payload.repartidorId,
        llegadaAt: '2026-09-30T14:00:00.000Z', fecha: '2026-09-30', numeroDelDia: 1, estado: 'LLEGADA', registroVigenteId: null, entregaVigenteId: null };
      visitasDeHoy.push(visita);
      return json({ ...visita, retomada: false }, 201);
    }
    if (resource.includes('/solicitudes/')) return json({ estado: 'SIN_CONFIRMAR' });
    if (/\/clientes\/(3|4)\/registros-existencias$/.test(resource) && init?.method === 'POST') {
      if (delayedSave) return delayedSave;
      if (saveNetworkFailure) throw new TypeError('Failed to fetch');
      if (saveFailure) return json({ message: saveFailure }, 400);
      const payload = JSON.parse(String(init.body)) as { repartidorId: number; visitaClienteId: number; existencias: unknown[] };
      const selectedClient = clientes.find((item) => resource.endsWith(`/clientes/${item.id}/registros-existencias`))!;
      const selectedStock = selectedClient.id === 3 ? stock : stockB;
      const detalles = (payload.existencias as { saborId: number; presentacionId: number; cantidad: number }[]).map((item) => {
        const label = selectedStock.find((row) => row.saborId === item.saborId && row.presentacionId === item.presentacionId)!;
        return { ...item, registroExistenciasId: 19, sabor: label.sabor, presentacion: label.presentacion };
      });
      historicalDetails.set(19, detalles);
      visitasDeHoy = visitasDeHoy.map((item) => item.id === payload.visitaClienteId ? { ...item, estado: 'LEVANTADA', registroVigenteId: 19 } : item);
      const detallesPedido = (payload.existencias as { saborId: number; presentacionId: number; cantidad: number }[])
        .flatMap((existencia) => {
          const objetivo = selectedStock.find((item) => item.saborId === existencia.saborId
            && item.presentacionId === existencia.presentacionId)!;
          const faltante = Math.max(objetivo.cantidad - existencia.cantidad, 0);
          return faltante ? [{ pedidoProduccionId: 20, saborId: existencia.saborId,
            presentacionId: existencia.presentacionId, cantidadSugerida: faltante, cantidadSolicitada: faltante,
            sabor: objetivo.sabor, presentacion: objetivo.presentacion }] : [];
        });
      return json({ id: 19, clienteId: selectedClient.id, repartidorId: payload.repartidorId, visitaClienteId: payload.visitaClienteId,
        corrigeRegistroExistenciasId: null, corregidoPorRegistroExistenciasId: null, vigente: true,
        cliente: { id: selectedClient.id, nombre: selectedClient.nombre }, repartidor: { id: 1, nombre: repartidor.nombre },
        createdAt: '2026-09-23T12:00:00.000Z', detalles,
        movimiento: { id: 30, tipo: 'REGISTRO_EXISTENCIAS' }, requiereProduccion: detallesPedido.length > 0,
        pedidoProduccion: detallesPedido.length ? { id: 20, clienteId: selectedClient.id,
          repartidorId: payload.repartidorId, registroExistenciasId: 19, estado: 'VIGENTE', detalles: detallesPedido,
          movimiento: { id: 31, tipo: 'PEDIDO_PRODUCCION' } } : null }, 201);
    }
    if (init?.method && init.method !== 'GET') return json({ message: 'Método no permitido' }, 405);
    const hoyMatch = resource.match(/\/clientes\/(\d+)\/visitas\/hoy\?repartidorId=1$/);
    if (hoyMatch) return json({ fecha: '2026-09-30', timezone: 'America/Mexico_City', ahora: '2026-09-30T14:00:00.000Z', terminaAt: '2026-10-01T06:00:00.000Z',
      diaAnterior: { fecha: '2026-09-29', limite: '2026-09-30T12:00:00.000Z', visitas: [] }, visitas: visitasDeHoy.filter((item) => item.clienteId === Number(hoyMatch[1])) });
    if (resource.endsWith('/repartidores?activo=true')) {
      return fail === 'repartidores' ? json({ message: 'Sin conexión' }, 503) : json(repartidores);
    }
    if (resource.endsWith('/clientes?activo=true')) {
      return fail === 'clientes' ? json({ message: 'Sin conexión' }, 503) : json(clientes);
    }
    if (resource.endsWith('/clientes/3/surtido-operativo')) {
      if (delayedStock) return delayedStock;
      return fail === 'stock' ? json({ message: 'Sin conexión' }, 503) : json(stock);
    }
    if (resource.endsWith('/clientes/4/surtido-operativo')) return delayedStockB ?? json(stockB);
    return json({ message: 'No encontrado' }, 404);
  });
  vi.stubGlobal('fetch', withCsrfMock(fetchMock));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('inicio de Repartidor', () => {
  it('usa la ficha vinculada sin pedir selección al perfil REPARTIDOR', async () => {
    await renderFlow({ id: 7, username: 'driver', nombre: 'Cuenta Jonathan', repartidorId: 1,
      roles: ['REPARTIDOR'], permissions: ['auth:session', 'reparto:operate'] });
    expect(container.textContent).toContain('Repartidor: Jonathan');
    expect(container.textContent).not.toContain('¿Quién realiza la visita?');
    expect(container.querySelector('button[aria-label="Seleccionar repartidor Jonathan"]')).toBeNull();
    expect(container.textContent).toContain('Selecciona la tienda');
    expect(container.textContent).not.toContain('Cambiar repartidor');
    expect([...container.querySelectorAll('button')].some((button) => button.textContent?.includes('Cambiar repartidor'))).toBe(false);
  });

  it('explica cómo resolver una cuenta REPARTIDOR sin ficha vinculada', async () => {
    await renderFlow({ id: 8, username: 'unlinked', nombre: 'Cuenta sin ficha', repartidorId: null,
      roles: ['REPARTIDOR'], permissions: ['auth:session', 'reparto:operate'] });
    expect(container.textContent).toContain('Tu cuenta no tiene una ficha vinculada');
    expect(container.textContent).toContain('Pide a un administrador');
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/repartidores'))).toBe(false);
  });

  it('muestra solo repartidores activos y mantiene la navegación separada', async () => {
    repartidores.push({ ...repartidor, id: 2, nombre: 'Inactivo', activo: false });
    await renderFlow();
    expect(container.textContent).toContain('Ruta de reparto');
    expect(button('Seleccionar repartidor Jonathan')).toBeTruthy();
    expect(container.textContent).not.toContain('Inactivo');
    expect(container.querySelector('nav[aria-label="Navegación de Administrador"]')).toBeNull();
    expect(container.textContent).not.toContain('Sucursales');
    expect(container.textContent).not.toContain('Nuevo repartidor');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/repartidores?activo=true');
  });

  it('selecciona repartidor y cliente activos, y muestra el surtido operativo de solo lectura', async () => {
    clientes.push({ ...cliente, id: 4, nombre: 'Tienda inactiva', activo: false });
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    expect(container.textContent).toContain('Selecciona la tienda');
    expect(document.activeElement?.id).toBe('seleccionar-cliente');
    expect(container.textContent).toContain('5551234567');
    expect(container.textContent).toContain('Calle Norte 12');
    expect(container.textContent).not.toContain('Tienda inactiva');
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/clientes?activo=true')).toBe(true);
    await click('Seleccionar tienda Punto Fresco');
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/clientes/3/surtido-operativo')).toBe(true);
    expect(document.activeElement?.id).toBe('resumen-surtido');
    expect(container.textContent).toContain('Surtido de Punto Fresco');
    expect(container.textContent).toContain('Fresa');
    expect(container.textContent).toContain('1 litro');
    expect(container.textContent).toContain('1/2 litro');
    expect(container.textContent).toContain('0 envases');
    expect(container.textContent).toContain('6 envases');
    expect(button('Continuar al levantamiento').disabled).toBe(true);
    await click('Llegué a la tienda');
    expect(container.textContent).toContain('Llegada registrada');
    expect(button('Continuar al levantamiento').disabled).toBe(false);
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/clientes/3/visitas') && init?.method === 'POST')).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/sabores/'))).toBe(false);
  });

  it('bloquea el levantamiento cuando el cliente no tiene surtido', async () => {
    stock = [];
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    expect(container.textContent).toContain('Sin surtido operativo');
    expect(container.textContent).toContain('No puede iniciarse el levantamiento');
    expect(button('Continuar al levantamiento').disabled).toBe(true);
  });

  it('registra una sola llegada, muestra la hora del servidor y espera antes de continuar', async () => {
    let resolveArrival!: (response: Response) => void;
    delayedArrival = new Promise<Response>((resolve) => { resolveArrival = resolve; });
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    expect(button('Continuar al levantamiento').disabled).toBe(true);
    await click('Llegué a la tienda');
    expect(button('Registrando llegada…').disabled).toBe(true);
    expect(button('Continuar al levantamiento').disabled).toBe(true);
    button('Registrando llegada…').click();
    const arrivals = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/clientes/3/visitas'));
    expect(arrivals).toHaveLength(1);
    expect(JSON.parse(String(arrivals[0][1].body))).toEqual({ repartidorId: 1, fecha: '2026-09-30', numeroDelDia: 1 });
    await act(async () => { resolveArrival(json({ id: 11, clienteId: 3, repartidorId: 1, llegadaAt: '2026-09-30T14:00:00.000Z', fecha: '2026-09-30',
      numeroDelDia: 1, estado: 'LLEGADA', registroVigenteId: null, entregaVigenteId: null, retomada: false }, 201)); });
    await flush();
    expect(container.textContent).toContain('Llegada registrada');
    expect(container.textContent).toContain('Punto Fresco');
    expect(container.textContent).toContain(new Date('2026-09-30T14:00:00.000Z').toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' }));
    expect(button('Continuar al levantamiento').disabled).toBe(false);
  });

  it('mantiene bloqueado el levantamiento si falla la llegada y permite reintentar', async () => {
    arrivalFailure = 'Fallo temporal';
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    await click('Llegué a la tienda');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Por verificar');
    expect(button('Continuar al levantamiento').disabled).toBe(true);
    arrivalFailure = null;
    await click('Llegué a la tienda');
    expect(container.textContent).toContain('Llegada registrada');
  });

  it('muestra loading mientras consulta el stock del cliente', async () => {
    let resolveStock!: (response: Response) => void;
    delayedStock = new Promise<Response>((resolve) => { resolveStock = resolve; });
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Cargando surtido');
    await act(async () => { resolveStock(json(stock)); });
    for (let index = 0; index < 3; index++) await flush();
    expect(container.textContent).toContain('Fresa');
  });

  it('muestra loading y permite reintentar errores de la API', async () => {
    let resolveRepartidores!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveRepartidores = resolve; }));
    await renderFlow();
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Cargando repartidores');
    await act(async () => { resolveRepartidores(json(repartidores)); });
    await flush();
    fail = 'clientes';
    await click('Seleccionar repartidor Jonathan');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('El sistema tuvo un problema');
    fail = null;
    await click('Reintentar');
    expect(button('Seleccionar tienda Punto Fresco')).toBeTruthy();
  });

  it('muestra loading del surtido y recupera un error sin perder las selecciones', async () => {
    fail = 'stock';
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('El sistema tuvo un problema');
    fail = null;
    await click('Reintentar');
    expect(container.textContent).toContain('Surtido de Punto Fresco');
    expect(container.textContent).toContain('Fresa');
  });

  it('conserva el repartidor al cambiar cliente y recupera la visita al volver a la tienda', async () => {
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    await click('Llegué a la tienda');
    expect(container.textContent).toContain('Llegada registrada');
    await click('← Cambiar tienda');
    expect(container.textContent).toContain('Repartidor: Jonathan');
    expect(button('Seleccionar tienda Punto Fresco')).toBeTruthy();
    await click('Seleccionar tienda Punto Fresco');
    expect(button('Continuar al levantamiento').disabled).toBe(false);
    expect(container.textContent).toContain('Llegada registrada');
    await click('← Cambiar repartidor');
    expect(button('Seleccionar repartidor Jonathan')).toBeTruthy();
    expect(container.textContent).not.toContain('Selecciona la tienda');
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    expect(button('Continuar al levantamiento').disabled).toBe(false);
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith('/clientes/3/visitas') && init?.method === 'POST')).toHaveLength(1);
  });

  it('no muestra el surtido de A mientras carga el surtido de B', async () => {
    clientes.push({ ...cliente, id: 4, nombre: 'Punto Sur', direccion: 'Calle Sur 5' });
    stockB = [{ ...stockBase, clienteId: 4, saborId: 8, cantidad: 3,
      sabor: { id: 8, nombre: 'Nuez', activo: true } }];
    let resolveB!: (response: Response) => void;
    delayedStockB = new Promise<Response>((resolve) => { resolveB = resolve; });
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    expect(container.textContent).toContain('Fresa');
    await click('← Cambiar tienda');
    await click('Seleccionar tienda Punto Sur');
    expect(container.textContent).toContain('Surtido de Punto Sur');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Cargando surtido');
    expect(container.textContent).not.toContain('Fresa');
    await act(async () => { resolveB(json(stockB)); });
    await flush();
    expect(container.textContent).toContain('Nuez');
    expect(container.textContent).not.toContain('Fresa');
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/clientes/4/surtido-operativo')).toBe(true);
  });

  it('considera surtido configurado cuando todas las cantidades son cero', async () => {
    stock = [stockBase, { ...medioLitro, cantidad: 0 }];
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    expect(container.textContent).not.toContain('Sin surtido operativo');
    expect(container.textContent).toContain('1 litro');
    expect(container.textContent).toContain('1/2 litro');
    expect(container.textContent?.match(/0 envases/g)).toHaveLength(2);
    expect(button('Continuar al levantamiento').disabled).toBe(true);
    await click('Llegué a la tienda');
    expect(button('Continuar al levantamiento').disabled).toBe(false);
  });

  it('identifica cada cliente con nombre y dirección para tecnologías de apoyo', async () => {
    await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    expect(button('Seleccionar tienda Punto Fresco').getAttribute('aria-label')).toContain('Dirección: Calle Norte 12');
  });

  it('captura todas las combinaciones, incluido cero, y confirma el snapshot', async () => {
    await openCapture();
    const linksToHome = () => [...container.querySelectorAll<HTMLAnchorElement>('a[href="/"]')];
    expect(linksToHome().some((link) => link.textContent?.trim() === 'Volver al inicio')).toBe(false);
    expect(container.textContent).toContain('Objetivo: 0 envases');
    expect(container.querySelectorAll('input[type="number"]')).toHaveLength(2);
    await enter('Fresa · 1 litro', '0');
    await enter('Fresa · 1/2 litro', '4');
    await save('Guardar existencias');
    const post = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/clientes/3/registros-existencias') && init?.method === 'POST');
    expect(post).toBeTruthy();
    expect(JSON.parse(String(post![1].body))).toEqual({ repartidorId: 1, visitaClienteId: 11, claveSolicitud: expect.any(String), existencias: [
      { saborId: 7, presentacionId: 1, cantidad: 0 },
      { saborId: 7, presentacionId: 2, cantidad: 4 },
    ] });
    expect(container.textContent).toContain('Registro de existencias guardado correctamente');
    expect(container.textContent).toContain('Combinaciones registradas: 2');
    expect(container.textContent).toContain('Jonathan');
    expect(container.textContent).toContain('Punto Fresco');
    expect(container.textContent).toContain('Pedido de producción generado');
    expect(container.textContent).toContain('Fresa · 1/2 litro');
    expect(container.textContent).toContain('2 envases');
    expect(container.textContent).not.toContain('Generar pedido');
    expect(container.textContent).not.toContain('Enviar a producción');
    expect(container.querySelectorAll('input[type="number"]')).toHaveLength(0);
    const homeLink = linksToHome().find((link) => link.textContent?.trim() === 'Volver al inicio');
    expect(homeLink).toBeTruthy();
    expect([...container.querySelectorAll('button')].some((button) => button.textContent?.trim() === 'Elegir otra tienda')).toBe(true);
    const postCount = fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST').length;
    await act(async () => homeLink?.click());
    await flush();
    // Sin pendientes que resolver, el inicio lleva de vuelta al primer paso del reparto.
    expect(container.textContent).toContain('¿Quién realiza la visita?');
    expect(container.textContent).toContain('Admin Demo');
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST')).toHaveLength(postCount);
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes('/auth/logout') && init?.method === 'POST')).toBe(false);
  });

  it('lets the courier choose another store after a confirmed record without resubmitting', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '0');
    await enter('Fresa · 1/2 litro', '0');
    await save('Guardar existencias');
    const before = fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST').length;
    await click('Elegir otra tienda');
    expect(container.textContent).toContain('Selecciona la tienda');
    expect(container.textContent).toContain('Repartidor:');
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST')).toHaveLength(before);
  });

  it('permite revisar y volver a editar antes de confirmar el registro', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '6');
    await enter('Fresa · 1/2 litro', '0');
    await click('Revisar registro');
    expect(container.textContent).toContain('A registrar: 6 envases');
    expect(container.textContent).toContain('0 (sin existencia)');
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/registros-existencias') && init?.method === 'POST')).toBe(false);
    await click('Volver a editar');
    expect((container.querySelectorAll<HTMLInputElement>('input[type="number"]')[0]).value).toBe('6');
    await save();
    expect(container.textContent).toContain('Registro de existencias guardado correctamente');
  });

  it('confirma que no se requiere producción cuando el objetivo está cubierto', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '3');
    await enter('Fresa · 1/2 litro', '6');
    await save('Guardar existencias');
    expect(container.textContent).toContain('Existencias guardadas');
    expect(container.textContent).toContain('Esta tienda no requiere producción.');
    expect(container.textContent).not.toContain('Pedido enviado automáticamente');
  });

  it('descarta la captura de A al cambiar a B y envía solo las combinaciones de B', async () => {
    clientes.push({ ...cliente, id: 4, nombre: 'Punto Sur', direccion: 'Calle Sur 5' });
    stockB = [{ ...stockBase, clienteId: 4, saborId: 8, cantidad: 3,
      sabor: { id: 8, nombre: 'Nuez', activo: true } }];
    await openCapture();
    await enter('Fresa · 1 litro', '9');
    await enter('Fresa · 1/2 litro', '4');
    await click('← Cambiar tienda');
    await click('Salir y descartar');
    await click('Seleccionar tienda Punto Sur');
    expect(container.textContent).not.toContain('Fresa');
    expect(container.textContent).toContain('Nuez');
    expect(button('Continuar al levantamiento').disabled).toBe(true);
    await click('Llegué a la tienda');
    await click('Continuar al levantamiento');
    expect(container.querySelectorAll('input[type="number"]')).toHaveLength(1);
    expect((container.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('');
    expect(container.textContent).not.toContain('Fresa');
    await enter('Nuez · 1 litro', '2');
    await save('Guardar existencias');
    const posts = fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe('/api/clientes/4/registros-existencias');
    expect(JSON.parse(String(posts[0][1].body))).toEqual({ repartidorId: 1, visitaClienteId: 12, claveSolicitud: expect.any(String), existencias: [
      { saborId: 8, presentacionId: 1, cantidad: 2 },
    ] });
    expect(container.textContent).toContain('Registro de existencias guardado correctamente');
    expect(container.textContent).toContain('Punto Sur');
  });

  it('rechaza un campo vacío y una cantidad negativa antes de llamar a la API', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '0');
    await save('Guardar existencias');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('campo vacío no equivale a cero');
    expect(container.querySelector('input[aria-invalid="true"]')).toBeTruthy();
    await enter('Fresa · 1/2 litro', '-1');
    await save('Guardar existencias');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('entero no negativo');
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST')).toBe(false);
  });

  it('muestra guardado en curso y error del backend sin perder las cantidades', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '3');
    await enter('Fresa · 1/2 litro', '0');
    let resolveSave!: (response: Response) => void;
    delayedSave = new Promise<Response>((resolve) => { resolveSave = resolve; });
    await save('Guardar existencias');
    expect(button('Guardando registro…').disabled).toBe(true);
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST')).toHaveLength(1);
    await act(async () => { resolveSave(json({ message: 'Fallo del servidor' }, 500)); });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Por verificar: no sabemos si tu levantamiento quedó guardado');
    expect((container.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('3');
  });

  it('ante pérdida de respuesta conserva valores, informa resultado incierto y no reenvía', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '3');
    await enter('Fresa · 1/2 litro', '0');
    saveNetworkFailure = true;
    await save('Guardar existencias');
    const posts = fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('todavía no aparece en el sistema');
    const inputs = [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    expect(inputs.map((input) => input.value)).toEqual(['3', '0']);
    await flush();
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/registros-existencias') && init?.method === 'POST')).toHaveLength(1);
  });

  it('preserva la captura y bloquea el guardado si cambia el surtido remoto', async () => {
    const queryClient = await renderFlow();
    await click('Seleccionar repartidor Jonathan');
    await click('Seleccionar tienda Punto Fresco');
    await click('Llegué a la tienda');
    await click('Continuar al levantamiento');
    await enter('Fresa · 1 litro', '5');
    stock = [stockBase];
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['surtido-operativo', 3] }); });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('configuración del surtido cambió');
    expect((container.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('5');
    expect(button('Revisar registro').disabled).toBe(true);
    await click('Recargar levantamiento');
    await click('Salir y descartar');
    expect(container.querySelectorAll('input[type="number"]')).toHaveLength(0);
  });

  it('explica el conflicto del backend cuando el surtido cambió antes del POST', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '1');
    await enter('Fresa · 1/2 litro', '2');
    saveFailure = 'El surtido operativo cambió. Recarga el levantamiento antes de guardar.';
    await save('Guardar existencias');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('configuración del surtido cambió');
    expect(button('Confirmar y guardar registro').disabled).toBe(true);
  });

  it('precarga existencias, corrige solo cantidades y usa el nuevo registro en correcciones sucesivas', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '0');
    await enter('Fresa · 1/2 litro', '4');
    await save('Guardar existencias');
    await click('Corregir existencias');
    const inputs = [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    expect(inputs.map((input) => input.value)).toEqual(['0', '4']);
    expect(container.textContent).toContain('Objetivo actual: 6 envases');
    expect(container.querySelectorAll('input')).toHaveLength(2);
    expect(button('Revisar registro').disabled).toBe(false);
    await enter('Fresa · 1/2 litro', '0');
    await save('Guardar corrección');
    const first = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/19/correcciones'));
    expect(first?.[1].method).toBe('POST');
    expect(JSON.parse(String(first?.[1].body))).toEqual({ claveSolicitud: expect.any(String), existencias: [
      { saborId: 7, presentacionId: 1, cantidad: 0 },
      { saborId: 7, presentacionId: 2, cantidad: 0 },
    ] });
    expect(container.textContent).toContain('Corrección guardada correctamente');
    expect(container.textContent).toContain('Pedido actualizado para producción');
    await click('Corregir existencias');
    expect([...container.querySelectorAll<HTMLInputElement>('input[type="number"]')].map((input) => input.value)).toEqual(['0', '0']);
    await enter('Fresa · 1/2 litro', '6');
    await save('Guardar corrección');
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/21/correcciones'))).toBe(true);
    expect(container.textContent).toContain('Corrección guardada correctamente');
    expect(container.textContent).toContain('Esta tienda no requiere producción.');
  });

  it.each([
    { caso: 'se eliminó una combinación', current: [stockBase], changed: true },
    { caso: 'se añadió una combinación', current: [stockBase, medioLitro, {
      ...stockBase, saborId: 8, sabor: { id: 8, nombre: 'Nuez', activo: true }, cantidad: 5,
    }], changed: true },
    { caso: 'se eliminó una combinación y se añadió otra', current: [stockBase, {
      ...stockBase, saborId: 8, sabor: { id: 8, nombre: 'Nuez', activo: true }, cantidad: 5,
    }], changed: true },
    { caso: 'solo cambió el orden', current: [medioLitro, stockBase], changed: false },
  ])('conserva las filas históricas cuando $caso', async ({ current, changed }) => {
    const queryClient = await openCapture();
    await enter('Fresa · 1 litro', '7');
    await enter('Fresa · 1/2 litro', '3');
    await save('Guardar existencias');
    stock = current;
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['surtido-operativo', 3] }); });
    await click('Corregir existencias');
    const labels = [...container.querySelectorAll<HTMLLabelElement>('label[for^="existencia-"]')].map((label) => label.textContent);
    expect(labels).toEqual(['Fresa · 1 litro', 'Fresa · 1/2 litro']);
    expect([...container.querySelectorAll<HTMLInputElement>('input[type="number"]')].map((input) => input.value)).toEqual(['7', '3']);
    expect(container.textContent).not.toContain('Nuez');
    expect(button('Revisar registro').disabled).toBe(changed);
    expect(container.textContent?.includes('Este registro no puede corregirse con la configuración actual.')).toBe(changed);
    if (current.length === 1 || (changed && current.length === 2)) {
      expect(container.textContent).toContain('Objetivo actual: no disponible');
    }
  });

  it('rechaza vacío y negativos en una corrección y muestra conflictos 409 sin perder la captura', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '0');
    await enter('Fresa · 1/2 litro', '4');
    await save('Guardar existencias');
    await click('Corregir existencias');
    await enter('Fresa · 1/2 litro', '');
    await save('Guardar corrección');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('campo vacío');
    await enter('Fresa · 1/2 litro', '-1');
    await save('Guardar corrección');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('entero no negativo');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/correcciones'))).toHaveLength(0);
    await enter('Fresa · 1/2 litro', '0');
    correctionFailure = 'Este levantamiento ya fue corregido. Recarga la información antes de continuar.';
    await save('Guardar corrección');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('ya fue corregido');
    expect((container.querySelectorAll<HTMLInputElement>('input[type="number"]')[1]).value).toBe('0');
  });

  it('muestra un pedido nuevo cuando el levantamiento original no necesitaba producción', async () => {
    await openCapture();
    await enter('Fresa · 1 litro', '0');
    await enter('Fresa · 1/2 litro', '6');
    await save('Guardar existencias');
    expect(container.textContent).toContain('Esta tienda no requiere producción.');
    await click('Corregir existencias');
    await enter('Fresa · 1/2 litro', '3');
    await save('Guardar corrección');
    expect(container.textContent).toContain('Corrección guardada correctamente');
    expect(container.textContent).toContain('Pedido de producción generado');
    expect(container.textContent).toContain('3 envases');
  });
});
