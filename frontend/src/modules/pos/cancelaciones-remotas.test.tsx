// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { CancelacionesRemotasPage } from './CancelacionesRemotasPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.startsWith(text)) as HTMLButtonElement;

const solicitud = {
  id: 3, uuid: 'u', estado: 'PENDIENTE', motivo: 'El cliente se arrepintió', motivoRechazo: null, createdAt: '2026-12-14T18:00:00.000Z', respondidaAt: null,
  solicitadaPor: { id: 5, nombre: 'Ana' }, respondidaPor: null, sucursal: { id: 1, nombre: 'Colibrí' }, terminal: { id: 9, nombre: 'Caja Colibrí' },
  venta: {
    id: 40, folio: '9-12', total: '80.00', descuento: '0.00', vendidaAt: '2026-12-14T17:55:00.000Z',
    pagos: [{ metodo: 'EFECTIVO', monto: '80.00' }],
    renglones: [{ producto: 'Litro envase', sabor: 'Fresa', sabor2: 'Nuez', cantidad: 1, importe: '80.00', esRegalo: false }],
  },
  efectivoDevuelto: '80.00', cancelacionId: null,
};
const respondida = { ...solicitud, id: 2, estado: 'RECHAZADA', motivoRechazo: 'Sí se entregó', respondidaAt: '2026-12-14T17:00:00.000Z', respondidaPor: { id: 1, nombre: 'Dueña' } };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.endsWith('/aprobacion')) return json({ ...solicitud, estado: 'APROBADA' });
    if (url.endsWith('/rechazo')) return json({ ...solicitud, estado: 'RECHAZADA' });
    if (url.endsWith('/pos/cancelaciones-remotas')) return json({ fecha: '2026-12-14', timezone: 'America/Mexico_City', pendientes: [solicitud], respondidas: [respondida] });
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><CancelacionesRemotasPage /></QueryClientProvider>));
  await flush(); await flush();
}

describe('Cancelaciones por aprobar', () => {
  it('muestra la venta, el efectivo a devolver y lo respondido hoy', async () => {
    await render();
    const texto = container.textContent ?? '';
    expect(texto).toContain('Colibrí · ticket 9-12');
    expect(texto).toContain('El cliente se arrepintió');
    expect(texto).toContain('Fresa / Nuez');
    expect(texto).toContain('devuelve $80.00 en efectivo');
    expect(texto).toContain('Respondidas hoy');
    expect(texto).toContain('Rechazó Dueña');
  });

  it('aprueba con un clic y rechaza solo con motivo', async () => {
    await render();
    await act(async () => button('Aprobar cancelación').click());
    await flush();
    expect(calls.some((c) => c.init?.method === 'POST' && c.url.endsWith('/pos/cancelaciones-remotas/3/aprobacion'))).toBe(true);

    await act(async () => button('Rechazar').click());
    const enviar = button('Rechazar cancelación');
    expect(enviar.disabled).toBe(true);
    const input = container.querySelector('form input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Sí se entregó');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Rechazar cancelación').click());
    await flush();
    const rechazo = calls.find((c) => c.url.endsWith('/rechazo'));
    expect(JSON.parse(String(rechazo?.init?.body))).toEqual({ motivo: 'Sí se entregó' });
  });
});
