import { Controller, Get, Module, Post, Req, UseGuards, type INestApplication } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../../db/prisma.service.js';
import { AuthService } from '../autenticacion/auth.service.js';
import { AuthSessionGuard, CsrfGuard, PermissionsGuard } from '../autenticacion/auth.guards.js';
import { PosTerminalRoute } from '../autenticacion/auth.security.js';
import { PosTerminalesService } from './pos-terminales.service.js';
import { PosTerminalGuard } from './pos-terminal.guard.js';
import type { PosRequest } from './pos-terminal.guard.js';

const TERMINAL_TOKEN = 'T'.repeat(43);
const SESION_TOKEN = 'S'.repeat(43);
const terminal = { id: 7, nombre: 'Caja Colibrí', sucursal: { id: 3, nombre: 'Colibrí' } };
const cajera = { id: 11, username: 'ana', nombre: 'Ana', repartidorId: null, roles: ['CAPTURISTA_SUCURSAL'], permissions: ['pos:vender'] };
const denials: string[] = [];
let cookieSessionChecks = 0;

const terminales = {
  autenticarTerminal: async (token: string) => (token === TERMINAL_TOKEN ? terminal : null),
  autenticarSesion: async (_terminal: unknown, token: string) => (token === SESION_TOKEN ? { user: cajera, sesionId: 'sesion-1' } : null),
};
const prisma = { eventoAuditoria: { create: async ({ data }: { data: { accion: string } }) => { denials.push(data.accion); return data; } } };
const auth = {
  authenticate: async () => { cookieSessionChecks += 1; return null; },
  validateCsrf: async () => { throw new Error('CSRF no debe evaluarse en rutas de terminal'); },
};

// Los specs no se compilan con decoradores experimentales: se aplican a mano.
function decorar(target: object, method: string, ...decorators: MethodDecorator[]): void {
  const descriptor = Object.getOwnPropertyDescriptor(target, method)!;
  for (const decorator of decorators) decorator(target, method, descriptor);
  Object.defineProperty(target, method, descriptor);
}

class FakeTerminalController {
  pair() { return { ok: true }; }
  catalog(request: PosRequest) { return { terminalId: request.posTerminal?.id, user: request.authUser ?? null }; }
  logout(request: PosRequest) { return { userId: request.authUser?.id, sesionId: request.posSesionId }; }
  unmapped() { return { ok: true }; }
}
decorar(FakeTerminalController.prototype, 'pair', Post('emparejamiento'), PosTerminalRoute('emparejamiento'));
decorar(FakeTerminalController.prototype, 'catalog', Get('catalogo'), PosTerminalRoute('terminal'));
Req()(FakeTerminalController.prototype, 'catalog', 0);
decorar(FakeTerminalController.prototype, 'logout', Post('sesiones/cierre'), PosTerminalRoute('cajera'));
Req()(FakeTerminalController.prototype, 'logout', 0);
decorar(FakeTerminalController.prototype, 'unmapped', Get('sin-modo'));
UseGuards(PosTerminalGuard)(FakeTerminalController);
Controller('pos/terminal')(FakeTerminalController);

class FakeAdminController {
  list() { return []; }
}
decorar(FakeAdminController.prototype, 'list', Get('terminales'));
Controller('pos')(FakeAdminController);

class GuardTestModule {}
Module({
  controllers: [FakeTerminalController, FakeAdminController],
  providers: [
    { provide: PosTerminalesService, useValue: terminales },
    { provide: PrismaService, useValue: prisma },
    { provide: AuthService, useValue: auth },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AuthSessionGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    PosTerminalGuard,
  ],
})(GuardTestModule);

describe('PosTerminalGuard con los guards globales del ERP', () => {
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    app = await NestFactory.create(GuardTestModule, { logger: false });
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => { denials.length = 0; cookieSessionChecks = 0; });

  it('permite emparejar sin token, sin cookie y sin CSRF', async () => {
    const response = await fetch(`${base}/pos/terminal/emparejamiento`, { method: 'POST' });
    expect(response.status).toBe(201);
    expect(cookieSessionChecks).toBe(0);
  });

  it('exige token de terminal y no acepta la cookie del ERP', async () => {
    const sinToken = await fetch(`${base}/pos/terminal/catalogo`, { headers: { cookie: 'unicornio_session=abc' } });
    expect(sinToken.status).toBe(401);
    expect(denials).toEqual(['POS_TERMINAL_DENIED']);
    const ok = await fetch(`${base}/pos/terminal/catalogo`, { headers: { authorization: `Bearer ${TERMINAL_TOKEN}` } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ terminalId: 7, user: null });
    expect(cookieSessionChecks).toBe(0);
  });

  it('exige sesión de cajera de la terminal en modo cajera', async () => {
    const soloTerminal = await fetch(`${base}/pos/terminal/sesiones/cierre`, { method: 'POST', headers: { authorization: `Bearer ${TERMINAL_TOKEN}` } });
    expect(soloTerminal.status).toBe(401);
    expect(denials).toEqual(['POS_SESSION_DENIED']);
    const ok = await fetch(`${base}/pos/terminal/sesiones/cierre`, { method: 'POST', headers: { authorization: `Bearer ${TERMINAL_TOKEN}`, 'x-pos-sesion': SESION_TOKEN } });
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ userId: 11, sesionId: 'sesion-1' });
  });

  it('niega una ruta de terminal sin modo configurado', async () => {
    const response = await fetch(`${base}/pos/terminal/sin-modo`, { headers: { authorization: `Bearer ${TERMINAL_TOKEN}` } });
    expect(response.status).toBe(401);
    expect(cookieSessionChecks).toBe(1);
  });

  it('las rutas de administración siguen exigiendo la sesión por cookie', async () => {
    const response = await fetch(`${base}/pos/terminales`, { headers: { authorization: `Bearer ${TERMINAL_TOKEN}` } });
    expect(response.status).toBe(401);
    expect(cookieSessionChecks).toBe(1);
  });
});
