import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TipoMovimientoMateriaPrima } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import type { RegistrarConteoMateriasPrimasDto, RenglonRecetaDto } from './dto.js';
import { lockMateriasPrimas, saldosMateriasPrimas } from './materias-primas.ledger.js';

const NOMBRE_TIPO: Readonly<Record<TipoMovimientoMateriaPrima, string>> = {
  COMPRA: 'Compra',
  CANCELACION_COMPRA: 'Salió por cancelación de compra',
  CONTEO: 'Ajuste por conteo físico',
  LOTE_YOGURT_BASE: 'Leche usada en YogurtBase',
  SABORIZADO: 'Receta de saborizado',
};

/** Movimientos recientes que muestra el inventario. */
const MOVIMIENTOS_EN_PANTALLA = 100;
const numero = (valor: Prisma.Decimal) => Number(valor.toFixed(4));
const esNatural = (nombre: string) => nombre.trim().toLocaleLowerCase('es') === 'natural';

/**
 * Inventario de materias primas de producción: arranca en cero, suma con las compras, se ajusta con conteos físicos
 * y descuenta la leche de cada lote de YogurtBase y la receta fija de cada saborizado. Solo administradores.
 */
@Injectable()
export class InventarioMateriasPrimasService {
  constructor(private readonly prisma: PrismaService) {}

  async inventario() {
    const [materias, saldos, ultimoConteo, movimientos] = await Promise.all([
      this.prisma.materiaPrima.findMany({ select: { id: true, nombre: true, unidad: true, activo: true }, orderBy: { nombre: 'asc' } }),
      saldosMateriasPrimas(this.prisma),
      this.prisma.conteoMateriaPrima.findFirst({ orderBy: { id: 'desc' }, select: { id: true, createdAt: true, actor: { select: { nombre: true } } } }),
      this.prisma.movimientoMateriaPrima.findMany({
        take: MOVIMIENTOS_EN_PANTALLA, orderBy: { id: 'desc' },
        select: { id: true, tipo: true, cantidad: true, nota: true, createdAt: true, materiaPrima: { select: { nombre: true, unidad: true } }, actor: { select: { nombre: true } } },
      }),
    ]);
    return {
      ultimoConteo: ultimoConteo ? { id: ultimoConteo.id, fecha: ultimoConteo.createdAt, actor: ultimoConteo.actor.nombre } : null,
      // Las inactivas solo aparecen si todavía tienen saldo.
      saldos: materias
        .map((m) => ({ materiaPrimaId: m.id, materiaPrima: m.nombre, unidad: m.unidad, activo: m.activo, cantidad: numero(saldos.get(m.id) ?? new Prisma.Decimal(0)) }))
        .filter((s) => s.activo || s.cantidad !== 0)
        .map((s) => ({ ...s, negativo: s.cantidad < 0 })),
      movimientos: movimientos.map((m) => ({
        id: m.id, tipo: m.tipo, nombreTipo: NOMBRE_TIPO[m.tipo], materiaPrima: m.materiaPrima.nombre, unidad: m.materiaPrima.unidad,
        cantidad: numero(m.cantidad), nota: m.nota, actor: m.actor?.nombre ?? null, fecha: m.createdAt,
      })),
    };
  }

  /** Conteo físico: guarda lo contado y lo que decía el sistema, y registra la diferencia en el libro. */
  async registrarConteo(data: RegistrarConteoMateriasPrimasDto, actor: AuthenticatedUser) {
    const ids = data.detalles.map((d) => d.materiaPrimaId);
    return this.prisma.$transaction(async (tx) => {
      await lockMateriasPrimas(tx);
      const existentes = await tx.materiaPrima.findMany({ where: { id: { in: ids } }, select: { id: true } });
      if (existentes.length !== ids.length) throw new BadRequestException('Alguna materia prima del conteo no existe');
      const saldos = await saldosMateriasPrimas(tx, ids);
      const conteo = await tx.conteoMateriaPrima.create({ data: { nota: data.nota?.trim() || null, actorUsuarioId: actor.id }, select: { id: true, createdAt: true } });
      const detalles = data.detalles.map((d) => {
        const contado = new Prisma.Decimal(d.cantidad);
        const sistema = saldos.get(d.materiaPrimaId) ?? new Prisma.Decimal(0);
        return { materiaPrimaId: d.materiaPrimaId, contado, sistema, diferencia: contado.sub(sistema) };
      });
      await tx.detalleConteoMateriaPrima.createMany({ data: detalles.map(({ materiaPrimaId, contado, sistema }) => ({ conteoId: conteo.id, materiaPrimaId, contado, sistema })) });
      const ajustes = detalles.filter((d) => !d.diferencia.isZero());
      if (ajustes.length) {
        await tx.movimientoMateriaPrima.createMany({
          data: ajustes.map((d) => ({ materiaPrimaId: d.materiaPrimaId, tipo: TipoMovimientoMateriaPrima.CONTEO, cantidad: d.diferencia, conteoId: conteo.id, nota: data.nota?.trim() || null, actorUsuarioId: actor.id })),
        });
      }
      await recordMutationSucceededInTransaction(tx);
      return {
        id: conteo.id, fecha: conteo.createdAt,
        detalles: detalles.map((d) => ({ materiaPrimaId: d.materiaPrimaId, contado: numero(d.contado), sistema: numero(d.sistema), diferencia: numero(d.diferencia) })),
      };
    });
  }

  /** Recetas fijas de saborizado de los sabores activos (sin Natural) y las materias primas activas para armarlas. */
  async recetas() {
    const [sabores, materias] = await Promise.all([
      this.prisma.sabor.findMany({
        where: { activo: true }, orderBy: { nombre: 'asc' },
        select: { id: true, nombre: true, recetaSaborizado: { select: { materiaPrimaId: true, cantidadPorLitro: true, materiaPrima: { select: { nombre: true, unidad: true } } }, orderBy: { materiaPrima: { nombre: 'asc' } } } },
      }),
      this.prisma.materiaPrima.findMany({ where: { activo: true }, select: { id: true, nombre: true, unidad: true }, orderBy: { nombre: 'asc' } }),
    ]);
    return {
      materias,
      sabores: sabores.filter((s) => !esNatural(s.nombre)).map((s) => ({
        saborId: s.id, sabor: s.nombre,
        renglones: s.recetaSaborizado.map((r) => ({ materiaPrimaId: r.materiaPrimaId, materiaPrima: r.materiaPrima.nombre, unidad: r.materiaPrima.unidad, cantidadPorLitro: numero(r.cantidadPorLitro) })),
      })),
    };
  }

  async reemplazarReceta(saborId: number, renglones: RenglonRecetaDto[]) {
    return this.prisma.$transaction(async (tx) => {
      const sabor = await tx.sabor.findUnique({ where: { id: saborId }, select: { activo: true, nombre: true } });
      if (!sabor) throw new NotFoundException('El sabor no existe');
      if (!sabor.activo || esNatural(sabor.nombre)) throw new BadRequestException('Solo los sabores activos distintos de Natural llevan receta de saborizado');
      const ids = renglones.map((r) => r.materiaPrimaId);
      if (ids.length && (await tx.materiaPrima.count({ where: { id: { in: ids }, activo: true } })) !== ids.length) {
        throw new BadRequestException('Alguna materia prima de la receta no existe o está inactiva');
      }
      await tx.recetaSaborizado.deleteMany({ where: { saborId } });
      if (renglones.length) {
        await tx.recetaSaborizado.createMany({ data: renglones.map((r) => ({ saborId, materiaPrimaId: r.materiaPrimaId, cantidadPorLitro: new Prisma.Decimal(r.cantidadPorLitro) })) });
      }
      await recordMutationSucceededInTransaction(tx);
      return { saborId, renglones: renglones.length };
    });
  }
}
