// Mapa de navegación del ERP: cuatro secciones de trabajo con sus pestañas en orden de uso
// y la configuración (catálogos y ajustes poco frecuentes) detrás de su propia entrada.
// Las rutas de cada pantalla no cambian; solo se agrupan.
import { PERMISOS_PENDIENTES } from '../shared/api/inicio';

export type SeccionId = 'produccion' | 'sucursales' | 'reparto' | 'configuracion';

export type NavItem = {
  seccion: SeccionId;
  /** Solo en configuración: subgrupo que agrupa sus pestañas. */
  grupo?: string;
  label: string;
  to: string;
  permission: string;
  /** Pantalla de detalle sin pestaña propia: al abrirla se marca la pestaña indicada. */
  detalleDe?: string;
};

export const secciones: { id: SeccionId; label: string }[] = [
  { id: 'produccion', label: 'Producción' },
  { id: 'sucursales', label: 'Sucursales' },
  { id: 'reparto', label: 'Reparto' },
  { id: 'configuracion', label: 'Configuración' },
];

export const navItems: NavItem[] = [
  // Producción: qué producir → confirmar pedidos anticipados → elaborar → contar → enviar.
  { seccion: 'produccion', label: 'Qué producir', to: '/produccion/que-producir', permission: 'produccion:read' },
  { seccion: 'produccion', label: 'Pedidos de tiendas', to: '/produccion', permission: 'produccion:read', detalleDe: '/produccion/que-producir' },
  { seccion: 'produccion', label: 'Abastecimiento aprobado', to: '/produccion/abastecimiento-sucursales', permission: 'abastecimiento:read', detalleDe: '/produccion/que-producir' },
  { seccion: 'produccion', label: 'Pedidos anticipados', to: '/produccion/pedidos-anticipados', permission: 'pedidos-anticipados:read' },
  { seccion: 'produccion', label: 'YogurtBase', to: '/produccion/base', permission: 'produccion:read' },
  { seccion: 'produccion', label: 'Inventario', to: '/produccion/inventario', permission: 'inventario-produccion:read' },
  { seccion: 'produccion', label: 'Insumos', to: '/produccion/insumos', permission: 'insumos:read' },
  { seccion: 'produccion', label: 'Compras', to: '/produccion/compras', permission: 'compras:read' },
  { seccion: 'produccion', label: 'Materias primas', to: '/produccion/materias-primas', permission: 'compras:read' },
  { seccion: 'produccion', label: 'Traspasos', to: '/produccion/traspasos', permission: 'traspasos:read' },
  // Sucursales: qué tienen → qué mandarles → cómo cerró la caja.
  { seccion: 'sucursales', label: 'En vivo', to: '/sucursales/en-vivo', permission: 'vista-remota:read' },
  { seccion: 'sucursales', label: 'Inventario en vivo', to: '/inventario-sucursales/vivo', permission: 'inventario-sucursales:read' },
  { seccion: 'sucursales', label: 'Inventario por turno', to: '/inventario-sucursales/consulta', permission: 'inventario-sucursales:read' },
  { seccion: 'sucursales', label: 'Propuestas', to: '/sucursales/propuesta-abastecimiento', permission: 'abastecimiento:manage' },
  { seccion: 'sucursales', label: 'Cancelaciones', to: '/sucursales/cancelaciones', permission: 'pos:cancelaciones-remotas' },
  { seccion: 'sucursales', label: 'Descuentos', to: '/sucursales/descuentos', permission: 'pos:descuentos' },
  { seccion: 'sucursales', label: 'Cortes de caja', to: '/admin/pos/cortes', permission: 'pos:manage' },
  { seccion: 'sucursales', label: 'Reporte de ventas', to: '/sucursales/reporte-ventas', permission: 'reportes-ventas:read' },
  // Reparto a tiendas externas.
  { seccion: 'reparto', label: 'Captura', to: '/repartidor', permission: 'reparto:operate' },
  { seccion: 'reparto', label: 'Visitas', to: '/admin/visitas', permission: 'visitas:read' },
  // Configuración.
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Sabores', to: '/admin/sabores', permission: 'catalogo:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Productos y precios', to: '/admin/pos/productos', permission: 'pos:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Categorías de la caja', to: '/admin/pos/categorias', permission: 'pos:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Promociones de la caja', to: '/admin/pos/promociones', permission: 'pos:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Insumos y artículos', to: '/configuracion/insumos', permission: 'insumos:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Materias primas', to: '/configuracion/materias-primas', permission: 'compras:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Recetas de saborizado', to: '/configuracion/recetas-saborizado', permission: 'compras:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Tiendas Externas', to: '/admin/clientes', permission: 'clientes:manage' },
  { seccion: 'configuracion', grupo: 'Catálogos', label: 'Repartidores', to: '/admin/repartidores', permission: 'repartidores:manage' },
  { seccion: 'configuracion', grupo: 'Sucursales', label: 'Sucursales', to: '/configuracion/sucursales', permission: 'sucursales:manage' },
  { seccion: 'configuracion', grupo: 'Sucursales', label: 'Objetivos', to: '/sucursales/stock-objetivo', permission: 'sucursales:manage' },
  { seccion: 'configuracion', grupo: 'Sucursales', label: 'Horarios de turno', to: '/sucursales/horarios', permission: 'sucursales:manage' },
  { seccion: 'configuracion', grupo: 'Sucursales', label: 'Ubicación de producción', to: '/admin/ubicaciones', permission: 'ubicaciones:manage' },
  { seccion: 'configuracion', grupo: 'Equipo', label: 'Usuarios y roles', to: '/admin/usuarios', permission: 'usuarios:manage' },
  { seccion: 'configuracion', grupo: 'Equipo', label: 'Terminales de caja', to: '/admin/pos/terminales', permission: 'pos:manage' },
  { seccion: 'configuracion', grupo: 'Auditoría', label: 'Auditoría', to: '/admin/auditoria', permission: 'auditoria:read' },
  { seccion: 'configuracion', grupo: 'Auditoría', label: 'Errores del servidor', to: '/admin/errores-servidor', permission: 'errores-servidor:read' },
];

export const gruposConfiguracion = ['Catálogos', 'Sucursales', 'Equipo', 'Auditoría'] as const;

export function itemsPermitidos(permissions: string[]) {
  return navItems.filter((item) => permissions.includes(item.permission));
}

/** Ruta de la pestaña que se marca para un elemento (la propia o la de la que es detalle). */
export const pestanaDe = (item: NavItem) => item.detalleDe ?? item.to;

const conPestana = (permissions: string[]) => itemsPermitidos(permissions).filter((item) => !item.detalleDe);

/** Pestaña de la ruta actual: la de prefijo más largo entre las permitidas. */
export function itemActual(pathname: string, permissions: string[]) {
  return itemsPermitidos(permissions)
    .filter((item) => pathname === item.to || pathname.startsWith(`${item.to}/`))
    .sort((left, right) => right.to.length - left.to.length)[0];
}

/** Secciones visibles para la cuenta, cada una con la ruta de su primera pestaña permitida. */
export function seccionesVisibles(permissions: string[]) {
  const permitidos = conPestana(permissions);
  return secciones.flatMap((seccion) => {
    const items = permitidos.filter((item) => item.seccion === seccion.id);
    if (!items.length) return [];
    const to = seccion.id === 'configuracion' ? '/configuracion' : items[0].to;
    return [{ ...seccion, to, items }];
  });
}

/** Pestañas que se muestran bajo el encabezado para la ruta actual. */
export function pestanasDe(pathname: string, permissions: string[]) {
  if (pathname === '/configuracion') return [];
  const actual = itemActual(pathname, permissions);
  if (!actual) return [];
  return conPestana(permissions).filter((item) => item.seccion === actual.seccion && item.grupo === actual.grupo);
}

/** El inicio muestra pendientes y tablero; solo lo tienen las cuentas que pueden ver alguno. */
export function tieneInicio(permissions: string[]) {
  return permissions.includes('tablero:read') || PERMISOS_PENDIENTES.some((permiso) => permissions.includes(permiso));
}
