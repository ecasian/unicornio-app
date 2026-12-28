import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './request';
import { conflictoDeVersion, nuevaClave } from './solicitudes';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('solicitudes de reparto', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('genera claves UUID v4 distintas, también donde el navegador no trae randomUUID', () => {
    expect(nuevaClave()).toMatch(V4);
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const claves = Array.from({ length: 200 }, nuevaClave);
    for (const clave of claves) expect(clave).toMatch(V4);
    expect(new Set(claves).size).toBe(200);
  });

  it('solo reconoce como conflicto de versión el 409 que trae la vigente', () => {
    const error = (status: number, body: unknown) => new ApiError(status, 'x', body);
    const vigente = { id: 8 };
    expect(conflictoDeVersion(error(409, { codigo: 'YA_REGISTRADA', vigente, correccionPermitida: true }))).toEqual({ vigente, correccionPermitida: true });
    expect(conflictoDeVersion(error(409, { codigo: 'VERSION_ANTERIOR', vigente }))).toEqual({ vigente, correccionPermitida: false });
    expect(conflictoDeVersion(error(409, { codigo: 'CLAVE_EN_USO' }))).toBeNull();
    expect(conflictoDeVersion(error(409, { codigo: 'SOLO_MISMO_DIA', vigente }))).toBeNull();
    expect(conflictoDeVersion(error(500, { codigo: 'YA_REGISTRADA', vigente }))).toBeNull();
    expect(conflictoDeVersion(new TypeError('Failed to fetch'))).toBeNull();
  });
});
