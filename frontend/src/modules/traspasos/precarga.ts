import type { FormatoTraspaso } from '../../shared/api/traspasos';

/**
 * Reparte los litros aprobados de un sabor en cubetas de 10, 6 y 4 L (de mayor a menor) y lo que sobra en litros
 * sueltos, redondeado hacia arriba para no surtir de menos. Producción puede ajustar las líneas antes de enviar.
 */
export function repartirLitros(litros: number): { formato: FormatoTraspaso; cantidad: number }[] {
  let resto = Math.round(litros * 1000) / 1000;
  const lineas: { formato: FormatoTraspaso; cantidad: number }[] = [];
  for (const [formato, capacidad] of [['CUBETA_10', 10], ['CUBETA_6', 6], ['CUBETA_4', 4]] as const) {
    const cantidad = Math.floor(resto / capacidad);
    if (cantidad > 0) { lineas.push({ formato, cantidad }); resto = Math.round((resto - cantidad * capacidad) * 1000) / 1000; }
  }
  if (resto > 0) lineas.push({ formato: 'LITRO', cantidad: Math.ceil(resto) });
  return lineas;
}

/** Piezas aprobadas en paquetes completos y piezas sueltas, según la presentación del insumo. */
export function repartirPiezas(piezas: number, piezasPorPaquete: number | null) {
  if (!piezasPorPaquete || piezasPorPaquete < 2) return { paquetes: 0, sueltas: piezas };
  return { paquetes: Math.floor(piezas / piezasPorPaquete), sueltas: piezas % piezasPorPaquete };
}
