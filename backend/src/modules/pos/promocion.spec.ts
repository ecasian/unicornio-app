import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { descuento2x1, regalosGanados } from './promocion.js';

const D = (valores: string[]) => valores.map((v) => new Prisma.Decimal(v));

describe('promociones del POS', () => {
  it('regala una bolsita por cada dos litros', () => {
    expect([regalosGanados(1), regalosGanados(2), regalosGanados(5)]).toEqual([0, 1, 2]);
  });

  it('2x1 en hielitos: de cada dos sale gratis el más barato', () => {
    expect(descuento2x1([]).toFixed(2)).toBe('0.00');
    expect(descuento2x1(D(['15'])).toFixed(2)).toBe('0.00');
    expect(descuento2x1(D(['15', '15'])).toFixed(2)).toBe('15.00');
    expect(descuento2x1(D(['15', '12', '15'])).toFixed(2)).toBe('12.00');
    expect(descuento2x1(D(['15', '12', '15', '12'])).toFixed(2)).toBe('24.00');
    expect(descuento2x1(D(['18.50', '15', '12', '20', '15'])).toFixed(2)).toBe('27.00');
  });
});
