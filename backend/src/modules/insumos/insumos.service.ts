import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ClaseInsumo, Prisma, TipoMovimientoInsumo } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { verificarPresencia } from '../presencia/presencia.js';
import type { ActualizarInsumoDto, CrearInsumoDto, RegistrarConteoInsumosDto, ReemplazarObjetivosInsumosDto } from './dto.js';

/** Serializa las escrituras que leen o cambian saldos de insumos de producción. */
const INSUMOS_LOCK_NAMESPACE = 742_300;

const NOMBRE_TIPO: Readonly<Record<TipoMovimientoInsumo, string>> = {
  CONTEO: 'Ajuste por conteo físico',
  ENTRADA: 'Entrada del proveedor (antes de Compras)',
  TRASPASO_SALIDA: 'Salida por traspaso a sucursal',
  AJUSTE_TRASPASO: 'Ajuste por resolución de traspaso',
  CANCELACION_TRASPASO: 'Regresó por cancelación de traspaso',
  COMPRA: 'Compra',
  CANCELACION_COMPRA: 'Salió por cancelación de compra',
};

const selectInsumo = { id: true, nombre: true, clase: true, saborId: true, sabor: { select: { nombre: true } }, piezasPorPaquete: true, minimoProduccion: true, activo: true, createdAt: true, updatedAt: true } as const;

function serializarInsumo<T extends { sabor: { nombre: string } | null }>({ sabor, ...insumo }: T) {
  return { ...insumo, sabor: sabor?.nombre ?? null };
}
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
  const insumos = await db.insumo.findMany({ where: { activo: true, clase: ClaseInsumo.INSUMO, minimoProduccion: { not: null } }, select: { id: true, nombre: true, minimoProduccion: true } });
  const saldos = await saldosInsumos(db, insumos.map((i) => i.id));
  return insumos.filter((i) => (saldos.get(i.id) ?? 0) < (i.minimoProduccion ?? 0));
}

function errorNombre(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ya existe un insumo con ese nombre');
  throw error;
}

/**
 * Insumos (fase A): catálogo en piezas, inventario de producción (conteo inicial y conteos físicos, con presencia física en producción salvo para
 * ADMIN_GENERAL, como el yogurt; las entradas llegan por Compras) y mínimo y
 * máximo por sucursal. Solo ADMIN_GENERAL.
 *
 * El catálogo también lleva hielitos (uno por sabor), cereales y extras: comparten el mínimo y máximo por sucursal,
 * el conteo en el cierre, el libro de sucursal, los traspasos, la propuesta y las requisiciones, pero no llevan
 * inventario en producción (ni compras, conteos ni mínimo de producción).
 */
@Injectable()
export class InsumosService {
  constructor(private readonly prisma: PrismaService) {}

  async listar() {
    return (await this.prisma.insumo.findMany({ select: selectInsumo, orderBy: [{ activo: 'desc' }, { clase: 'asc' }, { nombre: 'asc' }] })).map(serializarInsumo);
  }

  async crear(data: CrearInsumoDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const clase = data.clase ?? ClaseInsumo.INSUMO;
        if (clase !== ClaseInsumo.INSUMO && data.minimoProduccion != null) throw new BadRequestException('Solo los insumos llevan mínimo de producción');
        if ((clase === ClaseInsumo.HIELITO) !== (data.saborId != null)) throw new BadRequestException('Elige el sabor del hielito (solo los hielitos llevan sabor)');
        if (data.saborId != null) {
          if (!(await tx.sabor.findFirst({ where: { id: data.saborId, activo: true }, select: { id: true } }))) throw new BadRequestException('El sabor no existe o está inactivo');
          if (await tx.insumo.findFirst({ where: { saborId: data.saborId }, select: { id: true } })) throw new ConflictException('Ya existe el hielito de ese sabor');
        }
        const insumo = await tx.insumo.create({ data: { nombre: data.nombre.trim(), clase, saborId: data.saborId ?? null, piezasPorPaquete: data.piezasPorPaquete ?? null, minimoProduccion: data.minimoProduccion ?? null }, select: selectInsumo });
        await recordMutationSucceededInTransaction(tx);
        return serializarInsumo(insumo);
      });
    } catch (error) { errorNombre(error); }
  }

  async actualizar(id: number, data: ActualizarInsumoDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const actual = await tx.insumo.findUnique({ where: { id }, select: { clase: true } });
        if (!actual) throw new NotFoundException('El insumo no existe');
        if (actual.clase !== ClaseInsumo.INSUMO && data.minimoProduccion != null) throw new BadRequestException('Solo los insumos llevan mínimo de producción');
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
        return serializarInsumo(insumo);
      });
    } catch (error) { errorNombre(error); }
  }

  // ---- Inventario de insumos de producción ----------------------------------------------------

  async inventario() {
    return this.prisma.$transaction(async (tx) => {
      const [insumos, saldos, ultimoConteo, movimientos, articulos] = await Promise.all([
        tx.insumo.findMany({ where: { clase: ClaseInsumo.INSUMO }, select: { id: true, nombre: true, activo: true, piezasPorPaquete: true, minimoProduccion: true }, orderBy: { nombre: 'asc' } }),
        saldosInsumos(tx),
        tx.conteoInsumoProduccion.findFirst({ orderBy: { id: 'desc' }, select: { id: true, createdAt: true, actor: { select: { nombre: true } } } }),
        tx.movimientoInsumoProduccion.findMany({
          orderBy: { id: 'desc' }, take: 50,
          select: { id: true, tipo: true, piezas: true, nota: true, createdAt: true, traspasoId: true, insumo: { select: { nombre: true } }, actor: { select: { nombre: true } } },
        }),
        tx.insumo.findMany({ where: { activo: true, clase: { not: ClaseInsumo.INSUMO } }, select: { id: true, nombre: true, clase: true, piezasPorPaquete: true }, orderBy: [{ clase: 'asc' }, { nombre: 'asc' }] }),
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
        // Hielitos, cereales y extras activos: se envían en traspasos sin saldo de producción.
        articulos: articulos.map((a) => ({ insumoId: a.id, insumo: a.nombre, clase: a.clase, piezasPorPaquete: a.piezasPorPaquete })),
        movimientos: movimientos.map((m) => ({ id: m.id, tipo: m.tipo, descripcion: NOMBRE_TIPO[m.tipo], insumo: m.insumo.nombre, piezas: m.piezas, nota: m.nota, fecha: m.createdAt, actor: m.actor.nombre, traspasoId: m.traspasoId })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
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
      const activos = await tx.insumo.findMany({ where: { id: { in: ids }, activo: true, clase: ClaseInsumo.INSUMO }, select: { id: true } });
      if (activos.length !== ids.length) throw new BadRequestException('Todos los insumos contados deben existir y estar activos, y llevar inventario en producción');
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
      select: { insumoId: true, minimo: true, maximo: true, updatedAt: true, insumo: { select: { nombre: true, activo: true, clase: true } } },
    });
    return { sucursal, objetivos: objetivos.map((o) => ({ insumoId: o.insumoId, insumo: o.insumo.nombre, clase: o.insumo.clase, insumoActivo: o.insumo.activo, minimo: o.minimo, maximo: o.maximo, updatedAt: o.updatedAt })) };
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
