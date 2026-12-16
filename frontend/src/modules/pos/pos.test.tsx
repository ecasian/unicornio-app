// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { CortesPosPage } from './CortesPosPage';
import { ProductosPosPage } from './ProductosPosPage';
import { CategoriasPosPage } from './CategoriasPosPage';
import { PromocionesPosPage } from './PromocionesPosPage';
import { errorPromocion } from './promociones';
import { TerminalesPosPage } from './TerminalesPosPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
let terminales: unknown[];
let productos: unknown[];
let cortesRespuesta: unknown = { fecha: '2026-11-29', timezone: 'America/Mexico_City', turnos: [] };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.startsWith(text)) as HTMLButtonElement;
const field = <T extends HTMLElement>(label: string) => container.querySelector(`[aria-label="${label}"]`) as T;
const body = (method: string, suffix: string) => JSON.parse(String(calls.find((call) => call.init?.method === method && call.url.endsWith(suffix))?.init?.body));

function type(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

const sucursales = [
  { id: 1, nombre: 'Colibrí', activo: true, createdAt: '', updatedAt: '' },
  { id: 2, nombre: 'San Fernando', activo: true, createdAt: '', updatedAt: '' },
];
const terminalActiva = {
  id: 9, nombre: 'Caja Colibrí', sucursal: { id: 1, nombre: 'Colibrí' }, estado: 'ACTIVA', emparejadaAt: '2026-11-27T15:00:00.000Z',
  ultimoUsoAt: '2026-11-27T16:00:00.000Z', revocadaAt: null, codigoVenceAt: null, createdAt: '2026-11-27T14:00:00.000Z',
};
const ticket = {
  mensaje: '¡Gracias por tu compra!',
  sucursales: [
    { id: 1, nombre: 'Colibrí', activo: true, direccionTicket: 'Av. Colibrí 1', telefonoTicket: null },
    { id: 2, nombre: 'San Fernando', activo: true, direccionTicket: null, telefonoTicket: null },
  ],
};
const categorias = [
  { id: 1, nombre: 'Vasos', icono: 'VASO', orden: 10, activo: true, productosActivos: 1, productosInactivos: 0 },
  { id: 3, nombre: 'Litro', icono: 'LITRO', orden: 30, activo: true, productosActivos: 0, productosInactivos: 0 },
  { id: 5, nombre: 'Cereales', icono: 'CEREAL', orden: 50, activo: true, productosActivos: 0, productosInactivos: 0 },
  { id: 8, nombre: 'Bebidas', icono: 'BEBIDA', orden: 60, activo: false, productosActivos: 0, productosInactivos: 0 },
];
const vaso = {
  id: 4, nombre: 'Vaso chico 290 ml', categoriaId: 1, categoria: 'Vasos', esHielito: false, requiereSabor: true, toppingsIncluidos: 2, precioBase: '41.00', orden: 1, activo: true,
  cuentaParaRegalo: false, regaloPredeterminado: false, canjeableComoRegalo: false, litrosYogurt: '0.290', ventaMostrador: true,
  preciosSucursal: [{ sucursalId: 2, sucursal: 'San Fernando', precio: '52.00' }],
  receta: [{ insumoId: 7, insumo: 'Vaso chico', insumoActivo: true, piezas: 1 }],
};

const dosPorUno = {
  id: 1, nombre: '2x1 en hielitos', tipo: 'NXM', lleva: 2, paga: 1, porcentaje: null, precio: null, dias: [0, 1, 2, 3, 4, 5, 6], desde: null, hasta: null, activo: true,
  productos: [], categorias: [{ id: 4, nombre: 'Hielitos', activo: true }], sucursales: [],
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  terminales = [terminalActiva];
  productos = [vaso];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    const method = init?.method ?? 'GET';
    if (url.endsWith('/sucursales')) return json(sucursales);
    if (url.includes('/pos/cortes')) return json(cortesRespuesta);
    if (url.endsWith('/pos/ticket') && method === 'PUT') return json({ ...ticket, mensaje: JSON.parse(String(init?.body)).mensaje });
    if (url.endsWith('/pos/ticket')) return json(ticket);
    if (url.endsWith('/impresora')) return json({ ...terminalActiva, impresoraHost: '192.168.1.50', impresoraPuerto: 9100 });
    if (url.endsWith('/pos/terminales') && method === 'POST') {
      return json({ ...terminalActiva, id: 10, nombre: 'Caja San Fernando', sucursal: { id: 2, nombre: 'San Fernando' }, estado: 'PENDIENTE', emparejadaAt: null, codigoVenceAt: '2026-11-27T18:15:00.000Z', codigo: 'K7MQ2XPA' }, 201);
    }
    if (url.endsWith('/pos/terminales')) return json(terminales);
    if (url.endsWith('/pos/terminales/9/revocacion')) return json({ ...terminalActiva, estado: 'REVOCADA' });
    if (url.endsWith('/pos/categorias') && method === 'POST') return json({ ...categorias[3], id: 9, ...JSON.parse(String(init?.body)), activo: true }, 201);
    if (url.endsWith('/pos/categorias')) return json(categorias);
    if (url.endsWith('/pos/categorias/8')) return json({ ...categorias[3], activo: true });
    if (url.endsWith('/pos/promociones') && method === 'POST') return json({ ...dosPorUno, id: 2, ...JSON.parse(String(init?.body)) }, 201);
    if (url.endsWith('/pos/promociones')) return json([dosPorUno]);
    if (url.endsWith('/pos/promociones/1')) return json({ ...dosPorUno, activo: false });
    if (url.endsWith('/pos/productos') && method === 'POST') return json({ ...vaso, id: 5 }, 201);
    if (url.endsWith('/pos/productos')) return json(productos);
    if (url.endsWith('/pos/productos/4/precios-sucursal')) return json(vaso);
    if (url.endsWith('/pos/productos/4/receta')) return json(vaso);
    if (url.endsWith('/insumos')) return json([{ id: 7, nombre: 'Vaso chico', piezasPorPaquete: 50, minimoProduccion: null, activo: true, createdAt: '', updatedAt: '' }, { id: 8, nombre: 'Cuchara', piezasPorPaquete: null, minimoProduccion: null, activo: true, createdAt: '', updatedAt: '' }]);
    if (url.endsWith('/pos/productos/4')) return json({ ...vaso, activo: false });
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render(page: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}>{page}</QueryClientProvider>));
  await flush(); await flush();
}

describe('Terminales de caja', () => {
  it('registers a terminal only for branches without one and shows the one-time code', async () => {
    await render(<TerminalesPosPage />);
    expect(container.textContent).toContain('Caja Colibrí');
    expect(container.textContent).toContain('Activa');
    const options = [...field<HTMLSelectElement>('Sucursal de la terminal').options].map((option) => option.textContent);
    expect(options).toEqual(['Selecciona…', 'San Fernando']);
    await act(async () => { type(field('Sucursal de la terminal'), '2'); type(field('Nombre de la terminal'), 'Caja San Fernando'); });
    await act(async () => button('Registrar y obtener código').click()); await flush();
    expect(body('POST', '/pos/terminales')).toEqual({ sucursalId: 2, nombre: 'Caja San Fernando' });
    expect(field('Código de emparejamiento').textContent).toBe('K7MQ-2XPA');
  });

  it('asks for confirmation before revoking a terminal', async () => {
    await render(<TerminalesPosPage />);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    await act(async () => button('Revocar').click()); await flush();
    expect(calls.some((call) => call.url.endsWith('/revocacion'))).toBe(false);
    await act(async () => button('Revocar').click()); await flush();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(calls.some((call) => call.url.endsWith('/pos/terminales/9/revocacion') && call.init?.method === 'POST')).toBe(true);
  });
});

describe('Impresora y datos del ticket', () => {
  it('guarda la IP de la impresora de una terminal', async () => {
    await render(<TerminalesPosPage />);
    expect(container.textContent).toContain('Sin impresora: la caja mostrará el ticket en pantalla.');
    await act(async () => type(field('IP de la impresora de Caja Colibrí'), '192.168.1.50'));
    await act(async () => button('Guardar impresora').click()); await flush();
    expect(body('PUT', '/pos/terminales/9/impresora')).toEqual({ host: '192.168.1.50', puerto: 9100 });
  });

  it('guarda el mensaje y los datos de cada sucursal', async () => {
    await render(<TerminalesPosPage />);
    expect(field<HTMLInputElement>('Dirección de Colibrí').value).toBe('Av. Colibrí 1');
    await act(async () => { type(field('Mensaje del ticket'), '¡Vuelve pronto!'); type(field('Teléfono de San Fernando'), '55 1234 5678'); });
    await act(async () => button('Guardar datos del ticket').click()); await flush();
    expect(body('PUT', '/pos/ticket')).toEqual({ mensaje: '¡Vuelve pronto!', sucursales: [
      { sucursalId: 1, direccion: 'Av. Colibrí 1', telefono: '' },
      { sucursalId: 2, direccion: '', telefono: '55 1234 5678' },
    ] });
  });
});

describe('Productos y precios del punto de venta', () => {
  it('lists products by category with their branch prices', async () => {
    await render(<ProductosPosPage />);
    expect(container.textContent).toContain('Vasos');
    expect(container.textContent).toContain('$41.00 base · con sabor · 2 toppings incluidos');
    expect(container.textContent).toContain('San Fernando: $52.00');
  });

  it('creates a product with a validated price', async () => {
    await render(<ProductosPosPage />);
    await act(async () => button('Agregar producto').click());
    await act(async () => { type(field('Nombre del producto'), 'Granola chica 130 g'); type(field('Categoría'), '5'); type(field('Precio base'), '30.5x'); });
    expect(button('Guardar producto').disabled).toBe(true);
    await act(async () => { type(field('Precio base'), '30'); });
    const sabor = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => sabor.click());
    await act(async () => button('Guardar producto').click()); await flush();
    expect(body('POST', '/pos/productos')).toEqual({
      nombre: 'Granola chica 130 g', categoriaId: 5, esHielito: false, requiereSabor: false, toppingsIncluidos: 0, precioBase: '30', orden: 0,
      cuentaParaRegalo: false, regaloPredeterminado: false, canjeableComoRegalo: false, litrosYogurt: null, pedidoAnticipado: false, ventaMostrador: true, kgNatas: null, precioIgualAId: null,
    });
  });

  it('valida y guarda los litros de yogurt que descuenta cada unidad', async () => {
    await render(<ProductosPosPage />);
    expect(container.textContent).toContain('descuenta 0.290 L');
    await act(async () => button('Agregar producto').click());
    await act(async () => { type(field('Nombre del producto'), 'Vaso mediano 350 ml'); type(field('Categoría'), '1'); type(field('Precio base'), '43'); type(field('Litros de yogurt por unidad'), '0'); });
    expect(button('Guardar producto').disabled).toBe(true);
    await act(async () => { type(field('Litros de yogurt por unidad'), '5.5'); });
    expect(button('Guardar producto').disabled).toBe(true);
    await act(async () => { type(field('Litros de yogurt por unidad'), '0.350'); });
    await act(async () => button('Guardar producto').click()); await flush();
    expect(body('POST', '/pos/productos')).toMatchObject({ nombre: 'Vaso mediano 350 ml', litrosYogurt: '0.350' });
  });

  it('replaces branch prices, leaving empty branches on the base price', async () => {
    await render(<ProductosPosPage />);
    await act(async () => button('Precios por sucursal').click());
    expect(field<HTMLInputElement>('Precio en San Fernando').value).toBe('52.00');
    await act(async () => { type(field('Precio en San Fernando'), ''); type(field('Precio en Colibrí'), '42'); });
    await act(async () => button('Guardar precios').click()); await flush();
    expect(body('PUT', '/pos/productos/4/precios-sucursal')).toEqual({ precios: [{ sucursalId: 1, precio: '42' }] });
  });

  it('marca un producto que suma para la promoción y desactiva las opciones de regalo', async () => {
    await render(<ProductosPosPage />);
    await act(async () => button('Agregar producto').click());
    await act(async () => { type(field('Nombre del producto'), 'Litro envase'); type(field('Categoría'), '3'); type(field('Precio base'), '65'); });
    await act(async () => field<HTMLInputElement>('Es el regalo').click());
    await act(async () => field<HTMLInputElement>('Suma para el regalo').click());
    expect(field<HTMLInputElement>('Es el regalo').checked).toBe(false);
    expect(field<HTMLInputElement>('Es el regalo').disabled).toBe(true);
    await act(async () => button('Guardar producto').click()); await flush();
    expect(body('POST', '/pos/productos')).toMatchObject({ cuentaParaRegalo: true, regaloPredeterminado: false, canjeableComoRegalo: false });
  });

  it('ofrece solo categorías activas y exige elegir una', async () => {
    await render(<ProductosPosPage />);
    await act(async () => button('Agregar producto').click());
    const opciones = [...field<HTMLSelectElement>('Categoría').options].filter((o) => !o.disabled).map((o) => o.textContent);
    expect(opciones).toEqual(['Vasos', 'Litro', 'Cereales']);
    await act(async () => { type(field('Nombre del producto'), 'Hielito'); type(field('Precio base'), '15'); });
    expect(button('Guardar producto').disabled).toBe(true);
    await act(async () => { type(field('Categoría'), '1'); });
    await act(async () => field<HTMLInputElement>('Es hielito').click());
    await act(async () => button('Guardar producto').click()); await flush();
    expect(body('POST', '/pos/productos')).toMatchObject({ categoriaId: 1, esHielito: true });
  });

  it('deactivates instead of deleting', async () => {
    await render(<ProductosPosPage />);
    await act(async () => button('Desactivar').click()); await flush();
    expect(body('PATCH', '/pos/productos/4')).toEqual({ activo: false });
  });
});

describe('Categorías de la caja', () => {
  it('lista, crea y activa categorías; no deja desactivar una con productos activos', async () => {
    await render(<CategoriasPosPage />);
    expect(container.textContent).toContain('Vasos');
    expect(container.textContent).toContain('1 producto activo');
    const desactivar = [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Desactivar') as HTMLButtonElement[];
    expect(desactivar[0].disabled).toBe(true);
    expect(desactivar[1].disabled).toBe(false);
    await act(async () => button('Activar').click()); await flush();
    expect(body('PATCH', '/pos/categorias/8')).toEqual({ activo: true });
    await act(async () => button('Agregar categoría').click());
    await act(async () => { type(field('Nombre de la categoría'), '  Postres '); type(field('Ícono'), 'POSTRE'); type(field('Orden de la categoría'), '65'); });
    await act(async () => button('Guardar categoría').click()); await flush();
    expect(body('POST', '/pos/categorias')).toEqual({ nombre: 'Postres', icono: 'POSTRE', orden: 65 });
  });
});

describe('Promociones de la caja', () => {
  it('lista, desactiva y crea una promoción por porcentaje para ciertos días y una sucursal', async () => {
    await render(<PromocionesPosPage />);
    expect(container.textContent).toContain('2x1 en hielitos');
    expect(container.textContent).toContain('Lleva 2, paga 1 · todos los días · todas las sucursales');
    expect(container.textContent).toContain('Hielitos (categoría)');
    await act(async () => button('Desactivar').click()); await flush();
    expect(body('PATCH', '/pos/promociones/1')).toEqual({ activo: false });

    await act(async () => button('Agregar promoción').click()); await flush(); await flush();
    const guardar = button('Guardar promoción');
    await act(async () => { type(field('Nombre de la promoción'), ' Martes de vasos '); type(field('Tipo de promoción'), 'PORCENTAJE'); });
    await act(async () => { type(field('Porcentaje'), '15'); });
    for (const dia of ['Dom', 'Lun', 'Mié', 'Jue', 'Vie', 'Sáb']) await act(async () => field<HTMLInputElement>(dia).click());
    expect(guardar.disabled).toBe(true);
    expect(container.textContent).toContain('Marca al menos un producto o una categoría.');
    const casilla = (texto: string) => [...container.querySelectorAll('label')].find((l) => l.textContent === texto)!.querySelector('input') as HTMLInputElement;
    expect(() => casilla('Bebidas')).toThrow();
    await act(async () => { casilla('Vaso chico 290 ml').click(); casilla('San Fernando').click(); });
    await act(async () => guardar.click()); await flush();
    expect(body('POST', '/pos/promociones')).toEqual({
      nombre: 'Martes de vasos', tipo: 'PORCENTAJE', lleva: null, paga: null, porcentaje: 15, precio: null, dias: [2], desde: null, hasta: null,
      productoIds: [4], categoriaIds: [], sucursalIds: [2],
    });
  });

  it('revisa las reglas de cada tipo antes de enviar', () => {
    const base = { nombre: 'X', tipo: 'NXM' as const, lleva: 3, paga: 2, porcentaje: null, precio: null, dias: [1], desde: null, hasta: null, productoIds: [1], categoriaIds: [], sucursalIds: [] };
    expect(errorPromocion(base)).toBeNull();
    expect(errorPromocion({ ...base, paga: 3 })).toMatch(/menor/);
    expect(errorPromocion({ ...base, tipo: 'PRECIO_ESPECIAL', precio: 'abc' })).toMatch(/precio/);
    expect(errorPromocion({ ...base, desde: '2026-12-10', hasta: '2026-12-01' })).toMatch(/posterior/);
  });
});

describe('Cortes de caja', () => {
  it('muestra cada turno con faltante, sobrante o pendiente y filtra por día y sucursal', async () => {
    const base = {
      sucursal: { id: 1, nombre: 'Colibrí' }, terminal: { id: 9, nombre: 'Caja' }, abiertoAt: '2026-11-29T14:00:00.000Z',
      resumen: { ventas: 3, totalVentas: '200.00', porMetodo: { EFECTIVO: '150.00', TARJETA_CREDITO: '50.00', TARJETA_DEBITO: '0.00', TRANSFERENCIA: '0.00' },
        cancelaciones: 1, totalCancelado: '50.00', efectivoCancelado: '50.00', entradas: '200.00', retiros: '300.00', aperturasCajon: 1, fondoInicial: '500.00', efectivoEsperado: '500.00' },
      cierreAutorizadoPor: null, notaCierre: null,
    };
    cortesRespuesta = { fecha: '2026-11-29', timezone: 'America/Mexico_City', turnos: [
      { ...base, id: 1, estado: 'CERRADO', cajera: { id: 3, nombre: 'Ana' }, cerradoAt: '2026-11-29T20:00:00.000Z', cerradoPor: { id: 3, nombre: 'Ana' }, efectivoContado: '495.00', diferencia: '-5.00', notaCierre: 'Faltó una moneda',
        abiertoSinConexion: false, cerradoSinConexion: true, ventasSinConexion: 2,
        ventasConDiferencias: [{ folio: '9-000004', diferencias: [{ tipo: 'PRECIO', detalle: 'Vaso: cobrado 50.00, vigente 55.00' }] }] },
      { ...base, id: 2, estado: 'CERRADO', cajera: { id: 4, nombre: 'Rosa' }, cerradoAt: '2026-11-29T23:00:00.000Z', cerradoPor: { id: 3, nombre: 'Ana' }, cierreAutorizadoPor: { id: 1, nombre: 'Fer' }, efectivoContado: '510.00', diferencia: '10.00' },
      { ...base, id: 3, estado: 'ABIERTO', cajera: { id: 3, nombre: 'Ana' }, cerradoAt: null, cerradoPor: null, efectivoContado: null, diferencia: null,
        turnoSucursal: 'VESPERTINO', cierreProgramadoAt: '2026-11-30T03:00:00.000Z', conteos: [{ reporteId: 7, momento: 'APERTURA', confirmadoAt: '2026-11-29T22:30:00.000Z', corregido: false }] },
      { ...base, id: 4, estado: 'CERRADO', cajera: { id: 4, nombre: 'Rosa' }, cerradoAt: '2026-11-29T18:00:00.000Z', cerradoPor: { id: 4, nombre: 'Rosa' }, cierreAutorizadoPor: { id: 1, nombre: 'Fer' }, efectivoContado: '500.00', diferencia: '0.00',
        turnoSucursal: 'MATUTINO', cierreProgramadoAt: '2026-11-29T20:30:00.000Z', cierreAnticipado: true, motivoCierreAnticipado: 'Se fue la luz',
        conteos: [{ reporteId: 5, momento: 'APERTURA', confirmadoAt: '2026-11-29T14:00:00.000Z', corregido: false }, { reporteId: 6, momento: 'CIERRE', confirmadoAt: '2026-11-29T18:00:00.000Z', corregido: true }] },
    ] };
    await render(<MemoryRouter><CortesPosPage /></MemoryRouter>);
    expect(container.textContent).toContain('Faltante $5.00');
    expect(container.textContent).toContain('Sobrante $10.00');
    expect(container.textContent).toContain('Sin corte');
    expect(container.textContent).toContain('Corte autorizado por Fer');
    expect(container.textContent).toContain('Nota del corte: Faltó una moneda');
    expect(container.textContent).toContain('Sin internet: corte, 2 ventas');
    expect(container.textContent).toContain('Folio 9-000004: Vaso: cobrado 50.00, vigente 55.00');
    // Fase 6: turno de la sucursal, hora de corte, cierre anticipado y conteos de inventario.
    expect(container.textContent).toContain('Ana · Vespertino');
    expect(container.textContent).toContain('Conteos de inventario: apertura · cierre pendiente');
    expect(container.textContent).toContain('Cerró antes de la hora: Se fue la luz · autorizó Fer');
    expect(container.textContent).toContain('Conteos de inventario: apertura · cierre · con corrección');
    await act(async () => { type(field('Día de los cortes'), '2026-11-28'); type(field('Sucursal de los cortes'), '2'); }); await flush();
    expect(calls.some((call) => call.url.endsWith('/pos/cortes?fecha=2026-11-28&sucursalId=2'))).toBe(true);
  });

  it('abre el día que indica el enlace del inicio', async () => {
    await render(<MemoryRouter initialEntries={['/admin/pos/cortes?fecha=2026-11-29']}><CortesPosPage /></MemoryRouter>);
    expect(calls.some((call) => call.url.endsWith('/pos/cortes?fecha=2026-11-29'))).toBe(true);
    expect(calls.some((call) => call.url.endsWith('/pos/cortes'))).toBe(false);
  });
});


describe('Receta de insumos', () => {
  it('guarda las piezas por unidad vendida y deja fuera los vacíos', async () => {
    await render(<ProductosPosPage />);
    expect(container.textContent).toContain('Insumos: 1 Vaso chico');
    await act(async () => button('Receta de insumos').click()); await flush();
    expect(field<HTMLInputElement>('Piezas de Vaso chico').value).toBe('1');
    await act(async () => type(field('Piezas de Cuchara'), '0'));
    expect(container.textContent).toContain('Escribe piezas enteras');
    await act(async () => type(field('Piezas de Cuchara'), '2'));
    await act(async () => button('Guardar receta').click()); await flush();
    expect(body('PUT', '/pos/productos/4/receta')).toEqual({ insumos: [{ insumoId: 7, piezas: 1 }, { insumoId: 8, piezas: 2 }] });
  });
});
