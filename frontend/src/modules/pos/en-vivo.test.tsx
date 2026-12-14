// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { EnVivoPage } from './EnVivoPage';

let container: HTMLDivElement;
let root: Root;
let calls: string[];
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.startsWith(text)) as HTMLButtonElement;

const ahora = new Date().toISOString();
const colibri = {
  sucursal: { id: 1, nombre: 'Colibrí' },
  tablet: { id: 9, nombre: 'Caja Colibrí', ultimoUsoAt: ahora, enLinea: true },
  caja: { turnoId: 4, cajera: { id: 5, nombre: 'Ana' }, abiertoAt: ahora, turnoSucursal: 'MATUTINO', cierreProgramadoAt: null, fondoInicial: '500.00', ventas: 2, totalVentas: '80.00', entradas: '0.00', retiros: '30.00', efectivoEsperado: '490.00' },
  hoy: { ventaNeta: '80.00', tickets: 2, porMetodo: { EFECTIVO: '20.00', TARJETA_CREDITO: '0.00', TARJETA_DEBITO: '40.00', TRANSFERENCIA: '20.00' }, canceladas: 1, totalCancelado: '40.00', ultimaVentaAt: ahora },
  enMinimo: { sabores: 1, insumos: 0 }, cancelacionesPorAprobar: 1, pedidos: { porConfirmar: 0, entreganHoy: 2 },
};
const sanFernando = {
  ...colibri, sucursal: { id: 2, nombre: 'San Fernando' }, tablet: { id: 10, nombre: 'Caja SF', ultimoUsoAt: new Date(Date.now() - 20 * 60_000).toISOString(), enLinea: false }, caja: null,
  hoy: { ...colibri.hoy, ventaNeta: '1200.50', tickets: 30 }, enMinimo: { sabores: 0, insumos: 0 }, cancelacionesPorAprobar: 0, pedidos: { porConfirmar: 0, entreganHoy: 0 },
};
const detalle = {
  ...colibri, fecha: '2026-12-14', timezone: 'America/Mexico_City', actualizadoAt: ahora,
  ultimosTickets: [
    { id: 3, folio: '9-3', vendidaAt: ahora, cajera: 'Ana', total: '40.00', descuento: '0.00', sinConexion: false, cancelada: false, motivoCancelacion: null, pagos: [{ metodo: 'TARJETA_DEBITO', monto: '40.00' }], renglones: [{ producto: 'Vaso chico', sabor: 'Fresa', sabor2: 'Nuez', cantidad: 1, importe: '40.00', esRegalo: false }] },
    { id: 1, folio: '9-1', vendidaAt: ahora, cajera: 'Ana', total: '40.00', descuento: '0.00', sinConexion: true, cancelada: true, motivoCancelacion: 'Error de sabor', pagos: [{ metodo: 'EFECTIVO', monto: '40.00' }], renglones: [] },
  ],
  minimos: { sabores: [{ sabor: 'Fresa', saldo: '9.500', minimo: '9.800' }], insumos: [] },
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    if (url.endsWith('/pos/en-vivo/1')) return json(detalle);
    if (url.endsWith('/pos/en-vivo')) return json({ fecha: '2026-12-14', timezone: 'America/Mexico_City', actualizadoAt: ahora, sucursales: [colibri, sanFernando] });
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><EnVivoPage /></MemoryRouter></QueryClientProvider>));
  await flush(); await flush();
}

describe('Sucursales en vivo', () => {
  it('muestra cada sucursal con su tablet, caja, venta de hoy y avisos', async () => {
    await render();
    const texto = container.textContent ?? '';
    expect(texto).toContain('Hoy: $1,280.50');
    expect(texto).toContain('Tablet en línea');
    expect(texto).toContain('Tablet sin contacto desde hace 20 min');
    expect(texto).toContain('Efectivo que debería haber$490.00');
    expect(texto).toContain('Ana · turno matutino');
    expect(texto).toContain('Caja cerrada');
    expect(texto).toContain('1 cancelación por aprobar');
    expect(texto).toContain('1 en el mínimo');
    expect(texto).toContain('2 pedidos para hoy');
    expect(container.querySelector('a[href="/sucursales/cancelaciones"]')).not.toBeNull();
  });

  it('abre el detalle con los métodos de pago, el mínimo y los últimos tickets', async () => {
    await render();
    await act(async () => button('Ver detalle').click());
    await flush(); await flush();
    expect(calls.some((url) => url.endsWith('/pos/en-vivo/1'))).toBe(true);
    const texto = container.textContent ?? '';
    expect(texto).toContain('Débito$40.00');
    expect(texto).toContain('1 cancelada por $40.00');
    expect(texto).toContain('Fresa9.5 L (mínimo 9.8)');
    expect(texto).toContain('Fresa / Nuez');
    expect(texto).toContain('sin internet');
    expect(texto).toContain('Cancelada: Error de sabor');
    await act(async () => button('← Todas las sucursales').click());
    await flush();
    expect(container.textContent).toContain('Sucursales en vivo');
  });
});
