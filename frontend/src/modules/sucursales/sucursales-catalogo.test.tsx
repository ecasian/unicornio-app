// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { SucursalesCatalogoPage } from './SucursalesCatalogoPage';

let container: HTMLDivElement;
let root: Root;
let sucursales: { id: number; nombre: string; activo: boolean; createdAt: string; updatedAt: string }[];
let fetchMock: ReturnType<typeof vi.fn>;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

async function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><SucursalesCatalogoPage /></QueryClientProvider>); });
  for (let i = 0; i < 5; i++) await flush();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sucursales = [{ id: 1, nombre: 'Carranza', activo: true, createdAt: '', updatedAt: '' }];
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/sucursales') && init?.method === 'POST') {
      const { nombre } = JSON.parse(String(init.body)) as { nombre: string };
      const nueva = { id: 2, nombre, activo: true, createdAt: '', updatedAt: '' };
      sucursales = [...sucursales, nueva];
      return json(nueva, 201);
    }
    if (url.endsWith('/sucursales/1') && init?.method === 'PATCH') {
      sucursales = sucursales.map((item) => (item.id === 1 ? { ...item, activo: false } : item));
      return json(sucursales[0]);
    }
    if (url.endsWith('/sucursales')) return json(sucursales);
    return json({ message: 'No esperado' }, 404);
  });
  vi.stubGlobal('fetch', withCsrfMock(fetchMock));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('catálogo de sucursales en configuración', () => {
  it('agrega y desactiva sucursales sin eliminarlas', async () => {
    await renderPage();
    expect(container.textContent).toContain('Carranza');
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Nombre de sucursal"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '  Colibrí  ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { container.querySelector('form')!.requestSubmit(); });
    for (let i = 0; i < 5; i++) await flush();
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ nombre: 'Colibrí' });
    expect(container.textContent).toContain('Colibrí');

    const desactivar = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Desactivar')!;
    await act(async () => { desactivar.click(); });
    for (let i = 0; i < 5; i++) await flush();
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/sucursales/1') && (init as RequestInit | undefined)?.method === 'PATCH')).toBe(true);
    expect(container.querySelector('li')?.textContent).toContain('Inactiva');
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE')).toBe(false);
  });
});
