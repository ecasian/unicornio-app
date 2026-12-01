import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../db/prisma.service.js';
import type { AbastecimientoSucursalesService } from '../abastecimiento-sucursales/abastecimiento-sucursales.service.js';
import type { ProduccionService } from '../produccion/produccion.service.js';
import { QueProducirService, TODAS_LAS_SECCIONES, seccionesDe, sumarDias } from './que-producir.service.js';

// 30/11/2026 15:00 en Ciudad de México.
const AHORA = new Date('2026-11-30T21:00:00.000Z');

function harness() {
  const produccion = { get: vi.fn(async (fecha: string) => ({ fecha, timezone: 'America/Mexico_City', tiendas: [{}, {}], consolidado: [
    { saborId: 1, sabor: 'Nuez', presentacionId: 10, presentacion: '1 litro', cantidad: 4 },
    { saborId: 2, sabor: 'Fresa', presentacionId: 11, presentacion: '1/2 litro', cantidad: 3 },
  ] })) };
  const abastecimiento = { get: vi.fn(async () => ({
    consolidadoPorSabor: [{ saborId: 1, sabor: 'Nuez', litrosDecididos: '12.250' }, { saborId: 3, sabor: 'Ciruela', litrosDecididos: '6' }],
    conteos: { aprobadas: 2, pendientes: 1, requiereRevision: 0, sinPropuesta: 2 },
  })) };
  const prisma = {
    pedidoAnticipado: { findMany: vi.fn(async () => [
      { estado: 'CONFIRMADO', detalles: [{ nombreProducto: 'Griego 1 kg', nombreSabor: 'Fresa', cantidad: 2 }, { nombreProducto: 'Natas 1/2 kg', nombreSabor: null, cantidad: 1 }] },
      { estado: 'CONFIRMADO', detalles: [{ nombreProducto: 'Griego 1 kg', nombreSabor: 'Fresa', cantidad: 1 }] },
      { estado: 'PENDIENTE', detalles: [{ nombreProducto: 'Natas 1 kg', nombreSabor: null, cantidad: 5 }] },
    ]) },
    presentacion: { findMany: vi.fn(async () => [{ id: 10, litrosEquivalentes: 1 }, { id: 11, litrosEquivalentes: 0.5 }]) },
  };
  const service = new QueProducirService(prisma as unknown as PrismaService, produccion as unknown as ProduccionService,
    abastecimiento as unknown as AbastecimientoSucursalesService, new ConfigService({ BUSINESS_TIMEZONE: 'America/Mexico_City' }));
  return { service, produccion, abastecimiento, prisma };
}

describe('qué producir', () => {
  it('alinea tiendas del día anterior, sucursales del día y anticipados del día siguiente', async () => {
    const { service, produccion, abastecimiento, prisma } = harness();
    const resultado = await service.calcular(undefined, TODAS_LAS_SECCIONES, AHORA);
    expect(produccion.get).toHaveBeenCalledWith('2026-11-29');
    expect(abastecimiento.get).toHaveBeenCalledWith('2026-11-30');
    expect(prisma.pedidoAnticipado.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ fechaEntrega: new Date('2026-12-01T00:00:00.000Z') }) }));
    expect(resultado).toMatchObject({ fecha: '2026-11-30', fechaVisitasTiendas: '2026-11-29', fechaEntregaAnticipados: '2026-12-01', omitidos: [] });
    // Conserva envases de 1 L y ½ L de tiendas y suma litros equivalentes con los de sucursales.
    expect(resultado.totalPorSabor).toEqual([
      { saborId: 3, sabor: 'Ciruela', tiendasLitro: 0, tiendasMedioLitro: 0, tiendasLitros: '0', sucursalesLitros: '6', totalLitros: '6' },
      { saborId: 2, sabor: 'Fresa', tiendasLitro: 0, tiendasMedioLitro: 3, tiendasLitros: '1.5', sucursalesLitros: '0', totalLitros: '1.5' },
      { saborId: 1, sabor: 'Nuez', tiendasLitro: 4, tiendasMedioLitro: 0, tiendasLitros: '4', sucursalesLitros: '12.25', totalLitros: '16.25' },
    ]);
    expect(resultado.totalLitros).toBe('23.75');
    expect(resultado.tiendas).toEqual({ tiendas: 2, litros: '5.5' });
    expect(resultado.sucursales).toEqual({ litros: '18.25', aprobadas: 2, pendientes: 1, requiereRevision: 0, sinPropuesta: 2 });
    // Los anticipados no se suman al total: van por producto y solo cuentan los confirmados.
    expect(resultado.anticipados).toEqual({ pedidos: 2, porConfirmar: 1, productos: [
      { producto: 'Griego 1 kg', sabor: 'Fresa', cantidad: 3 },
      { producto: 'Natas 1/2 kg', sabor: null, cantidad: 1 },
    ] });
  });

  it('omite lo que la cuenta no puede ver y lo informa', async () => {
    const { service, abastecimiento, prisma } = harness();
    const resultado = await service.calcular('2026-11-30', seccionesDe(['auth:session', 'produccion:read']), AHORA);
    expect(abastecimiento.get).not.toHaveBeenCalled();
    expect(prisma.pedidoAnticipado.findMany).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({ sucursales: null, anticipados: null, omitidos: ['sucursales', 'anticipados'], totalLitros: '5.5' });
  });

  it('cruza meses y años al calcular los días vecinos', () => {
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
  });
});
