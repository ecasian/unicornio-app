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

export const CATEGORIAS_POS = ['VASO', 'MEDIO_LITRO', 'LITRO', 'HIELITO', 'CEREAL', 'EXTRA', 'PEDIDO_ANTICIPADO'] as const;
export type CategoriaPos = (typeof CATEGORIAS_POS)[number];
export const ETIQUETA_CATEGORIA: Record<CategoriaPos, string> = {
  VASO: 'Vasos', MEDIO_LITRO: '½ litro', LITRO: 'Litro', HIELITO: 'Hielitos', CEREAL: 'Cereales', EXTRA: 'Extras', PEDIDO_ANTICIPADO: 'Pedidos anticipados',
};

export type ProductoPos = {
  id: number;
  nombre: string;
  categoria: CategoriaPos;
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
export type ProductoPosInput = Pick<ProductoPos, 'nombre' | 'categoria' | 'requiereSabor' | 'toppingsIncluidos' | 'precioBase' | 'orden'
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
