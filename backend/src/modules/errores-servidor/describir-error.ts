import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Lo que se guarda y se imprime de un error: nunca cuerpos, cabeceras, tokens ni valores de la consulta. */
export type ErrorDescrito = { tipo: string; detalle: string; pila: string };

export const MAX_TIPO = 100;
export const MAX_DETALLE = 500;
export const MAX_PILA = 4000;
export const MAX_RUTA = 300;
const MAX_MARCOS = 15;

export const recortar = (texto: string, max: number) => (texto.length > max ? `${texto.slice(0, max - 1)}…` : texto);

/** Solo los marcos «at …» de la pila: la primera línea repite el mensaje, que puede traer datos. */
export function pilaDe(error: unknown): string {
  if (!(error instanceof Error) || !error.stack) return '';
  const marcos = error.stack.split('\n').filter((linea) => /^\s+at /.test(linea)).slice(0, MAX_MARCOS).map((linea) => linea.trim());
  return recortar(marcos.join('\n'), MAX_PILA);
}

function mensajeHttp(error: HttpException): string {
  const respuesta = error.getResponse();
  if (typeof respuesta === 'string') return respuesta;
  const mensaje = (respuesta as { message?: unknown }).message;
  if (Array.isArray(mensaje)) return mensaje.map(String).join('; ');
  return typeof mensaje === 'string' ? mensaje : error.message;
}

export function describirError(error: unknown): ErrorDescrito {
  const pila = pilaDe(error);
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const modelo = typeof error.meta?.modelName === 'string' ? ` en ${error.meta.modelName}` : '';
    return { tipo: 'PrismaClientKnownRequestError', detalle: `Código ${error.code}${modelo}`, pila };
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    // No poder conectarse a la base: su mensaje dice el servidor y el motivo, nunca valores ni contraseñas.
    return { tipo: 'PrismaClientInitializationError', detalle: recortar(error.message.trim(), MAX_DETALLE), pila };
  }
  if (error instanceof Prisma.PrismaClientValidationError || error instanceof Prisma.PrismaClientUnknownRequestError
    || error instanceof Prisma.PrismaClientRustPanicError) {
    // Sus mensajes copian la consulta con sus valores (celulares, hashes): solo se guarda el tipo.
    return { tipo: recortar(error.name, MAX_TIPO), detalle: 'Error de la base de datos (el mensaje se omite porque puede traer datos de la consulta)', pila };
  }
  if (error instanceof HttpException) {
    return { tipo: recortar(error.name, MAX_TIPO), detalle: recortar(mensajeHttp(error), MAX_DETALLE), pila };
  }
  if (error instanceof Error) {
    return { tipo: recortar(error.name || 'Error', MAX_TIPO), detalle: recortar(error.message, MAX_DETALLE), pila };
  }
  return { tipo: 'Desconocido', detalle: `Se lanzó un valor de tipo ${typeof error}`, pila: '' };
}

/** Ruta sin parámetros de consulta (pueden traer fechas, filtros o búsquedas con datos). */
export function rutaDe(url: string): string {
  return recortar(new URL(url, 'http://local').pathname, MAX_RUTA);
}
