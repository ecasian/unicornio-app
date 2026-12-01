import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { extremos, inicioDelPeriodo } from './tablero.service.js';

describe('periodos del tablero', () => {
  it('empieza hoy, seis días antes, el día 1 del mes o el 1 de enero', () => {
    expect(inicioDelPeriodo('HOY', '2026-11-30')).toBe('2026-11-30');
    expect(inicioDelPeriodo('SIETE_DIAS', '2026-11-30')).toBe('2026-11-24');
    expect(inicioDelPeriodo('SIETE_DIAS', '2026-03-03')).toBe('2026-02-25');
    expect(inicioDelPeriodo('MES', '2026-11-30')).toBe('2026-11-01');
    expect(inicioDelPeriodo('ANIO', '2026-11-30')).toBe('2026-01-01');
  });
});

describe('mayor y menor del tablero', () => {
  const d = (valor: string) => new Prisma.Decimal(valor);
  it('desempata por nombre y formatea con los decimales pedidos', () => {
    expect(extremos([
      { id: 1, nombre: 'Carranza', valor: d('100') },
      { id: 2, nombre: 'Colibrí', valor: d('300') },
      { id: 3, nombre: 'Barrio', valor: d('100') },
    ], 2)).toEqual({ mayor: { id: 2, nombre: 'Colibrí', valor: '300.00' }, menor: { id: 3, nombre: 'Barrio', valor: '100.00' } });
  });

  it('no repite al único candidato como menor y devuelve vacío sin candidatos', () => {
    expect(extremos([{ id: 1, nombre: 'Colibrí', valor: d('0') }], 1)).toEqual({ mayor: { id: 1, nombre: 'Colibrí', valor: '0.0' }, menor: null });
    expect(extremos([], 2)).toEqual({ mayor: null, menor: null });
  });
});
