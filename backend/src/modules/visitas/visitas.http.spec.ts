import { Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../db/prisma.service.js';
import { resolveBusinessDate } from '../produccion/business-date.js';
import { VisitasController } from './visitas.controller.js';
import { VisitasService } from './visitas.service.js';

const cliente = { id: 1, activo: true };
const repartidor = { id: 2, activo: true };
type Visit = { id: number; clienteId: number; repartidorId: number; llegadaAt: Date; fechaLocal: Date | null; numeroDelDia: number | null;
  registrosExistencias: { id: number }[]; entregas: { id: number }[] };
const visits: Visit[] = [];
const repository = {
  $queryRaw: async () => [],
  $executeRaw: async () => 0,
  cliente: { findUnique: async ({ where }: { where: { id: number } }) => where.id === 1 ? cliente : null },
  repartidor: { findUnique: async ({ where }: { where: { id: number } }) => where.id === 2 ? repartidor : null },
  visitaCliente: {
    create: async ({ data }: { data: Pick<Visit, 'clienteId' | 'repartidorId' | 'llegadaAt' | 'fechaLocal' | 'numeroDelDia'> }) => {
      const visit = { id: visits.length + 1, ...data, registrosExistencias: [], entregas: [] };
      visits.push(visit);
      return visit;
    },
    findMany: async ({ where }: { where: { clienteId: number; repartidorId: number; llegadaAt: { gte: Date; lt: Date } } }) => visits.filter((visit) =>
      visit.clienteId === where.clienteId && visit.repartidorId === where.repartidorId && visit.llegadaAt >= where.llegadaAt.gte && visit.llegadaAt < where.llegadaAt.lt),
  },
  $transaction: async <T>(run: (tx: typeof repository) => Promise<T>) => run(repository),
};

class VisitasHttpTestModule {}
Module({ controllers: [VisitasController], providers: [VisitasService, { provide: PrismaService, useValue: repository },
  { provide: ConfigService, useValue: { get: () => 'America/Mexico_City' } }] })(VisitasHttpTestModule);

describe('VisitaCliente HTTP', () => {
  let app: INestApplication;
  let base: string;
  /** Como la pantalla: el número siempre viaja con el día que informó el servidor; aquí, el de hoy si no se indica. */
  const post = (clienteId: number, body: Record<string, unknown>) => fetch(`${base}/${clienteId}/visitas`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify('numeroDelDia' in body && !('fecha' in body) ? { ...body, fecha: resolveBusinessDate(undefined, 'America/Mexico_City', new Date(), 'today').fecha } : body),
  });

  beforeAll(async () => {
    app = await NestFactory.create(VisitasHttpTestModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/clientes`;
  });
  afterAll(async () => { await app?.close(); });
  afterEach(() => { vi.useRealTimers(); });
  beforeEach(() => { cliente.activo = true; repartidor.activo = true; visits.length = 0; });

  it('creates an arrival and returns its server timestamp', async () => {
    const response = await post(1, { repartidorId: 2 });
    expect(response.status).toBe(201);
    const result = await response.json() as { id: number; llegadaAt: string };
    expect(result.id).toBe(1);
    expect(Date.parse(result.llegadaAt)).toBeGreaterThan(0);
    expect(visits).toHaveLength(1);
  });

  it('rejects invalid or client supplied timestamps', async () => {
    expect((await post(1, { repartidorId: 0 })).status).toBe(400);
    expect((await post(1, { repartidorId: 2, llegadaAt: '2000-01-01T00:00:00Z' })).status).toBe(400);
    expect(visits).toHaveLength(0);
  });

  it('rejects missing and inactive client or driver', async () => {
    expect((await post(9, { repartidorId: 2 })).status).toBe(404);
    cliente.activo = false;
    expect((await post(1, { repartidorId: 2 })).status).toBe(400);
    cliente.activo = true;
    expect((await post(1, { repartidorId: 9 })).status).toBe(404);
    repartidor.activo = false;
    expect((await post(1, { repartidorId: 2 })).status).toBe(400);
    expect(visits).toHaveLength(0);
  });

  it('retoma la misma visita al repetir la llegada, con o sin número', async () => {
    const first = await (await post(1, { repartidorId: 2, numeroDelDia: 1 })).json() as { id: number };
    for (const body of [{ repartidorId: 2, numeroDelDia: 1 }, { repartidorId: 2 }]) {
      const response = await post(1, body);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ id: first.id, numeroDelDia: 1, retomada: true, estado: 'LLEGADA' });
    }
    expect(visits).toHaveLength(1);
  });

  it('registra la segunda visita solo si la anterior tiene levantamiento', async () => {
    await post(1, { repartidorId: 2, numeroDelDia: 1 });
    expect((await post(1, { repartidorId: 2, numeroDelDia: 2 })).status).toBe(409);
    visits[0]?.registrosExistencias.push({ id: 40 });
    expect((await post(1, { repartidorId: 2, numeroDelDia: 3 })).status).toBe(409);
    expect((await post(1, { repartidorId: 2, numeroDelDia: 2 })).status).toBe(201);
    expect(visits.map((visit) => visit.numeroDelDia)).toEqual([1, 2]);
    const today = await (await fetch(`${base}/1/visitas/hoy?repartidorId=2`)).json() as { visitas: unknown[] };
    expect(today.visitas).toMatchObject([
      { numeroDelDia: 1, estado: 'LEVANTADA', registroVigenteId: 40, entregaVigenteId: null },
      { numeroDelDia: 2, estado: 'LLEGADA', registroVigenteId: null },
    ]);
  });

  it('cambia de día a la medianoche de la zona comercial, no a la de UTC', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 23:59:59 del 24 de diciembre en México; en UTC ya es 25.
    vi.setSystemTime(new Date('2026-12-25T05:59:59.000Z'));
    expect((await post(1, { repartidorId: 2, numeroDelDia: 1 })).status).toBe(201);
    expect(visits[0]?.fechaLocal?.toISOString()).toBe('2026-12-24T00:00:00.000Z');
    expect((await post(1, { repartidorId: 2, numeroDelDia: 1 })).status).toBe(200);
    vi.setSystemTime(new Date('2026-12-25T06:00:00.000Z'));
    visits[0]?.registrosExistencias.push({ id: 41 });
    const today = await (await fetch(`${base}/1/visitas/hoy?repartidorId=2`)).json();
    expect(today).toMatchObject({ fecha: '2026-12-25', timezone: 'America/Mexico_City', visitas: [], ahora: '2026-12-25T06:00:00.000Z', terminaAt: '2026-12-26T06:00:00.000Z',
      diaAnterior: { fecha: '2026-12-24', limite: '2026-12-25T12:00:00.000Z', visitas: [{ id: 1, fecha: '2026-12-24', numeroDelDia: 1, estado: 'LEVANTADA' }] } });
    expect((await post(1, { repartidorId: 2, numeroDelDia: 2 })).status).toBe(409);
    expect((await post(1, { repartidorId: 2, numeroDelDia: 1 })).status).toBe(201);
    expect(visits.map((visit) => visit.fechaLocal?.toISOString().slice(0, 10))).toEqual(['2026-12-24', '2026-12-25']);
  });

  it('una llegada repetida después de medianoche no registra otra; una de hoy se pide con su fecha', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T23:59:00-06:00'));
    const llegada = { repartidorId: 2, numeroDelDia: 1, fecha: '2026-12-31' };
    expect((await post(1, llegada)).status).toBe(201);
    vi.setSystemTime(new Date('2027-01-01T00:01:00-06:00'));
    for (const body of [llegada, { repartidorId: 2 }]) {
      const repetida = await post(1, body);
      expect([repetida.status, await repetida.json()]).toMatchObject([200, { id: 1, fecha: '2026-12-31', retomada: true }]);
    }
    expect((await post(1, { ...llegada, numeroDelDia: 2 })).status).toBe(409);
    expect(visits).toHaveLength(1);
    expect((await post(1, { ...llegada, fecha: '2027-01-01' })).status).toBe(201);
    vi.setSystemTime(new Date('2027-01-01T06:00:00-06:00'));
    expect((await post(1, llegada)).status).toBe(409);
    expect(visits.map((visit) => visit.fechaLocal?.toISOString().slice(0, 10))).toEqual(['2026-12-31', '2027-01-01']);
  });

  it('valida el número, su fecha y el repartidor consultado', async () => {
    for (const fecha of [undefined, null, '24/12/2026', 1]) expect((await post(1, { repartidorId: 2, numeroDelDia: 1, fecha })).status).toBe(400);
    for (const numeroDelDia of [0, 1.5, '1']) expect((await post(1, { repartidorId: 2, numeroDelDia })).status).toBe(400);
    expect((await fetch(`${base}/1/visitas/hoy`)).status).toBe(400);
    expect((await fetch(`${base}/9/visitas/hoy?repartidorId=2`)).status).toBe(404);
  });

  it('has no mutation or history endpoint beyond arrival creation', async () => {
    expect((await fetch(`${base}/1/visitas`, { method: 'GET' })).status).toBe(404);
    expect((await fetch(`${base}/1/visitas/1`, { method: 'PATCH' })).status).toBe(404);
    expect((await fetch(`${base}/1/visitas/1`, { method: 'DELETE' })).status).toBe(404);
  });
});
