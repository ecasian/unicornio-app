import { TurnoInventarioSucursal } from '@prisma/client';
import { resolveBusinessDate } from '../produccion/business-date.js';

/**
 * Horarios de turno de las sucursales (fase 6 del POS). Cada turno de caja pertenece al turno de sucursal
 * vigente o al siguiente del día en que se abre; el corte se habilita a la hora de fin de ese turno.
 */
export type HorarioTurno = { turno: TurnoInventarioSucursal; inicioMinutos: number; finMinutos: number };
export type TurnoProgramado = { turno: TurnoInventarioSucursal; fecha: string; inicioAt: Date; cierreProgramadoAt: Date };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/;

export function aMinutos(hora: string): number {
  if (!HHMM.test(hora)) throw new Error('La hora debe tener el formato HH:MM');
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

export function aHora(minutos: number): string {
  return `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;
}

/** Valida un horario completo: ambos turnos, cada uno con inicio antes del fin y el matutino antes del vespertino. */
export function validarHorarios(horarios: HorarioTurno[]): string | null {
  const porTurno = new Map(horarios.map((h) => [h.turno, h]));
  const matutino = porTurno.get(TurnoInventarioSucursal.MATUTINO);
  const vespertino = porTurno.get(TurnoInventarioSucursal.VESPERTINO);
  if (horarios.length !== 2 || !matutino || !vespertino) return 'Indica el horario matutino y el vespertino';
  for (const h of [matutino, vespertino]) {
    if (!Number.isInteger(h.inicioMinutos) || !Number.isInteger(h.finMinutos) || h.inicioMinutos < 0 || h.finMinutos > 1440 || h.inicioMinutos >= h.finMinutos) {
      return 'Cada turno debe empezar antes de terminar, dentro del mismo día';
    }
  }
  if (matutino.finMinutos > vespertino.inicioMinutos) return 'El turno matutino debe terminar antes o justo cuando empieza el vespertino';
  return null;
}

/**
 * Turno de sucursal al que pertenece una apertura de caja en `instante`: el que está en curso o, si todavía
 * no empieza, el siguiente del mismo día. Después del fin del último turno no hay turno (null).
 */
export function turnoParaApertura(horarios: HorarioTurno[], instante: Date, timezone: string): TurnoProgramado | null {
  const dia = resolveBusinessDate(undefined, timezone, instante, 'today');
  const minuto = (instante.getTime() - dia.start.getTime()) / 60_000;
  const siguiente = [...horarios].sort((a, b) => a.inicioMinutos - b.inicioMinutos).find((h) => h.finMinutos > minuto);
  if (!siguiente) return null;
  return {
    turno: siguiente.turno, fecha: dia.fecha,
    inicioAt: new Date(dia.start.getTime() + siguiente.inicioMinutos * 60_000),
    cierreProgramadoAt: new Date(dia.start.getTime() + siguiente.finMinutos * 60_000),
  };
}
