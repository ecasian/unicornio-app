import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../db/prisma.service.js';
import { setAuditActor } from '../autenticacion/audit-transaction.js';
import { POS_TERMINAL_ROUTE } from '../autenticacion/auth.security.js';
import type { AuthenticatedRequest, PosTerminalMode } from '../autenticacion/auth.security.js';
import { PosTerminalesService } from './pos-terminales.service.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';
import { esTokenBienFormado, tokenDeAutorizacion } from './pos-tokens.js';

export const CABECERA_SESION_POS = 'x-pos-sesion';

export type PosRequest = AuthenticatedRequest & { posTerminal?: TerminalAutenticada; posSesionId?: string };

/**
 * Autentica las rutas de la terminal POS por cabecera. Nunca lee cookies: la
 * tablet guarda el token de terminal cifrado con Android Keystore.
 */
@Injectable()
export class PosTerminalGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly terminales: PosTerminalesService, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const mode = this.reflector.getAllAndOverride<PosTerminalMode>(POS_TERMINAL_ROUTE, [context.getHandler(), context.getClass()]);
    const request = context.switchToHttp().getRequest<PosRequest>();
    if (!mode) {
      await this.denegar(request, 'POS_ROUTE_UNMAPPED');
      throw new UnauthorizedException('Ruta de terminal sin modo configurado');
    }
    if (mode === 'emparejamiento') return true;

    const token = tokenDeAutorizacion(request.headers.authorization);
    const terminal = token ? await this.terminales.autenticarTerminal(token) : null;
    if (!terminal) {
      await this.denegar(request, 'POS_TERMINAL_DENIED');
      throw new UnauthorizedException('Terminal no autorizada');
    }
    request.posTerminal = terminal;
    if (mode === 'terminal') return true;

    const sesionToken = request.headers[CABECERA_SESION_POS];
    const sesion = esTokenBienFormado(sesionToken) ? await this.terminales.autenticarSesion(terminal, sesionToken) : null;
    if (!sesion) {
      await this.denegar(request, 'POS_SESSION_DENIED', terminal.id);
      throw new UnauthorizedException('Inicia sesión en la caja para continuar');
    }
    request.authUser = sesion.user;
    request.posSesionId = sesion.sesionId;
    setAuditActor(sesion.user.id);
    return true;
  }

  private async denegar(request: PosRequest, accion: string, terminalId?: number): Promise<void> {
    try {
      await this.prisma.eventoAuditoria.create({ data: {
        accion, ruta: new URL(request.originalUrl, 'http://local').pathname, metodo: request.method.toUpperCase(),
        resultado: 'DENIED', requestId: request.auditRequestId, metadata: { phase: 'pos-terminal', ...(terminalId ? { terminalId } : {}) },
      } });
    } catch {
      throw new ServiceUnavailableException('No se pudo registrar la denegación de acceso. Conserva el requestId para revisión.');
    }
  }
}
