// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { rangoDePeriodo } from './periodos';
import { ReporteVentasPage } from './ReporteVentasPage';

let container: HTMLDivElement;
let root: Root;
let calls: string[];
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const field = <T extends HTMLElement>(label: string) => container.querySelector(`[aria-label="${label}"]`) as T;
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.startsWith(text)) as HTMLButtonElement;
const checkbox = (texto: string) => [...container.querySelectorAll('label')].find((l) => l.textContent?.startsWith(texto))!.querySelector('input') as HTMLInputElement;
const ultimaConsulta = (ruta: string) => new URL([...calls].reverse().find((u) => new URL(u, 'http://x').pathname === ruta)!, 'http://x').searchParams;

function elegir(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

const opciones = {
  hoy: '2026-12-03', timezone: 'America/Mexico_City',
  sucursales: [{ id: 1, nombre: 'Colibrí', activo: true }, { id: 2, nombre: 'Carranza', activo: true }, { id: 3, nombre: 'Cerrada', activo: false }],
  cajeras: [{ id: 7, nombre: 'Ana' }],
  productos: [{ id: 4, nombre: 'Griego 1 kg', categoria: 'Pedidos', activo: true }],
};
const reporte = {
  filtros: { desde: '2026-12-03', hasta: '2026-12-03', dias: 1, timezone: 'America/Mexico_City', agrupacion: 'DIA', sucursales: [], cajera: null, producto: null },
  resumen: { ventaNeta: '455.00', tickets: 4, ticketPromedio: '113.75', descuentos: '15.00', descuentosAutorizados: { tickets: 1, total: '8.00' }, canceladas: { tickets: 1, total: '1000.00' } },
  porSucursal: [{ id: 1, nombre: 'Colibrí', tickets: 2, venta: '315.00', descuentos: '15.00', descuentosAutorizados: '8.00' }],
  porPeriodo: [{ periodo: '2026-12-03', tickets: 4, venta: '455.00' }],
  porProducto: [{ id: 9, nombre: 'Litro', unidades: 4, importe: '400.00' }],
  porSabor: [{ id: 1, nombre: 'Nuez', litros: '2.500' }],
  porMetodo: [{ metodo: 'EFECTIVO', monto: '360.00' }],
  porPromocion: [{ id: 1, nombre: '2x1 en hielitos', tickets: 1, unidades: 2, descuento: '15.00' }],
  porCajera: [{ id: 7, nombre: 'Ana', tickets: 2, venta: '315.00' }],
  cancelaciones: { tickets: 1, truncado: false, lista: [{ id: 4, folio: '2-000004', vendidaAt: '2026-12-03T18:00:00Z', canceladaAt: '2026-12-03T18:05:00Z', sucursal: 'Carranza', cajera: 'Rosa', solicito: 'Rosa', autorizo: 'Dueña', motivo: 'Se capturó dos veces', total: '1000.00', productos: '10× Litro (Nuez)' }] },
  pedidos: { pedidos: 1, truncado: false, neto: '230.00', anticipos: { pagos: 1, monto: '115.00' }, liquidaciones: { pagos: 1, monto: '115.00' }, devoluciones: { pagos: 0, monto: '0.00' },
    lista: [{ id: 1, sucursal: 'Colibrí', capturo: 'Ana', cliente: 'María', capturadoAt: '2026-12-02T18:00:00Z', fechaEntrega: '2026-12-04', estado: 'ENTREGADO', total: '230.00', productos: '1× Griego 1 kg (Fresa)', cobradoEnPeriodo: '230.00' }] },
};
const tickets = { total: 1, pagina: 1, paginas: 1, porPagina: 50, tickets: [{ id: 2, folio: '1-000002', vendidaAt: '2026-12-03T19:00:00Z', sucursal: 'Colibrí', cajera: 'Ana', total: '15.00', descuento: '15.00', sinConexion: false, cancelada: false, pagos: [{ metodo: 'TARJETA_DEBITO', monto: '15.00' }], productos: '2× Hielito (Fresa)', promociones: [{ nombre: '2x1 en hielitos', descuento: '15.00' }], descuentoAutorizado: null }] };
const ticket = {
  id: 2, folio: '1-000002', vendidaAt: '2026-12-03T19:00:00Z', sucursal: { id: 1, nombre: 'Colibrí' }, cajera: 'Ana', subtotal: '30.00', descuento: '15.00', total: '15.00', efectivoRecibido: null, cambio: '0.00', sinConexion: false,
  renglones: [{ renglon: 1, producto: 'Hielito', sabor: 'Fresa', sabor2: null, cantidad: 2, precioUnitario: '15.00', importe: '30.00', esRegalo: false }], pagos: [{ metodo: 'TARJETA_DEBITO', monto: '15.00' }], promociones: [{ nombre: '2x1 en hielitos', unidades: 2, descuento: '15.00' }], descuentoAutorizado: null, cancelacion: null,
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    const ruta = new URL(url, 'http://x').pathname;
    if (ruta === '/api/reportes/ventas/opciones') return json(opciones);
    if (ruta === '/api/reportes/ventas/tickets') return json(tickets);
    if (ruta === '/api/reportes/ventas/tickets/2') return json(ticket);
    if (ruta === '/api/reportes/ventas') return json(reporte);
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><ReporteVentasPage /></QueryClientProvider>));
  for (let i = 0; i < 4; i += 1) await flush();
}

describe('atajos de periodo', () => {
  it('calcula los rangos desde hoy', () => {
    const hoy = '2026-03-15';
    expect(rangoDePeriodo('HOY', hoy)).toEqual({ desde: hoy, hasta: hoy });
    expect(rangoDePeriodo('AYER', hoy)).toEqual({ desde: '2026-03-14', hasta: '2026-03-14' });
    expect(rangoDePeriodo('SIETE', hoy)).toEqual({ desde: '2026-03-09', hasta: hoy });
    expect(rangoDePeriodo('QUINCE', hoy)).toEqual({ desde: '2026-03-01', hasta: hoy });
    expect(rangoDePeriodo('MES', hoy)).toEqual({ desde: '2026-03-01', hasta: hoy });
    expect(rangoDePeriodo('MES_ANTERIOR', hoy)).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' });
    expect(rangoDePeriodo('BIMESTRE', hoy)).toEqual({ desde: '2026-02-01', hasta: hoy });
    expect(rangoDePeriodo('TRIMESTRE', hoy)).toEqual({ desde: '2026-01-01', hasta: hoy });
    expect(rangoDePeriodo('SEMESTRE', hoy)).toEqual({ desde: '2025-10-01', hasta: hoy });
    expect(rangoDePeriodo('ANIO', hoy)).toEqual({ desde: '2026-01-01', hasta: hoy });
    expect(rangoDePeriodo('ANIO_ANTERIOR', hoy)).toEqual({ desde: '2025-01-01', hasta: '2025-12-31' });
  });
});

describe('Reporte de ventas', () => {
  it('consulta hoy con las sucursales activas y muestra resumen, cancelaciones y pedidos aparte', async () => {
    await render();
    const q = ultimaConsulta('/api/reportes/ventas');
    expect([q.get('desde'), q.get('hasta'), q.get('sucursalIds')]).toEqual(['2026-12-03', '2026-12-03', '1,2']);
    expect(field('Venta neta').textContent).toBe('$455.00');
    expect(container.textContent).toContain('Se capturó dos veces');
    expect(container.textContent).toContain('Pedidos anticipados (1) · aparte de la venta');
    expect(container.textContent).toContain('1× Griego 1 kg (Fresa)');
    const excel = [...container.querySelectorAll('a')].find((a) => a.textContent === 'Descargar Excel')!;
    expect(excel.getAttribute('href')).toBe('/api/reportes/ventas/excel?desde=2026-12-03&hasta=2026-12-03&sucursalIds=1%2C2');
  });

  it('aplica periodo, sucursales, cajera y producto, y bloquea sin sucursales', async () => {
    await render();
    await act(async () => elegir(field('Periodo'), 'MES_ANTERIOR')); await flush();
    await act(async () => checkbox('Carranza').click()); await flush();
    await act(async () => { elegir(field('Cajera'), '7'); elegir(field('Producto'), '4'); }); await flush();
    const q = ultimaConsulta('/api/reportes/ventas');
    expect([q.get('desde'), q.get('hasta'), q.get('sucursalIds'), q.get('cajeraId'), q.get('productoId')]).toEqual(['2026-11-01', '2026-11-30', '1', '7', '4']);
    await act(async () => button('Ninguna').click()); await flush();
    expect(container.textContent).toContain('Marca al menos una sucursal.');
    expect([...container.querySelectorAll('a')].some((a) => a.textContent === 'Descargar PDF')).toBe(false);
  });

  it('avisa si el rango pasa de un año', async () => {
    await render();
    await act(async () => elegir(field('Desde'), '2025-01-01')); await flush();
    expect(container.textContent).toContain('El reporte abarca máximo un año.');
    expect(field<HTMLSelectElement>('Periodo').value).toBe('PERSONALIZADO');
  });

  it('abre un ticket para ver qué se vendió', async () => {
    await render();
    const fila = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('1-000002'))!;
    expect(fila.textContent).toContain('2x1');
    await act(async () => fila.click()); await flush(); await flush();
    expect(calls.some((u) => u.endsWith('/api/reportes/ventas/tickets/2'))).toBe(true);
    expect(container.textContent).toContain('2 × Hielito · Fresa');
    expect(container.textContent).toContain('Subtotal $30.00 · 2x1 en hielitos −$15.00');
  });
});
