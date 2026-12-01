// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueProducir } from '../../shared/api/que-producir';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../shared/api/que-producir', () => ({ queProducirApi: api }));
import { QueProducirPage } from './QueProducirPage';

let container: HTMLDivElement;
let root: Root;
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const datos = (extra: Partial<QueProducir> = {}): QueProducir => ({
  fecha: '2026-11-30', timezone: 'America/Mexico_City', fechaVisitasTiendas: '2026-11-29', fechaEntregaAnticipados: '2026-12-01',
  totalPorSabor: [
    { saborId: 2, sabor: 'Fresa', tiendasLitro: 0, tiendasMedioLitro: 3, tiendasLitros: '1.5', sucursalesLitros: '0', totalLitros: '1.5' },
    { saborId: 1, sabor: 'Nuez', tiendasLitro: 4, tiendasMedioLitro: 0, tiendasLitros: '4', sucursalesLitros: '12.25', totalLitros: '16.25' },
  ],
  totalLitros: '17.75',
  tiendas: { tiendas: 1, litros: '5.5' },
  sucursales: { litros: '12.25', aprobadas: 1, pendientes: 1, requiereRevision: 1, sinPropuesta: 2 },
  anticipados: { pedidos: 2, porConfirmar: 1, productos: [{ producto: 'Griego 1 kg', sabor: 'Fresa', cantidad: 3 }, { producto: 'Natas 1 kg', sabor: null, cantidad: 1 }] },
  omitidos: [],
  ...extra,
});

function Ubicacion() {
  const location = useLocation();
  return <output data-testid="ubicacion">{`${location.pathname}${location.search}`}</output>;
}

async function render(path = '/produccion/que-producir') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Ubicacion /><Routes><Route path="/produccion/que-producir" element={<QueProducirPage />} /></Routes>
  </MemoryRouter></QueryClientProvider>));
  for (let i = 0; i < 4; i++) await flush();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('Qué producir', () => {
  it('muestra el total por sabor, los resúmenes con su enlace y los anticipados aparte', async () => {
    api.get.mockResolvedValue(datos());
    await render();
    expect(api.get).toHaveBeenCalledWith(undefined);
    const filas = [...container.querySelectorAll('tbody tr')].map((fila) => [...fila.querySelectorAll('td')].map((celda) => celda.textContent));
    expect(filas).toEqual([['Fresa', '0', '3', '1.5 L', '0 L', '1.5 L'], ['Nuez', '4', '0', '4 L', '12.25 L', '16.25 L']]);
    expect(container.querySelector('tfoot')?.textContent).toContain('17.75 L');
    expect(container.querySelector('a[href="/produccion?fecha=2026-11-29"]')?.textContent).toContain('Ver por tienda');
    expect(container.querySelector('a[href="/produccion/abastecimiento-sucursales?fecha=2026-11-30"]')?.textContent).toContain('Ver por sucursal');
    expect(container.textContent).toContain('1 aprobadas · 2 por revisar · 2 sin propuesta');
    expect(container.textContent).toContain('1 por confirmar para esa entrega');
    const anticipados = container.querySelector('section[aria-labelledby="anticipados-por-producto"]')!;
    expect(anticipados.textContent).toContain('aparte del total');
    expect([...anticipados.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Griego 1 kg · Fresa3', 'Natas 1 kg1']);
  });

  it('consulta el día de la dirección y avisa lo que la cuenta no puede ver', async () => {
    api.get.mockResolvedValue(datos({ fecha: '2026-12-05', sucursales: null, anticipados: null, omitidos: ['sucursales', 'anticipados'] }));
    await render('/produccion/que-producir?fecha=2026-12-05');
    expect(api.get).toHaveBeenCalledWith('2026-12-05');
    expect(container.textContent).toContain('Tu cuenta no puede ver abastecimiento de sucursales ni pedidos anticipados; el total no los incluye.');
    expect(container.querySelector('section[aria-labelledby="anticipados-por-producto"]')).toBeNull();
    const fecha = container.querySelector<HTMLInputElement>('input[type="date"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(fecha, '2026-12-06');
      fecha.dispatchEvent(new Event('input', { bubbles: true }));
      fecha.dispatchEvent(new Event('change', { bubbles: true }));
    });
    for (let i = 0; i < 3; i++) await flush();
    expect(container.querySelector('[data-testid="ubicacion"]')?.textContent).toBe('/produccion/que-producir?fecha=2026-12-06');
    expect(api.get).toHaveBeenLastCalledWith('2026-12-06');
  });
});
