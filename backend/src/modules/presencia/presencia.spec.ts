import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { distanciaMetros, evaluarPresencia, verificarPresencia } from './presencia.js';

const punto = { latitud: 19.432608, longitud: -99.133209, radioMetros: 30 };
// Unos 22 m al norte del punto (0.0002° de latitud ≈ 22.2 m).
const cerca = { latitud: 19.432808, longitud: -99.133209, precision: 12 };
const lejos = { latitud: 19.433608, longitud: -99.133209, precision: 12 };
const usuario = (roles: string[]) => ({ id: 5, roles } as unknown as AuthenticatedUser);
// Solo producción exige ubicación (fase 6): en las sucursales la presencia la da la tablet emparejada.
const db = (produccion: unknown) => ({ ubicacionProduccion: { findUnique: vi.fn(async () => produccion) } }) as never;

describe('Presencia física por ubicación', () => {
  it('calculates distances in meters', () => {
    expect(Math.round(distanciaMetros(punto, cerca))).toBe(22);
    expect(Math.round(distanciaMetros(punto, lejos))).toBe(111);
    expect(distanciaMetros(punto, punto)).toBe(0);
  });

  it('accepts inside the radius and rejects outside it or with an imprecise reading', () => {
    expect(evaluarPresencia(punto, cerca)).toMatchObject({ distanciaM: 22, precisionM: 12, dentro: true, motivo: 'DENTRO' });
    expect(evaluarPresencia(punto, lejos)).toMatchObject({ dentro: false, motivo: 'FUERA' });
    expect(evaluarPresencia(punto, { ...cerca, precision: 51 })).toMatchObject({ dentro: false, motivo: 'IMPRECISA' });
    expect(evaluarPresencia(punto, { ...cerca, precision: 50 }).dentro).toBe(true);
  });

  it('lets the general administrator operate anywhere without asking for location', async () => {
    await expect(verificarPresencia(db(null), undefined, usuario(['ADMIN_GENERAL']))).resolves.toBeNull();
  });

  it('blocks in production when there is no location, the reading is missing, imprecise or far', async () => {
    const operador = usuario(['OPERADOR_PRODUCCION']);
    await expect(verificarPresencia(db(null), cerca, operador)).rejects.toThrow(/ubicación de producción todavía no está configurada/);
    await expect(verificarPresencia(db(punto), undefined, operador)).rejects.toThrow(/Necesitamos tu ubicación/);
    await expect(verificarPresencia(db(punto), { ...cerca, precision: 80 }, operador)).rejects.toThrow(/muy imprecisa \(± 80 m\)/);
    await expect(verificarPresencia(db(punto), lejos, operador)).rejects.toThrow(/Estás a 111 m de producción; .* menos de 30 m/);
    await expect(verificarPresencia(db(punto), lejos, operador)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(verificarPresencia(db(punto), cerca, operador)).resolves.toEqual({ distanciaM: 22, precisionM: 12 });
  });
});
