import { describe, expect, it } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { SucursalesService } from './sucursales.service.js';

type Sucursal = { id: number; nombre: string; activo: boolean };

function createHarness(initial: Sucursal[] = []) {
  let sucursales = [...initial];
  let nextId = sucursales.length + 1;
  const tx = {
    sucursal: {
      findMany: async () => [...sucursales].sort((a, b) => a.id - b.id),
      findUnique: async ({ where }: { where: { id: number } }) => sucursales.find((s) => s.id === where.id) ?? null,
      create: async ({ data }: { data: { nombre: string } }) => {
        const nueva = { id: nextId++, nombre: data.nombre, activo: true };
        sucursales.push(nueva);
        return nueva;
      },
      update: async ({ where, data }: { where: { id: number }; data: Partial<Sucursal> }) => {
        sucursales = sucursales.map((s) => (s.id === where.id ? { ...s, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) } : s));
        return sucursales.find((s) => s.id === where.id)!;
      },
    },
  };
  const prisma = { ...tx, $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx) };
  return { service: new SucursalesService(prisma as unknown as PrismaService), list: () => sucursales };
}

describe('SucursalesService (catálogo)', () => {
  it('starts with an empty sucursal catalog and never seeds names', async () => {
    expect(await createHarness().service.listSucursales()).toEqual([]);
  });

  it('crea sucursales con el nombre recortado y rechaza nombres vacíos', async () => {
    const harness = createHarness();
    await expect(harness.service.createSucursal({ nombre: '  Colibrí  ' })).resolves.toMatchObject({ id: 1, nombre: 'Colibrí', activo: true });
    await expect(harness.service.createSucursal({ nombre: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(harness.list()).toHaveLength(1);
  });

  it('desactiva sin eliminar y rechaza sucursales inexistentes o nombres vacíos', async () => {
    const harness = createHarness([{ id: 1, nombre: 'Carranza', activo: true }]);
    await expect(harness.service.updateSucursal(1, { activo: false })).resolves.toMatchObject({ id: 1, nombre: 'Carranza', activo: false });
    await expect(harness.service.updateSucursal(9, { activo: false })).rejects.toBeInstanceOf(NotFoundException);
    await expect(harness.service.updateSucursal(1, { nombre: ' ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(harness.list()).toEqual([{ id: 1, nombre: 'Carranza', activo: false }]);
  });
});
