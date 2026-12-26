import { localTimeUtc, resolveBusinessDate, type BusinessDateWindow } from '../produccion/business-date.js';

/** DN-4: hora local del día siguiente en que vence una visita sin terminar. */
export const HORA_LIMITE_VISITA = 6;

export type PlazoVisitas = {
  hoy: BusinessDateWindow;
  ayer: BusinessDateWindow;
  /** Primer instante en que ya no se terminan las visitas de ayer: las 06:00:00.000 de hoy. */
  limite: Date;
  enPlazo: boolean;
};

/** Días operativos vigentes en `ahora`, siempre con la hora del servidor y la zona comercial. */
export function plazoVisitas(timezone: string, ahora: Date): PlazoVisitas {
  const hoy = resolveBusinessDate(undefined, timezone, ahora, 'today');
  const limite = localTimeUtc(hoy.fecha, HORA_LIMITE_VISITA, timezone);
  return { hoy, ayer: resolveBusinessDate(undefined, timezone, ahora, 'yesterday'), limite, enPlazo: ahora < limite };
}

const dentro = (llegadaAt: Date, dia: BusinessDateWindow) => llegadaAt >= dia.start && llegadaAt < dia.end;

/** Si a una visita todavía se le registra lo que le falta y por cuál de sus dos días. */
export function plazoDeVisita(llegadaAt: Date, plazo: PlazoVisitas): 'HOY' | 'CONTINUIDAD' | 'VENCIDA' {
  if (dentro(llegadaAt, plazo.hoy)) return 'HOY';
  return plazo.enPlazo && dentro(llegadaAt, plazo.ayer) ? 'CONTINUIDAD' : 'VENCIDA';
}

/** `falta` completa la frase «Ya no se puede registrar …». */
export const mensajeVencida = (falta: string) =>
  `Ya no se puede registrar ${falta}: el plazo para terminar una visita del día anterior venció a las ${HORA_LIMITE_VISITA}:00 a. m. Lo que ya estaba guardado se conserva. Avisa a un administrador; para trabajar hoy en la tienda, registra una llegada nueva.`;
