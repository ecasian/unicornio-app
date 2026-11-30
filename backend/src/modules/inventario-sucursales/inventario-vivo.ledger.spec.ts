import 'reflect-metadata';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { resolveRequiredPermission } from '../autenticacion/auth.guards.js';
import { ActualizarProductoDto } from '../pos/dto.js';
import { litrosDeRenglones } from './inventario-vivo.ledger.js';

const D = (valor: string) => new Prisma.Decimal(valor);

describe('litros de yogurt por venta', () => {
  it('suma por sabor los litros configurados por producto y omite lo que no descuenta', () => {
    const litros = new Map<number, Prisma.Decimal | null>([[1, D('0.290')], [2, D('1')], [3, null]]);
    const total = litrosDeRenglones([
      { productoId: 1, saborId: 10, cantidad: 2 },
      { productoId: 2, saborId: 10, cantidad: 1 },
      { productoId: 2, saborId: 11, cantidad: 3 },
      { productoId: 3, saborId: null, cantidad: 1 },
      { productoId: 1, saborId: null, cantidad: 1 },
      { productoId: 99, saborId: 12, cantidad: 1 },
    ], litros);
    expect([...total].map(([saborId, l]) => [saborId, l.toFixed(3)])).toEqual([[10, '1.580'], [11, '3.000']]);
  });

  it('reparte mitad y mitad entre los dos sabores sin perder litros', () => {
    const litros = new Map<number, Prisma.Decimal | null>([[1, D('0.290')], [2, D('1')], [3, D('0.333')]]);
    const total = litrosDeRenglones([
      { productoId: 1, saborId: 10, saborId2: 11, cantidad: 1 },
      { productoId: 2, saborId: 11, saborId2: 12, cantidad: 2 },
      { productoId: 3, saborId: 13, saborId2: 14, cantidad: 1 },
    ], litros);
    expect([...total].map(([saborId, l]) => [saborId, l.toFixed(3)])).toEqual([
      [10, '0.145'], [11, '1.145'], [12, '1.000'], [13, '0.167'], [14, '0.166'],
    ]);
  });
});

describe('rutas del inventario en vivo', () => {
  it('se consultan con el permiso de lectura del inventario de sucursales y no aceptan escrituras', () => {
    expect(resolveRequiredPermission('GET', '/api/inventario-sucursales/vivo')).toBe('inventario-sucursales:read');
    expect(resolveRequiredPermission('GET', '/api/inventario-sucursales/vivo/3')).toBe('inventario-sucursales:read');
    expect(resolveRequiredPermission('POST', '/api/inventario-sucursales/vivo')).toBeUndefined();
    expect(resolveRequiredPermission('GET', '/api/inventario-sucursales/vivo/abc')).toBeUndefined();
  });
});

describe('litros por producto en el catálogo', () => {
  const errores = async (litrosYogurt: unknown) => (await validate(plainToInstance(ActualizarProductoDto, { litrosYogurt }))).length;

  it('acepta hasta tres decimales o null para dejar de descontar', async () => {
    expect(await errores('0.290')).toBe(0);
    expect(await errores('1')).toBe(0);
    expect(await errores(null)).toBe(0);
  });

  it('rechaza formatos inválidos (el rango lo valida el servicio)', async () => {
    expect(await errores('0.2905')).toBe(1);
    expect(await errores('-1')).toBe(1);
    expect(await errores('6')).toBe(1);
    expect(await errores(0.29)).toBe(1);
  });
});
