import { Prisma } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventarioSucursalesService } from './inventario-sucursales.service.js';

type Reporte = Record<string, unknown> & { sucursalId: number; confirmadoAt: Date | null; turnoCajaId?: number | null };

const reporte = (id: number, sucursalId: number, nombre: string, detalles: Array<[number, string, string]>, extra: Partial<Reporte> = {}): Reporte => ({
  id, sucursalId, turno: 'MATUTINO', fecha: new Date('2026-11-06T00:00:00Z'), estado: 'CONFIRMADO', confirmadoAt: new Date('2026-11-06T20:00:00Z'),
  createdAt: new Date(0), updatedAt: new Date(0), momento: null, turnoCajaId: null, sinConexion: false, corregidoPor: null,
  sucursal: { id: sucursalId, nombre, activo: true },
  detalles: detalles.map(([saborId, sabor, litros]) => ({ saborId, litros: new Prisma.Decimal(litros), sabor: { id: saborId, nombre: sabor } })),
  ...extra,
});

function serviceAt(now: string, reports: Reporte[] = [], ajustes: unknown[] = []) {
  vi.useFakeTimers(); vi.setSystemTime(new Date(now));
  const prisma = {
    sucursal: { findMany: vi.fn(async () => [{ id: 1, nombre: 'Centro', activo: true }, { id: 2, nombre: 'Norte', activo: true }, { id: 3, nombre: 'Sur', activo: true }]) },
    reporteInventarioSucursal: {
      // Los cierres vienen ordenados del más reciente al más antiguo; la consulta de conteos pide solo los de la tablet.
      findMany: vi.fn(async ({ where }: { where: { turnoCajaId?: unknown } }) => (where.turnoCajaId
        ? reports.filter((r) => r.turnoCajaId)
        : [...reports].sort((a, b) => (b.confirmadoAt?.getTime() ?? 0) - (a.confirmadoAt?.getTime() ?? 0)))),
      groupBy: vi.fn(async () => []),
    },
    movimientoInventarioSucursal: {
      groupBy: vi.fn(async () => ajustes),
      findMany: vi.fn(async () => []),
    },
  };
  return { service: new InventarioSucursalesService(prisma as never, { get: () => 'America/Mexico_City' } as never), prisma };
}

afterEach(() => { vi.useRealTimers(); });

describe('InventarioSucursales: consulta por fecha y turno', () => {
  it.each([
    ['2026-11-07T05:59:59.999Z', '2026-11-06'],
    ['2026-11-07T06:00:00.000Z', '2026-11-07'],
  ])('uses backend Mexico City calendar date across midnight (%s)', async (now, expected) => {
    const { service } = serviceAt(now);
    await expect(service.consultar(undefined, 'MATUTINO')).resolves.toMatchObject({ fecha: expected, turno: 'MATUTINO', timezone: 'America/Mexico_City' });
  });

  it('rejects impossible calendar dates', async () => {
    const { service } = serviceAt('2026-11-07T06:00:00.000Z');
    await expect(service.consultar('2026-02-30', 'MATUTINO')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sums only supplied report details with exact decimal arithmetic and lists pending branches', async () => {
    const { service } = serviceAt('2026-11-07T06:00:00.000Z', [
      reporte(1, 1, 'Centro', [[1, 'Fresa', '0.5'], [2, 'Nuez', '2.5']]),
      reporte(2, 2, 'Norte', [[1, 'Fresa', '6.5']]),
    ]);
    const result = await service.consultar('2026-11-06', 'MATUTINO');
    expect(result.consolidado).toEqual([{ saborId: 1, sabor: 'Fresa', litros: '7' }, { saborId: 2, sabor: 'Nuez', litros: '2.5' }]);
    expect(result.sucursales.map((s) => s.detalles.length)).toEqual([2, 1]);
    expect(result.sucursalesPendientes.map(({ id }) => id)).toEqual([3]);
  });

  it('el inventario del turno es el conteo de cierre del último turno de caja y cada conteo muestra su diferencia por persona', async () => {
    const ana = { id: 11, nombre: 'Ana' };
    const rosa = { id: 12, nombre: 'Rosa' };
    const { service } = serviceAt('2026-11-07T06:00:00.000Z', [
      reporte(10, 1, 'Centro', [[1, 'Fresa', '20']], { turnoCajaId: 5, momento: 'APERTURA', confirmadoAt: new Date('2026-11-06T14:00:00Z'), turnoCaja: { id: 5, usuario: ana } }),
      reporte(11, 1, 'Centro', [[1, 'Fresa', '12']], { turnoCajaId: 5, momento: 'CIERRE', confirmadoAt: new Date('2026-11-06T17:00:00Z'), turnoCaja: { id: 5, usuario: ana } }),
      reporte(13, 1, 'Centro', [[1, 'Fresa', '9.5']], { turnoCajaId: 6, momento: 'CIERRE', confirmadoAt: new Date('2026-11-06T20:30:00Z'), turnoCaja: { id: 6, usuario: rosa } }),
    ], [
      { reporteId: 11, saborId: 1, _sum: { litros: new Prisma.Decimal('-0.5') } },
      { reporteId: 13, saborId: 1, _sum: { litros: new Prisma.Decimal('0') } },
    ]);
    const result = await service.consultar('2026-11-06', 'MATUTINO');
    expect(result.sucursales).toHaveLength(1);
    expect(result.sucursales[0]).toMatchObject({ id: 13, momento: 'CIERRE', detalles: [{ litros: '9.5' }] });
    expect(result.conteos.map((c) => [c.id, c.momento, c.cajera?.nombre, c.diferenciaLitros])).toEqual([
      [10, 'APERTURA', 'Ana', null], [11, 'CIERRE', 'Ana', '-0.500'], [13, 'CIERRE', 'Rosa', '0.000'],
    ]);
    expect(result.conteos[1].diferencias).toEqual([{ saborId: 1, sabor: 'Fresa', litros: '-0.500' }]);
  });
});
