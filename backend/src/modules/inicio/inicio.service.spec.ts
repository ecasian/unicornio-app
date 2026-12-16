import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { EstadoPropuestaAbastecimiento } from '@prisma/client';
import type { PrismaService } from '../../db/prisma.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { InicioService } from './inicio.service.js';

// 30/11/2026 15:00 en Ciudad de México.
const AHORA = new Date('2026-11-30T21:00:00.000Z');
const BORRADOR = EstadoPropuestaAbastecimiento.BORRADOR;
const CONFIRMADA = EstadoPropuestaAbastecimiento.CONFIRMADA;

function harness(datos: {
  pedidos?: number; traspasos?: number; errores?: number; cortesPorDia?: Record<string, number>;
  propuestas?: { sucursalId: number; fecha: string; version: number; estado: EstadoPropuestaAbastecimiento }[];
} = {}) {
  const prisma = {
    pedidoAnticipado: { count: vi.fn(async () => datos.pedidos ?? 0) },
    traspasoSucursal: { count: vi.fn(async () => datos.traspasos ?? 0) },
    errorServidor: { count: vi.fn(async () => datos.errores ?? 0) },
    propuestaAbastecimiento: {
      findMany: vi.fn(async () => (datos.propuestas ?? [])
        .map((p) => ({ ...p, fecha: new Date(`${p.fecha}T00:00:00.000Z`) }))
        .sort((a, b) => a.fecha.getTime() - b.fecha.getTime() || b.version - a.version)),
    },
    turnoCaja: {
      count: vi.fn(async ({ where }: { where: { abiertoAt: { gte: Date } } }) => {
        const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(where.abiertoAt.gte);
        return datos.cortesPorDia?.[dia] ?? 0;
      }),
    },
  };
  const service = new InicioService(prisma as unknown as PrismaService, new ConfigService({ BUSINESS_TIMEZONE: 'America/Mexico_City' }));
  return { prisma, service };
}

const usuario = (permissions: string[]): AuthenticatedUser => ({ id: 1, username: 'duena', nombre: 'Dueña', repartidorId: null, roles: ['ADMIN_GENERAL'], permissions });
const TODOS = ['auth:session', 'pedidos-anticipados:manage', 'traspasos:resolve', 'abastecimiento:manage', 'pos:manage'];

describe('pendientes del inicio', () => {
  it('cuenta cada tipo con la fecha de negocio y omite los que están en cero', async () => {
    const { service } = harness({
      pedidos: 3, traspasos: 0, cortesPorDia: { '2026-11-29': 2, '2026-11-30': 0 },
      propuestas: [
        { sucursalId: 1, fecha: '2026-12-01', version: 2, estado: BORRADOR },
        { sucursalId: 1, fecha: '2026-12-01', version: 1, estado: CONFIRMADA },
        { sucursalId: 2, fecha: '2026-11-30', version: 1, estado: BORRADOR },
        { sucursalId: 3, fecha: '2026-11-30', version: 2, estado: CONFIRMADA },
        { sucursalId: 3, fecha: '2026-11-30', version: 1, estado: BORRADOR },
      ],
    });
    await expect(service.pendientes(usuario(TODOS), AHORA)).resolves.toEqual({
      fecha: '2026-11-30', timezone: 'America/Mexico_City',
      pendientes: [
        { tipo: 'PEDIDOS_POR_CONFIRMAR', cantidad: 3 },
        // Cuenta solo la versión más reciente de cada sucursal y fecha; abre en la fecha más próxima.
        { tipo: 'PROPUESTAS_EN_BORRADOR', cantidad: 2, fecha: '2026-11-30' },
        { tipo: 'CORTES_CON_DIFERENCIA', cantidad: 2, fecha: '2026-11-29' },
      ],
    });
  });

  it('solo consulta lo que la cuenta puede resolver', async () => {
    const { prisma, service } = harness({ pedidos: 4, traspasos: 1, cortesPorDia: { '2026-11-30': 1 } });
    const resultado = await service.pendientes(usuario(['auth:session', 'pedidos-anticipados:read', 'traspasos:read', 'traspasos:resolve']), AHORA);
    expect(resultado.pendientes).toEqual([{ tipo: 'TRASPASOS_CON_DIFERENCIA', cantidad: 1 }]);
    expect(prisma.pedidoAnticipado.count).not.toHaveBeenCalled();
    expect(prisma.propuestaAbastecimiento.findMany).not.toHaveBeenCalled();
    expect(prisma.turnoCaja.count).not.toHaveBeenCalled();
  });

  it('busca propuestas desde hoy en sucursales activas y cortes por día de apertura', async () => {
    const { prisma, service } = harness();
    await expect(service.pendientes(usuario(TODOS), AHORA)).resolves.toMatchObject({ pendientes: [] });
    expect(prisma.propuestaAbastecimiento.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { fecha: { gte: new Date('2026-11-30T00:00:00.000Z') }, sucursal: { activo: true } },
    }));
    const ventanas = prisma.turnoCaja.count.mock.calls.map(([args]) => (args as { where: { abiertoAt: { gte: Date; lt: Date } } }).where.abiertoAt);
    expect(ventanas).toEqual([
      { gte: new Date('2026-11-29T06:00:00.000Z'), lt: new Date('2026-11-30T06:00:00.000Z') },
      { gte: new Date('2026-11-30T06:00:00.000Z'), lt: new Date('2026-12-01T06:00:00.000Z') },
    ]);
  });

  it('el superadministrador ve los errores del servidor de las últimas 24 horas', async () => {
    const { prisma, service } = harness({ errores: 2 });
    await expect(service.pendientes(usuario(['auth:session', 'errores-servidor:read']), AHORA)).resolves.toMatchObject({
      pendientes: [{ tipo: 'ERRORES_SERVIDOR', cantidad: 2 }],
    });
    expect(prisma.errorServidor.count).toHaveBeenCalledWith({ where: { createdAt: { gte: new Date('2026-11-29T21:00:00.000Z') } } });
    await service.pendientes(usuario(TODOS), AHORA);
    expect(prisma.errorServidor.count).toHaveBeenCalledTimes(1);
  });
});
