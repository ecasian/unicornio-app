// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { DescuentosPosPage } from './DescuentosPosPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.startsWith(text)) as HTMLButtonElement;

const solicitud = {
  id: 3, uuid: 'u', estado: 'PENDIENTE', tipo: 'PORCENTAJE', valor: '10', subtotal: '80.00', descuento: '8.00', total: '72.00',
  motivo: 'Cliente frecuente', motivoRechazo: null, createdAt: '2026-12-16T18:00:00.000Z', respondidaAt: null,
  solicitadaPor: { id: 5, nombre: 'Ana' }, respondidaPor: null, sucursal: { id: 1, nombre: 'Colibrí' }, terminal: { id: 9, nombre: 'Caja Colibrí' },
  renglones: [{ producto: 'Vaso chico', sabor: 'Fresa', sabor2: 'Nuez', cantidad: 2, precioUnitario: '40.00', esRegalo: false }],
  folio: null,
};
const usada = { ...solicitud, id: 2, tipo: 'MONTO', valor: '5.00', descuento: '5.00', total: '75.00', estado: 'APROBADA', respondidaAt: '2026-12-16T17:00:00.000Z', respondidaPor: { id: 1, nombre: 'Dueña' }, folio: '9-12' };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.endsWith('/aprobacion')) return json({ ...solicitud, estado: 'APROBADA' });
    if (url.endsWith('/rechazo')) return json({ ...solicitud, estado: 'RECHAZADA' });
    if (url.endsWith('/pos/descuentos')) return json({ fecha: '2026-12-16', timezone: 'America/Mexico_City', pendientes: [solicitud], respondidas: [usada] });
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><DescuentosPosPage /></QueryClientProvider>));
  await flush(); await flush();
}

describe('Descuentos por aprobar', () => {
  it('muestra el ticket, el descuento calculado y lo respondido hoy', async () => {
    await render();
    const texto = container.textContent ?? '';
    expect(texto).toContain('Colibrí · 10 % de descuento');
    expect(texto).toContain('Cliente frecuente');
    expect(texto).toContain('Fresa / Nuez');
    expect(texto).toContain('−$8.00');
    expect(texto).toContain('Total a cobrar$72.00');
    expect(texto).toContain('Respondidos hoy');
    expect(texto).toContain('Aprobó Dueña');
    expect(texto).toContain('se usó en el ticket 9-12');
  });

  it('aprueba con un clic y rechaza solo con motivo', async () => {
    await render();
    await act(async () => button('Aprobar descuento').click());
    await flush();
    expect(calls.some((c) => c.init?.method === 'POST' && c.url.endsWith('/pos/descuentos/3/aprobacion'))).toBe(true);

    await act(async () => button('Rechazar').click());
    expect(button('Rechazar descuento').disabled).toBe(true);
    const input = container.querySelector('form input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'No aplica hoy');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Rechazar descuento').click());
    await flush();
    const rechazo = calls.find((c) => c.url.endsWith('/rechazo'));
    expect(JSON.parse(String(rechazo?.init?.body))).toEqual({ motivo: 'No aplica hoy' });
  });
});
