// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubGeolocation, withCsrfMock } from '../../test-utils';
import { TraspasosPage } from '../traspasos/TraspasosPage';
import { PedidosAnticipadosPage } from './PedidosAnticipadosPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.startsWith(text)) as HTMLButtonElement | undefined;
const body = (suffix: string) => JSON.parse(String(calls.find((call) => call.url.endsWith(suffix) && call.init?.method === 'POST')?.init?.body));
function setValue(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const pedido = (id: number, estado: string, extra = {}) => ({
  id, estado, sucursal: { id: 4, nombre: 'Colibrí' }, clienteNombre: 'Lupita', clienteCelular: '5512345678', fechaEntrega: hoy, nota: null,
  total: '240.00', anticipo: '120.00', resto: '120.00', kgNatas: '0.500', creadoPor: { id: 3, nombre: 'Ana' }, createdAt: `${hoy}T10:00:00Z`,
  revisadoPor: null, revisadoAt: null, motivoRechazo: null, traspasoId: null, entregadoAt: null, canceladoAt: null, motivoCancelacion: null, anticipoDevuelto: false,
  detalles: [{ productoId: 1, saborId: 2, producto: 'Litro sin azúcar', sabor: 'Ciruela', cantidad: 2, precioUnitario: '120.00', importe: '240.00' }], ...extra,
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = []; stubGeolocation();
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.includes('/pedidos-anticipados?')) return json({ hoy, cupoNatasKgDia: '1.500', pendientesDeConfirmar: 1, dias: [{ fecha: hoy, natasKg: '0.500', natasLibresKg: '1.000', pedidos: 2 }], pedidos: [pedido(7, 'PENDIENTE'), pedido(8, 'CONFIRMADO', { kgNatas: '0.000' })] });
    if (url.endsWith('/confirmacion') || url.endsWith('/rechazo')) return json(pedido(7, 'CONFIRMADO'), 201);
    if (url.endsWith('/inventario-produccion')) return json({ conteoInicialRegistrado: true, ultimoConteo: null, movimientos: [], saldos: [{ saborId: 1, sabor: 'Fresa', activo: true, litros: '25' }] });
    if (url.endsWith('/sucursales')) return json([{ id: 4, nombre: 'Colibrí', activo: true }]);
    if (url.endsWith('/traspasos') && init?.method === 'POST') return json({ id: 30, sucursal: { id: 4, nombre: 'Colibrí' }, litrosEnviados: '0' }, 201);
    if (url.includes('/traspasos')) return json([]);
    if (url.includes('/propuestas-abastecimiento/aprobada')) return json(null);
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function render(page: React.ReactNode, permissions: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>
    <Routes><Route element={<Outlet context={{ id: 1, username: 'u', nombre: 'U', repartidorId: null, roles: [], permissions }} />}><Route path="/" element={page} /></Route></Routes>
  </MemoryRouter></QueryClientProvider>));
  await flush(); await flush();
}

describe('Pedidos anticipados en el ERP (producción)', () => {
  it('shows pending orders and the natas quota, and confirms or rejects with a reason', async () => {
    await render(<PedidosAnticipadosPage />, ['pedidos-anticipados:read', 'pedidos-anticipados:manage']);
    expect(container.textContent).toContain('Por confirmar (1)');
    expect(container.textContent).toContain('Natas 0.500/1.500 kg');
    expect(container.textContent).toContain('2 × Litro sin azúcar · Ciruela');
    await act(async () => button('Confirmar pedido')!.click()); await flush();
    expect(calls.some((c) => c.url.endsWith('/pedidos-anticipados/7/confirmacion') && c.init?.method === 'POST')).toBe(true);
    await act(async () => button('Rechazar')!.click());
    expect(button('Confirmar rechazo')!.disabled).toBe(true);
    await act(async () => setValue(container.querySelector('input[aria-label^="Motivo del rechazo"]') as HTMLInputElement, 'No hay natas'));
    await act(async () => button('Confirmar rechazo')!.click()); await flush();
    expect(body('/rechazo')).toEqual({ motivo: 'No hay natas' });
  });

  it('is read only without the manage permission', async () => {
    await render(<PedidosAnticipadosPage />, ['pedidos-anticipados:read']);
    expect(button('Confirmar pedido')).toBeUndefined();
    expect(container.textContent).not.toContain('Cupo diario de natas');
  });

  it('sends a transfer with only confirmed orders of the destination branch', async () => {
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:manage', 'pedidos-anticipados:read']);
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, '4')); await flush();
    expect(container.textContent).toContain('#8 · entrega');
    expect(container.textContent).not.toContain('#7 · entrega');
    await act(async () => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
    await act(async () => button('Quitar')!.click());
    await act(async () => button('Enviar traspaso')!.click()); await flush();
    expect(body('/traspasos')).toMatchObject({ sucursalId: 4, detalles: [], pedidoIds: [8] });
  });
});
