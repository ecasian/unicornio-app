import { Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InventarioSucursalesController } from './inventario-sucursales.controller.js';
import { InventarioSucursalesService } from './inventario-sucursales.service.js';

const service = {
  corregir: vi.fn(async (id: number) => ({ id: id + 1, estado: 'CONFIRMADO', corrigeReporteId: id })),
  consultar: vi.fn(async (fecha: string | undefined, turno: string) => ({ fecha: fecha ?? '2026-11-06', turno, timezone: 'America/Mexico_City', sucursalesPendientes: [], sucursales: [], consolidado: [] })),
};

class InventarioHttpTestModule {}
Module({
  controllers: [InventarioSucursalesController],
  providers: [{ provide: InventarioSucursalesService, useValue: service }],
})(InventarioHttpTestModule);

describe('Inventario sucursales HTTP contract', () => {
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    app = await NestFactory.create(InventarioHttpTestModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/inventario-sucursales`;
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => { vi.clearAllMocks(); });

  it('routes the summary by shift and no longer exposes the QR capture (fase 6)', async () => {
    expect((await fetch(base)).status).toBe(400);
    expect((await fetch(`${base}?turno=MATUTINO`)).status).toBe(200);
    expect(service.consultar).toHaveBeenCalledWith(undefined, 'MATUTINO');
    expect((await fetch(`${base}?turno=VESPERTINO&fecha=2026-11-06`)).status).toBe(200);
    expect(service.consultar).toHaveBeenLastCalledWith('2026-11-06', 'VESPERTINO');
    // Los conteos se hacen en la tablet: la captura y la confirmación web ya no existen.
    expect((await fetch(`${base}/captura`)).status).toBe(404);
    expect((await fetch(`${base}/reportes`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(404);
    expect((await fetch(`${base}/reportes/17/confirmacion`, { method: 'POST' })).status).toBe(404);
    expect((await fetch(`${base}/cierre/abrir`, { method: 'POST' })).status).toBe(404);
  });

  it('validates corrections: complete decimal rows and a reason, routed by report id', async () => {
    const post = (body: unknown) => fetch(`${base}/reportes/17/correcciones`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const valid = { detalles: [{ saborId: 8, litros: '0' }, { saborId: 9, litros: '2.5' }], motivo: 'Se contó mal la cubeta de fresa' };
    expect((await post(valid)).status).toBe(201);
    expect(service.corregir).toHaveBeenCalledWith(17, valid, undefined);
    for (const body of [
      { detalles: valid.detalles },
      { ...valid, motivo: 'no' },
      { ...valid, motivo: 'x'.repeat(501) },
      { ...valid, detalles: [{ saborId: 8, litros: '-1' }] },
      { ...valid, detalles: [{ saborId: 8, litros: '1' }, { saborId: 8, litros: '2' }] },
      { ...valid, estado: 'BORRADOR' },
    ]) expect((await post(body)).status).toBe(400);
    expect(service.corregir).toHaveBeenCalledOnce();
  });
});
