// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { ErroresServidorPage } from './ErroresServidorPage';

let container: HTMLDivElement;
let root: Root;
let calls: string[];
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === text) as HTMLButtonElement;

const error = {
  id: 2, requestId: 'req-9', metodo: 'POST', ruta: '/api/pos/terminal/ventas', status: 500, usuarioId: 5, terminalId: 3,
  tipo: 'PrismaClientKnownRequestError', detalle: 'Código P2002 en VentaPos', pila: 'at PosVentasService.registrar (dist/x.js:1:1)',
  createdAt: '2026-12-15T18:00:00.000Z', usuario: { id: 5, nombre: 'Ana' },
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    if (url.includes('dias=1')) return json({ dias: 1, total: 0, mostrados: 0, errores: [] });
    return json({ dias: 7, total: 250, mostrados: 1, errores: [error, { ...error, id: 1, usuario: null, usuarioId: null, terminalId: null, requestId: null, pila: '' }] });
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><ErroresServidorPage /></MemoryRouter></QueryClientProvider>));
  await flush(); await flush();
}

describe('Errores del servidor', () => {
  it('muestra los errores de los últimos 7 días con quién, dónde y la pila', async () => {
    await render();
    expect(calls.at(-1)).toContain('/api/errores-servidor?dias=7');
    const texto = container.textContent ?? '';
    expect(texto).toContain('250 errores en este periodo (se muestran los 1 más recientes)');
    expect(texto).toContain('POST /api/pos/terminal/ventas');
    expect(texto).toContain('Código P2002 en VentaPos');
    expect(texto).toContain('Ana · terminal 3 · Solicitud req-9');
    expect(texto).toContain('Sin sesión');
    expect(container.querySelectorAll('details')).toHaveLength(1);
  });

  it('cambia de periodo y avisa cuando no hay errores', async () => {
    await render();
    await act(async () => button('Últimas 24 h').click());
    await flush(); await flush();
    expect(calls.at(-1)).toContain('dias=1');
    expect(container.textContent).toContain('Sin errores en este periodo.');
  });
});
