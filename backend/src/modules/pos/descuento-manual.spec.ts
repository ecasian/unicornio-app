import { describe, expect, it } from 'vitest';
import { calcularDescuentoManual, huellaRenglones } from './descuento-manual.js';

describe('descuento manual', () => {
  it('calcula el porcentaje redondeado al centavo y valida el rango', () => {
    expect(calcularDescuentoManual('PORCENTAJE', '10', 12345)).toBe(1235);
    expect(calcularDescuentoManual('PORCENTAJE', '99', 1000)).toBe(990);
    expect(() => calcularDescuentoManual('PORCENTAJE', '100', 1000)).toThrow(/1 a 99/);
    expect(() => calcularDescuentoManual('PORCENTAJE', '10.5', 1000)).toThrow(/sin decimales/);
    expect(() => calcularDescuentoManual('PORCENTAJE', '1', 10)).toThrow(/cero/);
  });

  it('acepta un monto menor al ticket', () => {
    expect(calcularDescuentoManual('MONTO', '20.50', 10000)).toBe(2050);
    expect(() => calcularDescuentoManual('MONTO', '100', 10000)).toThrow(/menor/);
    expect(() => calcularDescuentoManual('MONTO', '0', 10000)).toThrow(/mayor a cero/);
  });

  it('la huella no depende del orden de los renglones ni del formato del precio', () => {
    const a = { productoId: 1, saborId: 2, cantidad: 2, precioUnitario: '41', esRegalo: false };
    const b = { productoId: 3, cantidad: 1, precioUnitario: '0.00', esRegalo: true };
    expect(huellaRenglones([a, b])).toBe(huellaRenglones([b, { ...a, precioUnitario: '41.00' }]));
    expect(huellaRenglones([a])).not.toBe(huellaRenglones([{ ...a, cantidad: 3 }]));
    expect(huellaRenglones([a])).not.toBe(huellaRenglones([{ ...a, saborId2: 5 }]));
  });
});
