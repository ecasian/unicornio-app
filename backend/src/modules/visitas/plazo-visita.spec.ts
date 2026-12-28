import { describe, expect, it } from 'vitest';
import { plazoDeVisita, plazoVisitas } from './plazo-visita.js';

const MEXICO = 'America/Mexico_City';
const estado = (llegada: string, ahora: string, zona = MEXICO) => plazoDeVisita(new Date(llegada), plazoVisitas(zona, new Date(ahora)));

describe('plazo para terminar una visita (DN-4)', () => {
  it('el límite es exacto: el último milisegundo antes de las 06:00 cuenta y las 06:00 ya no', () => {
    const llegada = '2026-12-24T23:59:00-06:00';
    expect(estado(llegada, '2026-12-24T23:59:59.999-06:00')).toBe('HOY');
    expect(estado(llegada, '2026-12-25T00:00:00.000-06:00')).toBe('CONTINUIDAD');
    expect(estado(llegada, '2026-12-25T05:59:59.999-06:00')).toBe('CONTINUIDAD');
    expect(estado(llegada, '2026-12-25T06:00:00.000-06:00')).toBe('VENCIDA');
    expect(estado(llegada, '2026-12-25T06:01:00.000-06:00')).toBe('VENCIDA');
  });

  it('solo alcanza al día inmediato anterior y no a llegadas futuras', () => {
    expect(estado('2026-12-23T23:59:59-06:00', '2026-12-25T00:01:00-06:00')).toBe('VENCIDA');
    expect(estado('2026-12-24T00:00:00-06:00', '2026-12-25T00:01:00-06:00')).toBe('CONTINUIDAD');
    expect(estado('2026-12-26T00:00:00-06:00', '2026-12-25T00:01:00-06:00')).toBe('VENCIDA');
  });

  it.each([['2026-12-31', '2027-01-01'], ['2027-02-28', '2027-03-01'], ['2028-02-29', '2028-03-01']])('cruza de %s a %s', (noche, dia) => {
    const plazo = plazoVisitas(MEXICO, new Date(`${dia}T01:00:00-06:00`));
    expect([plazo.ayer.fecha, plazo.hoy.fecha, plazo.enPlazo, plazo.limite.toISOString()]).toEqual([noche, dia, true, `${dia}T12:00:00.000Z`]);
  });

  it('usa la hora local de la zona aunque esa madrugada cambie el horario', () => {
    // Nueva York, 14 de marzo de 2027: de las 02:00 se salta a las 03:00; las 06:00 llegan cinco horas después de medianoche.
    const llegada = '2027-03-13T23:30:00-05:00';
    expect(plazoVisitas('America/New_York', new Date('2027-03-14T05:30:00Z')).limite.toISOString()).toBe('2027-03-14T10:00:00.000Z');
    expect(estado(llegada, '2027-03-14T09:59:59.999Z', 'America/New_York')).toBe('CONTINUIDAD');
    expect(estado(llegada, '2027-03-14T10:00:00.000Z', 'America/New_York')).toBe('VENCIDA');
  });
});
