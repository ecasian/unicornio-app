// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { ComprasPage } from './ComprasPage';
import { MateriasPrimasPage } from './MateriasPrimasPage';
import { vistaPrevia } from './montos';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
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

const opciones = {
  hoy: '2026-12-11', timezone: 'America/Mexico_City',
  productos: [
    { clave: 'materia-1', tipo: 'MATERIA_PRIMA', id: 1, nombre: 'Azúcar', unidad: 'KILO', activo: true },
    { clave: 'materia-2', tipo: 'MATERIA_PRIMA', id: 2, nombre: 'Fresa', unidad: 'KILO', activo: false },
    { clave: 'insumo-5', tipo: 'INSUMO', id: 5, nombre: 'Envase de litro', unidad: 'PIEZA', activo: true },
  ],
  proveedores: ['Central de Abastos'], registros: [{ id: 1, nombre: 'Dueña' }],
};
const compra = {
  id: 7, fecha: '2026-12-10', proveedor: 'Central de Abastos', nota: null, producto: 'Azúcar', clave: 'materia-1', tipo: 'MATERIA_PRIMA',
  cantidad: '50', unidad: 'KILO', precioUnitario: '25', subtotal: '1250.00', descuentoTipo: 'PORCENTAJE', descuentoValor: '10', descuento: '125.00', total: '1125.00',
  registro: 'Dueña', registradaAt: '2026-12-10T18:00:00Z', cancelacion: null,
};
const reporte = {
  filtros: { desde: '2026-12-01', hasta: '2026-12-11', dias: 11, agrupacion: 'DIA', timezone: 'America/Mexico_City', producto: null, proveedor: null, registro: null },
  resumen: { total: '1125.00', compras: 1, descuentos: '125.00', canceladas: { compras: 0, total: '0.00' } },
  porProducto: [{ clave: 'materia-1', nombre: 'Azúcar', tipo: 'MATERIA_PRIMA', unidad: 'KILO', compras: 1, cantidad: '50', total: '1125.00', precioPromedio: '22.5' }],
  porProveedor: [{ proveedor: 'Central de Abastos', compras: 1, total: '1125.00' }],
  porPeriodo: [{ periodo: '2026-12-10', compras: 1, total: '1125.00' }],
  compras: { total: 1, truncado: false, lista: [compra] },
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    const method = init?.method ?? 'GET';
    if (url.endsWith('/compras/opciones')) return json(opciones);
    if (url.includes('/compras?')) return json(reporte);
    if (url.endsWith('/compras') && method === 'POST') return json({ ...compra, id: 8, producto: 'Envase de litro', tipo: 'INSUMO', cantidad: '300', unidad: 'PIEZA', total: '540.00' }, 201);
    if (url.endsWith('/compras/7/cancelacion')) return json({ ...compra, cancelacion: { motivo: 'Duplicada', actor: 'Dueña', canceladaAt: '2026-12-11T10:00:00Z' } }, 201);
    if (url.endsWith('/materias-primas') && method === 'POST') return json({ id: 3, nombre: 'Mango', unidad: 'KILO', activo: true, createdAt: '', updatedAt: '' }, 201);
    if (url.endsWith('/materias-primas')) return json([{ id: 1, nombre: 'Azúcar', unidad: 'KILO', activo: true, createdAt: '', updatedAt: 'a' }]);
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>));
  await flush(); await flush();
}

describe('vistaPrevia', () => {
  it('calcula importe, descuento y total como el servidor', () => {
    expect(vistaPrevia(50, 25, 'PORCENTAJE', 10)).toEqual({ subtotal: 1250, descuento: 125, total: 1125 });
    expect(vistaPrevia(3, 33.33, 'PORCENTAJE', 10)).toEqual({ subtotal: 99.99, descuento: 10, total: 89.99 });
    expect(vistaPrevia(500, 0.03, 'MONTO', 1.5)).toEqual({ subtotal: 15, descuento: 1.5, total: 13.5 });
  });
});

describe('Compras', () => {
  it('muestra el reporte del mes en curso con sus descargas', async () => {
    await render(<ComprasPage />);
    expect(calls.some((c) => c.url.includes('/compras?desde=2026-12-01&hasta=2026-12-11'))).toBe(true);
    expect(field('Total gastado').textContent).toContain('1,125.00');
    expect(container.textContent).toContain('50 kg de Azúcar');
    expect(container.textContent).toContain('descuento −$125.00 (10 %)');
    expect(container.querySelector('a[href*="/compras/excel?desde=2026-12-01"]')).not.toBeNull();
    expect(container.querySelector('a[href*="/compras/pdf?desde=2026-12-01"]')).not.toBeNull();
    // El selector de compra solo ofrece productos activos; el filtro también los inactivos.
    expect([...field<HTMLSelectElement>('Producto').options].map((o) => o.value)).toEqual(['', 'materia-1', 'insumo-5']);
    expect([...field<HTMLSelectElement>('Filtrar por producto').options].map((o) => o.textContent)).toContain('Fresa (inactivo)');
  });

  it('registra la compra de un insumo en piezas con descuento por monto', async () => {
    await render(<ComprasPage />);
    await act(async () => { escribir(field('Proveedor'), 'Envases del Centro'); escribir(field('Producto'), 'insumo-5'); });
    expect(field<HTMLSelectElement>('Unidad').disabled).toBe(true);
    expect(field<HTMLSelectElement>('Unidad').value).toBe('PIEZA');
    await act(async () => { escribir(field('Cantidad'), '2.5'); escribir(field('Precio por unidad'), '1.8'); });
    expect(button('Registrar compra').disabled).toBe(true);
    await act(async () => escribir(field('Cantidad'), '300'));
    await act(async () => { (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); });
    await act(async () => { (container.querySelectorAll('input[name="tipo-descuento"]')[1] as HTMLInputElement).click(); });
    await act(async () => escribir(field('Valor del descuento'), '600'));
    expect(container.textContent).toContain('El descuento no puede ser mayor al importe');
    await act(async () => escribir(field('Valor del descuento'), '40'));
    expect(field('Total de la compra').textContent).toContain('Total $500.00');
    await act(async () => button('Registrar compra').click()); await flush();
    expect(body('POST', '/compras')).toEqual({ fecha: '2026-12-11', proveedor: 'Envases del Centro', nota: null, cantidad: 300, unidad: 'PIEZA', precioUnitario: 1.8, insumoId: 5, descuentoTipo: 'MONTO', descuentoValor: 40 });
    expect(container.textContent).toContain('se sumó al inventario de insumos');
  });

  it('cancela una compra solo con motivo', async () => {
    await render(<ComprasPage />);
    await act(async () => button('Cancelar').click());
    expect(button('Cancelar compra').disabled).toBe(true);
    await act(async () => escribir(field('Motivo para cancelar la compra 7'), 'Duplicada'));
    await act(async () => button('Cancelar compra').click()); await flush();
    expect(body('POST', '/compras/7/cancelacion')).toEqual({ motivo: 'Duplicada' });
  });
});

describe('Materias primas', () => {
  it('da de alta una materia prima con su unidad', async () => {
    await render(<MateriasPrimasPage />);
    expect(container.textContent).toContain('Por kilo');
    await act(async () => { escribir(field('Nombre de la materia prima'), ' Mango '); escribir(field('Unidad de la materia prima'), 'KILO'); });
    await act(async () => button('Agregar').click()); await flush();
    expect(body('POST', '/materias-primas')).toEqual({ nombre: 'Mango', unidad: 'KILO' });
  });
});
