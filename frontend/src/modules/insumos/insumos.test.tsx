// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UBICACION_PRUEBA, stubGeolocation, withCsrfMock } from '../../test-utils';
import { InsumosCatalogoPage } from './InsumosCatalogoPage';
import { InventarioInsumosPage } from './InventarioInsumosPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
let inventario: unknown;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const field = <T extends HTMLElement>(label: string) => container.querySelector(`[aria-label="${label}"]`) as T;
const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement;
const body = (method: string, suffix: string) => JSON.parse(String([...calls].reverse().find((c) => c.init?.method === method && c.url.endsWith(suffix))?.init?.body));

function escribir(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

const envase = { id: 5, nombre: 'Envase de litro', piezasPorPaquete: 30, minimoProduccion: 100, activo: true, createdAt: '', updatedAt: 'a' };
const saldo = (piezas: number, bajoMinimo: boolean) => ({ insumoId: 5, insumo: 'Envase de litro', activo: true, piezasPorPaquete: 30, minimoProduccion: 100, piezas, bajoMinimo });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  inventario = { conteoInicialRegistrado: false, ultimoConteo: null, saldos: [saldo(0, false)], movimientos: [] };
  stubGeolocation();
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    const method = init?.method ?? 'GET';
    if (url.endsWith('/insumos') && method === 'POST') return json({ ...envase, id: 6, nombre: 'Vaso grande' }, 201);
    if (url.endsWith('/insumos/5')) return json({ ...envase, activo: false, updatedAt: 'b' });
    if (url.endsWith('/insumos')) return json([envase]);
    if (url.endsWith('/inventario-insumos/conteos')) return json({ id: 1 }, 201);
    if (url.endsWith('/inventario-insumos/entradas')) return json({ saldo: 150 }, 201);
    if (url.endsWith('/inventario-insumos')) return json(inventario);
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render(page: ReactNode, permissions = ['insumos:read', 'insumos:manage'], roles = ['ADMIN_GENERAL']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><Routes>
    <Route element={<Outlet context={{ id: 1, username: 'duena', nombre: 'Dueña', repartidorId: null, roles, permissions }} />}><Route path="*" element={page} /></Route>
  </Routes></MemoryRouter></QueryClientProvider>));
  await flush(); await flush();
}

describe('Catálogo de insumos', () => {
  it('da de alta un insumo con su paquete y mínimo, y lo desactiva', async () => {
    await render(<InsumosCatalogoPage />);
    expect(container.textContent).toContain('Paquete de 30');
    expect(container.textContent).toContain('Mínimo 100 pzas');
    await act(async () => { escribir(field('Nombre del insumo'), ' Vaso grande '); escribir(field('Piezas por paquete'), '50'); });
    await act(async () => button('Agregar').click()); await flush();
    expect(body('POST', '/insumos')).toEqual({ nombre: 'Vaso grande', piezasPorPaquete: 50, minimoProduccion: null });
    await act(async () => escribir(field('Piezas por paquete'), '0'));
    expect(button('Agregar').disabled).toBe(true);
    await act(async () => button('Desactivar').click()); await flush();
    expect(body('PATCH', '/insumos/5')).toEqual({ activo: false });
  });
});

describe('Inventario de insumos de producción', () => {
  it('registra el conteo inicial; el administrador general no envía ubicación', async () => {
    await render(<InventarioInsumosPage />);
    expect(container.textContent).not.toContain('se pedirá la ubicación');
    expect(container.textContent).toContain('Todavía no hay conteo inicial');
    expect(button('Registrar entrada')).toBeUndefined();
    await act(async () => button('Registrar conteo inicial').click());
    await act(async () => escribir(field('Piezas contadas de Envase de litro'), '90'));
    await act(async () => button('Guardar conteo').click()); await flush();
    expect(body('POST', '/inventario-insumos/conteos')).toEqual({ detalles: [{ insumoId: 5, piezas: 90 }] });
    expect(container.textContent).toContain('Conteo guardado');
  });

  it('quien no es administrador general envía la ubicación del celular', async () => {
    await render(<InventarioInsumosPage />, ['insumos:read', 'insumos:manage'], ['OPERADOR_PRODUCCION']);
    expect(container.textContent).toContain('se pedirá la ubicación de tu celular');
    await act(async () => button('Registrar conteo inicial').click());
    await act(async () => escribir(field('Piezas contadas de Envase de litro'), '90'));
    await act(async () => button('Guardar conteo').click()); await flush();
    expect(body('POST', '/inventario-insumos/conteos')).toEqual({ detalles: [{ insumoId: 5, piezas: 90 }], ubicacion: UBICACION_PRUEBA });
  });

  it('muestra el aviso de mínimo y suma paquetes y piezas sueltas en la entrada', async () => {
    inventario = { conteoInicialRegistrado: true, ultimoConteo: { id: 1, fecha: '2026-12-03T18:00:00Z', actor: 'Dueña' }, saldos: [saldo(90, true)], movimientos: [] };
    await render(<InventarioInsumosPage />);
    expect(container.textContent).toContain('Bajo el mínimo (100)');
    expect(container.textContent).toContain('3 paq.');
    await act(async () => button('Registrar entrada').click());
    await act(async () => escribir(field('Insumo de la entrada'), '5'));
    await act(async () => { escribir(field('Paquetes'), '2'); escribir(field('Piezas sueltas'), '5'); escribir(field('Nota de la entrada'), 'Factura 123'); });
    expect(button('Registrar 65 pzas')).toBeDefined();
    await act(async () => button('Registrar 65 pzas').click()); await flush();
    expect(body('POST', '/inventario-insumos/entradas')).toEqual({ insumoId: 5, piezas: 65, nota: 'Factura 123' });
    expect(container.textContent).toContain('Ahora hay 150');
  });

  it('solo consulta sin permiso de administrar', async () => {
    await render(<InventarioInsumosPage />, ['insumos:read']);
    expect(button('Registrar conteo')).toBeUndefined();
  });
});
