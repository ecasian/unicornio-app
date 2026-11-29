import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { distanciaMetros, evaluarPresencia, verificarPresencia } from './presencia.js';

const punto = { latitud: 19.432608, longitud: -99.133209, radioMetros: 30 };
// Unos 22 m al norte del punto (0.0002° de latitud ≈ 22.2 m).
const cerca = { latitud: 19.432808, longitud: -99.133209, precision: 12 };
const lejos = { latitud: 19.433608, longitud: -99.133209, precision: 12 };
const usuario = (roles: string[]) => ({ id: 5, roles } as unknown as AuthenticatedUser);
const db = (sucursal: unknown, produccion: unknown = null) => ({
  sucursal: { findUnique: vi.fn(async () => sucursal) },
  ubicacionProduccion: { findUnique: vi.fn(async () => produccion) },
}) as never;
const sucursal = { nombre: 'Colibrí', latitud: punto.latitud, longitud: punto.longitud, radioMetros: 30 };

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
    const database = db(null);
    await expect(verificarPresencia(database, { tipo: 'SUCURSAL', sucursalId: 1 }, undefined, usuario(['ADMIN_GENERAL']))).resolves.toBeNull();
  });

  it('blocks when the place has no location, the reading is missing, imprecise or far', async () => {
    const empleada = usuario(['CAPTURISTA_SUCURSAL']);
    const lugar = { tipo: 'SUCURSAL' as const, sucursalId: 1 };
    await expect(verificarPresencia(db({ ...sucursal, latitud: null, longitud: null }), lugar, cerca, empleada)).rejects.toThrow(/no está configurada/);
    await expect(verificarPresencia(db(sucursal), lugar, undefined, empleada)).rejects.toThrow(/Necesitamos tu ubicación/);
    await expect(verificarPresencia(db(sucursal), lugar, { ...cerca, precision: 80 }, empleada)).rejects.toThrow(/muy imprecisa \(± 80 m\)/);
    await expect(verificarPresencia(db(sucursal), lugar, lejos, empleada)).rejects.toThrow(/Estás a 111 m de la sucursal Colibrí; .* menos de 30 m/);
    await expect(verificarPresencia(db(sucursal), lugar, lejos, empleada)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(verificarPresencia(db(sucursal), lugar, cerca, empleada)).resolves.toEqual({ distanciaM: 22, precisionM: 12 });
  });

  it('checks production against its own configured point', async () => {
    const operador = usuario(['OPERADOR_PRODUCCION']);
    await expect(verificarPresencia(db(null, null), { tipo: 'PRODUCCION' }, cerca, operador)).rejects.toThrow(/ubicación de producción todavía no está configurada/);
    await expect(verificarPresencia(db(null, { ...punto }), { tipo: 'PRODUCCION' }, cerca, operador)).resolves.toEqual({ distanciaM: 22, precisionM: 12 });
  });
});
