import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TipoMovimientoInsumo } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { verificarPresencia } from '../presencia/presencia.js';
import type { ActualizarInsumoDto, CrearInsumoDto, RegistrarConteoInsumosDto, RegistrarEntradaInsumoDto, ReemplazarObjetivosInsumosDto } from './dto.js';

/** Serializa las escrituras que leen o cambian saldos de insumos de producción. */
const INSUMOS_LOCK_NAMESPACE = 742_300;

const NOMBRE_TIPO: Readonly<Record<TipoMovimientoInsumo, string>> = {
  CONTEO: 'Ajuste por conteo físico',
  ENTRADA: 'Entrada del proveedor',
  TRASPASO_SALIDA: 'Salida por traspaso a sucursal',
  AJUSTE_TRASPASO: 'Ajuste por resolución de traspaso',
  CANCELACION_TRASPASO: 'Regresó por cancelación de traspaso',
};

const selectInsumo = { id: true, nombre: true, piezasPorPaquete: true, minimoProduccion: true, activo: true, createdAt: true, updatedAt: true } as const;
type Tx = Prisma.TransactionClient;

export async function lockInsumos(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${INSUMOS_LOCK_NAMESPACE}::integer, 0)`;
}

/** Saldo en piezas por insumo: suma del libro. Un insumo sin movimientos tiene saldo cero. */
export async function saldosInsumos(db: Tx | PrismaService, insumoIds?: number[]): Promise<Map<number, number>> {
  const filas = await db.movimientoInsumoProduccion.groupBy({ by: ['insumoId'], where: insumoIds ? { insumoId: { in: insumoIds } } : undefined, _sum: { piezas: true } });
  return new Map(filas.map((fila) => [fila.insumoId, fila._sum.piezas ?? 0]));
}

/** Insumos activos con mínimo configurado cuyo saldo de producción quedó por debajo (solo después del conteo inicial). */
export async function insumosBajoMinimo(db: PrismaService) {
  if (!(await db.conteoInsumoProduccion.count())) return [];
  const insumos = await db.insumo.findMany({ where: { activo: true, minimoProduccion: { not: null } }, select: { id: true, nombre: true, minimoProduccion: true } });
  const saldos = await saldosInsumos(db, insumos.map((i) => i.id));
  return insumos.filter((i) => (saldos.get(i.id) ?? 0) < (i.minimoProduccion ?? 0));
}

function errorNombre(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ya existe un insumo con ese nombre');
  throw error;
}

/**
 * Insumos (fase A): catálogo en piezas, inventario de producción (conteo inicial, entradas del proveedor
 * y conteos físicos, con presencia física en producción salvo para ADMIN_GENERAL, como el yogurt) y mínimo y
 * máximo por sucursal. Solo ADMIN_GENERAL.
 */
@Injectable()
export class InsumosService {
  constructor(private readonly prisma: PrismaService) {}

  listar() {
    return this.prisma.insumo.findMany({ select: selectInsumo, orderBy: [{ activo: 'desc' }, { nombre: 'asc' }] });
  }

  async crear(data: CrearInsumoDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const insumo = await tx.insumo.create({ data: { nombre: data.nombre.trim(), piezasPorPaquete: data.piezasPorPaquete ?? null, minimoProduccion: data.minimoProduccion ?? null }, select: selectInsumo });
        await recordMutationSucceededInTransaction(tx);
        return insumo;
      });
    } catch (error) { errorNombre(error); }
  }

  async actualizar(id: number, data: ActualizarInsumoDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (!(await tx.insumo.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('El insumo no existe');
        const insumo = await tx.insumo.update({
          where: { id }, select: selectInsumo,
          data: {
            ...(data.nombre !== undefined ? { nombre: data.nombre.trim() } : {}),
            ...(data.piezasPorPaquete !== undefined ? { piezasPorPaquete: data.piezasPorPaquete } : {}),
            ...(data.minimoProduccion !== undefined ? { minimoProduccion: data.minimoProduccion } : {}),
            ...(data.activo !== undefined ? { activo: data.activo } : {}),
          },
        });
        await recordMutationSucceededInTransaction(tx);
        return insumo;
      });
    } catch (error) { errorNombre(error); }
  }

  // ---- Inventario de insumos de producción ----------------------------------------------------

  async inventario() {
    return this.prisma.$transaction(async (tx) => {
      const [insumos, saldos, ultimoConteo, movimientos] = await Promise.all([
        tx.insumo.findMany({ select: { id: true, nombre: true, activo: true, piezasPorPaquete: true, minimoProduccion: true }, orderBy: { nombre: 'asc' } }),
        saldosInsumos(tx),
        tx.conteoInsumoProduccion.findFirst({ orderBy: { id: 'desc' }, select: { id: true, createdAt: true, actor: { select: { nombre: true } } } }),
        tx.movimientoInsumoProduccion.findMany({
          orderBy: { id: 'desc' }, take: 50,
          select: { id: true, tipo: true, piezas: true, nota: true, createdAt: true, traspasoId: true, insumo: { select: { nombre: true } }, actor: { select: { nombre: true } } },
        }),
      ]);
      const conteoInicialRegistrado = Boolean(ultimoConteo);
      return {
        conteoInicialRegistrado,
        ultimoConteo: ultimoConteo ? { id: ultimoConteo.id, fecha: ultimoConteo.createdAt, actor: ultimoConteo.actor.nombre } : null,
        // Activos y los inactivos que todavía tienen piezas.
        saldos: insumos
          .map((insumo) => ({ insumoId: insumo.id, insumo: insumo.nombre, activo: insumo.activo, piezasPorPaquete: insumo.piezasPorPaquete, minimoProduccion: insumo.minimoProduccion, piezas: saldos.get(insumo.id) ?? 0 }))
          .filter((item) => item.activo || item.piezas !== 0)
          .map((item) => ({ ...item, bajoMinimo: conteoInicialRegistrado && item.activo && item.minimoProduccion !== null && item.piezas < item.minimoProduccion })),
        movimientos: movimientos.map((m) => ({ id: m.id, tipo: m.tipo, descripcion: NOMBRE_TIPO[m.tipo], insumo: m.insumo.nombre, piezas: m.piezas, nota: m.nota, fecha: m.createdAt, actor: m.actor.nombre, traspasoId: m.traspasoId })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /** Entrada de mercancía del proveedor (solo cantidad y nota). Requiere el conteo inicial. */
  async registrarEntrada(data: RegistrarEntradaInsumoDto, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      await lockInsumos(tx);
      const presencia = await verificarPresencia(tx, data.ubicacion, actor);
      if (!(await tx.conteoInsumoProduccion.count())) throw new ConflictException('Primero registra el conteo inicial de insumos');
      const insumo = await tx.insumo.findUnique({ where: { id: data.insumoId }, select: { id: true, nombre: true, activo: true } });
      if (!insumo?.activo) throw new BadRequestException('El insumo no existe o está inactivo');
      const nota = data.nota?.trim() || null;
      const movimiento = await tx.movimientoInsumoProduccion.create({
        data: { insumoId: insumo.id, tipo: TipoMovimientoInsumo.ENTRADA, piezas: data.piezas, nota, actorUsuarioId: actor.id, distanciaM: presencia?.distanciaM, precisionM: presencia?.precisionM },
      });
      const saldo = (await saldosInsumos(tx, [insumo.id])).get(insumo.id) ?? 0;
      await recordMutationSucceededInTransaction(tx);
      return { id: movimiento.id, insumoId: insumo.id, insumo: insumo.nombre, piezas: movimiento.piezas, nota, fecha: movimiento.createdAt, saldo };
    });
  }

  /**
   * Conteo físico en producción: para cada insumo contado guarda el saldo del sistema y lo contado y registra la
   * diferencia. El primero es el inventario inicial. Los insumos no contados no cambian.
   */
  async registrarConteo(data: RegistrarConteoInsumosDto, actor: AuthenticatedUser) {
    const ids = data.detalles.map((d) => d.insumoId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('No repitas insumos en el conteo');
    return this.prisma.$transaction(async (tx) => {
      await lockInsumos(tx);
      const presencia = await verificarPresencia(tx, data.ubicacion, actor);
      const activos = await tx.insumo.findMany({ where: { id: { in: ids }, activo: true }, select: { id: true } });
      if (activos.length !== ids.length) throw new BadRequestException('Todos los insumos contados deben existir y estar activos');
      const saldos = await saldosInsumos(tx, ids);
      const conteo = await tx.conteoInsumoProduccion.create({ data: { actorUsuarioId: actor.id, distanciaM: presencia?.distanciaM, precisionM: presencia?.precisionM } });
      const detalles = data.detalles.map((d) => ({ conteoId: conteo.id, insumoId: d.insumoId, piezasSistema: saldos.get(d.insumoId) ?? 0, piezasContadas: d.piezas }));
      await tx.detalleConteoInsumoProduccion.createMany({ data: detalles });
      const ajustes = detalles.map((d) => ({ insumoId: d.insumoId, piezas: d.piezasContadas - d.piezasSistema })).filter((a) => a.piezas !== 0);
      if (ajustes.length) {
        await tx.movimientoInsumoProduccion.createMany({
          data: ajustes.map((a) => ({ ...a, tipo: TipoMovimientoInsumo.CONTEO, conteoId: conteo.id, actorUsuarioId: actor.id, distanciaM: presencia?.distanciaM, precisionM: presencia?.precisionM })),
        });
      }
      await recordMutationSucceededInTransaction(tx);
      return {
        id: conteo.id, fecha: conteo.createdAt,
        detalles: detalles.map((d) => ({ insumoId: d.insumoId, piezasSistema: d.piezasSistema, piezasContadas: d.piezasContadas, diferencia: d.piezasContadas - d.piezasSistema })),
      };
    });
  }

  // ---- Mínimo y máximo de insumos por sucursal ------------------------------------------------

  private async vistaObjetivos(db: Tx | PrismaService, sucursalId: number) {
    const sucursal = await db.sucursal.findUnique({ where: { id: sucursalId }, select: { id: true, nombre: true, activo: true } });
    if (!sucursal) throw new NotFoundException('Sucursal no encontrada');
    const objetivos = await db.stockObjetivoInsumoSucursal.findMany({
      where: { sucursalId }, orderBy: { insumo: { nombre: 'asc' } },
      select: { insumoId: true, minimo: true, maximo: true, updatedAt: true, insumo: { select: { nombre: true, activo: true } } },
    });
    return { sucursal, objetivos: objetivos.map((o) => ({ insumoId: o.insumoId, insumo: o.insumo.nombre, insumoActivo: o.insumo.activo, minimo: o.minimo, maximo: o.maximo, updatedAt: o.updatedAt })) };
  }

  objetivosSucursal(sucursalId: number) {
    return this.vistaObjetivos(this.prisma, sucursalId);
  }

  /** Reemplaza la lista completa; un insumo que no viene queda sin objetivo. Los de insumos inactivos se conservan sin cambios. */
  async reemplazarObjetivos(sucursalId: number, data: ReemplazarObjetivosInsumosDto) {
    for (const o of data.objetivos) if (o.minimo > o.maximo) throw new BadRequestException('El mínimo no puede ser mayor que el máximo');
    return this.prisma.$transaction(async (tx) => {
      const bloqueada = await tx.$queryRaw<Array<{ activo: boolean }>>`SELECT "activo" FROM "Sucursal" WHERE "id" = ${sucursalId} FOR UPDATE`;
      if (!bloqueada.length) throw new NotFoundException('Sucursal no encontrada');
      if (!bloqueada[0].activo) throw new BadRequestException('No se pueden modificar objetivos de una sucursal inactiva');
      const ids = data.objetivos.map((o) => o.insumoId);
      const insumos = ids.length ? await tx.insumo.findMany({ where: { id: { in: ids } }, select: { id: true, activo: true } }) : [];
      const porId = new Map(insumos.map((i) => [i.id, i]));
      const existentes = await tx.stockObjetivoInsumoSucursal.findMany({ where: { sucursalId }, include: { insumo: { select: { activo: true } } } });
      const previo = new Map(existentes.map((e) => [e.insumoId, e]));
      for (const o of data.objetivos) {
        const insumo = porId.get(o.insumoId);
        if (!insumo) throw new BadRequestException(`El insumo ${o.insumoId} no existe`);
        const antes = previo.get(o.insumoId);
        if (!insumo.activo && (!antes || antes.minimo !== o.minimo || antes.maximo !== o.maximo)) throw new BadRequestException('Los objetivos de insumos inactivos no se cambian');
      }
      const inactivosConservados = existentes.filter((e) => !e.insumo.activo).map((e) => e.insumoId);
      await tx.stockObjetivoInsumoSucursal.deleteMany({ where: { sucursalId, insumoId: { notIn: [...ids, ...inactivosConservados] } } });
      for (const o of data.objetivos) {
        await tx.stockObjetivoInsumoSucursal.upsert({
          where: { sucursalId_insumoId: { sucursalId, insumoId: o.insumoId } },
          create: { sucursalId, insumoId: o.insumoId, minimo: o.minimo, maximo: o.maximo },
          update: { minimo: o.minimo, maximo: o.maximo },
        });
      }
      const vista = await this.vistaObjetivos(tx, sucursalId);
      await recordMutationSucceededInTransaction(tx);
      return vista;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
