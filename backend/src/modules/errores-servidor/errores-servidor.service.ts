import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import type { ErrorDescrito } from './describir-error.js';

export type ErrorARegistrar = ErrorDescrito & {
  requestId: string | null; metodo: string; ruta: string; status: number; usuarioId: number | null; terminalId: number | null;
};

export const DIAS_POR_DEFECTO = 7;
export const MAX_DIAS = 31;
const MAX_ERRORES = 200;

/** Una línea JSON por error: Railway la muestra con nivel «error» y se filtra con @level:error. */
export function imprimirError(error: Omit<ErrorARegistrar, 'pila'> & { pila?: string }, mensaje = 'Error interno del servidor'): void {
  console.error(JSON.stringify({ level: 'error', message: mensaje, ...error }));
}

@Injectable()
export class ErroresServidorService {
  constructor(private readonly prisma: PrismaService) {}

  /** Imprime y guarda el error. Nunca lanza: si la base falla, queda al menos la línea en los registros. */
  async registrar(error: ErrorARegistrar): Promise<void> {
    imprimirError(error);
    try {
      await this.prisma.errorServidor.create({ data: error });
    } catch (falla) {
      imprimirError({ ...error, tipo: 'RegistroErrorFallido', detalle: falla instanceof Error ? falla.name : 'Desconocido', pila: '' },
        'No se pudo guardar el error del servidor');
    }
  }

  /** Errores de los últimos `dias` (1 a 31), del más reciente al más antiguo, hasta 200. */
  async listar(dias = DIAS_POR_DEFECTO, now = new Date()) {
    const desde = new Date(now.getTime() - dias * 24 * 60 * 60 * 1000);
    const where = { createdAt: { gte: desde } };
    const [total, errores] = await Promise.all([
      this.prisma.errorServidor.count({ where }),
      this.prisma.errorServidor.findMany({ where, orderBy: { id: 'desc' }, take: MAX_ERRORES }),
    ]);
    const usuarioIds = [...new Set(errores.flatMap((error) => (error.usuarioId ? [error.usuarioId] : [])))];
    const usuarios = usuarioIds.length
      ? await this.prisma.usuarioInterno.findMany({ where: { id: { in: usuarioIds } }, select: { id: true, nombre: true } })
      : [];
    const nombres = new Map(usuarios.map((usuario) => [usuario.id, usuario.nombre]));
    return {
      dias, total, mostrados: errores.length,
      errores: errores.map((error) => ({
        ...error, usuario: error.usuarioId ? { id: error.usuarioId, nombre: nombres.get(error.usuarioId) ?? null } : null,
      })),
    };
  }
}
