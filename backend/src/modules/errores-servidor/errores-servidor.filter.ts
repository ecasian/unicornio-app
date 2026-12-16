import { Catch, HttpException, HttpStatus } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { PosRequest } from '../pos/pos-terminal.guard.js';
import { describirError, rutaDe } from './describir-error.js';
import { ErroresServidorService } from './errores-servidor.service.js';

/** Error de una librería con su propio estado HTTP (p. ej. JSON mal formado): Nest lo responde con ese estado. */
type ErrorConEstado = { statusCode: number; message: string };
const tieneEstado = (error: unknown): error is ErrorConEstado => typeof error === 'object' && error !== null
  && Number.isInteger((error as ErrorConEstado).statusCode) && typeof (error as ErrorConEstado).message === 'string';

/**
 * Filtro global: registra cada respuesta 5xx (ruta, quién, tipo de error y pila, sin datos de la petición) y
 * responde igual que Nest. Un error desconocido se responde como el 500 genérico de Nest, sin imprimir su
 * mensaje (los de Prisma copian la consulta con sus valores).
 */
@Catch()
export class ErroresServidorFilter implements ExceptionFilter {
  constructor(private readonly errores: ErroresServidorService, private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const http = host.switchToHttp();
    const status = exception instanceof HttpException ? exception.getStatus()
      : tieneEstado(exception) ? exception.statusCode : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) {
      const request = http.getRequest<PosRequest>();
      void this.errores.registrar({
        requestId: request.auditRequestId ?? null,
        metodo: request.method.toUpperCase().slice(0, 10),
        ruta: rutaDe(request.originalUrl ?? request.url),
        status,
        usuarioId: request.authUser?.id ?? null,
        terminalId: request.posTerminal?.id ?? null,
        ...describirError(exception),
      });
    }
    const adapter = this.adapterHost.httpAdapter;
    const response = http.getResponse<unknown>();
    if (adapter.isHeadersSent(response)) {
      adapter.end(response);
      return;
    }
    if (exception instanceof HttpException) {
      const cuerpo = exception.getResponse();
      adapter.reply(response, typeof cuerpo === 'object' ? cuerpo : { statusCode: status, message: cuerpo }, status);
      return;
    }
    if (tieneEstado(exception) && status < 500) {
      adapter.reply(response, { statusCode: status, message: exception.message }, status);
      return;
    }
    adapter.reply(response, { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error' }, HttpStatus.INTERNAL_SERVER_ERROR);
  }
}
