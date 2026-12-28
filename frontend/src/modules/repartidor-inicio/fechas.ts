/** Las horas se muestran siempre en la zona comercial, no en la del dispositivo. */
export const fechaYHora = (instante: string, timezone: string) =>
  new Date(instante).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone });
export const soloHora = (instante: string, timezone: string) =>
  new Date(instante).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit', timeZone: timezone });
/** Día calendario (AAAA-MM-DD) de un instante en la zona comercial. */
export const diaDe = (instante: string, timezone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instante));
/** «24 de diciembre» a partir de AAAA-MM-DD. */
export const diaYMes = (fecha: string) =>
  new Date(`${fecha}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'UTC' });
