import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { calcularMontos } from './compras.service.js';
import { RegistrarCompraDto, ReporteComprasQuery } from './dto.js';

describe('calcularMontos', () => {
  it('multiplica cantidad por precio unitario sin descuento', () => {
    const m = calcularMontos(50, 25);
    expect([m.subtotal.toFixed(2), m.descuento.toFixed(2), m.total.toFixed(2)]).toEqual(['1250.00', '0.00', '1250.00']);
  });

  it('aplica un porcentaje redondeado a centavos', () => {
    const m = calcularMontos(3, 33.33, 'PORCENTAJE', 10);
    expect([m.subtotal.toFixed(2), m.descuento.toFixed(2), m.total.toFixed(2)]).toEqual(['99.99', '10.00', '89.99']);
  });

  it('aplica un monto y redondea el subtotal de cantidades con decimales', () => {
    const m = calcularMontos(1.255, 10, 'MONTO', 2.5);
    expect([m.subtotal.toFixed(2), m.total.toFixed(2)]).toEqual(['12.55', '10.05']);
  });

  it('rechaza descuentos mayores al importe o incompletos', () => {
    expect(() => calcularMontos(1, 10, 'MONTO', 10.01)).toThrow(BadRequestException);
    expect(() => calcularMontos(1, 10, 'PORCENTAJE', 100.5)).toThrow(BadRequestException);
    expect(() => calcularMontos(1, 10, 'PORCENTAJE', null)).toThrow(BadRequestException);
    expect(() => calcularMontos(1, 10, null, 5)).toThrow(BadRequestException);
    expect(calcularMontos(1, 10, 'PORCENTAJE', 100).total.toFixed(2)).toBe('0.00');
  });
});

describe('RegistrarCompraDto', () => {
  const base = { fecha: '2026-12-11', proveedor: '  Lala ', materiaPrimaId: 1, cantidad: 20, unidad: 'LITRO', precioUnitario: 24.5 };

  it('acepta una compra válida y recorta el proveedor', async () => {
    const dto = plainToInstance(RegistrarCompraDto, base);
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    expect(dto.proveedor).toBe('Lala');
  });

  it('exige proveedor, cantidad positiva, unidad válida y decimales acotados', async () => {
    const dto = plainToInstance(RegistrarCompraDto, { ...base, proveedor: '   ', cantidad: 0, unidad: 'CAJA', precioUnitario: 1.23456, fecha: '11/12/2026' });
    const propiedades = (await validate(dto)).map((e) => e.property);
    expect(propiedades).toEqual(expect.arrayContaining(['proveedor', 'cantidad', 'unidad', 'precioUnitario', 'fecha']));
  });
});

describe('ReporteComprasQuery', () => {
  it('solo acepta productos materia-<id> o insumo-<id>', async () => {
    const ok = plainToInstance(ReporteComprasQuery, { desde: '2026-12-01', hasta: '2026-12-31', producto: 'insumo-4', registroId: '2' });
    expect(await validate(ok)).toEqual([]);
    expect(ok.registroId).toBe(2);
    const mal = plainToInstance(ReporteComprasQuery, { desde: '2026-12-01', hasta: '2026-12-31', producto: 'sabor-4' });
    expect((await validate(mal)).map((e) => e.property)).toEqual(['producto']);
  });
});
