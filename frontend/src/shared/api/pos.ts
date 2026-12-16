import { request } from './request';

export type EstadoTerminalPos = 'PENDIENTE' | 'ACTIVA' | 'REVOCADA';
export type TerminalPos = {
  id: number;
  nombre: string;
  sucursal: { id: number; nombre: string };
  estado: EstadoTerminalPos;
  emparejadaAt: string | null;
  ultimoUsoAt: string | null;
  revocadaAt: string | null;
  codigoVenceAt: string | null;
  createdAt: string;
  impresoraHost?: string | null;
  impresoraPuerto?: number;
};
export type TerminalConCodigo = TerminalPos & { codigo: string };

/** Íconos que dibuja la tablet para las pestañas de categoría. */
export const ICONOS_CATEGORIA = ['VASO', 'MEDIO_LITRO', 'LITRO', 'HIELITO', 'CEREAL', 'EXTRA', 'PEDIDO', 'BEBIDA', 'POSTRE', 'PAQUETE'] as const;
export type IconoCategoriaPos = (typeof ICONOS_CATEGORIA)[number];
export const ETIQUETA_ICONO: Record<IconoCategoriaPos, string> = {
  VASO: 'Vaso', MEDIO_LITRO: '½ litro', LITRO: 'Litro', HIELITO: 'Hielito', CEREAL: 'Cereal', EXTRA: 'Extra', PEDIDO: 'Pedido',
  BEBIDA: 'Bebida', POSTRE: 'Postre', PAQUETE: 'Paquete',
};

/** Categoría del POS: agrupa los productos en pestañas de la tablet. No se borra: se desactiva. */
export type CategoriaPos = {
  id: number;
  nombre: string;
  icono: IconoCategoriaPos;
  orden: number;
  activo: boolean;
  productosActivos: number;
  productosInactivos: number;
};
export type CategoriaPosInput = Pick<CategoriaPos, 'nombre' | 'icono' | 'orden'>;

/** Tipos de promoción: lleva N paga M, porcentaje de descuento o precio especial por unidad. */
export const TIPOS_PROMOCION = ['NXM', 'PORCENTAJE', 'PRECIO_ESPECIAL'] as const;
export type TipoPromocionPos = (typeof TIPOS_PROMOCION)[number];
/** Días de la semana: 0 = domingo … 6 = sábado. */
export const DIAS_SEMANA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;

/** Promoción del POS: aplica a los productos y categorías marcados, en los días, fechas y sucursales indicados. */
export type PromocionPos = {
  id: number;
  nombre: string;
  tipo: TipoPromocionPos;
  lleva: number | null;
  paga: number | null;
  porcentaje: number | null;
  precio: string | null;
  dias: number[];
  desde: string | null;
  hasta: string | null;
  activo: boolean;
  productos: { id: number; nombre: string; activo: boolean }[];
  categorias: { id: number; nombre: string; activo: boolean }[];
  /** Vacío = todas las sucursales. */
  sucursales: { id: number; nombre: string }[];
};
export type PromocionPosInput = {
  nombre: string; tipo: TipoPromocionPos; lleva: number | null; paga: number | null; porcentaje: number | null; precio: string | null;
  dias: number[]; desde: string | null; hasta: string | null; productoIds: number[]; categoriaIds: number[]; sucursalIds: number[]; activo?: boolean;
};

/** Texto corto de la regla: «Lleva 2, paga 1», «10 % de descuento», «Precio especial $45.00». */
export function reglaPromocion(p: Pick<PromocionPos, 'tipo' | 'lleva' | 'paga' | 'porcentaje' | 'precio'>) {
  if (p.tipo === 'NXM') return `Lleva ${p.lleva}, paga ${p.paga}`;
  if (p.tipo === 'PORCENTAJE') return `${p.porcentaje} % de descuento`;
  return `Precio especial ${Number(p.precio ?? 0).toFixed(2)}`;
}

export type ProductoPos = {
  id: number;
  nombre: string;
  categoriaId: number;
  /** Nombre de la categoría. */
  categoria: string;
  /** Hielito: descuenta la pieza del hielito de su sabor. */
  esHielito: boolean;
  requiereSabor: boolean;
  toppingsIncluidos: number;
  precioBase: string;
  orden: number;
  activo: boolean;
  cuentaParaRegalo: boolean;
  regaloPredeterminado: boolean;
  canjeableComoRegalo: boolean;
  /** Litros de yogurt que descuenta cada unidad del inventario de la sucursal; null = no descuenta. */
  litrosYogurt: string | null;
  pedidoAnticipado: boolean;
  ventaMostrador: boolean;
  kgNatas: string | null;
  /** Cobra lo mismo que este producto en cada sucursal. */
  precioIgualA: { id: number; nombre: string } | null;
  preciosSucursal: { sucursalId: number; sucursal: string; precio: string }[];
  /** Receta de insumos: piezas que descuenta cada unidad vendida del inventario de la sucursal. */
  receta: { insumoId: number; insumo: string; insumoActivo: boolean; piezas: number }[];
};
export type ProductoPosInput = Pick<ProductoPos, 'nombre' | 'categoriaId' | 'esHielito' | 'requiereSabor' | 'toppingsIncluidos' | 'precioBase' | 'orden'
  | 'cuentaParaRegalo' | 'regaloPredeterminado' | 'canjeableComoRegalo' | 'litrosYogurt' | 'pedidoAnticipado' | 'ventaMostrador' | 'kgNatas'> & { precioIgualAId: number | null };

/** Litros por unidad: mayores que 0 y hasta 5, con hasta tres decimales. */
export function litrosValidos(valor: string | null): boolean {
  if (valor === null) return true;
  return /^[0-5](?:\.\d{1,3})?$/.test(valor) && Number(valor) > 0 && Number(valor) <= 5;
}

export type ConfiguracionTicket = {
  mensaje: string;
  sucursales: { id: number; nombre: string; activo: boolean; direccionTicket: string | null; telefonoTicket: string | null }[];
};

type Persona = { id: number; nombre: string };
export type CorteCaja = {
  id: number;
  estado: 'ABIERTO' | 'CERRADO';
  sucursal: Persona;
  terminal: Persona;
  cajera: Persona;
  abiertoAt: string;
  cerradoAt: string | null;
  cerradoPor: Persona | null;
  cierreAutorizadoPor: Persona | null;
  resumen: {
    ventas: number; totalVentas: string;
    descuentosAutorizados?: { ventas: number; total: string };
    porMetodo: { EFECTIVO: string; TARJETA_CREDITO: string; TARJETA_DEBITO: string; TRANSFERENCIA: string };
    cancelaciones: number; totalCancelado: string; efectivoCancelado: string;
    entradas: string; retiros: string; aperturasCajon: number; fondoInicial: string; efectivoEsperado: string;
    pedidos?: { anticipos: string; liquidaciones: string; devoluciones: string };
  };
  efectivoContado: string | null;
  diferencia: string | null;
  notaCierre: string | null;
  abiertoSinConexion?: boolean;
  cerradoSinConexion?: boolean;
  ventasSinConexion?: number;
  ventasConDiferencias?: { folio: string; diferencias: { tipo: string; detalle: string }[] }[];
  /** Fase 6: turno de sucursal, hora de cierre, cierre anticipado y conteos de inventario de la tablet. */
  turnoSucursal?: 'MATUTINO' | 'VESPERTINO' | null;
  cierreProgramadoAt?: string | null;
  cierreAnticipado?: boolean;
  motivoCierreAnticipado?: string | null;
  conteos?: { reporteId: number; momento: 'APERTURA' | 'CIERRE'; confirmadoAt: string | null; corregido: boolean }[];
};

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const posApi = {
  terminales: () => request<TerminalPos[]>('/pos/terminales'),
  crearTerminal: (sucursalId: number, nombre: string) => request<TerminalConCodigo>('/pos/terminales', json('POST', { sucursalId, nombre })),
  regenerarCodigo: (id: number) => request<TerminalConCodigo>(`/pos/terminales/${id}/codigo`, { method: 'POST' }),
  revocarTerminal: (id: number) => request<TerminalPos>(`/pos/terminales/${id}/revocacion`, { method: 'POST' }),
  configurarImpresora: (id: number, host: string | null, puerto: number) => request<TerminalPos>(`/pos/terminales/${id}/impresora`, json('PUT', { host, puerto })),
  ticket: () => request<ConfiguracionTicket>('/pos/ticket'),
  cortes: (fecha?: string, sucursalId?: number) => {
    const params = new URLSearchParams();
    if (fecha) params.set('fecha', fecha);
    if (sucursalId) params.set('sucursalId', String(sucursalId));
    const query = params.toString();
    return request<{ fecha: string; timezone: string; turnos: CorteCaja[] }>(`/pos/cortes${query ? `?${query}` : ''}`);
  },
  configurarTicket: (mensaje: string, sucursales: { sucursalId: number; direccion: string; telefono: string }[]) =>
    request<ConfiguracionTicket>('/pos/ticket', json('PUT', { mensaje, sucursales })),
  categorias: () => request<CategoriaPos[]>('/pos/categorias'),
  crearCategoria: (data: CategoriaPosInput) => request<CategoriaPos>('/pos/categorias', json('POST', data)),
  actualizarCategoria: (id: number, data: Partial<CategoriaPosInput & { activo: boolean }>) => request<CategoriaPos>(`/pos/categorias/${id}`, json('PATCH', data)),
  promociones: () => request<PromocionPos[]>('/pos/promociones'),
  crearPromocion: (data: PromocionPosInput) => request<PromocionPos>('/pos/promociones', json('POST', data)),
  actualizarPromocion: (id: number, data: PromocionPosInput) => request<PromocionPos>(`/pos/promociones/${id}`, json('PUT', data)),
  activarPromocion: (id: number, activo: boolean) => request<PromocionPos>(`/pos/promociones/${id}`, json('PATCH', { activo })),
  productos: () => request<ProductoPos[]>('/pos/productos'),
  crearProducto: (data: ProductoPosInput) => request<ProductoPos>('/pos/productos', json('POST', data)),
  actualizarProducto: (id: number, data: Partial<ProductoPosInput & { activo: boolean }>) => request<ProductoPos>(`/pos/productos/${id}`, json('PATCH', data)),
  reemplazarPrecios: (id: number, precios: { sucursalId: number; precio: string }[]) => request<ProductoPos>(`/pos/productos/${id}/precios-sucursal`, json('PUT', { precios })),
  reemplazarReceta: (id: number, insumos: { insumoId: number; piezas: number }[]) => request<ProductoPos>(`/pos/productos/${id}/receta`, json('PUT', { insumos })),
};

/** Muestra el código en dos bloques de cuatro para dictarlo o capturarlo sin errores. */
export function formatoCodigo(codigo: string): string {
  return codigo.length === 8 ? `${codigo.slice(0, 4)}-${codigo.slice(4)}` : codigo;
}

export const PRECIO_VALIDO = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/;
