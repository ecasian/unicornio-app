// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { InventarioVivoPage } from './InventarioVivoPage';

let container: HTMLDivElement;
let root: Root;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.startsWith(text)) as HTMLButtonElement;

const resumen = { sucursales: [
  { id: 1, nombre: 'Colibrí', iniciado: true, inicioAt: '2026-11-30T15:00:00.000Z', totalLitros: '27.500', negativos: 1, sabores: [
    { saborId: 3, sabor: 'Fresa', saldo: '28.500', negativo: false }, { saborId: 4, sabor: 'Nuez', saldo: '-1.000', negativo: true },
  ] },
  { id: 2, nombre: 'San Fernando', iniciado: false, inicioAt: null, totalLitros: '0.000', negativos: 0, sabores: [] },
] };
const detalle = {
  sucursal: { id: 1, nombre: 'Colibrí', activo: true }, iniciado: true, inicioAt: '2026-11-30T15:00:00.000Z',
  insumos: { iniciado: true, inicioAt: '2026-11-30T15:00:00.000Z', lista: [
    { insumoId: 7, insumo: 'Vaso chico', conteoAt: '2026-11-30T15:00:00.000Z', contado: 50, ajusteUltimoConteo: -1, vendido: 4, cancelado: 0, saldo: 46, negativo: false, minimo: 10, maximo: 100, bajoMinimo: false },
    { insumoId: 8, insumo: 'Tapa chica', conteoAt: '2026-11-30T15:00:00.000Z', contado: 12, ajusteUltimoConteo: 0, vendido: 4, cancelado: 0, saldo: 8, negativo: false, minimo: 10, maximo: 100, bajoMinimo: true },
  ] },
  sabores: [
    { saborId: 3, sabor: 'Fresa', conteoAt: '2026-12-01T03:00:00.000Z', contado: '28.500', ajusteUltimoConteo: '-0.630', recibido: '0.000', vendido: '0.000', cancelado: '0.000', saldo: '28.500', negativo: false },
    { saborId: 4, sabor: 'Nuez', conteoAt: '2026-12-01T03:00:00.000Z', contado: '10.000', ajusteUltimoConteo: '0.000', recibido: '0.000', vendido: '11.000', cancelado: '0.000', saldo: '-1.000', negativo: true },
  ],
  movimientos: [
    { id: 30, tipo: 'VENTA', litros: '-11.000', ocurridoAt: '2026-12-01T03:10:00.000Z', registradoAt: '2026-12-01T03:10:00.000Z', sabor: { id: 4, nombre: 'Nuez' }, reporte: null, traspasoId: null, venta: { id: 8, folio: '7-000008', sinConexion: false } },
    { id: 29, tipo: 'AJUSTE_CONTEO', litros: '0.290', ocurridoAt: '2026-12-01T03:00:00.000Z', registradoAt: '2026-12-01T03:05:00.000Z', sabor: { id: 3, nombre: 'Fresa' }, reporte: { id: 5, fecha: '2026-11-30', turno: 'VESPERTINO' }, traspasoId: null, venta: { id: 7, folio: '7-000007', sinConexion: true } },
    { id: 20, tipo: 'TRASPASO_RECIBIDO', litros: '10.000', ocurridoAt: '2026-11-30T18:00:00.000Z', registradoAt: '2026-11-30T18:00:00.000Z', sabor: { id: 3, nombre: 'Fresa' }, reporte: null, traspasoId: 12, venta: null },
  ],
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/inventario-sucursales/vivo')) return json(resumen);
    if (url.endsWith('/inventario-sucursales/vivo/1')) return json(detalle);
    if (url.endsWith('/inventario-sucursales/vivo/2')) return json({ sucursal: { id: 2, nombre: 'San Fernando', activo: true }, iniciado: false, inicioAt: null, sabores: [], movimientos: [], insumos: { iniciado: false, inicioAt: null, lista: [] } });
    return json({ message: 'no encontrado' }, 404);
  })));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function render(path = '/inventario-sucursales/vivo') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><InventarioVivoPage /></MemoryRouter></QueryClientProvider>));
  await flush();
}

describe('inventario en vivo', () => {
  it('resume las sucursales, marca los sabores en negativo y avisa cuáles no han arrancado', async () => {
    await render();
    expect(button('Colibrí').textContent).toContain('27.500 L en total');
    expect(button('Colibrí').textContent).toContain('1 sabor en negativo');
    expect(button('San Fernando').textContent).toContain('Arranca con su primer cierre');
  });

  it('muestra el detalle por sabor y el origen de cada movimiento', async () => {
    await render();
    await act(async () => button('Colibrí').click()); await flush();
    const filas = [...container.querySelectorAll('tbody tr')].map((fila) => fila.textContent);
    expect(filas[0]).toContain('28.500');
    expect(filas[0]).toContain('-0.630');
    expect(filas[1]).toContain('-1.000 L');
    expect(filas[1]).toContain('(negativo)');
    expect(container.textContent).toContain('Folio 7-000007 · sin internet · llegó después del cierre');
    expect(container.textContent).toContain('Traspaso #12');
    expect(container.textContent).toContain('+10.000 L');
    const insumos = [...container.querySelectorAll('[aria-label="Insumos de la sucursal"] tbody tr')].map((fila) => fila.textContent);
    expect(insumos[0]).toContain('Vaso chico');
    expect(insumos[0]).toContain('10 – 100');
    expect(insumos[1]).toContain('En el mínimo');
  });

  it('explica que una sucursal sin cierre todavía no tiene inventario en vivo', async () => {
    await render('/inventario-sucursales/vivo?sucursalId=2');
    expect(container.textContent).toContain('San Fernando todavía no tiene inventario en vivo');
  });
});
