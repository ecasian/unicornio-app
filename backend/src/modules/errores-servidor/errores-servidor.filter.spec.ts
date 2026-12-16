import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { describirError, rutaDe } from './describir-error.js';
import { ErroresServidorFilter } from './errores-servidor.filter.js';
import type { ErroresServidorService } from './errores-servidor.service.js';

const CELULAR = '5512345678';

function harness() {
  const registrar = vi.fn(async () => undefined);
  const adapter = { reply: vi.fn(), end: vi.fn(), isHeadersSent: vi.fn(() => false) };
  const filtro = new ErroresServidorFilter({ registrar } as unknown as ErroresServidorService, { httpAdapter: adapter } as unknown as HttpAdapterHost);
  const response = {};
  const lanzar = (error: unknown, request: Record<string, unknown> = {}) => filtro.catch(error, {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ method: 'post', originalUrl: `/api/clientes?celular=${CELULAR}`, auditRequestId: 'req-1', ...request }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost);
  const registros = () => registrar.mock.calls.map(([registro]) => registro as unknown as Record<string, unknown>);
  return { registrar, adapter, response, lanzar, registros };
}

describe('filtro de errores del servidor', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => { h = harness(); });

  it('registra un error desconocido sin la consulta y responde el 500 genérico', () => {
    h.lanzar(new Error(`No se encontró el celular ${CELULAR}`), { authUser: { id: 4 }, posTerminal: { id: 2 } });
    expect(h.adapter.reply).toHaveBeenCalledWith(h.response, { statusCode: 500, message: 'Internal server error' }, 500);
    const [registro] = h.registros();
    expect(registro).toMatchObject({ requestId: 'req-1', metodo: 'POST', ruta: '/api/clientes', status: 500, usuarioId: 4, terminalId: 2, tipo: 'Error' });
    expect(String(registro.pila)).toMatch(/^at /);
    expect(String(registro.pila)).not.toContain(CELULAR);
  });

  it('omite el mensaje de Prisma porque copia los valores de la consulta', () => {
    h.lanzar(new Prisma.PrismaClientValidationError(`Invalid prisma.cliente.create() { celular: "${CELULAR}" }`, { clientVersion: 'x' }));
    h.lanzar(new Prisma.PrismaClientKnownRequestError(`Unique constraint "${CELULAR}"`, { code: 'P2002', clientVersion: 'x', meta: { modelName: 'Cliente' } }));
    const registros = h.registros();
    expect(registros[0]).toMatchObject({ tipo: 'PrismaClientValidationError', usuarioId: null, terminalId: null });
    expect(registros[1]).toMatchObject({ tipo: 'PrismaClientKnownRequestError', detalle: 'Código P2002 en Cliente' });
    expect(JSON.stringify(registros)).not.toContain(CELULAR);
  });

  it('conserva la respuesta de los 5xx propios y no registra los 4xx', () => {
    h.lanzar(new ServiceUnavailableException('No se pudo registrar la auditoría.'));
    expect(h.adapter.reply).toHaveBeenLastCalledWith(h.response, expect.objectContaining({ statusCode: 503, message: 'No se pudo registrar la auditoría.' }), 503);
    expect(h.registros()[0]).toMatchObject({ status: 503, tipo: 'ServiceUnavailableException', detalle: 'No se pudo registrar la auditoría.' });
    h.registrar.mockClear();
    h.lanzar(new BadRequestException('Falta el nombre'));
    expect(h.adapter.reply).toHaveBeenLastCalledWith(h.response, expect.objectContaining({ statusCode: 400, message: 'Falta el nombre' }), 400);
    expect(h.registrar).not.toHaveBeenCalled();
  });

  it('respeta el estado 4xx de los errores de librerías y no los registra', () => {
    h.lanzar(Object.assign(new SyntaxError('Unexpected token'), { statusCode: 400 }));
    expect(h.adapter.reply).toHaveBeenLastCalledWith(h.response, { statusCode: 400, message: 'Unexpected token' }, 400);
    expect(h.registrar).not.toHaveBeenCalled();
  });

  it('si la respuesta ya salió, solo la cierra', () => {
    h.adapter.isHeadersSent.mockReturnValue(true);
    h.lanzar(new Error('tarde'));
    expect(h.adapter.end).toHaveBeenCalledWith(h.response);
    expect(h.adapter.reply).not.toHaveBeenCalled();
    expect(h.registrar).toHaveBeenCalledTimes(1);
  });
});

describe('describirError', () => {
  it('describe valores que no son errores y deja la ruta sin consulta', () => {
    expect(describirError('texto')).toEqual({ tipo: 'Desconocido', detalle: 'Se lanzó un valor de tipo string', pila: '' });
    expect(rutaDe('/api/reportes/ventas?desde=2026-12-01&cajera=3')).toBe('/api/reportes/ventas');
  });
});
