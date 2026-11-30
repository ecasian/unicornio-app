import { Prisma, TipoMovimientoSucursal } from '@prisma/client';

/**
 * Libro del inventario de yogurt de cada sucursal (fase 5 del POS), en litros por sabor.
 *
 * - El saldo de un sabor es la suma de sus movimientos.
 * - Arranca con el primer cierre por turno confirmado (CONTEO_INICIAL). Lo ocurrido hasta ese momento ya
 *   está en lo contado, así que no se registra.
 * - Cada cierre posterior registra AJUSTE_CONTEO = contado − saldo teórico en el momento del cierre (también
 *   cuando es cero: así se sabe qué sabores se contaron).
 * - Una venta sin internet puede llegar después de un cierre con una hora anterior. El conteo ya la reflejaba,
 *   así que además de descontarla se registra una compensación en ese cierre; el saldo posterior queda igual a
 *   lo contado más lo ocurrido después.
 * - Una corrección de cierre registra la diferencia entre la versión nueva y la anterior. Si ese sabor ya
 *   tiene un conteo posterior, la diferencia se compensa en él: lo contado después manda sobre el saldo y la
 *   corrección solo cambia cuánto se atribuye a cada conteo.
 * - Se permite saldo negativo: nunca se bloquea una venta por inventario.
 *
 * Todas las escrituras de una sucursal se serializan con un candado transaccional.
 */
const SUCURSAL_LOCK_NAMESPACE = 742_200;
const CERO = new Prisma.Decimal(0);
const TIPOS_CONTEO: TipoMovimientoSucursal[] = [TipoMovimientoSucursal.CONTEO_INICIAL, TipoMovimientoSucursal.AJUSTE_CONTEO];

type Tx = Prisma.TransactionClient;
type Conteo = { reporteId: number; at: Date };

export async function lockInventarioSucursal(tx: Tx, sucursalId: number): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SUCURSAL_LOCK_NAMESPACE}::integer, ${sucursalId}::integer)`;
}

/** Cierre que inició el inventario de la sucursal, o null si todavía no arranca. */
export async function inicioInventario(tx: Pick<Tx, 'movimientoInventarioSucursal'>, sucursalId: number): Promise<Conteo | null> {
  const inicial = await tx.movimientoInventarioSucursal.findFirst({
    where: { sucursalId, tipo: TipoMovimientoSucursal.CONTEO_INICIAL },
    select: { reporteId: true, ocurridoAt: true },
  });
  return inicial ? { reporteId: inicial.reporteId!, at: inicial.ocurridoAt } : null;
}

/** Saldo teórico por sabor con lo ocurrido hasta `hasta` (incluido). */
async function saldosHasta(tx: Tx, sucursalId: number, saborIds: number[], hasta: Date): Promise<Map<number, Prisma.Decimal>> {
  const rows = await tx.movimientoInventarioSucursal.groupBy({
    by: ['saborId'], where: { sucursalId, saborId: { in: saborIds }, ocurridoAt: { lte: hasta } }, _sum: { litros: true },
  });
  return new Map(rows.map((row) => [row.saborId, row._sum.litros ?? CERO]));
}

/** Momento del conteo de un reporte ya registrado en el libro (el de la versión original de su cadena). */
async function conteoDeReporte(tx: Tx, reporteId: number): Promise<Date | null> {
  const fila = await tx.movimientoInventarioSucursal.findFirst({
    where: { reporteId, tipo: { in: TIPOS_CONTEO }, ventaId: null, compensaReporteId: null }, select: { ocurridoAt: true },
  });
  return fila?.ocurridoAt ?? null;
}

/**
 * Registra en el libro un cierre recién confirmado. El primero de la sucursal fija el saldo inicial; los
 * siguientes registran el ajuste contra el saldo teórico.
 */
export async function registrarCierre(tx: Tx, reporte: { id: number; sucursalId: number; confirmadoAt: Date }, detalles: Array<{ saborId: number; litros: Prisma.Decimal }>): Promise<void> {
  await lockInventarioSucursal(tx, reporte.sucursalId);
  const inicio = await inicioInventario(tx, reporte.sucursalId);
  if (!inicio) {
    await tx.movimientoInventarioSucursal.createMany({ data: detalles.map(({ saborId, litros }) => ({
      sucursalId: reporte.sucursalId, saborId, tipo: TipoMovimientoSucursal.CONTEO_INICIAL, litros, ocurridoAt: reporte.confirmadoAt, reporteId: reporte.id,
    })) });
    return;
  }
  const teoricos = await saldosHasta(tx, reporte.sucursalId, detalles.map(({ saborId }) => saborId), reporte.confirmadoAt);
  await tx.movimientoInventarioSucursal.createMany({ data: detalles.map(({ saborId, litros }) => ({
    sucursalId: reporte.sucursalId, saborId, tipo: TipoMovimientoSucursal.AJUSTE_CONTEO,
    litros: litros.minus(teoricos.get(saborId) ?? CERO), ocurridoAt: reporte.confirmadoAt, reporteId: reporte.id,
  })) });
}

/**
 * Registra la corrección versionada de un cierre: la diferencia entre lo contado en la versión nueva y en la
 * anterior, con el momento del conteo original. Si el cierre original no estaba en el libro (anterior al
 * arranque), la corrección tampoco lo cambia.
 */
export async function registrarCorreccion(
  tx: Tx, sucursalId: number, originalId: number, nuevoId: number,
  anteriores: Array<{ saborId: number; litros: Prisma.Decimal }>, nuevos: Array<{ saborId: number; litros: Prisma.Decimal }>,
): Promise<void> {
  await lockInventarioSucursal(tx, sucursalId);
  const at = await conteoDeReporte(tx, originalId);
  if (!at) return;
  // Conteo original de la cadena de correcciones (el que fijó la hora del conteo).
  let raizId = originalId;
  for (let siguiente: number | null = originalId; siguiente !== null;) {
    raizId = siguiente;
    siguiente = (await tx.reporteInventarioSucursal.findUnique({ where: { id: siguiente }, select: { corrigeReporteId: true } }))?.corrigeReporteId ?? null;
  }
  const previos = new Map(anteriores.map(({ saborId, litros }) => [saborId, litros]));
  const sinConteoPrevio = nuevos.filter(({ saborId }) => !previos.has(saborId)).map(({ saborId }) => saborId);
  const teoricos = sinConteoPrevio.length ? await saldosHasta(tx, sucursalId, sinConteoPrevio, at) : new Map<number, Prisma.Decimal>();
  const data: Prisma.MovimientoInventarioSucursalCreateManyInput[] = [];
  for (const { saborId, litros } of nuevos) {
    const delta = litros.minus(previos.get(saborId) ?? teoricos.get(saborId) ?? CERO);
    data.push({ sucursalId, saborId, tipo: TipoMovimientoSucursal.AJUSTE_CONTEO, litros: delta, ocurridoAt: at, reporteId: nuevoId });
    if (delta.isZero()) continue;
    // Conteo posterior: con hora mayor, o con la misma hora pero registrado después del conteo original y que no
    // sea otra corrección de esta cadena (las correcciones conservan la hora del conteo original).
    const filaRaiz = await tx.movimientoInventarioSucursal.findFirst({
      where: { reporteId: raizId, saborId, tipo: { in: TIPOS_CONTEO }, ventaId: null, compensaReporteId: null }, select: { id: true },
    });
    const posterior = await tx.movimientoInventarioSucursal.findFirst({
      where: {
        sucursalId, saborId, tipo: { in: TIPOS_CONTEO }, ventaId: null, compensaReporteId: null,
        OR: [{ ocurridoAt: { gt: at } }, ...(filaRaiz ? [{ ocurridoAt: at, id: { gt: filaRaiz.id }, reporte: { corrigeReporteId: null } }] : [])],
      },
      orderBy: [{ ocurridoAt: 'asc' }, { id: 'asc' }], select: { reporteId: true, ocurridoAt: true },
    });
    if (posterior) {
      data.push({
        sucursalId, saborId, tipo: TipoMovimientoSucursal.AJUSTE_CONTEO, litros: delta.negated(), ocurridoAt: posterior.ocurridoAt,
        reporteId: posterior.reporteId, compensaReporteId: nuevoId,
      });
    }
  }
  await tx.movimientoInventarioSucursal.createMany({ data });
}

/** Acredita a la sucursal los litros realmente recibidos de un traspaso. */
export async function registrarTraspasoRecibido(tx: Tx, traspaso: { id: number; sucursalId: number; recibidoAt: Date }, litrosPorSabor: Map<number, Prisma.Decimal>): Promise<void> {
  await lockInventarioSucursal(tx, traspaso.sucursalId);
  const inicio = await inicioInventario(tx, traspaso.sucursalId);
  if (!inicio || traspaso.recibidoAt <= inicio.at) return;
  const data = [...litrosPorSabor].filter(([, litros]) => litros.greaterThan(0)).map(([saborId, litros]) => ({
    sucursalId: traspaso.sucursalId, saborId, tipo: TipoMovimientoSucursal.TRASPASO_RECIBIDO, litros, ocurridoAt: traspaso.recibidoAt, traspasoId: traspaso.id,
  }));
  if (data.length) await tx.movimientoInventarioSucursal.createMany({ data });
}

/**
 * Descuenta una venta con la hora en que se cobró. Si esa hora es anterior a un cierre ya registrado que
 * contó el sabor, compensa en ese cierre (el conteo ya reflejaba la venta).
 */
export async function registrarVenta(tx: Tx, venta: { id: number; sucursalId: number; vendidaAt: Date }, litrosPorSabor: Map<number, Prisma.Decimal>): Promise<void> {
  const consumos = [...litrosPorSabor].filter(([, litros]) => litros.greaterThan(0));
  if (!consumos.length) return;
  await lockInventarioSucursal(tx, venta.sucursalId);
  const inicio = await inicioInventario(tx, venta.sucursalId);
  if (!inicio || venta.vendidaAt <= inicio.at) return;
  const data: Prisma.MovimientoInventarioSucursalCreateManyInput[] = [];
  for (const [saborId, litros] of consumos) {
    data.push({ sucursalId: venta.sucursalId, saborId, tipo: TipoMovimientoSucursal.VENTA, litros: litros.negated(), ocurridoAt: venta.vendidaAt, ventaId: venta.id });
    const cierre = await tx.movimientoInventarioSucursal.findFirst({
      where: { sucursalId: venta.sucursalId, saborId, tipo: TipoMovimientoSucursal.AJUSTE_CONTEO, ventaId: null, ocurridoAt: { gte: venta.vendidaAt } },
      orderBy: [{ ocurridoAt: 'asc' }, { id: 'asc' }], select: { reporteId: true, ocurridoAt: true },
    });
    if (cierre) {
      data.push({ sucursalId: venta.sucursalId, saborId, tipo: TipoMovimientoSucursal.AJUSTE_CONTEO, litros, ocurridoAt: cierre.ocurridoAt, reporteId: cierre.reporteId, ventaId: venta.id });
    }
  }
  await tx.movimientoInventarioSucursal.createMany({ data });
}

/** Una cancelación regresa los litros que la venta había descontado del libro. */
export async function registrarCancelacion(tx: Tx, cancelacion: { id: number; ventaId: number; createdAt: Date }, sucursalId: number): Promise<void> {
  await lockInventarioSucursal(tx, sucursalId);
  const descontados = await tx.movimientoInventarioSucursal.findMany({
    where: { ventaId: cancelacion.ventaId, tipo: TipoMovimientoSucursal.VENTA }, select: { saborId: true, litros: true },
  });
  if (!descontados.length) return;
  await tx.movimientoInventarioSucursal.createMany({ data: descontados.map(({ saborId, litros }) => ({
    sucursalId, saborId, tipo: TipoMovimientoSucursal.CANCELACION_VENTA, litros: litros.negated(),
    ocurridoAt: cancelacion.createdAt, ventaId: cancelacion.ventaId, cancelacionId: cancelacion.id,
  })) });
}

/**
 * Litros por sabor que descuenta una lista de renglones según los litros configurados por producto.
 * Un renglón mitad y mitad (`saborId2`) reparte sus litros entre los dos sabores; si la mitad no
 * cabe en tres decimales, el redondeo queda en el primer sabor y el resto exacto en el segundo.
 */
export function litrosDeRenglones(
  renglones: Array<{ productoId: number; saborId: number | null; saborId2?: number | null; cantidad: number }>, litrosPorProducto: Map<number, Prisma.Decimal | null>,
): Map<number, Prisma.Decimal> {
  const total = new Map<number, Prisma.Decimal>();
  const sumar = (saborId: number, litros: Prisma.Decimal) => total.set(saborId, (total.get(saborId) ?? CERO).plus(litros));
  for (const { productoId, saborId, saborId2, cantidad } of renglones) {
    const litros = litrosPorProducto.get(productoId);
    if (saborId === null || !litros) continue;
    const delRenglon = litros.times(cantidad);
    if (saborId2 == null) {
      sumar(saborId, delRenglon);
      continue;
    }
    const mitad = delRenglon.dividedBy(2).toDecimalPlaces(3);
    sumar(saborId, mitad);
    sumar(saborId2, delRenglon.minus(mitad));
  }
  return total;
}
