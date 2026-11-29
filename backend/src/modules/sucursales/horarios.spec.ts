import { describe, expect, it } from 'vitest';
import { aHora, aMinutos, turnoParaApertura, validarHorarios } from './horarios.js';

const TZ = 'America/Mexico_City';
// Colibrí: matutino 08:00–14:30 y vespertino 16:30–21:00 (hora del centro de México, UTC−6).
const colibri = [
  { turno: 'MATUTINO' as const, inicioMinutos: 480, finMinutos: 870 },
  { turno: 'VESPERTINO' as const, inicioMinutos: 990, finMinutos: 1260 },
];
const local = (hora: string) => new Date(`2026-12-01T${hora}:00-06:00`);

describe('horarios de turno', () => {
  it('convierte entre HH:MM y minutos', () => {
    expect(aMinutos('08:00')).toBe(480);
    expect(aMinutos('24:00')).toBe(1440);
    expect(aHora(870)).toBe('14:30');
    expect(() => aMinutos('8:00')).toThrow('HH:MM');
  });

  it('asigna la apertura al turno en curso o al siguiente del día, con su hora de cierre', () => {
    expect(turnoParaApertura(colibri, local('07:45'), TZ)).toMatchObject({ turno: 'MATUTINO', fecha: '2026-12-01', cierreProgramadoAt: local('14:30') });
    expect(turnoParaApertura(colibri, local('10:00'), TZ)).toMatchObject({ turno: 'MATUTINO', cierreProgramadoAt: local('14:30') });
    expect(turnoParaApertura(colibri, local('14:40'), TZ)).toMatchObject({ turno: 'VESPERTINO', cierreProgramadoAt: local('21:00') });
    expect(turnoParaApertura(colibri, local('20:59'), TZ)).toMatchObject({ turno: 'VESPERTINO' });
    expect(turnoParaApertura(colibri, local('21:00'), TZ)).toBeNull();
  });

  it('con turnos seguidos (San Fernando 10–16 y 16–22) la apertura de las 16:00 es del vespertino', () => {
    const sanFernando = [{ turno: 'MATUTINO' as const, inicioMinutos: 600, finMinutos: 960 }, { turno: 'VESPERTINO' as const, inicioMinutos: 960, finMinutos: 1320 }];
    expect(turnoParaApertura(sanFernando, local('15:59'), TZ)).toMatchObject({ turno: 'MATUTINO' });
    expect(turnoParaApertura(sanFernando, local('16:00'), TZ)).toMatchObject({ turno: 'VESPERTINO', cierreProgramadoAt: local('22:00') });
  });

  it('valida que haya ambos turnos, dentro del día y sin encimarse', () => {
    expect(validarHorarios(colibri)).toBeNull();
    expect(validarHorarios([colibri[0]])).toMatch(/matutino y el vespertino/);
    expect(validarHorarios([{ ...colibri[0], finMinutos: 400 }, colibri[1]])).toMatch(/empezar antes de terminar/);
    expect(validarHorarios([{ ...colibri[0], finMinutos: 1000 }, colibri[1]])).toMatch(/terminar antes/);
  });
});
