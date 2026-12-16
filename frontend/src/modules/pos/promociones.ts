import type { PromocionPosInput } from '../../shared/api/pos';

/** Revisa en el navegador lo mismo que el servidor; el servidor tiene la última palabra. */
export function errorPromocion(data: PromocionPosInput): string | null {
  const nombre = data.nombre.trim();
  if (!nombre || nombre.length > 60 || /[<>]/.test(nombre)) return 'Escribe un nombre de 1 a 60 caracteres.';
  if (data.tipo === 'NXM' && !(data.lleva && data.paga && data.lleva >= 2 && data.lleva <= 10 && data.paga >= 1 && data.paga < data.lleva)) return 'Lleva va de 2 a 10 y paga debe ser menor.';
  if (data.tipo === 'PORCENTAJE' && !(data.porcentaje && data.porcentaje >= 1 && data.porcentaje <= 100)) return 'El porcentaje va de 1 a 100.';
  if (data.tipo === 'PRECIO_ESPECIAL' && !(data.precio && /^\d{1,6}(\.\d{1,2})?$/.test(data.precio))) return 'Indica el precio especial.';
  if (!data.dias.length) return 'Marca al menos un día.';
  if (data.desde && data.hasta && data.desde > data.hasta) return 'La fecha de inicio no puede ser posterior a la de fin.';
  if (!data.productoIds.length && !data.categoriaIds.length) return 'Marca al menos un producto o una categoría.';
  return null;
}
