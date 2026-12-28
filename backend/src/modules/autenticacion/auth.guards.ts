import { CanActivate, ExecutionContext, ForbiddenException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PrismaService } from '../../db/prisma.service.js';
import { AuthService } from './auth.service.js';
import { POS_TERMINAL_ROUTE, PUBLIC_ROUTE, REQUIRED_PERMISSION } from './auth.security.js';
import type { AuthenticatedRequest } from './auth.security.js';
import { setAuditActor } from './audit-transaction.js';

async function auditGuardDenial(prisma: PrismaService, request: AuthenticatedRequest, action: string, phase: string): Promise<void> {
  try {
    await prisma.eventoAuditoria.create({ data: {
      actorUsuarioId: request.authUser?.id,
      accion: action,
      ruta: new URL(request.originalUrl, 'http://local').pathname,
      metodo: request.method.toUpperCase(),
      resultado: 'DENIED',
      requestId: request.auditRequestId,
      metadata: { phase },
    } });
  } catch {
    throw new ServiceUnavailableException('No se pudo registrar la denegación de acceso. Conserva el requestId para revisión.');
  }
}

function isPosTerminalRoute(reflector: Reflector, context: ExecutionContext): boolean {
  return Boolean(reflector.getAllAndOverride<string>(POS_TERMINAL_ROUTE, [context.getHandler(), context.getClass()]));
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly prisma: PrismaService, private readonly reflector: Reflector = new Reflector()) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) return true;
    // Sin cookie no hay CSRF: la terminal POS se autentica solo por cabecera.
    if (isPosTerminalRoute(this.reflector, context)) return true;
    try {
      await this.auth.validateCsrf(request);
    } catch (error) {
      await auditGuardDenial(this.prisma, request as AuthenticatedRequest, 'AUTH_CSRF_DENIED', 'csrf');
      throw error;
    }
    return true;
  }
}

@Injectable()
export class AuthSessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService, private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()]);
    if (isPublic || isPosTerminalRoute(this.reflector, context)) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    let authenticated: Awaited<ReturnType<AuthService['authenticate']>>;
    try {
      authenticated = await this.auth.authenticate(request);
    } catch (error) {
      if (error instanceof UnauthorizedException) await auditGuardDenial(this.prisma, request, 'AUTH_SESSION_DENIED', 'session');
      throw error;
    }
    if (!authenticated) {
      await auditGuardDenial(this.prisma, request, 'AUTH_SESSION_DENIED', 'session');
      throw new UnauthorizedException('Inicia sesión para continuar');
    }
    request.authUser = authenticated.user;
    request.sessionId = authenticated.sessionId;
    setAuditActor(authenticated.user.id);
    return true;
  }
}

type PermissionRule = { method: string; path: RegExp; permission: string };
const rules: PermissionRule[] = [
  { method: 'GET', path: /^\/api\/auth\/session$/, permission: 'auth:session' },
  { method: 'POST', path: /^\/api\/auth\/logout$/, permission: 'auth:session' },
  // El inicio filtra cada pendiente por el permiso que lo resuelve.
  { method: 'GET', path: /^\/api\/inicio\/pendientes$/, permission: 'auth:session' },
  { method: 'GET', path: /^\/api\/tablero$/, permission: 'tablero:read' },
  { method: 'GET', path: /^\/api\/reportes\/ventas(\/(opciones|tickets|tickets\/\d+|excel|pdf))?$/, permission: 'reportes-ventas:read' },
  { method: 'GET', path: /^\/api\/auth\/(users|roles)$/, permission: 'usuarios:manage' },
  { method: 'POST', path: /^\/api\/auth\/users$/, permission: 'usuarios:manage' },
  { method: 'PATCH', path: /^\/api\/auth\/users\/\d+\/active$/, permission: 'usuarios:manage' },
  { method: 'PATCH', path: /^\/api\/auth\/users\/\d+\/password$/, permission: 'usuarios:manage' },
  { method: 'PUT', path: /^\/api\/auth\/users\/\d+\/roles$/, permission: 'usuarios:manage' },
  { method: 'DELETE', path: /^\/api\/auth\/users\/\d+$/, permission: 'usuarios:manage' },
  { method: 'GET', path: /^\/api\/auth\/audit$/, permission: 'auditoria:read' },
  { method: 'GET', path: /^\/api\/clientes\/\d+\/stock-objetivo$/, permission: 'stock-cliente:read' },
  { method: 'PUT', path: /^\/api\/clientes\/\d+\/stock-objetivo$/, permission: 'stock-cliente:manage' },
  { method: 'GET', path: /^\/api\/clientes\/\d+\/surtido-operativo$/, permission: 'reparto:operate' },
  // Rutas exactas: RepartidorScopeGuard comprueba la propiedad sobre estas mismas formas y una variante (barra final o
  // dígitos codificados) debe denegarse, no llegar al controlador sin esa comprobación.
  { method: 'GET', path: /^\/api\/clientes\/\d+\/registros-existencias\/\d+$/, permission: 'reparto:operate' },
  { method: 'GET', path: /^\/api\/clientes\/\d+\/visitas\/hoy$/, permission: 'reparto:operate' },
  { method: 'GET', path: /^\/api\/clientes\/\d+\/visitas\/\d+\/entrega$/, permission: 'reparto:operate' },
  { method: 'GET', path: /^\/api\/clientes\/\d+\/visitas\/\d+\/solicitudes\/[0-9a-f-]{36}$/i, permission: 'reparto:operate' },
  { method: 'POST', path: /^\/api\/clientes\/\d+\/visitas(\/\d+\/entrega(\/\d+\/correcciones)?)?$/, permission: 'reparto:operate' },
  { method: 'POST', path: /^\/api\/clientes\/\d+\/registros-existencias(\/\d+\/correcciones)?$/, permission: 'reparto:operate' },
  { method: 'GET', path: /^\/api\/clientes(\/\d+)?$/, permission: 'clientes:read' },
  { method: 'POST', path: /^\/api\/clientes$/, permission: 'clientes:manage' },
  { method: 'PATCH', path: /^\/api\/clientes\/\d+$/, permission: 'clientes:manage' },
  { method: 'GET', path: /^\/api\/(sabores|presentaciones)(\/.*)?$/, permission: 'catalogo:read' },
  { method: 'POST', path: /^\/api\/sabores$/, permission: 'catalogo:manage' },
  { method: 'PATCH', path: /^\/api\/sabores\/\d+$/, permission: 'catalogo:manage' },
  { method: 'GET', path: /^\/api\/repartidores(\/\d+)?$/, permission: 'repartidores:read' },
  { method: 'POST', path: /^\/api\/repartidores$/, permission: 'repartidores:manage' },
  { method: 'PATCH', path: /^\/api\/repartidores\/\d+$/, permission: 'repartidores:manage' },
  { method: 'GET', path: /^\/api\/produccion$/, permission: 'produccion:read' },
  { method: 'GET', path: /^\/api\/produccion\/que-producir$/, permission: 'produccion:read' },
  { method: 'GET', path: /^\/api\/yogurt-base(\/rendimiento)?$/, permission: 'produccion:read' },
  { method: 'POST', path: /^\/api\/yogurt-base\/(lotes|acondicionamientos)$/, permission: 'produccion:manage' },
  { method: 'GET', path: /^\/api\/admin\/visitas$/, permission: 'visitas:read' },
  { method: 'GET', path: /^\/api\/(sucursales|sucursales\/sabores)(\/.*)?$/, permission: 'sucursales:read' },
  { method: 'GET', path: /^\/api\/sucursales\/\d+\/stock-objetivo(\/.*)?$/, permission: 'sucursales:read' },
  { method: 'POST', path: /^\/api\/sucursales$/, permission: 'sucursales:manage' },
  { method: 'PATCH', path: /^\/api\/sucursales\/\d+$/, permission: 'sucursales:manage' },
  { method: 'PUT', path: /^\/api\/sucursales\/\d+\/(stock-objetivo|horarios)(\/.*)?$/, permission: 'sucursales:manage' },
  { method: 'GET', path: /^\/api\/inventario-sucursales$/, permission: 'inventario-sucursales:read' },
  { method: 'GET', path: /^\/api\/inventario-sucursales\/vivo(\/\d+)?$/, permission: 'inventario-sucursales:read' },
  { method: 'POST', path: /^\/api\/inventario-sucursales\/reportes\/\d+\/correcciones$/, permission: 'inventario-sucursales:correct' },
  { method: 'GET', path: /^\/api\/propuestas-abastecimiento\/aprobada$/, permission: 'traspasos:manage' },
  { method: 'GET', path: /^\/api\/propuestas-abastecimiento(\/.*)?$/, permission: 'abastecimiento:read' },
  { method: 'POST', path: /^\/api\/propuestas-abastecimiento$/, permission: 'abastecimiento:manage' },
  { method: 'POST', path: /^\/api\/propuestas-abastecimiento\/\d+\/(recalcular|confirmacion)$/, permission: 'abastecimiento:manage' },
  { method: 'PUT', path: /^\/api\/propuestas-abastecimiento\/\d+\/decisiones$/, permission: 'abastecimiento:manage' },
  { method: 'GET', path: /^\/api\/abastecimiento-sucursales\/resumen$/, permission: 'abastecimiento:read' },
  { method: 'GET', path: /^\/api\/inventario-produccion$/, permission: 'inventario-produccion:read' },
  { method: 'GET', path: /^\/api\/(insumos|inventario-insumos)$/, permission: 'insumos:read' },
  { method: 'GET', path: /^\/api\/requisiciones$/, permission: 'requisiciones:read' },
  { method: 'POST', path: /^\/api\/requisiciones\/\d+\/cancelacion$/, permission: 'requisiciones:cancel' },
  { method: 'POST', path: /^\/api\/insumos$/, permission: 'insumos:manage' },
  { method: 'PATCH', path: /^\/api\/insumos\/\d+$/, permission: 'insumos:manage' },
  { method: 'POST', path: /^\/api\/inventario-insumos\/conteos$/, permission: 'insumos:manage' },
  { method: 'GET', path: /^\/api\/materias-primas$/, permission: 'compras:manage' },
  { method: 'POST', path: /^\/api\/materias-primas$/, permission: 'compras:manage' },
  { method: 'PATCH', path: /^\/api\/materias-primas\/\d+$/, permission: 'compras:manage' },
  { method: 'GET', path: /^\/api\/materias-primas\/(inventario|recetas)$/, permission: 'compras:read' },
  { method: 'POST', path: /^\/api\/materias-primas\/conteos$/, permission: 'compras:manage' },
  { method: 'PUT', path: /^\/api\/materias-primas\/recetas\/\d+$/, permission: 'compras:manage' },
  { method: 'GET', path: /^\/api\/compras(\/(opciones|excel|pdf))?$/, permission: 'compras:read' },
  { method: 'POST', path: /^\/api\/compras$/, permission: 'compras:manage' },
  { method: 'POST', path: /^\/api\/compras\/\d+\/cancelacion$/, permission: 'compras:manage' },
  { method: 'GET', path: /^\/api\/sucursales\/\d+\/insumos-objetivo$/, permission: 'sucursales:read' },
  { method: 'PUT', path: /^\/api\/sucursales\/\d+\/insumos-objetivo$/, permission: 'sucursales:manage' },
  { method: 'POST', path: /^\/api\/inventario-produccion\/conteos$/, permission: 'inventario-produccion:manage' },
  { method: 'GET', path: /^\/api\/traspasos$/, permission: 'traspasos:read' },
  { method: 'POST', path: /^\/api\/traspasos$/, permission: 'traspasos:manage' },
  { method: 'POST', path: /^\/api\/traspasos\/\d+\/resolucion$/, permission: 'traspasos:resolve' },
  { method: 'POST', path: /^\/api\/traspasos\/\d+\/cancelacion$/, permission: 'traspasos:cancel' },
  { method: 'GET', path: /^\/api\/ubicaciones$/, permission: 'ubicaciones:manage' },
  { method: 'PUT', path: /^\/api\/ubicaciones\/produccion$/, permission: 'ubicaciones:manage' },
  { method: 'POST', path: /^\/api\/ubicaciones\/prueba$/, permission: 'ubicaciones:manage' },
  { method: 'GET', path: /^\/api\/pos\/(terminales|productos|categorias|promociones)$/, permission: 'pos:manage' },
  { method: 'POST', path: /^\/api\/pos\/(terminales|productos|categorias|promociones)$/, permission: 'pos:manage' },
  { method: 'PATCH', path: /^\/api\/pos\/(categorias|promociones)\/\d+$/, permission: 'pos:manage' },
  { method: 'PUT', path: /^\/api\/pos\/promociones\/\d+$/, permission: 'pos:manage' },
  { method: 'POST', path: /^\/api\/pos\/terminales\/\d+\/(codigo|revocacion)$/, permission: 'pos:manage' },
  { method: 'PATCH', path: /^\/api\/pos\/productos\/\d+$/, permission: 'pos:manage' },
  { method: 'PUT', path: /^\/api\/pos\/productos\/\d+\/precios-sucursal$/, permission: 'pos:manage' },
  { method: 'PUT', path: /^\/api\/pos\/productos\/\d+\/receta$/, permission: 'pos:manage' },
  { method: 'PUT', path: /^\/api\/pos\/terminales\/\d+\/impresora$/, permission: 'pos:manage' },
  { method: 'GET', path: /^\/api\/pos\/ticket$/, permission: 'pos:manage' },
  { method: 'PUT', path: /^\/api\/pos\/ticket$/, permission: 'pos:manage' },
  { method: 'GET', path: /^\/api\/pos\/cortes$/, permission: 'pos:manage' },
  { method: 'GET', path: /^\/api\/pos\/en-vivo(\/\d+)?$/, permission: 'vista-remota:read' },
  { method: 'GET', path: /^\/api\/errores-servidor$/, permission: 'errores-servidor:read' },
  { method: 'GET', path: /^\/api\/pos\/cancelaciones-remotas$/, permission: 'pos:cancelaciones-remotas' },
  { method: 'POST', path: /^\/api\/pos\/cancelaciones-remotas\/\d+\/(aprobacion|rechazo)$/, permission: 'pos:cancelaciones-remotas' },
  { method: 'GET', path: /^\/api\/pos\/descuentos$/, permission: 'pos:descuentos' },
  { method: 'POST', path: /^\/api\/pos\/descuentos\/\d+\/(aprobacion|rechazo)$/, permission: 'pos:descuentos' },
  { method: 'GET', path: /^\/api\/pedidos-anticipados(?:\/pendientes|\/configuracion)?$/, permission: 'pedidos-anticipados:read' },
  { method: 'PUT', path: /^\/api\/pedidos-anticipados\/configuracion$/, permission: 'pedidos-anticipados:manage' },
  { method: 'POST', path: /^\/api\/pedidos-anticipados\/\d+\/(confirmacion|rechazo)$/, permission: 'pedidos-anticipados:manage' },
];

export function resolveRequiredPermission(method: string, pathname: string): string | undefined {
  return rules.find((candidate) => candidate.method === method.toUpperCase() && candidate.path.test(pathname))?.permission;
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()]);
    if (isPublic || isPosTerminalRoute(this.reflector, context)) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const explicit = this.reflector.getAllAndOverride<string>(REQUIRED_PERMISSION, [context.getHandler(), context.getClass()]);
    const url = new URL(request.originalUrl, 'http://local').pathname;
    const required = explicit ?? resolveRequiredPermission(request.method, url);
    if (!required) {
      await auditGuardDenial(this.prisma, request, 'AUTH_PERMISSION_UNMAPPED', 'permission');
      throw new ForbiddenException('Ruta sin permiso configurado');
    }
    if (!request.authUser?.permissions.includes(required)) {
      await auditGuardDenial(this.prisma, request, 'AUTH_PERMISSION_DENIED', 'permission');
      throw new ForbiddenException('No tienes permiso para esta operación');
    }
    return true;
  }
}

@Injectable()
export class RepartidorScopeGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.authUser;
    if (!user?.roles.includes('REPARTIDOR') || user.roles.includes('ADMIN_GENERAL')) return true;
    const assignedId = user.repartidorId;
    if (!assignedId) {
      await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
      throw new ForbiddenException('La cuenta no tiene un repartidor asignado');
    }
    const assigned = await this.prisma.repartidor.findUnique({ where: { id: assignedId }, select: { activo: true } });
    if (!assigned?.activo) {
      await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
      throw new ForbiddenException('El Repartidor asignado está inactivo');
    }
    const method = request.method.toUpperCase();
    const path = new URL(request.originalUrl, 'http://local').pathname;
    if (path === '/api/repartidores' && method === 'GET') {
      (request as AuthenticatedRequest & { assignedRepartidorId?: number }).assignedRepartidorId = assignedId;
      return true;
    }
    const repartidorMatch = path.match(/^\/api\/repartidores\/(\d+)$/);
    if (repartidorMatch && Number(repartidorMatch[1]) !== assignedId) {
      await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
      throw new ForbiddenException('Solo puedes consultar el repartidor asignado a tu cuenta');
    }
    if (method === 'POST' && /\/api\/clientes\/\d+\/visitas$/.test(path)) {
      if (Number((request.body as { repartidorId?: number }).repartidorId) !== assignedId) {
        await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
        throw new ForbiddenException('El repartidor no corresponde a tu cuenta');
      }
    }
    if (method === 'POST' && /\/api\/clientes\/\d+\/registros-existencias$/.test(path)) {
      if (Number((request.body as { repartidorId?: number }).repartidorId) !== assignedId) {
        await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
        throw new ForbiddenException('El repartidor no corresponde a tu cuenta');
      }
    }
    if (method === 'GET' && /^\/api\/clientes\/\d+\/visitas\/hoy$/.test(path)) {
      if (Number((request.query as { repartidorId?: string }).repartidorId) !== assignedId) {
        await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
        throw new ForbiddenException('Solo puedes consultar tus propias visitas');
      }
    }
    const entregaMatch = path.match(/^\/api\/clientes\/(\d+)\/visitas\/(\d+)\/(?:entrega(?:\/\d+\/correcciones)?|solicitudes\/[0-9a-f-]{36})$/i);
    if (entregaMatch && (method === 'GET' || method === 'POST')) {
      const visita = await this.prisma.visitaCliente.findUnique({ where: { id: Number(entregaMatch[2]) }, select: { repartidorId: true, clienteId: true } });
      const cuerpo = method === 'POST' ? Number((request.body as { repartidorId?: number }).repartidorId) : assignedId;
      if (!visita || visita.clienteId !== Number(entregaMatch[1]) || visita.repartidorId !== assignedId || cuerpo !== assignedId) {
        await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
        throw new ForbiddenException('La visita no pertenece al repartidor asignado');
      }
    }
    const registroMatch = path.match(/^\/api\/clientes\/(\d+)\/registros-existencias\/(\d+)(?:\/correcciones)?$/);
    if (registroMatch && (method === 'GET' || method === 'POST')) {
      const registro = await this.prisma.registroExistencias.findUnique({ where: { id: Number(registroMatch[2]) }, select: { repartidorId: true, clienteId: true } });
      if (!registro || registro.clienteId !== Number(registroMatch[1]) || registro.repartidorId !== assignedId) {
        await auditGuardDenial(this.prisma, request, 'AUTH_SCOPE_DENIED', 'repartidor');
        throw new ForbiddenException('El registro no pertenece al repartidor asignado');
      }
    }
    return true;
  }
}
