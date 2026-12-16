import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../db/prisma.service.js';
import { ErroresServidorService } from './errores-servidor.service.js';

const ERROR = { requestId: 'r', metodo: 'GET', ruta: '/api/x', status: 500, usuarioId: 3, terminalId: null, tipo: 'Error', detalle: 'falló', pila: 'at x' };

describe('servicio de errores del servidor', () => {
  afterEach(() => vi.restoreAllMocks());

  it('imprime una línea JSON y guarda el error; si la base falla no lanza', async () => {
    const salida = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const create = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('sin conexión'));
    const service = new ErroresServidorService({ errorServidor: { create } } as unknown as PrismaService);
    await service.registrar(ERROR);
    expect(create).toHaveBeenCalledWith({ data: ERROR });
    expect(JSON.parse(String(salida.mock.calls[0][0]))).toMatchObject({ level: 'error', ruta: '/api/x', status: 500 });
    await expect(service.registrar(ERROR)).resolves.toBeUndefined();
    expect(JSON.parse(String(salida.mock.calls.at(-1)?.[0]))).toMatchObject({ level: 'error', tipo: 'RegistroErrorFallido' });
  });

  it('lista los errores de los últimos días con el nombre de quien hizo la petición', async () => {
    const findMany = vi.fn(async () => [{ ...ERROR, id: 2, createdAt: new Date() }, { ...ERROR, id: 1, usuarioId: null, createdAt: new Date() }]);
    const usuarios = vi.fn(async () => [{ id: 3, nombre: 'Esteban' }]);
    const service = new ErroresServidorService({ errorServidor: { findMany, count: vi.fn(async () => 2) }, usuarioInterno: { findMany: usuarios } } as unknown as PrismaService);
    const ahora = new Date('2026-12-15T12:00:00.000Z');
    const lista = await service.listar(2, ahora);
    expect(findMany).toHaveBeenCalledWith({ where: { createdAt: { gte: new Date('2026-12-13T12:00:00.000Z') } }, orderBy: { id: 'desc' }, take: 200 });
    expect(lista).toMatchObject({ dias: 2, total: 2, mostrados: 2 });
    expect(lista.errores.map((error) => error.usuario)).toEqual([{ id: 3, nombre: 'Esteban' }, null]);
  });
});
