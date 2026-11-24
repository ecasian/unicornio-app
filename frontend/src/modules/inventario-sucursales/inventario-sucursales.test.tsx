// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubGeolocation, withCsrfMock } from '../../test-utils';
import { CapturaInventarioPage } from './CapturaInventarioPage';
import { CierreComprobantePage } from './CierreQrPage';
import { ConsultaInventarioPage } from './ConsultaInventarioPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
let report: Record<string, unknown> | null;
let previous: Record<string, unknown> | null;
const catalogs = { fecha: '2026-11-06', timezone: 'America/Mexico_City', sucursales: [{ id: 1, nombre: 'Centro', horarios: { MATUTINO: '08:00–14:30', VESPERTINO: '16:30–21:00' }, sabores: [{ id: 2, nombre: 'Fresa' }, { id: 3, nombre: 'Nuez' }] }, { id: 4, nombre: 'Sin surtido', horarios: null, sabores: [] }], sabores: [{ id: 2, nombre: 'Fresa' }, { id: 3, nombre: 'Nuez' }] };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

function setValue(input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLInputElement ? HTMLInputElement.prototype
    : input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  stubGeolocation();
  calls = []; report = null; previous = null;
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.endsWith('/inventario-sucursales/captura')) return json(catalogs);
    if (url.includes('/inventario-sucursales/reporte?')) return json({ fecha: '2026-11-06', reporte: report, versionesAnteriores: previous ? [previous] : [] });
    if (url.endsWith('/inventario-sucursales/reportes') && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { sucursalId: number; fecha: string; turno: string; detalles: { saborId: number; litros: string }[] };
      report = { id: 5, sucursalId: body.sucursalId, turno: body.turno, fecha: body.fecha, estado: 'BORRADOR', confirmadoAt: null, createdAt: '2026-11-06T18:00:00.000Z', updatedAt: '2026-11-06T18:00:00.000Z', detalles: body.detalles.map((item) => ({ ...item, sabor: catalogs.sabores.find((sabor) => sabor.id === item.saborId)?.nombre })) };
      return json(report);
    }
    if (url.endsWith('/reportes/5/correcciones')) {
      const body = JSON.parse(String(init?.body)) as { detalles: { saborId: number; litros: string }[]; motivo: string };
      previous = { ...report!, estado: 'SUSTITUIDO' };
      report = { ...report!, id: 6, corrigeReporteId: 5, motivoCorreccion: body.motivo, confirmadoPor: { id: 1, nombre: 'Dueña' }, detalles: body.detalles.map((item) => ({ ...item, sabor: item.saborId === 2 ? 'Fresa' : 'Nuez' })) };
      return json(report, 201);
    }
    if (url.endsWith('/reportes/5/confirmacion')) { report = { ...report!, estado: 'CONFIRMADO', confirmadoAt: '2026-11-06T20:00:00.000Z' }; return json(report); }
    if (url.endsWith('/inventario-sucursales') || url.includes('/inventario-sucursales?')) return json({ fecha: '2026-11-06', turno: new URL(url, 'http://local').searchParams.get('turno') || 'MATUTINO', timezone: catalogs.timezone, ultimoInventarioConfirmadoPorSucursal: [{ sucursalId: 1, sucursal: 'Centro', activo: true, reporte: null }], historicosAnterioresSinTurno: [], sucursalesPendientes: [{ id: 2, nombre: 'Norte', activo: true }], sucursales: [{ id: 4, sucursalId: 1, sucursal: 'Centro', fecha: '2026-11-06', estado: 'CONFIRMADO', confirmadoAt: '2026-11-06T20:00:00.000Z', createdAt: '2026-11-06T18:00:00.000Z', updatedAt: '2026-11-06T20:00:00.000Z', detalles: [{ saborId: 2, sabor: 'Fresa', litros: '0.5' }] }], consolidado: [{ saborId: 2, sabor: 'Fresa', litros: '0.5' }] });
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('Inventario por turno de sucursales UX', () => {
  const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === text) as HTMLButtonElement | undefined;
  const litros = (sabor: string) => container.querySelector(`input[aria-label="Litros de ${sabor}"]`) as HTMLInputElement;
  const openCentro = async (outletUser?: Record<string, unknown>) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const page = <CapturaInventarioPage />;
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>
      {outletUser ? <Routes><Route element={<Outlet context={outletUser} />}><Route path="/" element={page} /></Route></Routes> : page}
    </MemoryRouter></QueryClientProvider>));
    await flush(); await flush();
    await act(async () => setValue(([...container.querySelectorAll('select')] as HTMLSelectElement[])[0], 'MATUTINO'));
    await act(async () => setValue(([...container.querySelectorAll('select')] as HTMLSelectElement[])[1], '1'));
    await flush(); await flush();
  };

  it('shows one row per branch flavor, saves a partial draft and confirms only when every flavor is saved', async () => {
    await openCentro();
    expect(calls[0].url).toMatch(/\/inventario-sucursales\/captura$/);
    expect((container.querySelector('input[type="date"]') as HTMLInputElement).value).toBe('2026-11-06');
    expect(container.textContent).toContain('Horario informativo: 08:00–14:30');
    expect(container.textContent).toContain('La captura permanece disponible fuera de horario.');
    expect(button('Agregar sabor')).toBeUndefined();
    await act(async () => setValue(litros('Fresa'), '2.5'));
    await act(async () => button('Guardar borrador')!.click()); await flush(); await flush();
    const put = calls.find((call) => call.url.endsWith('/inventario-sucursales/reportes') && call.init?.method === 'PUT');
    expect(JSON.parse(String(put?.init?.body))).toMatchObject({ fecha: '2026-11-06', sucursalId: 1, turno: 'MATUTINO', detalles: [{ saborId: 2, litros: '2.5' }] });
    expect(container.textContent).toContain('Borrador editable');
    expect(button('Confirmar inventario')!.disabled).toBe(true);
    expect(container.textContent).toContain('captura y guarda los litros de todos los sabores (1 de 2)');
    await act(async () => setValue(litros('Nuez'), '0'));
    expect(button('Confirmar inventario')!.disabled).toBe(true);
    await act(async () => button('Guardar borrador')!.click()); await flush(); await flush();
    const latestPut = calls.filter((call) => call.url.endsWith('/inventario-sucursales/reportes') && call.init?.method === 'PUT').at(-1);
    expect(JSON.parse(String(latestPut?.init?.body)).detalles).toEqual([{ saborId: 2, litros: '2.5' }, { saborId: 3, litros: '0' }]);
    await flush();
    expect(button('Confirmar inventario')!.disabled).toBe(false);
    await act(async () => button('Confirmar inventario')!.click()); await flush(); await flush();
    expect(container.textContent).toContain('Confirmado · inmutable');
    expect(container.textContent).toContain('Inventario confirmado y conservado en el historial.');
    expect(container.querySelector('a[href*="/inventario-sucursales/consulta?fecha=2026-11-06&turno=MATUTINO&sucursalId=1#inventario-sucursal-1"]')?.textContent).toContain('Consultar este inventario');
    expect(litros('Fresa').disabled).toBe(true);
    expect(button('Corregir cierre')).toBeUndefined();
  });

  it('rejects invalid liters before saving', async () => {
    await openCentro();
    await act(async () => setValue(litros('Fresa'), '-1'));
    expect(container.textContent).toContain('Usa litros no negativos con hasta tres decimales.');
    expect(button('Guardar borrador')!.disabled).toBe(true);
  });

  it('blocks capture when the branch has no configured flavors', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><CapturaInventarioPage /></MemoryRouter></QueryClientProvider>));
    await flush(); await flush();
    await act(async () => setValue(([...container.querySelectorAll('select')] as HTMLSelectElement[])[0], 'MATUTINO'));
    await act(async () => setValue(([...container.querySelectorAll('select')] as HTMLSelectElement[])[1], '4'));
    await flush(); await flush();
    expect(container.textContent).toContain('Esta sucursal no tiene sabores configurados');
    expect(button('Guardar borrador')).toBeUndefined();
  });

  it('lets an owner correct a confirmed closure as a new version with a reason and keeps the history', async () => {
    report = { id: 5, sucursalId: 1, turno: 'MATUTINO', fecha: '2026-11-06', estado: 'CONFIRMADO', confirmadoAt: '2026-11-06T20:00:00.000Z', confirmadoPor: { id: 9, nombre: 'Ana' }, createdAt: '2026-11-06T18:00:00.000Z', updatedAt: '2026-11-06T20:00:00.000Z', detalles: [{ saborId: 2, sabor: 'Fresa', litros: '2.5' }, { saborId: 3, sabor: 'Nuez', litros: '0' }] };
    await openCentro({ id: 1, username: 'duena', nombre: 'Dueña', repartidorId: null, roles: ['ADMIN_GENERAL'], permissions: ['inventario-sucursales:manage', 'inventario-sucursales:correct'] });
    expect(container.textContent).toContain('Confirmó Ana.');
    await act(async () => button('Corregir cierre')!.click());
    expect(litros('Fresa').disabled).toBe(false);
    expect(litros('Fresa').value).toBe('2.5');
    await act(async () => setValue(litros('Fresa'), '1.25'));
    expect(button('Guardar corrección')!.disabled).toBe(true);
    await act(async () => setValue(container.querySelector('textarea') as HTMLTextAreaElement, 'Conteo equivocado de fresa'));
    expect(button('Guardar corrección')!.disabled).toBe(false);
    await act(async () => button('Guardar corrección')!.click()); await flush(); await flush();
    const post = calls.find((call) => call.url.endsWith('/reportes/5/correcciones'));
    expect(JSON.parse(String(post?.init?.body))).toEqual({ detalles: [{ saborId: 2, litros: '1.25' }, { saborId: 3, litros: '0' }], motivo: 'Conteo equivocado de fresa' });
    await flush();
    expect(container.textContent).toContain('Confirmado · versión corregida');
    expect(container.textContent).toContain('Corrigió Dueña.');
    expect(container.textContent).toContain('Motivo de la corrección: Conteo equivocado de fresa');
    expect(container.textContent).toContain('Versiones anteriores (1)');
    expect(container.textContent).toContain('Confirmó Ana');
  });

  it('uses the capturist assigned branch without offering a branch selector', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>
      <Routes><Route element={<Outlet context={{ sucursalId: 1 }} />}><Route path="/" element={<CapturaInventarioPage />} /></Route></Routes>
    </MemoryRouter></QueryClientProvider>));
    await flush(); await flush();
    expect(container.textContent).toContain('Sucursal: Centro');
    expect(container.querySelectorAll('select')).toHaveLength(1);
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, 'VESPERTINO'));
    await flush(); await flush();
    expect(calls.some(({ url }) => url.includes('/reporte?sucursalId=1&fecha=2026-11-06&turno=VESPERTINO'))).toBe(true);
  });

  it('opens the selected branch inventory with the same date and shift after reload', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/inventario-sucursales/consulta?fecha=2026-11-06&turno=MATUTINO&sucursalId=1#inventario-sucursal-1']}><ConsultaInventarioPage /></MemoryRouter></QueryClientProvider>));
    await flush(); await flush();
    expect((container.querySelector('input[type="date"]') as HTMLInputElement).value).toBe('2026-11-06');
    expect((container.querySelector('select') as HTMLSelectElement).value).toBe('MATUTINO');
    expect(calls.some((call) => call.url.includes('fecha=2026-11-06') && call.url.includes('turno=MATUTINO'))).toBe(true);
    expect(document.activeElement).toBe(container.querySelector('#inventario-sucursal-1'));
  });

  it('shows pending branches and confirmed totals without assigning zero to absent flavors', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><ConsultaInventarioPage /></MemoryRouter></QueryClientProvider>));
    await flush();
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, 'MATUTINO'));
    await flush(); await flush();
    expect(calls.some((call) => call.url.includes('/inventario-sucursales?turno=MATUTINO'))).toBe(true);
    expect(container.textContent).toContain('Norte');
    expect(container.textContent).toContain('Centro');
    expect(container.textContent).toContain('0.5 L');
    expect(container.textContent).not.toContain('Nuez 0 L');
    expect(container.textContent).toContain('Solo incluye filas explícitas confirmadas');
    expect(container.textContent).toContain('Último inventario confirmado por sucursal');
  });
  it('shows the closure receipt with liters, clears the cache and survives a reload', async () => {
    sessionStorage.clear();
    const client = new QueryClient();
    client.setQueryData(['auth', 'session'], { id: 1 });
    const recibo = { sucursal: 'Carranza', turno: 'MATUTINO', fecha: '2026-11-20', confirmadoAt: '2026-11-20T16:00:00.000Z', detalles: [{ sabor: 'Fresa', litros: '3.5' }, { sabor: 'Nuez', litros: '0' }] };
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[{ pathname: '/cierre/comprobante', state: recibo }]}><CierreComprobantePage /></MemoryRouter></QueryClientProvider>));
    await flush();
    expect(container.textContent).toContain('Turno confirmado');
    expect(container.textContent).toContain('Sucursal: Carranza');
    expect(container.textContent).toContain('Fresa3.5 L');
    expect(client.getQueryData(['auth', 'session'])).toBeUndefined();
    await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter key="recarga" initialEntries={['/cierre/comprobante']}><CierreComprobantePage /></MemoryRouter></QueryClientProvider>));
    await flush();
    expect(container.textContent).toContain('Sucursal: Carranza');
    expect(container.textContent).not.toContain('Comprobante no disponible');
  });
});
