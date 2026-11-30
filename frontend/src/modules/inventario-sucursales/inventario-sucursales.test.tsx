// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { ConsultaInventarioPage } from './ConsultaInventarioPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === text) as HTMLButtonElement | undefined;

function setValue(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const reporte = (id: number, momento: 'APERTURA' | 'CIERRE', cajera: string, litros: Array<[number, string, string]>, extra: Record<string, unknown> = {}) => ({
  id, sucursalId: 1, sucursal: 'Centro', turno: 'MATUTINO', fecha: '2026-11-06', estado: 'CONFIRMADO', momento, turnoCajaId: 9, sinConexion: false,
  confirmadoAt: momento === 'APERTURA' ? '2026-11-06T14:05:00.000Z' : '2026-11-06T20:35:00.000Z', confirmadoPor: { id: 11, nombre: cajera },
  createdAt: '2026-11-06T14:05:00.000Z', updatedAt: '2026-11-06T14:05:00.000Z', corrigeReporteId: null, motivoCorreccion: null,
  detalles: litros.map(([saborId, sabor, l]) => ({ saborId, sabor, litros: l })), ...extra,
});
const resumen = {
  fecha: '2026-11-06', turno: 'MATUTINO', timezone: 'America/Mexico_City',
  sucursalesPendientes: [{ id: 2, nombre: 'Norte', activo: true }],
  sucursales: [reporte(21, 'CIERRE', 'Ana', [[2, 'Fresa', '18.5'], [3, 'Nuez', '8']])],
  conteos: [
    { ...reporte(20, 'APERTURA', 'Ana', [[2, 'Fresa', '20'], [3, 'Nuez', '8']]), cajera: { id: 11, nombre: 'Ana' }, inicial: false, diferenciaLitros: '0.000', diferencias: [{ saborId: 2, sabor: 'Fresa', litros: '0.000' }, { saborId: 3, sabor: 'Nuez', litros: '0.000' }] },
    { ...reporte(21, 'CIERRE', 'Ana', [[2, 'Fresa', '18.5'], [3, 'Nuez', '8']]), cajera: { id: 11, nombre: 'Ana' }, inicial: false, diferenciaLitros: '-0.500', diferencias: [{ saborId: 2, sabor: 'Fresa', litros: '-0.500' }, { saborId: 3, sabor: 'Nuez', litros: '0.000' }] },
  ],
  consolidado: [{ saborId: 2, sabor: 'Fresa', litros: '18.5' }, { saborId: 3, sabor: 'Nuez', litros: '8' }],
  ultimoInventarioConfirmadoPorSucursal: [{ sucursalId: 1, sucursal: 'Centro', activo: true, reporte: null }],
  historicosAnterioresSinTurno: [],
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.endsWith('/reportes/21/correcciones')) return json({ ...reporte(22, 'CIERRE', 'Dueña', [[2, 'Fresa', '18.6'], [3, 'Nuez', '8']]), corrigeReporteId: 21 }, 201);
    if (url.includes('/inventario-sucursales?')) return json(resumen);
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function render(permissions: string[], path = '/inventario-sucursales/consulta?turno=MATUTINO&fecha=2026-11-06') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Routes><Route element={<Outlet context={{ id: 1, nombre: 'Dueña', roles: ['ADMIN_GENERAL'], permissions }} />}><Route path="/inventario-sucursales/consulta" element={<ConsultaInventarioPage />} /></Route></Routes>
  </MemoryRouter></QueryClientProvider>));
  await flush();
}

describe('Inventarios por turno (conteos de la tablet)', () => {
  it('pide elegir un turno antes de consultar', async () => {
    await render(['inventario-sucursales:read'], '/inventario-sucursales/consulta');
    expect(container.textContent).toContain('Selecciona un turno');
    expect(calls.some((call) => call.url.includes('/inventario-sucursales?'))).toBe(false);
  });

  it('muestra cada conteo con la persona y su diferencia, el inventario del turno y las sucursales sin cierre', async () => {
    await render(['inventario-sucursales:read']);
    const conteos = [...container.querySelectorAll('article[aria-label^="Conteo de"]')].map((item) => item.getAttribute('aria-label'));
    expect(conteos).toEqual(['Conteo de apertura de Ana en Centro', 'Conteo de cierre de Ana en Centro']);
    expect(container.textContent).toContain('Diferencia contra lo esperado: -0.500 L');
    expect(container.textContent).toContain('(-0.500)');
    expect(container.textContent).toContain('Norte');
    expect(container.textContent).toContain('Cierre de caja');
    // Sin permiso de corrección no aparece el botón.
    expect(button('Corregir conteo')).toBeUndefined();
  });

  it('el administrador corrige un conteo con versión y motivo', async () => {
    await render(['inventario-sucursales:read', 'inventario-sucursales:correct']);
    const cierre = container.querySelector('article[aria-label="Conteo de cierre de Ana en Centro"]')!;
    await act(async () => ([...cierre.querySelectorAll('button')].find((b) => b.textContent === 'Corregir conteo') as HTMLButtonElement).click());
    const fresa = container.querySelector('input[aria-label="Litros corregidos de Fresa"]') as HTMLInputElement;
    await act(async () => { setValue(fresa, '18.6'); });
    expect(button('Guardar corrección')!.disabled).toBe(true);
    await act(async () => { setValue(container.querySelector('input[aria-label="Motivo de la corrección"]') as HTMLInputElement, 'Se contó mal la cubeta'); });
    await act(async () => button('Guardar corrección')!.click()); await flush();
    const enviado = calls.find((call) => call.url.endsWith('/reportes/21/correcciones'));
    expect(JSON.parse(String(enviado?.init?.body))).toEqual({ detalles: [{ saborId: 2, litros: '18.6' }, { saborId: 3, litros: '8' }], motivo: 'Se contó mal la cubeta' });
  });
});
