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
  preciosSucursal: { sucursalId: number; sucursal: string; precio: string }[];
};
export type ProductoPosInput = Pick<ProductoPos, 'nombre' | 'categoria' | 'requiereSabor' | 'toppingsIncluidos' | 'precioBase' | 'orden'
  | 'cuentaParaRegalo' | 'regaloPredeterminado' | 'canjeableComoRegalo'>;

export type ConfiguracionTicket = {
  mensaje: string;
  sucursales: { id: number; nombre: string; activo: boolean; direccionTicket: string | null; telefonoTicket: string | null }[];
};

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const posApi = {
  terminales: () => request<TerminalPos[]>('/pos/terminales'),
  crearTerminal: (sucursalId: number, nombre: string) => request<TerminalConCodigo>('/pos/terminales', json('POST', { sucursalId, nombre })),
  regenerarCodigo: (id: number) => request<TerminalConCodigo>(`/pos/terminales/${id}/codigo`, { method: 'POST' }),
  revocarTerminal: (id: number) => request<TerminalPos>(`/pos/terminales/${id}/revocacion`, { method: 'POST' }),
  configurarImpresora: (id: number, host: string | null, puerto: number) => request<TerminalPos>(`/pos/terminales/${id}/impresora`, json('PUT', { host, puerto })),
  ticket: () => request<ConfiguracionTicket>('/pos/ticket'),
  configurarTicket: (mensaje: string, sucursales: { sucursalId: number; direccion: string; telefono: string }[]) =>
    request<ConfiguracionTicket>('/pos/ticket', json('PUT', { mensaje, sucursales })),
  productos: () => request<ProductoPos[]>('/pos/productos'),
  crearProducto: (data: ProductoPosInput) => request<ProductoPos>('/pos/productos', json('POST', data)),
  actualizarProducto: (id: number, data: Partial<ProductoPosInput & { activo: boolean }>) => request<ProductoPos>(`/pos/productos/${id}`, json('PATCH', data)),
  reemplazarPrecios: (id: number, precios: { sucursalId: number; precio: string }[]) => request<ProductoPos>(`/pos/productos/${id}/precios-sucursal`, json('PUT', { precios })),
};

/** Muestra el código en dos bloques de cuatro para dictarlo o capturarlo sin errores. */
export function formatoCodigo(codigo: string): string {
  return codigo.length === 8 ? `${codigo.slice(0, 4)}-${codigo.slice(4)}` : codigo;
}

export const PRECIO_VALIDO = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/;
