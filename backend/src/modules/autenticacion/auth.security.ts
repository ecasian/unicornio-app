import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export const PUBLIC_ROUTE = 'public_route';
export const REQUIRED_PERMISSION = 'required_permission';
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);
export const RequirePermission = (permission: string) => SetMetadata(REQUIRED_PERMISSION, permission);

/**
 * Rutas de la terminal POS: se autentican por cabecera (token de terminal y, en
 * modo `cajera`, token de sesión) en lugar de cookie, así que los guards globales
 * de cookie, CSRF y permisos las omiten y las valida PosTerminalGuard.
 */
export const POS_TERMINAL_ROUTE = 'pos_terminal_route';
export type PosTerminalMode = 'emparejamiento' | 'terminal' | 'cajera';
export const PosTerminalRoute = (mode: PosTerminalMode) => SetMetadata(POS_TERMINAL_ROUTE, mode);

export type AuthenticatedUser = {
  id: number;
  username: string;
  nombre: string;
  repartidorId: number | null;
  sucursalId?: number;
  roles: string[];
  permissions: string[];
};

export type AuthenticatedRequest = Request & { authUser?: AuthenticatedUser; sessionId?: string; auditRequestId?: string };

export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<AuthenticatedRequest>().authUser,
);
