import { describe, expect, it } from 'vitest';
import { TurnoInventarioSucursal } from '@prisma/client';
import { turnoDeRecepcion } from './traspasos.service.js';

const TZ = 'America/Mexico_City';
const horarios = [
  { turno: TurnoInventarioSucursal.MATUTINO, inicioMinutos: 9 * 60 },
  { turno: TurnoInventarioSucursal.VESPERTINO, inicioMinutos: 15 * 60 },
];
// Hora local de Ciudad de México (UTC−6) del 30/11/2026.
const local = (hora: string) => new Date(`2026-11-30T${hora}:00-06:00`);

describe('turno de recepción de un traspaso', () => {
  it('es matutino antes del inicio del vespertino y vespertino desde ahí, con la fecha local', () => {
    expect(turnoDeRecepcion(horarios, local('08:10'), TZ)).toEqual({ fecha: '2026-11-30', turno: 'MATUTINO' });
    expect(turnoDeRecepcion(horarios, local('14:59'), TZ)).toEqual({ fecha: '2026-11-30', turno: 'MATUTINO' });
    expect(turnoDeRecepcion(horarios, local('15:00'), TZ)).toEqual({ fecha: '2026-11-30', turno: 'VESPERTINO' });
    expect(turnoDeRecepcion(horarios, local('23:30'), TZ)).toEqual({ fecha: '2026-11-30', turno: 'VESPERTINO' });
  });

  it('usa el día local aunque en UTC ya sea el día siguiente', () => {
    expect(turnoDeRecepcion(horarios, new Date('2026-12-01T03:00:00.000Z'), TZ)).toEqual({ fecha: '2026-11-30', turno: 'VESPERTINO' });
  });

  it('no inventa turno si la sucursal no tiene horario completo', () => {
    expect(turnoDeRecepcion([], local('10:00'), TZ)).toEqual({ fecha: '2026-11-30', turno: null });
    expect(turnoDeRecepcion([horarios[1]], local('10:00'), TZ)).toEqual({ fecha: '2026-11-30', turno: null });
  });
});
