import { ForbiddenException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsNumber, Max, Min } from 'class-validator';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';

/** Precisión máxima aceptada (metros); una lectura más imprecisa no prueba presencia. */
export const PRECISION_MAXIMA_M = 50;
export const RADIO_INICIAL_M = 30;

/** Lectura del navegador (Geolocation API). Solo se usa para calcular la distancia; no se guarda. */
export class UbicacionDto {
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-90) @Max(90) latitud!: number;
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-180) @Max(180) longitud!: number;
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(100000) precision!: number;
}

export type LugarPresencia = { tipo: 'SUCURSAL'; sucursalId: number } | { tipo: 'PRODUCCION' };
export type Presencia = { distanciaM: number; precisionM: number };
type Punto = { latitud: number; longitud: number; radioMetros: number };
type Db = Prisma.TransactionClient | PrismaClient;

/** Distancia en metros entre dos coordenadas (fórmula de haversine). */
export function distanciaMetros(a: { latitud: number; longitud: number }, b: { latitud: number; longitud: number }) {
  const rad = (grados: number) => (grados * Math.PI) / 180;
  const dLat = rad(b.latitud - a.latitud);
  const dLng = rad(b.longitud - a.longitud);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitud)) * Math.cos(rad(b.latitud)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function evaluarPresencia(punto: Punto, ubicacion: UbicacionDto) {
  const distanciaM = Math.round(distanciaMetros(punto, ubicacion));
  const precisionM = Math.round(ubicacion.precision);
  const motivo = precisionM > PRECISION_MAXIMA_M ? 'IMPRECISA' as const : distanciaM > punto.radioMetros ? 'FUERA' as const : 'DENTRO' as const;
  return { distanciaM, precisionM, radioMetros: punto.radioMetros, dentro: motivo === 'DENTRO', motivo };
}

export async function puntoDeLugar(db: Db, lugar: LugarPresencia): Promise<{ nombre: string; punto: Punto | null }> {
  if (lugar.tipo === 'PRODUCCION') {
    const fila = await db.ubicacionProduccion.findUnique({ where: { id: 1 } });
    return { nombre: 'producción', punto: fila ? { latitud: Number(fila.latitud), longitud: Number(fila.longitud), radioMetros: fila.radioMetros } : null };
  }
  const sucursal = await db.sucursal.findUnique({ where: { id: lugar.sucursalId }, select: { nombre: true, latitud: true, longitud: true, radioMetros: true } });
  const punto = sucursal?.latitud != null && sucursal.longitud != null
    ? { latitud: Number(sucursal.latitud), longitud: Number(sucursal.longitud), radioMetros: sucursal.radioMetros } : null;
  return { nombre: sucursal ? `la sucursal ${sucursal.nombre}` : 'la sucursal', punto };
}

/**
 * Exige que quien opera esté físicamente en el lugar. El administrador general opera desde cualquier lugar
 * (devuelve null). La decisión siempre se toma aquí, en el servidor, con la ubicación configurada.
 */
export async function verificarPresencia(db: Db, lugar: LugarPresencia, ubicacion: UbicacionDto | undefined, actor: AuthenticatedUser): Promise<Presencia | null> {
  if (actor.roles.includes('ADMIN_GENERAL')) return null;
  const { nombre, punto } = await puntoDeLugar(db, lugar);
  if (!punto) throw new ForbiddenException(`La ubicación de ${nombre} todavía no está configurada. Pide al administrador que la registre.`);
  if (!ubicacion) throw new ForbiddenException(`Necesitamos tu ubicación para confirmar que estás en ${nombre}. Activa la ubicación y vuelve a intentarlo.`);
  const resultado = evaluarPresencia(punto, ubicacion);
  if (resultado.motivo === 'IMPRECISA') {
    throw new ForbiddenException(`La señal de ubicación es muy imprecisa (± ${resultado.precisionM} m). Acércate a la entrada o activa la ubicación precisa y vuelve a intentarlo.`);
  }
  if (resultado.motivo === 'FUERA') {
    throw new ForbiddenException(`Estás a ${resultado.distanciaM} m de ${nombre}; para continuar debes estar a menos de ${resultado.radioMetros} m.`);
  }
  return { distanciaM: resultado.distanciaM, precisionM: resultado.precisionM };
}
