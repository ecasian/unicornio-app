import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { sugerenciaInsumo, sugerenciaYogurt } from './propuesta-abastecimiento.source.js';

const d = (v: number) => new Prisma.Decimal(v);
const yogurt = (max: number, min: number | null, ex: number) => {
  const r = sugerenciaYogurt(d(max), min === null ? null : d(min), d(ex));
  return [r.sugerencia.toString(), r.opcional, r.decision.toString()];
};

describe('sugerencia de abastecimiento (fase B3)', () => {
  it('yogurt: en el mínimo o debajo se precarga hasta el máximo; arriba del mínimo es opcional en cero', () => {
    expect(yogurt(10, 4, 3)).toEqual(['7', false, '7']);
    expect(yogurt(10, 4, 4)).toEqual(['6', false, '6']);
    expect(yogurt(10, 4, 6.5)).toEqual(['3.5', true, '0']);
    expect(yogurt(10, null, 6)).toEqual(['4', false, '4']);
    expect(yogurt(10, 4, 12)).toEqual(['0', false, '0']);
  });

  it('insumos: paquetes completos hacia arriba; arriba del mínimo es opcional en cero', () => {
    expect(sugerenciaInsumo(150, 50, 40, 30)).toEqual({ sugerencia: 120, opcional: false, decision: 120 });
    expect(sugerenciaInsumo(100, 20, 60, 50)).toEqual({ sugerencia: 50, opcional: true, decision: 0 });
    expect(sugerenciaInsumo(30, 10, 7, null)).toEqual({ sugerencia: 23, opcional: false, decision: 23 });
    expect(sugerenciaInsumo(30, 10, 30, 12)).toEqual({ sugerencia: 0, opcional: false, decision: 0 });
  });
});
