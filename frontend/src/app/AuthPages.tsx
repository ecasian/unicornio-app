import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useOutletContext } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../shared/api/request';
import { authApi, type AuthUser } from '../shared/api/auth';
import { mensajeDeError, resultadoIncierto } from '../shared/api/errores';
import { antesDeSalir } from '../shared/antes-de-salir';
import { devolverFoco, sinFoco, useRecuperarFoco } from '../shared/foco';
import { inicioApi, type Pendiente } from '../shared/api/inicio';
import { pedidosAnticipadosApi } from '../shared/api/pedidos-anticipados';
import { itemActual, pestanaDe, pestanasDe, seccionesVisibles, tieneInicio, type SeccionId } from './navigation';
import { TableroIndicadores } from './TableroIndicadores';

const roleLabels: Record<string, string> = {
  ADMIN_GENERAL: 'Administrador general',
  REPARTIDOR: 'Repartidor',
  CAPTURISTA_SUCURSAL: 'Empleada de sucursal',
  OPERADOR_PRODUCCION: 'Operador de producción',
};

function LoadingSession() {
  return <main className="mx-auto max-w-5xl p-6" role="status">Comprobando sesión…</main>;
}

function SessionError({ error }: { error: Error }) {
  return <main className="mx-auto max-w-xl p-6" role="alert">
    <h1 className="text-xl font-semibold">No se pudo comprobar la sesión</h1>
    <p className="mt-2">{mensajeDeError(error)}</p>
    <button className="mt-4 rounded bg-slate-900 px-4 py-2 text-white" onClick={() => window.location.reload()}>Reintentar</button>
  </main>;
}

export function AuthenticatedLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useQuery({ queryKey: ['auth', 'session'], queryFn: authApi.session, retry: false, staleTime: 30_000 });
  useEffect(() => {
    const expire = () => {
      queryClient.clear();
      navigate('/login', { replace: true, state: { from: location } });
    };
    window.addEventListener('auth:expired', expire);
    return () => window.removeEventListener('auth:expired', expire);
  }, [location, navigate, queryClient]);
  const unauthorized = session.error instanceof ApiError && session.error.status === 401;
  if (session.isPending) return <LoadingSession />;
  if (unauthorized) return <Navigate to="/login" replace state={{ from: location }} />;
  // Con la sesión ya cargada, una revisión fallida por falta de señal no cierra la pantalla ni lo que se está capturando.
  if (session.error && !session.data) return <SessionError error={session.error} />;
  if (!session.data) return <Navigate to="/login" replace state={{ from: location }} />;
  const requiredPermission = routePermission(location.pathname);
  if (requiredPermission && !session.data.permissions.includes(requiredPermission)) return <AccessDenied />;
  return <AppShell user={session.data}><Outlet context={session.data} /></AppShell>;
}

function routePermission(path: string): string | undefined {
  if (path === '/repartidor') return 'reparto:operate';
  if (path === '/produccion' || path === '/produccion/base' || path === '/produccion/que-producir') return 'produccion:read';
  if (path === '/produccion/abastecimiento-sucursales') return 'abastecimiento:read';
  if (path === '/produccion/inventario') return 'inventario-produccion:read';
  if (path === '/produccion/traspasos') return 'traspasos:read';
  if (path === '/produccion/pedidos-anticipados') return 'pedidos-anticipados:read';
  if (path === '/configuracion/sucursales') return 'sucursales:manage';
  if (path === '/sucursales/stock-objetivo' || path === '/sucursales/horarios') return 'sucursales:manage';
  if (path === '/sucursales/propuesta-abastecimiento') return 'abastecimiento:manage';
  if (path === '/inventario-sucursales/consulta') return 'inventario-sucursales:read';
  if (path === '/inventario-sucursales/vivo') return 'inventario-sucursales:read';
  if (path === '/admin/clientes') return 'clientes:manage';
  if (path.startsWith('/admin/clientes/')) return 'stock-cliente:manage';
  if (path === '/admin/repartidores') return 'repartidores:manage';
  if (path === '/admin/sabores') return 'catalogo:manage';
  if (path === '/admin/visitas') return 'visitas:read';
  if (path === '/admin/ubicaciones') return 'ubicaciones:manage';
  if (path === '/admin/pos/terminales' || path === '/admin/pos/productos' || path === '/admin/pos/categorias' || path === '/admin/pos/promociones' || path === '/admin/pos/cortes') return 'pos:manage';
  if (path === '/admin/usuarios') return 'usuarios:manage';
  if (path === '/admin/auditoria') return 'auditoria:read';
  return undefined;
}

function AccessDenied() {
  return <section className="mx-auto max-w-xl rounded-lg border bg-white p-6" role="alert">
    <h1 className="text-xl font-semibold">Acceso no autorizado</h1>
    <p className="mt-2 text-slate-600">Tu cuenta no tiene permiso para abrir este módulo.</p>
  </section>;
}

export function RouteNotFound() {
  return <section className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm" role="status">
    <p className="text-sm font-semibold uppercase tracking-wide text-fuchsia-800">Página no encontrada</p>
    <h1 className="mt-1 text-2xl font-semibold">No existe esta ruta</h1>
    <p className="mt-2 text-slate-600">Comprueba la dirección o vuelve al inicio para abrir un proceso disponible.</p>
    <Link to="/" className="mt-5 inline-flex min-h-11 items-center rounded-lg bg-fuchsia-800 px-5 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Ir al inicio</Link>
  </section>;
}

const iconos: Record<'inicio' | SeccionId, ReactNode> = {
  inicio: <path d="M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z" />,
  produccion: <path d="M3 21V10l6 4v-4l6 4V6l6-3v18zM3 21h18" />,
  sucursales: <path d="M4 10h16v10H4zM3 10l2-6h14l2 6M10 20v-5h4v5" />,
  reparto: <><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="1.6" /><circle cx="17" cy="18" r="1.6" /></>,
  configuracion: <><path d="M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>,
};

function Icono({ id }: { id: 'inicio' | SeccionId }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{iconos[id]}</svg>;
}

function Contador({ valor }: { valor: number }) {
  if (valor <= 0) return null;
  return <span className="ml-1 rounded-full bg-amber-400 px-1.5 text-xs font-bold text-slate-900" aria-label={`${valor} por confirmar`}>{valor}</span>;
}

const focoClaro = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

/**
 * Mide lo que tapan la cabecera y la barra inferior y lo publica para `scroll-padding` (styles.css): el navegador deja a la
 * vista lo que enfoca, sea cual sea el equipo, el texto o la orientación. Si entre las dos ocupan más de un tercio del alto
 * (celular acostado, texto muy grande), la cabecera deja de quedarse fija.
 */
function useBarrasFijas() {
  const cabecera = useRef<HTMLElement>(null);
  const barra = useRef<HTMLElement>(null);
  const [cabeceraFija, setCabeceraFija] = useState(true);
  useLayoutEffect(() => {
    const raiz = document.documentElement;
    const medir = () => {
      const [arriba, abajo] = [cabecera, barra].map((elemento) => elemento.current?.offsetHeight ?? 0);
      const fija = arriba + abajo <= raiz.clientHeight / 3;
      setCabeceraFija(fija);
      raiz.style.setProperty('--alto-cabecera', `${fija ? arriba : 0}px`);
      raiz.style.setProperty('--alto-barra', `${abajo}px`);
    };
    medir();
    const observador = new ResizeObserver(medir);
    for (const { current } of [cabecera, barra]) if (current) observador.observe(current);
    window.addEventListener('resize', medir);
    return () => {
      observador.disconnect();
      window.removeEventListener('resize', medir);
      raiz.style.removeProperty('--alto-cabecera');
      raiz.style.removeProperty('--alto-barra');
    };
  }, []);
  return { cabecera, barra, cabeceraFija };
}

function AppShell({ user, children }: { user: AuthUser; children: ReactNode }) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const visibles = seccionesVisibles(user.permissions);
  const actual = itemActual(location.pathname, user.permissions);
  const homeIsActive = location.pathname === '/';
  const conInicio = tieneInicio(user.permissions);
  const seccionActiva = location.pathname === '/configuracion' ? 'configuracion' : actual?.seccion;
  const pestanas = pestanasDe(location.pathname, user.permissions);
  const trabajo = visibles.filter((seccion) => seccion.id !== 'configuracion');
  const configuracion = visibles.find((seccion) => seccion.id === 'configuracion');
  // Aviso a producción de pedidos anticipados por confirmar (llegan de las tablets en cuanto se capturan).
  const pedidosPendientes = useQuery({
    queryKey: ['pedidos-anticipados', 'pendientes'], queryFn: pedidosAnticipadosApi.pendientes,
    enabled: user.permissions.includes('pedidos-anticipados:read'), refetchInterval: 60_000,
  }).data?.pendientesDeConfirmar ?? 0;
  const contadorDe = (id: SeccionId) => (id === 'produccion' ? pedidosPendientes : 0);
  const logout = useMutation({
    mutationFn: authApi.logout,
    onSettled: () => {
      queryClient.clear();
      navigate('/login', { replace: true, state: { salida: true } });
    },
  });
  const seccionActual = visibles.find((seccion) => seccion.id === seccionActiva);
  // En pantallas angostas las pestañas se deslizan; la activa siempre queda a la vista.
  const barraPestanas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    barraPestanas.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [location.pathname]);
  const { cabecera, barra, cabeceraFija } = useBarrasFijas();
  // Al cambiar de página, si lo que se tocó ya no está, el foco empieza en la página nueva.
  const contenido = useRef<HTMLElement>(null);
  useRecuperarFoco(() => contenido.current, location.pathname, 'start');
  return <div className="min-h-screen bg-slate-50 pb-[calc(var(--alto-barra,3.5rem)+1.5rem)] text-slate-900 md:pb-0">
    <header ref={cabecera} className={`${cabeceraFija ? 'sticky top-0' : 'relative'} z-20 bg-slate-900 pt-[env(safe-area-inset-top)] text-white`}>
      <div className="mx-auto flex max-w-7xl items-center gap-x-4 gap-y-2 px-4 py-2 max-md:flex-wrap sm:px-6">
        <Link to="/" className={`shrink-0 rounded text-lg font-bold ${focoClaro}`}>Unicornio</Link>
        <nav aria-label="Secciones" className="hidden items-center gap-1 md:flex">
          {conInicio && <Link to="/" aria-current={homeIsActive ? 'page' : undefined} className={`rounded px-3 py-2 text-sm hover:bg-white/10 ${focoClaro} ${homeIsActive ? 'bg-white/15 font-semibold' : 'text-slate-200'}`}>Inicio</Link>}
          {trabajo.map((seccion) => <Link key={seccion.id} to={seccion.to} aria-current={seccionActiva === seccion.id ? 'location' : undefined} className={`rounded px-3 py-2 text-sm hover:bg-white/10 ${focoClaro} ${seccionActiva === seccion.id ? 'bg-white/15 font-semibold' : 'text-slate-200'}`}>
            {seccion.label}<Contador valor={contadorDe(seccion.id)} />
          </Link>)}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-2 max-md:flex-1 max-md:basis-40 max-md:justify-end sm:gap-3">
          {configuracion && <Link to="/configuracion" aria-current={seccionActiva === 'configuracion' ? 'location' : undefined} className={`hidden items-center gap-1.5 rounded px-3 py-2 text-sm hover:bg-white/10 md:inline-flex ${focoClaro} ${seccionActiva === 'configuracion' ? 'bg-white/15 font-semibold' : 'text-slate-200'}`}>
            <Icono id="configuracion" />Configuración
          </Link>}
          <div className="min-w-0 text-right leading-tight">
            <span className="block max-w-36 truncate text-sm font-semibold sm:max-w-64">{user.nombre}</span>
            <span className="hidden max-w-64 truncate text-xs text-slate-300 sm:block">{user.roles.map((role) => roleLabels[role] ?? role).join(' · ')}</span>
          </div>
          <button type="button" className={`min-h-10 shrink-0 rounded bg-white/10 px-3 py-2 text-sm ${focoClaro}`} onClick={() => antesDeSalir(() => logout.mutate())} disabled={logout.isPending}>
            {logout.isPending ? 'Saliendo…' : 'Cerrar sesión'}
          </button>
        </div>
      </div>
      {pestanas.length > 0 && <nav aria-label={`Pestañas de ${actual?.grupo ?? seccionActual?.label ?? 'la sección'}`} className="border-t border-white/10 bg-slate-800">
        <div ref={barraPestanas} className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-2 sm:px-4">
          {actual?.seccion === 'configuracion' && <Link to="/configuracion" className={`shrink-0 whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-sm text-slate-300 hover:text-white ${focoClaro}`}>Configuración ›</Link>}
          {pestanas.map((item) => {
            const isCurrent = actual ? pestanaDe(actual) === item.to : false;
            return <Link key={item.to} to={item.to} aria-current={isCurrent ? 'page' : undefined} className={`shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm ${focoClaro} ${isCurrent ? 'border-fuchsia-400 font-semibold text-white' : 'border-transparent text-slate-300 hover:text-white'}`}>
              {item.label}{item.to === '/produccion/pedidos-anticipados' && <Contador valor={pedidosPendientes} />}
            </Link>;
          })}
        </div>
      </nav>}
    </header>
    <main id="main-content" ref={contenido} className="mx-auto w-full max-w-7xl px-4 py-5 outline-none sm:px-6 sm:py-6">{children}</main>
    {visibles.length > 0 && <nav ref={barra} aria-label="Secciones en el celular" className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden">
      <div className="flex">
        {[...(conInicio ? [{ id: 'inicio' as const, label: 'Inicio', to: '/', activa: homeIsActive }] : []), ...visibles.map((seccion) => ({ id: seccion.id, label: seccion.id === 'configuracion' ? 'Ajustes' : seccion.label, to: seccion.to, activa: seccionActiva === seccion.id }))].map((entrada) => (
          <Link key={entrada.id} to={entrada.to} aria-current={entrada.activa ? (entrada.id === 'inicio' ? 'page' : 'location') : undefined} className={`relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-fuchsia-700 ${entrada.activa ? 'font-semibold text-fuchsia-800' : 'text-slate-600'}`}>
            <Icono id={entrada.id} />
            <span className="max-w-full truncate">{entrada.label}</span>
            {entrada.id !== 'inicio' && contadorDe(entrada.id) > 0 && <span className="absolute right-[18%] top-1.5 size-2 rounded-full bg-amber-500" aria-label={`${contadorDe(entrada.id)} por confirmar`} />}
          </Link>
        ))}
      </div>
    </nav>}
  </div>;
}

export function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const titulo = useRef<HTMLHeadingElement>(null);
  const alSalir = (location.state as { salida?: boolean } | null)?.salida === true;
  useEffect(() => { if (alSalir && sinFoco()) devolverFoco(titulo.current); }, [alSalir]);
  const session = useQuery({ queryKey: ['auth', 'session'], queryFn: authApi.session, retry: false });
  const login = useMutation({
    mutationFn: () => authApi.login(username, password),
    onSuccess: ({ user }) => {
      queryClient.setQueryData(['auth', 'session'], user);
      const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
      navigate(from || '/', { replace: true });
    },
    onError: (error: Error) => setErrorMessage(resultadoIncierto(error) ? mensajeDeError(error) : error.message),
  });
  useEffect(() => {
    const expire = () => { queryClient.clear(); };
    window.addEventListener('auth:expired', expire);
    return () => window.removeEventListener('auth:expired', expire);
  }, [queryClient]);
  if (session.isSuccess) return <Navigate to={(location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/'} replace />;
  return <main className="grid min-h-screen place-items-center bg-slate-50 px-4 py-10">
    <section className="w-full max-w-md">
      <div className="mb-6 flex items-center justify-center gap-3 text-slate-900">
        <span aria-hidden="true" className="grid size-11 place-items-center rounded-xl bg-fuchsia-800 text-xl font-black text-white">U</span>
        <span className="text-xl font-bold tracking-tight">Unicornio</span>
      </div>
      <form className="rounded-2xl border border-slate-200 bg-white p-6 shadow-lg sm:p-8" onSubmit={(event) => { event.preventDefault(); setErrorMessage(''); login.mutate(); }}>
        <h1 ref={titulo} className="text-3xl font-bold tracking-tight text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">Iniciar sesión</h1>
        <p className="mt-2 text-sm text-slate-600">Acceso para el equipo Unicornio.</p>
        <label className="mt-6 block text-sm font-semibold text-slate-800" htmlFor="username">Usuario</label>
        <input id="username" type="text" autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} className="mt-2 min-h-12 w-full rounded-lg border border-slate-300 px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700" />
        <label className="mt-5 block text-sm font-semibold text-slate-800" htmlFor="password">Contraseña</label>
        <p className="mt-1 text-xs text-slate-600">Personal de sucursal: usa tu PIN en el equipo autorizado.</p>
        <div className="relative mt-2">
          <input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="min-h-12 w-full rounded-lg border border-slate-300 py-2 pl-3 pr-14 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700" />
          <button type="button" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword} onMouseDown={(event) => event.preventDefault()} onClick={() => setShowPassword((visible) => !visible)} className="absolute inset-y-1 right-1 grid min-h-10 min-w-11 place-items-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700">
            {showPassword ? <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 3l18 18M10.6 10.7a2 2 0 002.7 2.7"/><path d="M9.9 5.2A11.4 11.4 0 0112 5c5.2 0 8.8 5.4 9.5 6.5a1 1 0 010 1 15.8 15.8 0 01-3.2 3.8M6.2 6.3A16.3 16.3 0 002.5 11.5a1 1 0 000 1C3.2 13.6 6.8 19 12 19a10 10 0 003.2-.5"/></svg>
              : <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.5"/></svg>}
          </button>
        </div>
        {errorMessage && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{errorMessage}</p>}
        <button type="submit" disabled={login.isPending} className="mt-6 min-h-12 w-full rounded-lg bg-fuchsia-800 px-4 py-3 font-semibold text-white hover:bg-fuchsia-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800 disabled:opacity-60">
          {login.isPending ? 'Validando…' : 'Entrar'}
        </button>
      </form>
    </section>
  </main>;
}

/** Texto y destino de cada pendiente; la cantidad viene del backend. */
function describirPendiente(pendiente: Pendiente, hoy: string) {
  const n = pendiente.cantidad;
  const plural = (uno: string, varios: string) => (n === 1 ? uno : varios);
  switch (pendiente.tipo) {
    case 'CANCELACIONES_POR_APROBAR':
      return { texto: `${n} ${plural('cancelación de venta esperando tu aprobación', 'cancelaciones de venta esperando tu aprobación')}`, accion: 'Responder', to: '/sucursales/cancelaciones' };
    case 'DESCUENTOS_POR_APROBAR':
      return { texto: `${n} ${plural('descuento esperando tu aprobación', 'descuentos esperando tu aprobación')}`, accion: 'Responder', to: '/sucursales/descuentos' };
    case 'PEDIDOS_POR_CONFIRMAR':
      return { texto: `${n} ${plural('pedido anticipado por confirmar', 'pedidos anticipados por confirmar')}`, accion: 'Revisar', to: '/produccion/pedidos-anticipados' };
    case 'TRASPASOS_CON_DIFERENCIA':
      return { texto: `${n} ${plural('traspaso con diferencia por resolver', 'traspasos con diferencia por resolver')}`, accion: 'Resolver', to: '/produccion/traspasos' };
    case 'PROPUESTAS_EN_BORRADOR':
      return { texto: `${n} ${plural('propuesta de abastecimiento en borrador', 'propuestas de abastecimiento en borrador')}`, accion: 'Abrir', to: `/sucursales/propuesta-abastecimiento?fecha=${pendiente.fecha}` };
    case 'CORTES_CON_DIFERENCIA':
      return { texto: `${n} ${plural('corte', 'cortes')} de ${pendiente.fecha === hoy ? 'hoy' : 'ayer'} con diferencia`, accion: 'Ver cortes', to: `/admin/pos/cortes?fecha=${pendiente.fecha}` };
    case 'INSUMOS_BAJO_MINIMO':
      return { texto: `${n} ${plural('insumo', 'insumos')} de producción bajo el mínimo`, accion: 'Ver insumos', to: '/produccion/insumos' };
    case 'REQUISICIONES_ABIERTAS':
      return { texto: `${n} ${plural('requisición de sucursal por atender', 'requisiciones de sucursal por atender')}`, accion: 'Atender', to: '/produccion/traspasos' };
    case 'SUCURSALES_EN_MINIMO':
      return { texto: `${n} ${plural('sucursal con yogurt o insumos en el mínimo', 'sucursales con yogurt o insumos en el mínimo')}`, accion: 'Ver inventario', to: '/inventario-sucursales/vivo' };
    case 'ERRORES_SERVIDOR':
      return { texto: `${n} ${plural('error del servidor', 'errores del servidor')} en las últimas 24 horas`, accion: 'Revisar', to: '/admin/errores-servidor' };
  }
}

export function HomePage() {
  const user = useOutletContext<AuthUser>();
  const visibles = seccionesVisibles(user.permissions);
  const conInicio = tieneInicio(user.permissions);
  const conTablero = user.permissions.includes('tablero:read');
  // En el celular, pendientes y tablero se alternan con dos pestañas; en escritorio van lado a lado.
  const [vista, setVista] = useState<'pendientes' | 'tablero'>('pendientes');
  const pendientes = useQuery({ queryKey: ['inicio', 'pendientes'], queryFn: inicioApi.pendientes, enabled: conInicio, refetchInterval: 60_000 });
  // Sin pendientes que resolver, la cuenta entra directo a su primera sección.
  if (!conInicio) {
    if (visibles.length) return <Navigate to={visibles[0].to} replace />;
    return <p className="mx-auto max-w-3xl rounded-xl border bg-white p-5 text-slate-700">Tu cuenta no tiene procesos asignados. Consulta con una persona administradora.</p>;
  }
  return <section className={`mx-auto space-y-5 ${conTablero ? 'max-w-7xl' : 'max-w-3xl'}`}>
    <header>
      <h1 className="text-2xl font-semibold">Hola, {user.nombre}</h1>
      <p className="mt-1 text-slate-600">{conTablero ? 'Lo que espera tu decisión y cómo va el negocio.' : 'Pendientes que esperan tu decisión.'}</p>
    </header>
    {conTablero && <div role="group" aria-label="Vista del inicio" className="grid grid-cols-2 rounded-lg bg-slate-200/70 p-0.5 lg:hidden">
      {([['pendientes', 'Pendientes'], ['tablero', 'Tablero']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={vista === id} onClick={() => setVista(id)}
        className={`min-h-10 rounded-md text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-700 ${vista === id ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600'}`}>{label}</button>)}
    </div>}
    <div className={conTablero ? 'grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : ''}>
    <section aria-labelledby="pendientes-titulo" className={`overflow-hidden rounded-xl border border-slate-200 bg-white ${conTablero && vista !== 'pendientes' ? 'hidden lg:block' : ''}`}>
      <h2 id="pendientes-titulo" className="border-b border-slate-200 px-5 py-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Pendientes</h2>
      {pendientes.isPending && <p role="status" className="px-5 py-4 text-slate-600">Buscando pendientes…</p>}
      {pendientes.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-red-900">
        <span>No se pudieron cargar los pendientes. {pendientes.error.message}</span>
        <button type="button" onClick={() => void pendientes.refetch()} className="min-h-10 rounded-lg border border-red-200 px-3 text-sm font-semibold">Reintentar</button>
      </div>}
      {pendientes.data && pendientes.data.pendientes.length === 0 && <p className="px-5 py-4 text-emerald-800">Todo al día. No hay procesos esperando tu decisión.</p>}
      {pendientes.data && pendientes.data.pendientes.length > 0 && <ul className="divide-y divide-slate-200">
        {pendientes.data.pendientes.map((pendiente) => {
          const { texto, accion, to } = describirPendiente(pendiente, pendientes.data.fecha);
          return <li key={`${pendiente.tipo}:${pendiente.fecha ?? ''}`}>
            <Link to={to} className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-fuchsia-700">
              <span className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-amber-500" />
                <span className="text-slate-900">{texto}</span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-fuchsia-800">{accion} →</span>
            </Link>
          </li>;
        })}
      </ul>}
    </section>
    {conTablero && <div className={vista !== 'tablero' ? 'hidden lg:block' : ''}><TableroIndicadores /></div>}
    </div>
  </section>;
}
