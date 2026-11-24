import { Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InventarioProduccionController } from '../inventario-produccion/inventario-produccion.controller.js';
import { InventarioProduccionService } from '../inventario-produccion/inventario-produccion.service.js';
import { TraspasosController } from './traspasos.controller.js';
import { TraspasosService } from './traspasos.service.js';

const traspasos = {
  listar: vi.fn(async () => []),
  pendientesDeSucursal: vi.fn(async (sucursalId: number) => ({ sucursal: { id: sucursalId, nombre: 'Colibrí' }, traspasos: [] })),
  enviar: vi.fn(async () => ({ id: 1, estado: 'ENVIADO' })),
  recibir: vi.fn(async (id: number) => ({ id, estado: 'RECIBIDO' })),
  resolver: vi.fn(async (id: number) => ({ id, estado: 'RESUELTO' })),
  cancelar: vi.fn(async (id: number) => ({ id, estado: 'CANCELADO' })),
};
const inventario = { consultar: vi.fn(async () => ({ saldos: [] })), registrarConteo: vi.fn(async () => ({ id: 1 })) };

class TraspasosHttpTestModule {}
Module({
  controllers: [TraspasosController, InventarioProduccionController],
  providers: [{ provide: TraspasosService, useValue: traspasos }, { provide: InventarioProduccionService, useValue: inventario }],
})(TraspasosHttpTestModule);

describe('Traspasos e inventario de producción HTTP', () => {
  let app: INestApplication;
  let base: string;
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  beforeAll(async () => {
    app = await NestFactory.create(TraspasosHttpTestModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => { vi.clearAllMocks(); });

  it('validates a production count with exact non-negative liters', async () => {
    expect((await post('/inventario-produccion/conteos', { detalles: [{ saborId: 1, litros: '12.5' }, { saborId: 2, litros: '0' }] })).status).toBe(201);
    for (const body of [{ detalles: [] }, { detalles: [{ saborId: 1, litros: '-1' }] }, { detalles: [{ saborId: 1, litros: 3 }] }, { detalles: [{ saborId: 1, litros: '1' }, { saborId: 1, litros: '2' }] }]) {
      expect((await post('/inventario-produccion/conteos', body)).status).toBe(400);
    }
    expect(inventario.registrarConteo).toHaveBeenCalledOnce();
  });

  it('accepts transfers only in buckets of 10, 6 or 4 L or loose liters with whole quantities', async () => {
    const valid = { sucursalId: 2, detalles: [{ saborId: 1, formato: 'CUBETA_10', cantidad: 2 }, { saborId: 3, formato: 'LITRO', cantidad: 1 }] };
    expect((await post('/traspasos', valid)).status).toBe(201);
    for (const body of [
      { ...valid, detalles: [] },
      { ...valid, detalles: [{ saborId: 1, formato: 'CUBETA_8', cantidad: 1 }] },
      { ...valid, detalles: [{ saborId: 1, formato: 'LITRO', cantidad: 0 }] },
      { ...valid, detalles: [{ saborId: 1, formato: 'LITRO', cantidad: 1.5 }] },
      { ...valid, sucursalId: 0 },
      { ...valid, estado: 'RECIBIDO' },
    ]) expect((await post('/traspasos', body)).status).toBe(400);
    expect(traspasos.enviar).toHaveBeenCalledOnce();
  });

  it('routes reception and resolution by id and validates received quantities and the reason', async () => {
    expect((await post('/traspasos/7/recepcion', { detalles: [{ saborId: 1, formato: 'CUBETA_10', cantidadRecibida: 0 }] })).status).toBe(201);
    expect(traspasos.recibir).toHaveBeenCalledWith(7, expect.objectContaining({ detalles: [{ saborId: 1, formato: 'CUBETA_10', cantidadRecibida: 0 }] }), undefined);
    expect((await post('/traspasos/7/recepcion', { detalles: [{ saborId: 1, formato: 'CUBETA_10', cantidadRecibida: -1 }] })).status).toBe(400);
    expect((await post('/traspasos/7/resolucion', { resolucion: 'PERDIDA', nota: 'Se derramó' })).status).toBe(201);
    expect((await post('/traspasos/7/resolucion', { resolucion: 'PERDIDA', nota: 'no' })).status).toBe(400);
    expect((await post('/traspasos/7/resolucion', { resolucion: 'IGNORAR', nota: 'Se derramó' })).status).toBe(400);
    expect((await post('/traspasos/7/cancelacion', { motivo: 'Sabor equivocado' })).status).toBe(201);
    expect(traspasos.cancelar).toHaveBeenCalledWith(7, { motivo: 'Sabor equivocado' }, undefined);
    for (const body of [{}, { motivo: 'no' }, { motivo: 'Sabor equivocado', estado: 'ENVIADO' }]) expect((await post('/traspasos/7/cancelacion', body)).status).toBe(400);
    expect(traspasos.cancelar).toHaveBeenCalledOnce();
    expect((await fetch(`${base}/traspasos/recepcion/3`)).status).toBe(200);
    expect(traspasos.pendientesDeSucursal).toHaveBeenCalledWith(3);
    expect((await fetch(`${base}/traspasos?estado=CON_DIFERENCIA`)).status).toBe(200);
    expect((await fetch(`${base}/traspasos?estado=OTRO`)).status).toBe(400);
  });
});
