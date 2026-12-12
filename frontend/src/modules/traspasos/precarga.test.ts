import { describe, expect, it } from 'vitest';
import { repartirLitros, repartirPiezas } from './precarga';

describe('precarga del traspaso desde la propuesta aprobada', () => {
  it('reparte litros en cubetas de 10, 6 y 4 y el resto en litros sueltos hacia arriba', () => {
    expect(repartirLitros(26)).toEqual([{ formato: 'CUBETA_10', cantidad: 2 }, { formato: 'CUBETA_6', cantidad: 1 }]);
    expect(repartirLitros(21.5)).toEqual([{ formato: 'CUBETA_10', cantidad: 2 }, { formato: 'LITRO', cantidad: 2 }]);
    expect(repartirLitros(9)).toEqual([{ formato: 'CUBETA_6', cantidad: 1 }, { formato: 'LITRO', cantidad: 3 }]);
    expect(repartirLitros(4)).toEqual([{ formato: 'CUBETA_4', cantidad: 1 }]);
    expect(repartirLitros(0.25)).toEqual([{ formato: 'LITRO', cantidad: 1 }]);
    expect(repartirLitros(0)).toEqual([]);
  });

  it('reparte piezas en paquetes completos y sueltas', () => {
    expect(repartirPiezas(65, 30)).toEqual({ paquetes: 2, sueltas: 5 });
    expect(repartirPiezas(23, null)).toEqual({ paquetes: 0, sueltas: 23 });
  });
});
