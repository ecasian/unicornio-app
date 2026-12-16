import { describe, expect, it } from 'vitest';
import { calcularPromociones, descuentoPorcentaje, vigenteEn, type PromocionAplicable, type PromocionConVigencia } from './promocion.js';

const base = { lleva: null, paga: null, porcentaje: null, precioCentavos: null, productoIds: [] as number[], categoriaIds: [] as number[] };
const dosPorUno: PromocionAplicable = { ...base, id: 1, nombre: '2x1 hielitos', tipo: 'NXM', lleva: 2, paga: 1, categoriaIds: [4] };
const hielito = (precio: number) => ({ productoId: 10, categoriaId: 4, precioCentavos: precio });
const vaso = (precio: number) => ({ productoId: 20, categoriaId: 1, precioCentavos: precio });

describe('calcularPromociones', () => {
  it('2x1: de cada dos sale gratis el más barato; la unidad sobrante no descuenta', () => {
    expect(calcularPromociones([hielito(1500), hielito(1200), hielito(1500)], [dosPorUno])).toEqual({
      totalCentavos: 1200, porPromocion: [{ promocionId: 1, nombre: '2x1 hielitos', unidades: 3, descuentoCentavos: 1200 }],
    });
    expect(calcularPromociones([hielito(1500)], [dosPorUno])).toEqual({ totalCentavos: 0, porPromocion: [] });
  });

  it('3x2 regala las más baratas de cada grupo completo', () => {
    const tresPorDos: PromocionAplicable = { ...base, id: 2, nombre: '3x2', tipo: 'NXM', lleva: 3, paga: 2, productoIds: [20] };
    expect(calcularPromociones([vaso(4100), vaso(4300), vaso(4700), vaso(4100), vaso(4100), vaso(5000), vaso(4100)], [tresPorDos]).totalCentavos).toBe(8200);
  });

  it('porcentaje unidad por unidad, redondeado al centavo', () => {
    expect(descuentoPorcentaje(4100, 15)).toBe(615);
    expect(descuentoPorcentaje(1999, 10)).toBe(200);
    const diez: PromocionAplicable = { ...base, id: 3, nombre: '10 %', tipo: 'PORCENTAJE', porcentaje: 10, productoIds: [20] };
    expect(calcularPromociones([vaso(1999), vaso(1999)], [diez]).totalCentavos).toBe(400);
  });

  it('precio especial: descuenta la diferencia; si cuesta menos que el especial no aplica', () => {
    const especial: PromocionAplicable = { ...base, id: 4, nombre: 'Vaso a $35', tipo: 'PRECIO_ESPECIAL', precioCentavos: 3500, categoriaIds: [1] };
    expect(calcularPromociones([vaso(4100), vaso(3000)], [especial])).toEqual({
      totalCentavos: 600, porPromocion: [{ promocionId: 4, nombre: 'Vaso a $35', unidades: 1, descuentoCentavos: 600 }],
    });
  });

  it('una promoción por unidad: gana la que menos descuenta, aunque la otra dé más', () => {
    const diez: PromocionAplicable = { ...base, id: 5, nombre: '10 % hielitos', tipo: 'PORCENTAJE', porcentaje: 10, productoIds: [10] };
    // 2x1 promedia 50 % por unidad y el 10 % descuenta menos: ganan el 10 % todas las unidades.
    expect(calcularPromociones([hielito(1500), hielito(1500)], [dosPorUno, diez])).toEqual({
      totalCentavos: 300, porPromocion: [{ promocionId: 5, nombre: '10 % hielitos', unidades: 2, descuentoCentavos: 300 }],
    });
  });

  it('en empate gana la de menor id y cada producto puede llevar una promoción distinta', () => {
    const otro2x1: PromocionAplicable = { ...dosPorUno, id: 9, nombre: 'Otro 2x1', categoriaIds: [4, 1] };
    const resultado = calcularPromociones([hielito(1500), hielito(1500), vaso(4000), vaso(4000)], [otro2x1, dosPorUno]);
    expect(resultado.porPromocion.map((p) => [p.promocionId, p.unidades, p.descuentoCentavos])).toEqual([[1, 2, 1500], [9, 2, 4000]]);
    expect(resultado.totalCentavos).toBe(5500);
  });
});

describe('vigenteEn', () => {
  const promo: PromocionConVigencia = { ...dosPorUno, dias: [2], desde: '2026-12-01', hasta: '2026-12-31', sucursalIds: [3] };
  it('revisa día de la semana, fechas incluidas y sucursal', () => {
    expect(vigenteEn(promo, '2026-12-15', 3)).toBe(true); // martes
    expect(vigenteEn(promo, '2026-12-16', 3)).toBe(false); // miércoles
    expect(vigenteEn(promo, '2027-01-05', 3)).toBe(false); // martes fuera de fechas
    expect(vigenteEn(promo, '2026-12-15', 4)).toBe(false);
    expect(vigenteEn({ ...promo, sucursalIds: [], desde: null, hasta: null }, '2027-01-05', 4)).toBe(true);
  });
});
