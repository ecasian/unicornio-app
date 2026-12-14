// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UBICACION_PRUEBA, stubGeolocation, withCsrfMock } from '../../test-utils';
import { InventarioProduccionPage } from './InventarioProduccionPage';
import { TraspasosPage } from './TraspasosPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
let aprobadaOverride: unknown = null;
const requisicion = (id: number, extra: Record<string, unknown> = {}) => ({ id, uuid: 'u', sucursal: { id: 4, nombre: 'Rincón del Colibrí' }, estado: 'ABIERTA', solicitadaPor: { id: 3, nombre: 'Ana' }, creadaAt: '2026-11-21T10:00:00.000Z', nota: null, traspasoId: null, atendidaAt: null, notaAtencion: null, canceladaPor: null, canceladaAt: null, motivoCancelacion: null, sabores: [], insumos: [], ...extra });
let listaOverride: unknown;
let saldosOverride: unknown;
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

const saldos = { conteoInicialRegistrado: true, ultimoConteo: { id: 1, fecha: '2026-11-21T08:00:00.000Z', actor: 'Operador' }, movimientos: [
  { id: 9, tipo: 'ENTREGA_TIENDA', descripcion: 'Salida por entrega a tienda', sabor: 'Fresa', litros: '-6', fecha: '2026-11-21T09:00:00.000Z', actor: 'Jonathan', traspasoId: null, tienda: 'Abarrotes Lupita' },
],
  saldos: [{ saborId: 1, sabor: 'Fresa', activo: true, litros: '25' }, { saborId: 2, sabor: 'Nuez', activo: true, litros: '3' }] };
const traspasoBase = { id: 9, sucursal: { id: 4, nombre: 'Rincón del Colibrí' }, enviadoPor: { id: 2, nombre: 'Operador' }, enviadoAt: '2026-11-21T09:00:00.000Z', notaEnvio: null,
  recibidoPor: null, recibidoAt: null, notaRecepcion: null, resueltoPor: null, resueltoAt: null, resolucion: null, notaResolucion: null, litrosEnviados: '21', litrosRecibidos: null,
  detalles: [
    { saborId: 1, sabor: 'Fresa', formato: 'CUBETA_10', formatoNombre: 'Cubeta 10 L', litrosPorUnidad: 10, cantidadEnviada: 2, cantidadRecibida: null },
    { saborId: 2, sabor: 'Nuez', formato: 'LITRO', formatoNombre: 'Litro suelto', litrosPorUnidad: 1, cantidadEnviada: 1, cantidadRecibida: null },
  ],
  insumos: [] as { insumoId: number; insumo: string; piezasEnviadas: number; piezasRecibidas: number | null }[] };
const inventarioInsumos = { conteoInicialRegistrado: true, ultimoConteo: null, movimientos: [], saldos: [
  { insumoId: 7, insumo: 'Envase de litro', activo: true, piezasPorPaquete: 30, minimoProduccion: null, piezas: 100, bajoMinimo: false },
] };
let insumosOverride: unknown;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  stubGeolocation();
  calls = []; aprobadaOverride = null; listaOverride = undefined; saldosOverride = undefined; insumosOverride = undefined;
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.includes('/propuestas-abastecimiento/aprobada')) return json(aprobadaOverride);
    if (url.endsWith('/requisiciones/5/cancelacion')) return json(requisicion(5, { estado: 'CANCELADA' }));
    if (url.endsWith('/requisiciones')) return json({ requisiciones: [
      requisicion(5, { nota: 'Se acabó', sabores: [{ saborId: 1, sabor: 'Fresa', litros: '12' }], insumos: [{ insumoId: 7, insumo: 'Envase de litro', piezas: 40 }] }),
      requisicion(6, { sucursal: { id: 9, nombre: 'Centro' }, insumos: [{ insumoId: 7, insumo: 'Envase de litro', piezas: 10 }] }),
    ] });
    if (url.endsWith('/inventario-produccion')) return json(saldosOverride ?? saldos);
    if (url.endsWith('/inventario-insumos')) return json(insumosOverride ?? inventarioInsumos);
    if (url.endsWith('/inventario-produccion/conteos')) return json({ id: 2 }, 201);
    if (url.endsWith('/sucursales')) return json([{ id: 4, nombre: 'Rincón del Colibrí', activo: true }]);
    if (url.includes('/traspasos/recepcion/4')) return json({ sucursal: { id: 4, nombre: 'Rincón del Colibrí' }, traspasos: [{ ...traspasoBase, estado: 'ENVIADO' }] });
    if (url.endsWith('/traspasos/9/recepcion')) return json({ ...traspasoBase, estado: 'CON_DIFERENCIA', litrosRecibidos: '11' }, 201);
    if (url.endsWith('/traspasos/9/cancelacion')) return json({ ...traspasoBase, estado: 'CANCELADO' }, 201);
    if (url.includes('/traspasos') && listaOverride) return json(listaOverride);
    if (url.endsWith('/traspasos/9/resolucion')) return json({ ...traspasoBase, estado: 'RESUELTO' }, 201);
    if (url.endsWith('/traspasos') && init?.method === 'POST') return json({ ...traspasoBase, estado: 'ENVIADO' }, 201);
    if (url.includes('/traspasos')) return json([{ ...traspasoBase, estado: 'CON_DIFERENCIA', recibidoPor: { id: 3, nombre: 'Ana' }, recibidoAt: '2026-11-21T10:00:00.000Z', litrosRecibidos: '11',
      detalles: traspasoBase.detalles.map((linea) => ({ ...linea, cantidadRecibida: linea.formato === 'CUBETA_10' ? 1 : 1 })) }]);
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function render(page: ReactNode, permissions: string[], path = '/', pattern = '/', roles: string[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Routes><Route element={<Outlet context={{ id: 1, username: 'u', nombre: 'U', repartidorId: null, roles, permissions }} />}><Route path={pattern} element={page} /></Route></Routes>
  </MemoryRouter></QueryClientProvider>));
  await flush(); await flush();
}

describe('Inventario de producción y traspasos UX', () => {
  it('registers a production count only with the counted flavors', async () => {
    await render(<InventarioProduccionPage />, ['inventario-produccion:read', 'inventario-produccion:manage']);
    expect(container.textContent).toContain('25 L');
    expect(container.textContent).toContain('Salida por entrega a tienda · Abarrotes Lupita · Fresa · Jonathan');
    await act(async () => button('Registrar conteo físico')!.click());
    await act(async () => setValue(container.querySelector('input[aria-label="Litros contados de Fresa"]') as HTMLInputElement, '24,5'));
    expect(button('Guardar conteo (1 sabores)')!.disabled).toBe(false);
    await act(async () => button('Guardar conteo')!.click()); await flush();
    expect(body('/inventario-produccion/conteos')).toEqual({ detalles: [{ saborId: 1, litros: '24.5' }], ubicacion: UBICACION_PRUEBA });
  });

  it('sends buckets and loose liters, blocking shipments above the production balance', async () => {
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:manage']);
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, '4'));
    await act(async () => setValue(container.querySelector('select[aria-label="Sabor de la línea 1"]') as HTMLSelectElement, '1'));
    await act(async () => setValue(container.querySelector('input[aria-label="Cantidad de la línea 1"]') as HTMLInputElement, '3'));
    expect(container.textContent).toContain('No alcanza el inventario de producción para: Fresa (se envían 30 L, hay 25 L)');
    expect(button('Enviar traspaso')!.disabled).toBe(true);
    await act(async () => setValue(container.querySelector('input[aria-label="Cantidad de la línea 1"]') as HTMLInputElement, '2'));
    await act(async () => button('Agregar sabor')!.click());
    await act(async () => setValue(container.querySelector('select[aria-label="Sabor de la línea 2"]') as HTMLSelectElement, '2'));
    await act(async () => setValue(container.querySelector('select[aria-label="Formato de la línea 2"]') as HTMLSelectElement, 'LITRO'));
    expect(container.textContent).toContain('Total: 21 L');
    // La nota es opcional: su campo solo aparece al marcar la casilla, y al desmarcarla se descarta.
    expect(container.querySelector('input[maxlength="500"]')).toBeNull();
    const casilla = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((input) => input.parentElement?.textContent?.includes('Agregar nota para la sucursal'))!;
    await act(async () => casilla.click());
    await act(async () => setValue(container.querySelector('input[maxlength="500"]') as HTMLInputElement, 'Va la fresa del martes'));
    await act(async () => casilla.click());
    expect(container.querySelector('input[maxlength="500"]')).toBeNull();
    await act(async () => casilla.click());
    expect((container.querySelector('input[maxlength="500"]') as HTMLInputElement).value).toBe('');
    await act(async () => setValue(container.querySelector('input[maxlength="500"]') as HTMLInputElement, 'Va la fresa del martes'));
    await act(async () => button('Enviar traspaso')!.click()); await flush();
    expect(body('/traspasos')).toEqual({ sucursalId: 4, nota: 'Va la fresa del martes', ubicacion: UBICACION_PRUEBA, detalles: [{ saborId: 1, formato: 'CUBETA_10', cantidad: 2 }, { saborId: 2, formato: 'LITRO', cantidad: 1 }] });
    expect(container.textContent).toContain('Traspaso #9 enviado a Rincón del Colibrí');
    expect(button('Resolver diferencia')).toBeUndefined();
  });

  it('fase B3: carga lo aprobado en la propuesta del día en cubetas, litros sueltos y paquetes', async () => {
    aprobadaOverride = { propuestaId: 3, version: 2, fecha: '2026-11-21', sabores: [{ saborId: 1, sabor: 'Fresa', litros: '21.5' }], insumos: [{ insumoId: 7, insumo: 'Envase de litro', piezas: 65 }] };
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:manage', 'insumos:read']);
    expect(button('Cargar lo aprobado')).toBeUndefined();
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, '4')); await flush(); await flush();
    expect(calls.some((c) => /\/propuestas-abastecimiento\/aprobada\?sucursalId=4&fecha=\d{4}-\d{2}-\d{2}$/.test(c.url))).toBe(true);
    expect(container.textContent).toContain('Fresa 21.5 L · Envase de litro 65 pzas');
    await act(async () => button('Cargar lo aprobado')!.click());
    expect(container.textContent).toContain('Total: 22 L');
    await act(async () => button('Enviar traspaso')!.click()); await flush();
    expect(body('/traspasos')).toEqual({ sucursalId: 4, ubicacion: UBICACION_PRUEBA, detalles: [{ saborId: 1, formato: 'CUBETA_10', cantidad: 2 }, { saborId: 1, formato: 'LITRO', cantidad: 2 }], insumos: [{ insumoId: 7, piezas: 65 }] });
  });

  it('fase C: atiende requisiciones de la sucursal; si surte menos exige la nota', async () => {
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:manage', 'insumos:read', 'requisiciones:read']);
    expect(container.textContent).toContain('Requisiciones de sucursales');
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, '4')); await flush();
    const casillas = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].filter((input) => input.parentElement?.textContent?.startsWith('#'));
    expect(casillas.map((c) => c.parentElement?.textContent)).toEqual(['#5 · Ana · ' + new Date('2026-11-21T10:00:00.000Z').toLocaleString('es-MX') + ' · Fresa 12 L · Envase de litro 40 pzas · “Se acabó”']);
    await act(async () => casillas[0].click());
    await act(async () => button('Cargar lo pedido')!.click());
    expect(container.textContent).toContain('Total: 12 L');
    expect(container.textContent).not.toContain('surte menos de lo pedido');
    // Producción solo tiene 25 L de fresa: baja la cubeta de 10 a una de 6 y surte menos.
    await act(async () => setValue(container.querySelector('select[aria-label="Formato de la línea 1"]') as HTMLSelectElement, 'CUBETA_6'));
    expect(container.textContent).toContain('surte menos de lo pedido');
    expect(button('Enviar traspaso')!.disabled).toBe(true);
    await act(async () => setValue(container.querySelector('input[maxlength="500"]') as HTMLInputElement, 'Solo había 8 L'));
    await act(async () => button('Enviar traspaso')!.click()); await flush();
    expect(body('/traspasos')).toMatchObject({ sucursalId: 4, nota: 'Solo había 8 L', requisicionIds: [5], insumos: [{ insumoId: 7, piezas: 40 }] });
  });

  it('fase C: el administrador cancela una requisición con motivo', async () => {
    await render(<TraspasosPage />, ['traspasos:read', 'requisiciones:read', 'requisiciones:cancel']);
    await act(async () => button('Cancelar requisición')!.click());
    expect(button('Confirmar cancelación')!.disabled).toBe(true);
    await act(async () => setValue(container.querySelector('input[aria-label="Motivo de cancelación de la requisición 5"]') as HTMLInputElement, 'Duplicada'));
    await act(async () => button('Confirmar cancelación')!.click()); await flush();
    expect(body('/requisiciones/5/cancelacion')).toEqual({ motivo: 'Duplicada' });
  });

  it('envía solo insumos sumando paquetes y piezas sueltas, sin pasar del saldo de producción', async () => {
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:manage', 'insumos:read']);
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, '4'));
    await act(async () => button('Agregar insumo o artículo')!.click());
    await act(async () => button('Quitar')!.click());
    expect(container.querySelector('select[aria-label="Sabor de la línea 1"]')).toBeNull();
    await act(async () => setValue(container.querySelector('select[aria-label="Insumo 1"]') as HTMLSelectElement, '7'));
    await act(async () => setValue(container.querySelector('input[aria-label="Paquetes del insumo 1"]') as HTMLInputElement, '4'));
    expect(container.textContent).toContain('No alcanzan los insumos de producción: Envase de litro (se envían 120, hay 100)');
    expect(button('Enviar traspaso')!.disabled).toBe(true);
    await act(async () => setValue(container.querySelector('input[aria-label="Paquetes del insumo 1"]') as HTMLInputElement, '2'));
    await act(async () => setValue(container.querySelector('input[aria-label="Piezas sueltas del insumo 1"]') as HTMLInputElement, '5'));
    expect(container.textContent).toContain('65 pzas');
    await act(async () => button('Enviar traspaso')!.click()); await flush();
    expect(body('/traspasos')).toEqual({ sucursalId: 4, ubicacion: UBICACION_PRUEBA, detalles: [], insumos: [{ insumoId: 7, piezas: 65 }] });
  });

  it('envía hielitos sin saldo de producción aunque no haya conteo inicial de insumos', async () => {
    insumosOverride = { ...inventarioInsumos, conteoInicialRegistrado: false, articulos: [{ insumoId: 8, insumo: 'Hielito fresa', clase: 'HIELITO', piezasPorPaquete: 12 }] };
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:manage', 'insumos:read']);
    await act(async () => setValue(container.querySelector('select') as HTMLSelectElement, '4'));
    expect(container.textContent).toContain('Hielitos, cereales y extras sí se pueden enviar');
    await act(async () => button('Agregar insumo o artículo')!.click());
    await act(async () => button('Quitar')!.click());
    const opciones = [...(container.querySelector('select[aria-label="Insumo 1"]') as HTMLSelectElement).options].map((o) => o.textContent);
    expect(opciones).toEqual(['Seleccionar insumo', 'Hielito fresa · Hielito']);
    await act(async () => setValue(container.querySelector('select[aria-label="Insumo 1"]') as HTMLSelectElement, '8'));
    await act(async () => setValue(container.querySelector('input[aria-label="Paquetes del insumo 1"]') as HTMLInputElement, '20'));
    expect(container.textContent).not.toContain('No alcanzan');
    await act(async () => button('Enviar traspaso')!.click()); await flush();
    expect(body('/traspasos')).toEqual({ sucursalId: 4, ubicacion: UBICACION_PRUEBA, detalles: [], insumos: [{ insumoId: 8, piezas: 240 }] });
  });

  it('muestra los insumos enviados y recibidos de cada traspaso', async () => {
    listaOverride = [{ ...traspasoBase, estado: 'CON_DIFERENCIA', recibidoPor: { id: 3, nombre: 'Ana' }, recibidoAt: '2026-11-21T10:00:00.000Z', litrosRecibidos: '21',
      detalles: traspasoBase.detalles.map((linea) => ({ ...linea, cantidadRecibida: linea.cantidadEnviada })), insumos: [{ insumoId: 7, insumo: 'Envase de litro', piezasEnviadas: 30, piezasRecibidas: 28 }] }];
    await render(<TraspasosPage />, ['traspasos:read']);
    expect(container.querySelector('[aria-label="Insumos del traspaso 9"]')!.textContent).toContain('Enviado 30 pzas · recibido 28');
  });

  it('lets only the administrator resolve a difference with an explanation', async () => {
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:resolve']);
    expect(container.textContent).toContain('Con diferencia por resolver');
    expect(container.textContent).toContain('Enviado 2 · recibido 1');
    expect(button('Resolver diferencia')!.disabled).toBe(true);
    await act(async () => (container.querySelectorAll('input[type="radio"]')[1] as HTMLInputElement).click());
    await act(async () => setValue(container.querySelector('input[aria-label="Explicación de la resolución del traspaso 9"]') as HTMLInputElement, 'Se cayó una cubeta'));
    await act(async () => button('Resolver diferencia')!.click()); await flush();
    expect(body('/traspasos/9/resolucion')).toEqual({ resolucion: 'PERDIDA', nota: 'Se cayó una cubeta' });
  });

  it('blocks shipments until production registers its initial count', async () => {
    saldosOverride = { ...saldos, conteoInicialRegistrado: false, ultimoConteo: null };
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:manage']);
    expect(container.textContent).toContain('Producción todavía no registra su conteo inicial');
    expect(button('Enviar traspaso')!.disabled).toBe(true);
  });

  it('cancels a transfer in transit only with a reason, and only for its sender or an administrator', async () => {
    listaOverride = [{ ...traspasoBase, estado: 'ENVIADO', enviadoPor: { id: 1, nombre: 'U' } }];
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:cancel']);
    await act(async () => button('Cancelar traspaso')!.click());
    expect(button('Confirmar cancelación')!.disabled).toBe(true);
    await act(async () => setValue(container.querySelector('input[aria-label="Motivo de cancelación del traspaso 9"]') as HTMLInputElement, 'Sabor equivocado'));
    await act(async () => button('Confirmar cancelación')!.click()); await flush();
    expect(body('/traspasos/9/cancelacion')).toEqual({ motivo: 'Sabor equivocado' });
  });

  it('hides cancellation from someone who did not send the transfer', async () => {
    listaOverride = [{ ...traspasoBase, estado: 'ENVIADO' }];
    await render(<TraspasosPage />, ['traspasos:read', 'traspasos:cancel']);
    expect(button('Cancelar traspaso')).toBeUndefined();
  });

  it('does not ask the general administrator for location', async () => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: () => { throw new Error('no debe pedirse'); } } });
    await render(<InventarioProduccionPage />, ['inventario-produccion:read', 'inventario-produccion:manage'], '/', '/', ['ADMIN_GENERAL']);
    await act(async () => button('Registrar conteo físico')!.click());
    await act(async () => setValue(container.querySelector('input[aria-label="Litros contados de Fresa"]') as HTMLInputElement, '24'));
    await act(async () => button('Guardar conteo')!.click()); await flush();
    expect(body('/inventario-produccion/conteos')).toEqual({ detalles: [{ saborId: 1, litros: '24' }] });
  });

});
