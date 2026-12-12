import { EstadoInventarioSucursal, EstadoReferenciaAbastecimiento, Prisma, TurnoInventarioSucursal } from '@prisma/client';
import { cierresDeTurno } from '../inventario-sucursales/cierre-turno.js';

export type PropuestaSourceDetail = {
  saborId: number;
  objetivoLitros: Prisma.Decimal | null;
  objetivoActualizadoAt: Date | null;
  minimoLitros: Prisma.Decimal | null;
  existenciaLitros: Prisma.Decimal | null;
  sugerenciaLitros: Prisma.Decimal | null;
  opcional: boolean;
  decisionLitros: Prisma.Decimal | null;
  estadoReferencia: EstadoReferenciaAbastecimiento;
};

export type PropuestaSourceInsumo = {
  insumoId: number;
  minimo: number;
  maximo: number;
  objetivoActualizadoAt: Date;
  piezasPorPaquete: number | null;
  existenciaPiezas: number | null;
  sugerenciaPiezas: number | null;
  opcional: boolean;
  decisionPiezas: number | null;
  estadoReferencia: EstadoReferenciaAbastecimiento;
};

export type PropuestaSource = {
  report: { id: number; fecha: Date; turno: TurnoInventarioSucursal | null; confirmadoAt: Date | null } | null;
  details: PropuestaSourceDetail[];
  insumos: PropuestaSourceInsumo[];
};

const CERO = new Prisma.Decimal(0);

/**
 * Fase B3, yogurt: se sugiere lo que falta para el máximo. En el mínimo o debajo (o sin mínimo) se precarga;
 * arriba del mínimo es opcional y la decisión arranca en cero.
 */
export function sugerenciaYogurt(maximo: Prisma.Decimal, minimo: Prisma.Decimal | null, existencia: Prisma.Decimal) {
  const sugerencia = Prisma.Decimal.max(maximo.minus(existencia), CERO);
  const opcional = minimo !== null && existencia.gt(minimo) && sugerencia.gt(0);
  return { sugerencia, opcional, decision: opcional ? CERO : sugerencia };
}

/** Fase B3, insumos: lo que falta para el máximo en paquetes completos hacia arriba; arriba del mínimo es opcional. */
export function sugerenciaInsumo(maximo: number, minimo: number, existencia: number, piezasPorPaquete: number | null) {
  const falta = Math.max(maximo - existencia, 0);
  const paquete = piezasPorPaquete && piezasPorPaquete > 1 ? piezasPorPaquete : 1;
  const sugerencia = Math.ceil(falta / paquete) * paquete;
  const opcional = existencia > minimo && sugerencia > 0;
  return { sugerencia, opcional, decision: opcional ? 0 : sugerencia };
}

export async function loadPropuestaSources(tx: Prisma.TransactionClient, sucursalIds: number[], fecha: string) {
  const result = new Map<number, PropuestaSource>();
  if (sucursalIds.length === 0) return result;

  const sourceDay = new Date(`${fecha}T00:00:00.000Z`);
  sourceDay.setUTCDate(sourceDay.getUTCDate() - 1);
  const [reports, goals, activeFlavors, insumoGoals] = await Promise.all([
    // Fuente: el inventario del turno vespertino del día anterior (el conteo de cierre de su último turno de caja).
    cierresDeTurno(tx, { sucursalIds, fecha: sourceDay, turno: TurnoInventarioSucursal.VESPERTINO }, { detalles: { orderBy: { saborId: 'asc' } } }),
    tx.stockObjetivoSucursal.findMany({ where: { sucursalId: { in: sucursalIds } }, orderBy: [{ sucursalId: 'asc' }, { saborId: 'asc' }] }),
    tx.sabor.findMany({ where: { activo: true }, select: { id: true }, orderBy: { id: 'asc' } }),
    tx.stockObjetivoInsumoSucursal.findMany({
      where: { sucursalId: { in: sucursalIds }, insumo: { activo: true } }, orderBy: [{ sucursalId: 'asc' }, { insumoId: 'asc' }],
      select: { sucursalId: true, insumoId: true, minimo: true, maximo: true, updatedAt: true, insumo: { select: { piezasPorPaquete: true } } },
    }),
  ]);
  // Insumos del mismo cierre: el conteo de insumos ligado al turno de caja del reporte de yogurt.
  const turnosCaja = [...reports.values()].flatMap((r) => (r.turnoCajaId ? [r.turnoCajaId] : []));
  const conteosInsumo = turnosCaja.length
    ? await tx.conteoInsumoSucursal.findMany({ where: { turnoCajaId: { in: turnosCaja } }, select: { turnoCajaId: true, detalles: { select: { insumoId: true, piezas: true } } } })
    : [];
  const conteoPorTurno = new Map(conteosInsumo.map((c) => [c.turnoCajaId, new Map(c.detalles.map((d) => [d.insumoId, d.piezas]))]));
  const reportByBranch = reports;
  const goalsByBranch = new Map<number, typeof goals>();
  for (const goal of goals) goalsByBranch.set(goal.sucursalId, [...(goalsByBranch.get(goal.sucursalId) ?? []), goal]);

  for (const sucursalId of sucursalIds) {
    const foundReport = reportByBranch.get(sucursalId);
    const report = foundReport?.estado === EstadoInventarioSucursal.CONFIRMADO && foundReport.turno === TurnoInventarioSucursal.VESPERTINO ? foundReport : null;
    const branchGoals = goalsByBranch.get(sucursalId) ?? [];
    const objectiveByFlavor = new Map(branchGoals.map((item) => [item.saborId, { litros: item.litros, minimo: item.minimoLitros, updatedAt: item.updatedAt }]));
    const existenceByFlavor = new Map((report?.detalles ?? []).map((item) => [item.saborId, item.litros]));
    const ids = [...new Set([
      ...activeFlavors.map(({ id }) => id),
      ...branchGoals.map(({ saborId }) => saborId),
      ...(report?.detalles ?? []).map(({ saborId }) => saborId),
    ])].sort((a, b) => a - b);
    const details = ids.map((saborId) => {
      const objective = objectiveByFlavor.get(saborId);
      const objetivoLitros = objective?.litros ?? null;
      const existenciaLitros = existenceByFlavor.get(saborId) ?? null;
      const minimoLitros = objective?.minimo ?? null;
      const calculo = objetivoLitros !== null && existenciaLitros !== null ? sugerenciaYogurt(objetivoLitros, minimoLitros, existenciaLitros) : null;
      return {
        saborId,
        objetivoLitros,
        objetivoActualizadoAt: objective?.updatedAt ?? null,
        minimoLitros,
        existenciaLitros,
        sugerenciaLitros: calculo?.sugerencia ?? null,
        opcional: calculo?.opcional ?? false,
        decisionLitros: calculo?.decision ?? null,
        estadoReferencia: calculo ? EstadoReferenciaAbastecimiento.DISPONIBLE : EstadoReferenciaAbastecimiento.SIN_DATOS,
      };
    });
    const contados = report?.turnoCajaId ? conteoPorTurno.get(report.turnoCajaId) : undefined;
    const insumos = insumoGoals.filter((g) => g.sucursalId === sucursalId).map((g) => {
      const existenciaPiezas = contados?.get(g.insumoId) ?? null;
      const calculo = existenciaPiezas !== null ? sugerenciaInsumo(g.maximo, g.minimo, existenciaPiezas, g.insumo.piezasPorPaquete) : null;
      return {
        insumoId: g.insumoId, minimo: g.minimo, maximo: g.maximo, objetivoActualizadoAt: g.updatedAt, piezasPorPaquete: g.insumo.piezasPorPaquete,
        existenciaPiezas, sugerenciaPiezas: calculo?.sugerencia ?? null, opcional: calculo?.opcional ?? false, decisionPiezas: calculo?.decision ?? null,
        estadoReferencia: calculo ? EstadoReferenciaAbastecimiento.DISPONIBLE : EstadoReferenciaAbastecimiento.SIN_DATOS,
      };
    });
    result.set(sucursalId, { report: report ? { id: report.id, fecha: report.fecha, turno: report.turno, confirmadoAt: report.confirmadoAt } : null, details, insumos });
  }
  return result;
}

export function propuestaObsoleta(
  proposal: { fuenteReporteId: number | null; fuenteConfirmadoAt: Date | null; detalles: PropuestaSourceDetail[]; insumos: PropuestaSourceInsumo[] },
  source: PropuestaSource,
) {
  const currentReport = source.report;
  const sourceMatches = proposal.fuenteReporteId === (currentReport?.id ?? null)
    && proposal.fuenteConfirmadoAt?.toISOString() === currentReport?.confirmadoAt?.toISOString();
  const current = new Map(source.details.map((item) => [item.saborId, item]));
  const detailsMatch = proposal.detalles.length === current.size && proposal.detalles.every((item) => {
    const now = current.get(item.saborId);
    if (!now) return false;
    const objectiveMatches = item.objetivoLitros === null ? now.objetivoLitros === null : item.objetivoLitros.equals(now.objetivoLitros ?? new Prisma.Decimal(-1));
    const existenceMatches = item.existenciaLitros === null ? now.existenciaLitros === null : item.existenciaLitros.equals(now.existenciaLitros ?? new Prisma.Decimal(-1));
    return objectiveMatches
      && existenceMatches
      && item.objetivoActualizadoAt?.toISOString() === now.objetivoActualizadoAt?.toISOString();
  });
  // Insumos: cambian el mínimo, el máximo, el paquete o llega (o cambia) el conteo de insumos del cierre.
  const insumosNow = new Map(source.insumos.map((item) => [item.insumoId, item]));
  const insumosMatch = proposal.insumos.length === insumosNow.size && proposal.insumos.every((item) => {
    const now = insumosNow.get(item.insumoId);
    return now !== undefined && now.minimo === item.minimo && now.maximo === item.maximo && now.existenciaPiezas === item.existenciaPiezas
      && now.piezasPorPaquete === item.piezasPorPaquete && now.objetivoActualizadoAt.toISOString() === item.objetivoActualizadoAt.toISOString();
  });
  return !sourceMatches || !detailsMatch || !insumosMatch;
}
