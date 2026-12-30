// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../shared/api/auth';

const api = vi.hoisted(() => ({ session: vi.fn(), logout: vi.fn(), login: vi.fn() }));
vi.mock('../shared/api/auth', () => ({ authApi: api }));
const inicio = vi.hoisted(() => ({ pendientes: vi.fn() }));
vi.mock('../shared/api/inicio', async (original) => ({ ...(await original<typeof import('../shared/api/inicio')>()), inicioApi: inicio }));
const tablero = vi.hoisted(() => ({ indicadores: vi.fn() }));
vi.mock('../shared/api/tablero', () => ({ tableroApi: tablero }));
vi.mock('../shared/api/pedidos-anticipados', () => ({ pedidosAnticipadosApi: { pendientes: vi.fn().mockResolvedValue({ pendientesDeConfirmar: 2 }) } }));
import { AuthenticatedLayout, HomePage, LoginPage } from './AuthPages';
import { ConfiguracionPage } from './ConfiguracionPage';

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
const user: AuthUser = {
  id: 4,
  username: 'fer',
  nombre: 'Fer',
  repartidorId: null,
  roles: ['OPERADOR_PRODUCCION'],
  permissions: ['auth:session', 'inventario-sucursales:manage', 'inventario-sucursales:read', 'sucursales:manage'],
};
const admin: AuthUser = { ...user, roles: ['ADMIN_GENERAL'], permissions: [...user.permissions, 'produccion:read', 'abastecimiento:read', 'pedidos-anticipados:read', 'pedidos-anticipados:manage', 'inventario-produccion:read', 'traspasos:read', 'reparto:operate', 'usuarios:manage'] };
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function renderRoute(path: string) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AuthenticatedLayout />}>
      <Route path="/inventario-sucursales/vivo" element={<p>En vivo disponible</p>} />
      <Route path="/inventario-sucursales/consulta" element={<p>Consulta disponible</p>} />
      <Route path="/sucursales/stock-objetivo" element={<p>Objetivos disponible</p>} />
      <Route path="/admin/usuarios" element={<p>Usuarios disponible</p>} />
      <Route path="/produccion" element={<p>Producción disponible</p>} />
      <Route path="/configuracion" element={<ConfiguracionPage />} />
      <Route path="/" element={<HomePage />} />
      </Route>
    </Routes>
  </MemoryRouter></QueryClientProvider>));
  for (let index = 0; index < 5; index++) await flush();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  api.session.mockResolvedValue(user);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('rutas autenticadas', () => {
  it('muestra solo las secciones permitidas y las pestañas de la sección actual', async () => {
    await renderRoute('/inventario-sucursales/consulta');
    expect(container.textContent).toContain('Consulta disponible');
    const secciones = container.querySelector('nav[aria-label="Secciones"]')!;
    expect([...secciones.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Sucursales']);
    expect(secciones.querySelector('a[href="/inventario-sucursales/vivo"]')?.getAttribute('aria-current')).toBe('location');
    expect(container.querySelector('a[href="/configuracion"]')?.textContent).toContain('Configuración');
    const pestanas = container.querySelector('nav[aria-label="Pestañas de Sucursales"]')!;
    expect([...pestanas.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Inventario en vivo', 'Inventario por turno']);
    expect(pestanas.querySelector('a[href="/inventario-sucursales/consulta"]')?.getAttribute('aria-current')).toBe('page');
    const movil = container.querySelector('nav[aria-label="Secciones en el celular"]')!;
    expect([...movil.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Sucursales', 'Ajustes']);
    // Sin permiso, no aparecen; el cierre por QR, la captura web y el Concentrado ya no existen.
    for (const href of ['/sucursales/propuesta-abastecimiento', '/admin/usuarios', '/produccion', '/inventario-sucursales', '/admin/qr-sucursales', '/sucursales']) {
      expect(container.querySelector(`a[href="${href}"]`)).toBeNull();
    }
  });

  it('agrupa las pestañas de configuración por subgrupo y marca una sola página activa', async () => {
    await renderRoute('/sucursales/stock-objetivo');
    expect(container.querySelectorAll('a[aria-current="page"]')).toHaveLength(1);
    const pestanas = container.querySelector('nav[aria-label="Pestañas de Sucursales"]')!;
    expect([...pestanas.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Configuración ›', 'Sucursales', 'Objetivos', 'Horarios de turno']);
    expect(pestanas.querySelector('a[href="/sucursales/stock-objetivo"]')?.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('nav[aria-label="Secciones"] a[href="/inventario-sucursales/vivo"]')?.hasAttribute('aria-current')).toBe(false);
  });

  it('ordena producción por uso y avisa de pedidos anticipados por confirmar', async () => {
    api.session.mockResolvedValue(admin);
    await renderRoute('/produccion');
    expect([...container.querySelectorAll('nav[aria-label="Secciones"] a')].map((link) => link.textContent)).toEqual(['Inicio', 'Producción2', 'Sucursales', 'Reparto']);
    const pestanas = container.querySelector('nav[aria-label="Pestañas de Producción"]')!;
    expect([...pestanas.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Qué producir', 'Pedidos anticipados2', 'YogurtBase', 'Inventario', 'Traspasos']);
    // El detalle por tienda ya no es pestaña: al abrirlo se marca «Qué producir».
    expect(pestanas.querySelector('a[href="/produccion/que-producir"]')?.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('nav[aria-label="Secciones"] a[href="/produccion/que-producir"]')?.textContent).toBe('Producción2');
    expect(container.querySelector('nav[aria-label="Secciones en el celular"] [aria-label="2 por confirmar"]')).toBeTruthy();
  });

  it('lleva directo a su primera sección a quien no tiene pendientes que resolver', async () => {
    await renderRoute('/');
    expect(container.textContent).toContain('En vivo disponible');
    expect(inicio.pendientes).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Recorridos guiados');
  });

  it('muestra los pendientes con su destino y fecha', async () => {
    api.session.mockResolvedValue(admin);
    inicio.pendientes.mockResolvedValue({ fecha: '2026-11-30', timezone: 'America/Mexico_City', pendientes: [
      { tipo: 'PEDIDOS_POR_CONFIRMAR', cantidad: 3 },
      { tipo: 'TRASPASOS_CON_DIFERENCIA', cantidad: 1 },
      { tipo: 'PROPUESTAS_EN_BORRADOR', cantidad: 1, fecha: '2026-12-01' },
      { tipo: 'CORTES_CON_DIFERENCIA', cantidad: 2, fecha: '2026-11-29' },
      { tipo: 'REQUISICIONES_ABIERTAS', cantidad: 2 },
      { tipo: 'SUCURSALES_EN_MINIMO', cantidad: 1 },
    ] });
    await renderRoute('/');
    expect(container.textContent).toContain('Hola, Fer');
    const filas = [...container.querySelectorAll('section[aria-labelledby="pendientes-titulo"] li a')];
    expect(filas.map((fila) => [fila.textContent, fila.getAttribute('href')])).toEqual([
      ['3 pedidos anticipados por confirmarRevisar →', '/produccion/pedidos-anticipados'],
      ['1 traspaso con diferencia por resolverResolver →', '/produccion/traspasos'],
      ['1 propuesta de abastecimiento en borradorAbrir →', '/sucursales/propuesta-abastecimiento?fecha=2026-12-01'],
      ['2 cortes de ayer con diferenciaVer cortes →', '/admin/pos/cortes?fecha=2026-11-29'],
      ['2 requisiciones de sucursal por atenderAtender →', '/produccion/traspasos'],
      ['1 sucursal con yogurt o insumos en el mínimoVer inventario →', '/inventario-sucursales/vivo'],
    ]);
    expect(container.querySelector('nav[aria-label="Secciones"] a[href="/"]')?.getAttribute('aria-current')).toBe('page');
  });

  it('dice que todo está al día cuando no hay pendientes', async () => {
    api.session.mockResolvedValue(admin);
    inicio.pendientes.mockResolvedValue({ fecha: '2026-11-30', timezone: 'America/Mexico_City', pendientes: [] });
    await renderRoute('/');
    expect(container.textContent).toContain('Todo al día. No hay procesos esperando tu decisión.');
  });

  it('muestra el tablero junto a los pendientes solo con tablero:read y cambia de periodo', async () => {
    api.session.mockResolvedValue({ ...admin, permissions: [...admin.permissions, 'tablero:read'] });
    inicio.pendientes.mockResolvedValue({ fecha: '2026-11-30', timezone: 'America/Mexico_City', pendientes: [] });
    tablero.indicadores.mockImplementation(async (periodo: string) => ({
      periodo, desde: periodo === 'HOY' ? '2026-11-30' : '2026-11-24', hasta: '2026-11-30', timezone: 'America/Mexico_City',
      ventaTotal: '1234.50', ventas: 3,
      sucursalMasVenta: { id: 1, nombre: 'Colibrí', valor: '900.00' }, sucursalMenosVenta: null,
      cajeraMasVenta: { id: 2, nombre: 'Ana', valor: '900.00' }, saborMasVendido: { id: 3, nombre: 'Nuez', valor: '2.5' },
      tiendaMasReposicion: { id: 4, nombre: 'Abarrotes Luz', valor: '5.5' }, tiendaMenosReposicion: { id: 5, nombre: 'Tienda Mar', valor: '0.0' },
      pedidosPorEntregar: { total: 2, paraHoy: 1 },
    }));
    await renderRoute('/');
    const panel = container.querySelector('section[aria-labelledby="tablero-titulo"]')!;
    expect(tablero.indicadores).toHaveBeenCalledWith('HOY');
    expect(panel.querySelector('button[aria-pressed="true"]')?.textContent).toBe('Hoy');
    for (const texto of ['$1,234.50', '3 ventas', 'Colibrí', 'Se necesitan dos sucursales con caja', 'Ana', 'Nuez2.5 L', 'Abarrotes Luz5.5 L', 'Tienda Mar0.0 L', '1 para hoy']) {
      expect(panel.textContent).toContain(texto);
    }
    expect(panel.textContent).toContain('hora de la Ciudad de México');
    expect(container.querySelector('section[aria-labelledby="pendientes-titulo"]')?.textContent).toContain('Todo al día');
    const semana = [...panel.querySelectorAll('button')].find((boton) => boton.textContent === '7 días')!;
    await act(async () => semana.click());
    for (let index = 0; index < 3; index++) await flush();
    expect(tablero.indicadores).toHaveBeenLastCalledWith('SIETE_DIAS');
    expect(semana.getAttribute('aria-pressed')).toBe('true');
    // En el celular las dos vistas se alternan; la del tablero se oculta hasta elegirla.
    const vistas = container.querySelector('[aria-label="Vista del inicio"]')!;
    expect(panel.parentElement?.className).toContain('hidden lg:block');
    await act(async () => (vistas.querySelectorAll('button')[1] as HTMLButtonElement).click());
    expect(panel.parentElement?.className).not.toContain('hidden');
    expect(container.querySelector('section[aria-labelledby="pendientes-titulo"]')?.className).toContain('hidden lg:block');
  });

  it('etiqueta las fechas con la zona horaria que devuelve el backend', async () => {
    api.session.mockResolvedValue({ ...admin, permissions: [...admin.permissions, 'tablero:read'] });
    inicio.pendientes.mockResolvedValue({ fecha: '2026-11-30', timezone: 'America/Tijuana', pendientes: [] });
    tablero.indicadores.mockResolvedValue({
      periodo: 'HOY', desde: '2026-11-30', hasta: '2026-11-30', timezone: 'America/Tijuana', ventaTotal: '0.00', ventas: 0,
      sucursalMasVenta: null, sucursalMenosVenta: null, cajeraMasVenta: null, saborMasVendido: null, tiendaMasReposicion: null, tiendaMenosReposicion: null,
      pedidosPorEntregar: { total: 0, paraHoy: 0 },
    });
    await renderRoute('/');
    const panel = container.querySelector('section[aria-labelledby="tablero-titulo"]')!;
    expect(panel.textContent).toContain('hora de Tijuana (America/Tijuana)');
    expect(panel.textContent).not.toContain('Ciudad de México');
  });

  it('no muestra el tablero sin tablero:read', async () => {
    api.session.mockResolvedValue(admin);
    inicio.pendientes.mockResolvedValue({ fecha: '2026-11-30', timezone: 'America/Mexico_City', pendientes: [] });
    await renderRoute('/');
    expect(container.querySelector('section[aria-labelledby="tablero-titulo"]')).toBeNull();
    expect(container.querySelector('[aria-label="Vista del inicio"]')).toBeNull();
    expect(tablero.indicadores).not.toHaveBeenCalled();
  });

  it('muestra en configuración solo los ajustes permitidos', async () => {
    await renderRoute('/configuracion');
    expect([...container.querySelectorAll('main section[aria-label]')].map((section) => section.getAttribute('aria-label'))).toEqual(['Sucursales']);
    expect([...container.querySelectorAll('main a')].map((link) => link.getAttribute('href'))).toEqual(['/configuracion/sucursales', '/sucursales/stock-objetivo', '/sucursales/horarios']);
    expect(container.querySelector('nav[aria-label="Secciones en el celular"] a[href="/configuracion"]')?.getAttribute('aria-current')).toBe('location');
  });

  it('blocks a deep route when the session lacks its required permission', async () => {
    await renderRoute('/admin/usuarios');
    expect(container.textContent).toContain('Acceso no autorizado');
    expect(container.textContent).not.toContain('Usuarios disponible');
  });

  it('does not expose the editable objectives page to a read-only role', async () => {
    api.session.mockResolvedValue({ ...user, permissions: ['auth:session', 'sucursales:read'] });
    await renderRoute('/sucursales/stock-objetivo');
    expect(container.textContent).toContain('Acceso no autorizado');
    expect(container.querySelector('a[href="/sucursales/stock-objetivo"]')).toBeNull();
  });
});

describe('inicio de sesión', () => {
  it('alterna visibilidad sin borrar el valor ni enviar el formulario', async () => {
    api.session.mockRejectedValue(new Error('Sin sesión'));
    await renderRoute('/login');
    const password = container.querySelector<HTMLInputElement>('#password')!;
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      valueSetter.call(password, 'demo-password');
      password.dispatchEvent(new Event('input', { bubbles: true }));
    });
    password.focus();
    const show = container.querySelector<HTMLButtonElement>('button[aria-label="Mostrar contraseña"]')!;
    expect(show.type).toBe('button');
    await act(async () => show.click());
    expect(password.type).toBe('text');
    expect(password.value).toBe('demo-password');
    expect(document.activeElement).toBe(password);
    expect(container.querySelector('button[type="submit"]')).toBeTruthy();
    expect(api.login).not.toHaveBeenCalled();
    const hide = container.querySelector<HTMLButtonElement>('button[aria-label="Ocultar contraseña"]')!;
    await act(async () => hide.click());
    expect(password.type).toBe('password');
    expect(password.value).toBe('demo-password');
    expect(api.login).not.toHaveBeenCalled();
  });
});

describe('UX-02: lo enfocado se ve completo entre la cabecera y la barra inferior', () => {
  const raiz = document.documentElement;
  const variable = (nombre: string) => raiz.style.getPropertyValue(nombre);
  /** Mide como el navegador: cada barra con su alto real y la pantalla con el suyo. */
  function medidas(alto: { pantalla: number; cabecera: number; barra: number }) {
    vi.spyOn(raiz, 'clientHeight', 'get').mockImplementation(() => alto.pantalla);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'HEADER' ? alto.cabecera : this.getAttribute('aria-label') === 'Secciones en el celular' ? alto.barra : 0;
    });
    return alto;
  }
  afterEach(() => { vi.restoreAllMocks(); });

  it('publica el alto real de las dos barras y lo actualiza si cambia el texto o la orientación', async () => {
    const alto = medidas({ pantalla: 812, cabecera: 98, barra: 57 });
    await renderRoute('/inventario-sucursales/vivo');
    expect([variable('--alto-cabecera'), variable('--alto-barra')]).toEqual(['98px', '57px']);
    expect(container.querySelector('header')?.className).toContain('sticky');
    Object.assign(alto, { pantalla: 915, cabecera: 130, barra: 91 });
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect([variable('--alto-cabecera'), variable('--alto-barra')]).toEqual(['130px', '91px']);
  });

  it('con poco alto, la cabecera deja de quedarse fija para no tapar lo que se captura', async () => {
    const alto = medidas({ pantalla: 320, cabecera: 98, barra: 57 });
    await renderRoute('/inventario-sucursales/vivo');
    expect(container.querySelector('header')?.className).not.toContain('sticky');
    expect([variable('--alto-cabecera'), variable('--alto-barra')]).toEqual(['0px', '57px']);
    alto.pantalla = 812;
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(container.querySelector('header')?.className).toContain('sticky');
  });

  it('la hoja de estilos reserva ese espacio al enfocar y la página usa toda la pantalla', async () => {
    const { readFileSync } = await vi.importActual<{ readFileSync: (ruta: string, codigo: string) => string }>('node:fs');
    expect(readFileSync('src/styles.css', 'utf8')).toMatch(/scroll-padding-block: calc\(var\(--alto-cabecera, 0px\) \+ [\d.]+rem\) calc\(var\(--alto-barra, 0px\) \+ [\d.]+rem\)/);
    expect(readFileSync('index.html', 'utf8')).toContain('viewport-fit=cover');
  });
});
