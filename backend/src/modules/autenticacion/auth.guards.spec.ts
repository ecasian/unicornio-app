import { ExecutionContext, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionGuard, CsrfGuard, PermissionsGuard, RepartidorScopeGuard, resolveRequiredPermission } from './auth.guards.js';
import type { PrismaService } from '../../db/prisma.service.js';
import type { AuthService } from './auth.service.js';

function context(path: string, method: string, permissions: string[]): ExecutionContext {
  const request = { originalUrl: path, method, auditRequestId: 'request-test', authUser: { id: 17, permissions, roles: [], repartidorId: null } };
  return {
    getHandler: () => function route() {},
    getClass: () => class Controller {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('permission matrix', () => {
  it.each([
    ['GET', '/api/auth/session', 'auth:session'],
    ['POST', '/api/auth/logout', 'auth:session'],
    ['GET', '/api/inicio/pendientes', 'auth:session'],
    ['GET', '/api/tablero', 'tablero:read'],
    ['GET', '/api/reportes/ventas', 'reportes-ventas:read'],
    ['GET', '/api/insumos', 'insumos:read'],
    ['GET', '/api/clientes/3/visitas/9/entrega', 'reparto:operate'],
    ['POST', '/api/clientes/3/visitas/9/entrega', 'reparto:operate'],
    ['POST', '/api/clientes/3/visitas/9/entrega/4/correcciones', 'reparto:operate'],
    ['GET', '/api/clientes/3/visitas/9/solicitudes/6f9619ff-8b86-4011-b42d-00c04fc964ff', 'reparto:operate'],
    ['PUT', '/api/pos/productos/4/receta', 'pos:manage'],
    ['GET', '/api/inventario-insumos', 'insumos:read'],
    ['POST', '/api/insumos', 'insumos:manage'],
    ['PATCH', '/api/insumos/4', 'insumos:manage'],
    ['GET', '/api/materias-primas', 'compras:manage'],
    ['POST', '/api/materias-primas', 'compras:manage'],
    ['PATCH', '/api/materias-primas/3', 'compras:manage'],
    ['GET', '/api/materias-primas/inventario', 'compras:read'],
    ['GET', '/api/materias-primas/recetas', 'compras:read'],
    ['POST', '/api/materias-primas/conteos', 'compras:manage'],
    ['PUT', '/api/materias-primas/recetas/4', 'compras:manage'],
    ['GET', '/api/compras', 'compras:read'],
    ['GET', '/api/compras/opciones', 'compras:read'],
    ['GET', '/api/compras/excel', 'compras:read'],
    ['GET', '/api/compras/pdf', 'compras:read'],
    ['POST', '/api/compras', 'compras:manage'],
    ['POST', '/api/compras/12/cancelacion', 'compras:manage'],
    ['POST', '/api/inventario-insumos/conteos', 'insumos:manage'],
    ['GET', '/api/sucursales/2/insumos-objetivo', 'sucursales:read'],
    ['PUT', '/api/sucursales/2/insumos-objetivo', 'sucursales:manage'],
    ['GET', '/api/reportes/ventas/opciones', 'reportes-ventas:read'],
    ['GET', '/api/reportes/ventas/tickets', 'reportes-ventas:read'],
    ['GET', '/api/reportes/ventas/tickets/12', 'reportes-ventas:read'],
    ['GET', '/api/reportes/ventas/excel', 'reportes-ventas:read'],
    ['GET', '/api/reportes/ventas/pdf', 'reportes-ventas:read'],
    ['GET', '/api/auth/users', 'usuarios:manage'],
    ['POST', '/api/auth/users', 'usuarios:manage'],
    ['PATCH', '/api/auth/users/3/active', 'usuarios:manage'],
    ['PATCH', '/api/auth/users/3/password', 'usuarios:manage'],
    ['PUT', '/api/auth/users/3/roles', 'usuarios:manage'],
    ['GET', '/api/auth/roles', 'usuarios:manage'],
    ['DELETE', '/api/auth/users/3', 'usuarios:manage'],
    ['GET', '/api/auth/audit', 'auditoria:read'],
    ['GET', '/api/clientes', 'clientes:read'],
    ['GET', '/api/clientes/12', 'clientes:read'],
    ['POST', '/api/clientes', 'clientes:manage'],
    ['PATCH', '/api/clientes/12', 'clientes:manage'],
    ['GET', '/api/clientes/12/stock-objetivo', 'stock-cliente:read'],
    ['PUT', '/api/clientes/12/stock-objetivo', 'stock-cliente:manage'],
    ['GET', '/api/clientes/12/surtido-operativo', 'reparto:operate'],
    ['GET', '/api/clientes/12/registros-existencias/4', 'reparto:operate'],
    ['POST', '/api/clientes/12/registros-existencias', 'reparto:operate'],
    ['POST', '/api/clientes/12/registros-existencias/4/correcciones', 'reparto:operate'],
    ['POST', '/api/clientes/12/visitas', 'reparto:operate'],
    ['GET', '/api/clientes/12/visitas/hoy', 'reparto:operate'],
    ['GET', '/api/sabores', 'catalogo:read'],
    ['GET', '/api/sabores/3', 'catalogo:read'],
    ['POST', '/api/sabores', 'catalogo:manage'],
    ['PATCH', '/api/sabores/3', 'catalogo:manage'],
    ['GET', '/api/presentaciones', 'catalogo:read'],
    ['GET', '/api/repartidores', 'repartidores:read'],
    ['GET', '/api/repartidores/3', 'repartidores:read'],
    ['POST', '/api/repartidores', 'repartidores:manage'],
    ['PATCH', '/api/repartidores/3', 'repartidores:manage'],
    ['GET', '/api/produccion', 'produccion:read'],
    ['GET', '/api/produccion/que-producir', 'produccion:read'],
    ['GET', '/api/yogurt-base', 'produccion:read'],
    ['GET', '/api/yogurt-base/rendimiento', 'produccion:read'],
    ['POST', '/api/yogurt-base/lotes', 'produccion:manage'],
    ['POST', '/api/yogurt-base/acondicionamientos', 'produccion:manage'],
    ['GET', '/api/admin/visitas', 'visitas:read'],
    ['GET', '/api/sucursales', 'sucursales:read'],
    ['GET', '/api/sucursales/sabores', 'sucursales:read'],
    ['POST', '/api/sucursales', 'sucursales:manage'],
    ['PATCH', '/api/sucursales/3', 'sucursales:manage'],
    ['GET', '/api/sucursales/3/stock-objetivo/comparacion', 'sucursales:read'],
    ['GET', '/api/sucursales/3/stock-objetivo', 'sucursales:read'],
    ['PUT', '/api/sucursales/3/stock-objetivo', 'sucursales:manage'],
    ['GET', '/api/inventario-sucursales', 'inventario-sucursales:read'],
    ['POST', '/api/inventario-sucursales/reportes/4/correcciones', 'inventario-sucursales:correct'],
    ['GET', '/api/propuestas-abastecimiento', 'abastecimiento:read'],
    ['GET', '/api/propuestas-abastecimiento/4', 'abastecimiento:read'],
    ['POST', '/api/propuestas-abastecimiento', 'abastecimiento:manage'],
    ['PUT', '/api/propuestas-abastecimiento/4/decisiones', 'abastecimiento:manage'],
    ['POST', '/api/propuestas-abastecimiento/4/recalcular', 'abastecimiento:manage'],
    ['POST', '/api/propuestas-abastecimiento/4/confirmacion', 'abastecimiento:manage'],
    ['GET', '/api/abastecimiento-sucursales/resumen', 'abastecimiento:read'],
    ['GET', '/api/propuestas-abastecimiento/aprobada', 'traspasos:manage'],
    ['GET', '/api/requisiciones', 'requisiciones:read'],
    ['POST', '/api/requisiciones/3/cancelacion', 'requisiciones:cancel'],
    ['GET', '/api/pos/en-vivo', 'vista-remota:read'],
    ['GET', '/api/pos/en-vivo/2', 'vista-remota:read'],
    ['GET', '/api/errores-servidor', 'errores-servidor:read'],
    ['GET', '/api/pos/cancelaciones-remotas', 'pos:cancelaciones-remotas'],
    ['POST', '/api/pos/cancelaciones-remotas/3/aprobacion', 'pos:cancelaciones-remotas'],
    ['POST', '/api/pos/cancelaciones-remotas/3/rechazo', 'pos:cancelaciones-remotas'],
    ['GET', '/api/pos/descuentos', 'pos:descuentos'],
    ['POST', '/api/pos/descuentos/3/aprobacion', 'pos:descuentos'],
    ['POST', '/api/pos/descuentos/3/rechazo', 'pos:descuentos'],
    ['GET', '/api/inventario-produccion', 'inventario-produccion:read'],
    ['POST', '/api/inventario-produccion/conteos', 'inventario-produccion:manage'],
    ['GET', '/api/traspasos', 'traspasos:read'],
    ['POST', '/api/traspasos', 'traspasos:manage'],
    ['POST', '/api/traspasos/7/resolucion', 'traspasos:resolve'],
    ['POST', '/api/traspasos/7/cancelacion', 'traspasos:cancel'],
    ['GET', '/api/ubicaciones', 'ubicaciones:manage'],
    ['PUT', '/api/ubicaciones/produccion', 'ubicaciones:manage'],
    ['POST', '/api/ubicaciones/prueba', 'ubicaciones:manage'],
    ['GET', '/api/pos/terminales', 'pos:manage'],
    ['POST', '/api/pos/terminales', 'pos:manage'],
    ['POST', '/api/pos/terminales/3/codigo', 'pos:manage'],
    ['POST', '/api/pos/terminales/3/revocacion', 'pos:manage'],
    ['GET', '/api/pos/productos', 'pos:manage'],
    ['GET', '/api/pos/categorias', 'pos:manage'],
    ['POST', '/api/pos/categorias', 'pos:manage'],
    ['PATCH', '/api/pos/categorias/4', 'pos:manage'],
    ['GET', '/api/pos/promociones', 'pos:manage'],
    ['POST', '/api/pos/promociones', 'pos:manage'],
    ['PUT', '/api/pos/promociones/2', 'pos:manage'],
    ['PATCH', '/api/pos/promociones/2', 'pos:manage'],
    ['POST', '/api/pos/productos', 'pos:manage'],
    ['PATCH', '/api/pos/productos/5', 'pos:manage'],
    ['PUT', '/api/pos/productos/5/precios-sucursal', 'pos:manage'],
    ['PUT', '/api/pos/terminales/3/impresora', 'pos:manage'],
    ['GET', '/api/pos/ticket', 'pos:manage'],
    ['PUT', '/api/pos/ticket', 'pos:manage'],
    ['GET', '/api/pos/cortes', 'pos:manage'],
    ['GET', '/api/sucursales/horarios', 'sucursales:read'],
    ['PUT', '/api/sucursales/3/horarios', 'sucursales:manage'],
  ])('maps %s %s to %s', (method, path, permission) => {
    expect(resolveRequiredPermission(method, path)).toBe(permission);
  });

  it('denies unknown routes and permissions absent from the authenticated user', async () => {
    expect(resolveRequiredPermission('DELETE', '/api/unmapped')).toBeUndefined();
    // La entrada del proveedor se retiró: las entradas de insumos llegan por Compras.
    expect(resolveRequiredPermission('POST', '/api/inventario-insumos/entradas')).toBeUndefined();
    expect(resolveRequiredPermission('DELETE', '/api/compras/12')).toBeUndefined();
    // Reparto: una variante de la ruta se deniega en lugar de saltarse la comprobación de propiedad.
    for (const [method, path] of [
      ['POST', '/api/clientes/9/visitas/'], ['GET', '/api/clientes/9/visitas/hoy/'], ['GET', '/api/clientes/9/visitas'],
      ['GET', '/api/clientes/9/registros-existencias/4/'], ['GET', '/api/clientes/9/registros-existencias/%34'],
      ['POST', '/api/clientes/9/registros-existencias/4/correcciones/'], ['POST', '/api/clientes/9/visitas/%33/entrega'],
    ] as const) expect(resolveRequiredPermission(method, path)).toBeUndefined();
    // Las rutas de la terminal no tienen permiso por cookie: solo las abre PosTerminalGuard.
    expect(resolveRequiredPermission('GET', '/api/pos/terminal/catalogo')).toBeUndefined();
    expect(resolveRequiredPermission('POST', '/api/pos/terminal/sesiones')).toBeUndefined();
    expect(resolveRequiredPermission('POST', '/api/pos/terminal/ventas')).toBeUndefined();
    expect(resolveRequiredPermission('POST', '/api/pos/terminal/sincronizacion')).toBeUndefined();
    // Fase 6: el cierre por QR, las invitaciones, los equipos personales, la recepción web de traspasos y la
    // ubicación de sucursales se retiraron; sus rutas ya no existen y se niegan por omisión.
    for (const [method, path] of [
      ['POST', '/api/auth/invitations'], ['GET', '/api/auth/personal-devices'], ['DELETE', '/api/auth/personal-devices/3'],
      ['GET', '/api/inventario-sucursales/captura'], ['POST', '/api/inventario-sucursales/cierre/abrir'], ['PUT', '/api/inventario-sucursales/reportes'],
      ['POST', '/api/inventario-sucursales/reportes/4/confirmacion'], ['GET', '/api/traspasos/recepcion/3'], ['POST', '/api/traspasos/7/recepcion'],
      ['PUT', '/api/ubicaciones/sucursales/3'],
      // El concentrado de necesidades se retiró: lo sustituye la propuesta de abastecimiento.
      ['GET', '/api/concentrado-sucursales'], ['PUT', '/api/sucursales/3/necesidades'], ['POST', '/api/sucursales/3/necesidades/confirmacion'],
    ]) expect(resolveRequiredPermission(method, path)).toBeUndefined();
    const prisma = { eventoAuditoria: { create: vi.fn().mockResolvedValue({}) } } as unknown as PrismaService;
    const guard = new PermissionsGuard(new Reflector(), prisma);
    await expect(guard.canActivate(context('/api/auth/users', 'GET', ['auth:session']))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(context('/api/auth/users', 'GET', ['usuarios:manage']))).resolves.toBe(true);
    expect(prisma.eventoAuditoria.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ accion: 'AUTH_PERMISSION_DENIED', resultado: 'DENIED' }) }));
  });

  it('audits unauthenticated requests without granting access', async () => {
    const prisma = { eventoAuditoria: { create: vi.fn().mockResolvedValue({}) } } as unknown as PrismaService;
    const auth = { authenticate: vi.fn().mockResolvedValue(null) } as unknown as AuthService;
    const guard = new AuthSessionGuard(new Reflector(), auth, prisma);
    await expect(guard.canActivate(context('/api/auth/session', 'GET', []))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.eventoAuditoria.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ accion: 'AUTH_SESSION_DENIED', resultado: 'DENIED' }) }));
  });

  it('audits CSRF/Origin rejection before an unsafe route without permitting it', async () => {
    const prisma = { eventoAuditoria: { create: vi.fn().mockResolvedValue({}) } } as unknown as PrismaService;
    const auth = { validateCsrf: vi.fn().mockRejectedValue(new ForbiddenException('Token CSRF inválido')) } as unknown as AuthService;
    const guard = new CsrfGuard(auth, prisma);
    await expect(guard.canActivate(context('/api/clientes', 'POST', []))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.eventoAuditoria.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ accion: 'AUTH_CSRF_DENIED', resultado: 'DENIED' }) }));
  });

  it('audits an unmapped route and continues to deny by default', async () => {
    const prisma = { eventoAuditoria: { create: vi.fn().mockResolvedValue({}) } } as unknown as PrismaService;
    const guard = new PermissionsGuard(new Reflector(), prisma);
    await expect(guard.canActivate(context('/api/unmapped', 'GET', ['*']))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.eventoAuditoria.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ accion: 'AUTH_PERMISSION_UNMAPPED', requestId: 'request-test' }) }));
  });

  it('fails closed with 503 when a denial cannot be persisted', async () => {
    const prisma = { eventoAuditoria: { create: vi.fn().mockRejectedValue(new Error('database unavailable')) } } as unknown as PrismaService;
    const guard = new PermissionsGuard(new Reflector(), prisma);
    await expect(guard.canActivate(context('/api/auth/users', 'GET', []))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('blocks another Repartidor ID and permits only matching assigned records', async () => {
    const assigned = { id: 7, permissions: ['repartidores:read', 'reparto:operate'], roles: ['REPARTIDOR'], repartidorId: 5 };
    const build = (path: string, method: string, record?: { repartidorId: number; clienteId: number }, bodyRepartidorId = 6) => {
      const request = { originalUrl: path, method, authUser: assigned, body: { repartidorId: bodyRepartidorId }, query: Object.fromEntries(new URL(path, 'http://local').searchParams) };
      const prisma = {
        repartidor: { findUnique: vi.fn().mockResolvedValue({ activo: true }) },
        registroExistencias: { findUnique: vi.fn().mockResolvedValue(record) },
        visitaCliente: { findUnique: vi.fn().mockResolvedValue(record) },
        eventoAuditoria: { create: vi.fn().mockResolvedValue({}) },
      };
      const guard = new RepartidorScopeGuard(prisma as unknown as PrismaService);
      const execution = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
      return { guard, execution, prisma };
    };
    const otherRepartidor = build('/api/repartidores/6', 'GET');
    await expect(otherRepartidor.guard.canActivate(otherRepartidor.execution)).rejects.toBeInstanceOf(ForbiddenException);
    const spoofedVisit = build('/api/clientes/9/visitas', 'POST');
    await expect(spoofedVisit.guard.canActivate(spoofedVisit.execution)).rejects.toBeInstanceOf(ForbiddenException);
    const otherVisits = build('/api/clientes/9/visitas/hoy?repartidorId=6', 'GET');
    await expect(otherVisits.guard.canActivate(otherVisits.execution)).rejects.toBeInstanceOf(ForbiddenException);
    const everyVisit = build('/api/clientes/9/visitas/hoy', 'GET');
    await expect(everyVisit.guard.canActivate(everyVisit.execution)).rejects.toBeInstanceOf(ForbiddenException);
    const ownVisits = build('/api/clientes/9/visitas/hoy?repartidorId=5', 'GET');
    await expect(ownVisits.guard.canActivate(ownVisits.execution)).resolves.toBe(true);
    const otherRecord = build('/api/clientes/9/registros-existencias/11', 'GET', { repartidorId: 6, clienteId: 9 });
    await expect(otherRecord.guard.canActivate(otherRecord.execution)).rejects.toBeInstanceOf(ForbiddenException);
    const ownRecord = build('/api/clientes/9/registros-existencias/12', 'GET', { repartidorId: 5, clienteId: 9 });
    await expect(ownRecord.guard.canActivate(ownRecord.execution)).resolves.toBe(true);
    // Entrega y merma: solo en visitas propias y con el repartidor propio en el cuerpo.
    const otherVisitDelivery = build('/api/clientes/9/visitas/3/entrega', 'GET', { repartidorId: 6, clienteId: 9 });
    await expect(otherVisitDelivery.guard.canActivate(otherVisitDelivery.execution)).rejects.toBeInstanceOf(ForbiddenException);
    const spoofedDelivery = build('/api/clientes/9/visitas/3/entrega', 'POST', { repartidorId: 5, clienteId: 9 });
    await expect(spoofedDelivery.guard.canActivate(spoofedDelivery.execution)).rejects.toBeInstanceOf(ForbiddenException);
    const ownDelivery = build('/api/clientes/9/visitas/3/entrega', 'POST', { repartidorId: 5, clienteId: 9 }, 5);
    await expect(ownDelivery.guard.canActivate(ownDelivery.execution)).resolves.toBe(true);
    // La corrección de la entrega y la consulta por clave siguen la misma regla, también con la clave en mayúsculas.
    for (const [ruta, metodo] of [['entrega/4/correcciones', 'POST'], ['solicitudes/6F9619FF-8B86-4011-B42D-00C04FC964FF', 'GET']] as const) {
      const ajena = build(`/api/clientes/9/visitas/3/${ruta}`, metodo, { repartidorId: 6, clienteId: 9 }, 5);
      await expect(ajena.guard.canActivate(ajena.execution)).rejects.toBeInstanceOf(ForbiddenException);
      const propia = build(`/api/clientes/9/visitas/3/${ruta}`, metodo, { repartidorId: 5, clienteId: 9 }, 5);
      await expect(propia.guard.canActivate(propia.execution)).resolves.toBe(true);
    }
  });
});
