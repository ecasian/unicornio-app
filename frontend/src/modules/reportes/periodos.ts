/** Atajos de periodo del reporte de ventas; los rangos se calculan desde hoy (día local del negocio). */
export const PERIODOS = [
  ['HOY', 'Hoy'], ['AYER', 'Ayer'], ['SIETE', 'Últimos 7 días'], ['QUINCE', 'Últimos 15 días'], ['MES', 'Mes en curso'], ['MES_ANTERIOR', 'Mes anterior'],
  ['BIMESTRE', 'Bimestre (este mes y el anterior)'], ['TRIMESTRE', 'Trimestre (últimos 3 meses)'], ['SEMESTRE', 'Semestre (últimos 6 meses)'],
  ['ANIO', 'Año en curso'], ['ANIO_ANTERIOR', 'Año anterior'], ['PERSONALIZADO', 'Personalizado'],
] as const;
export type Periodo = (typeof PERIODOS)[number][0];

const iso = (fecha: Date) => fecha.toISOString().slice(0, 10);
const dia = (hoy: string, dias: number) => iso(new Date(Date.parse(`${hoy}T00:00:00Z`) + dias * 86_400_000));
const inicioMes = (hoy: string, mesesAtras: number) => {
  const [y, m] = hoy.split('-').map(Number);
  return iso(new Date(Date.UTC(y, m - 1 - mesesAtras, 1)));
};

/** Rango de un atajo de periodo a partir de hoy (día local del negocio); todos terminan hoy salvo los cerrados. */
export function rangoDePeriodo(periodo: Exclude<Periodo, 'PERSONALIZADO'>, hoy: string): { desde: string; hasta: string } {
  const year = Number(hoy.slice(0, 4));
  switch (periodo) {
    case 'HOY': return { desde: hoy, hasta: hoy };
    case 'AYER': return { desde: dia(hoy, -1), hasta: dia(hoy, -1) };
    case 'SIETE': return { desde: dia(hoy, -6), hasta: hoy };
    case 'QUINCE': return { desde: dia(hoy, -14), hasta: hoy };
    case 'MES': return { desde: inicioMes(hoy, 0), hasta: hoy };
    case 'MES_ANTERIOR': return { desde: inicioMes(hoy, 1), hasta: dia(inicioMes(hoy, 0), -1) };
    case 'BIMESTRE': return { desde: inicioMes(hoy, 1), hasta: hoy };
    case 'TRIMESTRE': return { desde: inicioMes(hoy, 2), hasta: hoy };
    case 'SEMESTRE': return { desde: inicioMes(hoy, 5), hasta: hoy };
    case 'ANIO': return { desde: `${year}-01-01`, hasta: hoy };
    case 'ANIO_ANTERIOR': return { desde: `${year - 1}-01-01`, hasta: `${year - 1}-12-31` };
  }
}
