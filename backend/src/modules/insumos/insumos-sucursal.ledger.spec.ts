import { describe, expect, it } from 'vitest';
import { piezasDeRenglones } from './insumos-sucursal.ledger.js';

describe('piezasDeRenglones', () => {
  const recetas = new Map([[1, [{ insumoId: 10, piezas: 1 }, { insumoId: 11, piezas: 2 }]], [3, [{ insumoId: 30, piezas: 1 }]]]);
  const hielitos = { productos: new Set([2]), porSabor: new Map([[7, 70], [8, 80]]) };

  it('suma la receta de cada renglón por cantidad', () => {
    expect(piezasDeRenglones([{ productoId: 1, cantidad: 3 }, { productoId: 3, cantidad: 2 }], recetas)).toEqual(new Map([[10, 3], [11, 6], [30, 2]]));
  });

  it('descuenta una pieza del hielito del sabor por unidad', () => {
    const total = piezasDeRenglones([
      { productoId: 2, saborId: 7, cantidad: 2 }, { productoId: 2, saborId: 8, cantidad: 1 }, { productoId: 2, saborId: 7, cantidad: 1 },
    ], recetas, hielitos);
    expect(total).toEqual(new Map([[70, 3], [80, 1]]));
  });

  it('ignora sabores sin hielito y productos que no son hielito', () => {
    expect(piezasDeRenglones([{ productoId: 2, saborId: 9, cantidad: 1 }, { productoId: 1, saborId: 7, cantidad: 1 }], recetas, hielitos))
      .toEqual(new Map([[10, 1], [11, 2]]));
  });
});
