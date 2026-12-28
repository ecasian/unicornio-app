// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegistroExistencias } from '../../shared/api/existencias';
import { withCsrfMock } from '../../test-utils';
import { EntregaForm } from './EntregaForm';

const sabor = (id: number, nombre: string) => ({ id, nombre });
const litro = { id: 1, nombre: '1 litro' };
const registro = {
  id: 7, clienteId: 2, repartidorId: 3, visitaClienteId: 9, vigente: true,
  detalles: [
    { registroExistenciasId: 7, saborId: 1, presentacionId: 1, cantidad: 4, sabor: sabor(1, 'Fresa'), presentacion: litro },
    { registroExistenciasId: 7, saborId: 2, presentacionId: 1, cantidad: 0, sabor: sabor(2, 'Nuez'), presentacion: litro },
  ],
  pedidoProduccion: { detalles: [{ saborId: 1, presentacionId: 1, cantidadSolicitada: 6 }, { saborId: 2, presentacionId: 1, cantidadSolicitada: 5 }] },
} as unknown as RegistroExistencias;

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const escribir = async (id: string, valor: string) => {
  const input = container.querySelector(`#${id}`) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, valor);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const boton = (texto: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(texto)) as HTMLButtonElement;

beforeEach(() => {
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      return json({ id: 30, visitaClienteId: 9, corrigeEntregaId: null, createdAt: '2026-12-24T16:15:00.000Z', vigente: true, detalles: body.detalles.map((d: object) => ({ ...d, sabor: 'x', presentacion: '1 litro' })) }, 201);
    }
    expect(String(input)).toBe('/api/clientes/2/visitas/9/entrega');
    return json({ entrega: null });
  });
  vi.stubGlobal('fetch', withCsrfMock(fetchMock));
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('Entrega y merma de la visita', () => {
  it('captura entregado y merma de cada combinación del levantamiento y los envía', async () => {
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EntregaForm registro={registro} timezone="America/Mexico_City" /></QueryClientProvider>); });
    await flush();
    await act(async () => { boton('Registrar entrega y merma').click(); });
    expect(container.textContent).toContain('para el objetivo faltan 6');
    await act(async () => { (container.querySelector('form') as HTMLFormElement).requestSubmit(); });
    expect(container.textContent).toContain('Captura entregado y merma de Fresa');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    await escribir('entrega-1-1-entregado', '6'); await escribir('entrega-1-1-merma', '1');
    await escribir('entrega-2-1-entregado', '5');
    await act(async () => { (container.querySelector('form') as HTMLFormElement).requestSubmit(); });
    await flush();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(String(post[0])).toBe('/api/clientes/2/visitas/9/entrega');
    expect(JSON.parse(String(post[1]!.body))).toEqual({ repartidorId: 3, claveSolicitud: expect.stringMatching(/^[0-9a-f-]{36}$/), detalles: [
      { saborId: 1, presentacionId: 1, entregado: 6, merma: 1 }, { saborId: 2, presentacionId: 1, entregado: 5, merma: 0 },
    ] });
    expect(container.textContent).toContain('Entrega guardada: 11 envases entregados, 1 retirados.');
    expect(boton('Corregir entrega')).toBeTruthy();
  });
});
