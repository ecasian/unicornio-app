import { describe, expect, it } from 'vitest';
import { CODIGO_LONGITUD, esTokenBienFormado, generarCodigoEmparejamiento, generarToken, normalizarCodigo, tokenDeAutorizacion } from './pos-tokens.js';

describe('tokens del POS', () => {
  it('genera códigos dictables de ocho caracteres sin caracteres ambiguos', () => {
    for (let index = 0; index < 200; index += 1) {
      const codigo = generarCodigoEmparejamiento();
      expect(codigo).toHaveLength(CODIGO_LONGITUD);
      expect(codigo).not.toMatch(/[01OIL]/);
      expect(normalizarCodigo(codigo)).toBe(codigo);
    }
  });

  it('normaliza la captura y rechaza códigos mal formados', () => {
    expect(normalizarCodigo(' k7mq-2xpa ')).toBe('K7MQ2XPA');
    expect(normalizarCodigo('K7MQ2XP')).toBeNull();
    expect(normalizarCodigo('K7MQ2XP0')).toBeNull();
    expect(normalizarCodigo('K7MQ2XPAB')).toBeNull();
  });

  it('acepta solo Authorization Bearer con un token de 32 bytes', () => {
    const token = generarToken();
    expect(esTokenBienFormado(token)).toBe(true);
    expect(tokenDeAutorizacion(`Bearer ${token}`)).toBe(token);
    expect(tokenDeAutorizacion(`bearer ${token}`)).toBeNull();
    expect(tokenDeAutorizacion(token)).toBeNull();
    expect(tokenDeAutorizacion(`Bearer ${token}x`)).toBeNull();
    expect(tokenDeAutorizacion(undefined)).toBeNull();
    expect(esTokenBienFormado(['a'])).toBe(false);
  });
});
