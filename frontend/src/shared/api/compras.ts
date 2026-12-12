import { getApiBaseUrl } from './config';
import { request } from './request';

export type UnidadCompra = 'KILO' | 'GRAMO' | 'PIEZA' | 'LITRO';
export type TipoDescuento = 'PORCENTAJE' | 'MONTO';

export const UNIDADES: { valor: UnidadCompra; nombre: string; corto: string }[] = [
  { valor: 'KILO', nombre: 'Kilo', corto: 'kg' },
  { valor: 'GRAMO', nombre: 'Gramo', corto: 'g' },
  { valor: 'PIEZA', nombre: 'Pieza', corto: 'pza' },
  { valor: 'LITRO', nombre: 'Litro', corto: 'L' },
];
export const unidadCorta = (unidad: UnidadCompra) => UNIDADES.find((u) => u.valor === unidad)?.corto ?? unidad;
/** Unidades en que se puede comprar una materia prima: kilos y gramos se convierten; litros y piezas no se mezclan. */
export const unidadesCompatibles = (unidad: UnidadCompra): UnidadCompra[] => (unidad === 'KILO' || unidad === 'GRAMO' ? ['KILO', 'GRAMO'] : [unidad]);

export type MateriaPrima = { id: number; nombre: string; unidad: UnidadCompra; activo: boolean; createdAt: string; updatedAt: string };

export type ProductoCompra = { clave: string; tipo: 'MATERIA_PRIMA' | 'INSUMO'; id: number; nombre: string; unidad: UnidadCompra; activo: boolean };
export type OpcionesCompras = { hoy: string; timezone: string; productos: ProductoCompra[]; proveedores: string[]; registros: { id: number; nombre: string }[] };

export type NuevaCompra = {
  fecha: string; proveedor: string; nota?: string | null; materiaPrimaId?: number; insumoId?: number;
  cantidad: number; unidad: UnidadCompra; precioUnitario: number; descuentoTipo?: TipoDescuento | null; descuentoValor?: number | null;
};

export type Compra = {
  id: number; fecha: string; proveedor: string; nota: string | null; producto: string; clave: string; tipo: 'MATERIA_PRIMA' | 'INSUMO';
  cantidad: string; unidad: UnidadCompra; precioUnitario: string; subtotal: string; descuentoTipo: TipoDescuento | null; descuentoValor: string | null;
  descuento: string; total: string; registro: string; registradaAt: string;
  cancelacion: { motivo: string; actor: string; canceladaAt: string } | null;
};

export type InventarioMateriasPrimas = {
  ultimoConteo: { id: number; fecha: string; actor: string } | null;
  saldos: { materiaPrimaId: number; materiaPrima: string; unidad: UnidadCompra; activo: boolean; cantidad: number; negativo: boolean }[];
  movimientos: { id: number; tipo: string; nombreTipo: string; materiaPrima: string; unidad: UnidadCompra; cantidad: number; nota: string | null; actor: string | null; fecha: string }[];
};
export type RenglonReceta = { materiaPrimaId: number; materiaPrima: string; unidad: UnidadCompra; cantidadPorLitro: number };
export type RecetasSaborizado = { materias: { id: number; nombre: string; unidad: UnidadCompra }[]; sabores: { saborId: number; sabor: string; renglones: RenglonReceta[] }[] };

export type FiltrosCompras = { desde: string; hasta: string; producto?: string; proveedor?: string; registroId?: number };

export type ReporteCompras = {
  filtros: { desde: string; hasta: string; dias: number; agrupacion: 'DIA' | 'MES'; timezone: string; producto: { clave: string; nombre: string } | null; proveedor: string | null; registro: { id: number; nombre: string } | null };
  resumen: { total: string; compras: number; descuentos: string; canceladas: { compras: number; total: string } };
  porProducto: { clave: string; nombre: string; tipo: 'MATERIA_PRIMA' | 'INSUMO'; unidad: UnidadCompra; compras: number; cantidad: string; total: string; precioPromedio: string }[];
  porProveedor: { proveedor: string; compras: number; total: string }[];
  porPeriodo: { periodo: string; compras: number; total: string }[];
  compras: { total: number; truncado: boolean; lista: Compra[] };
};

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function consultaCompras(f: FiltrosCompras) {
  const params = new URLSearchParams({ desde: f.desde, hasta: f.hasta });
  if (f.producto) params.set('producto', f.producto);
  if (f.proveedor) params.set('proveedor', f.proveedor);
  if (f.registroId) params.set('registroId', String(f.registroId));
  return params.toString();
}

export const comprasApi = {
  materias: () => request<MateriaPrima[]>('/materias-primas'),
  crearMateria: (datos: { nombre: string; unidad: UnidadCompra }) => request<MateriaPrima>('/materias-primas', json('POST', datos)),
  actualizarMateria: (id: number, datos: { nombre?: string; unidad?: UnidadCompra; activo?: boolean }) => request<MateriaPrima>(`/materias-primas/${id}`, json('PATCH', datos)),
  inventarioMaterias: () => request<InventarioMateriasPrimas>('/materias-primas/inventario'),
  conteoMaterias: (detalles: { materiaPrimaId: number; cantidad: number }[], nota: string | null) => request<{ id: number }>('/materias-primas/conteos', json('POST', { detalles, nota })),
  recetas: () => request<RecetasSaborizado>('/materias-primas/recetas'),
  guardarReceta: (saborId: number, renglones: { materiaPrimaId: number; cantidadPorLitro: number }[]) => request<{ saborId: number }>(`/materias-primas/recetas/${saborId}`, json('PUT', { renglones })),
  opciones: () => request<OpcionesCompras>('/compras/opciones'),
  reporte: (f: FiltrosCompras) => request<ReporteCompras>(`/compras?${consultaCompras(f)}`),
  registrar: (datos: NuevaCompra) => request<Compra>('/compras', json('POST', datos)),
  cancelar: (id: number, motivo: string) => request<Compra>(`/compras/${id}/cancelacion`, json('POST', { motivo })),
  /** Enlace de descarga: es un GET con la cookie de sesión, sin CSRF. */
  descarga: (f: FiltrosCompras, formato: 'excel' | 'pdf') => `${getApiBaseUrl()}/compras/${formato}?${consultaCompras(f)}`,
};
