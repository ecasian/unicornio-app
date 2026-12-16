import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { ActualizarCategoriaDto, CrearCategoriaDto } from './dto.js';

type Tx = Prisma.TransactionClient;
const selectCategoria = { id: true, nombre: true, icono: true, orden: true, activo: true, createdAt: true, updatedAt: true } as const;

/** Nombre repetido sin distinguir mayúsculas ni espacios de más (otra categoría distinta de `propiaId`). */
async function nombreRepetido(tx: Tx, nombre: string, propiaId: number | null): Promise<void> {
  const repetida = await tx.categoriaPos.findFirst({
    where: { nombre: { equals: nombre, mode: 'insensitive' }, ...(propiaId ? { id: { not: propiaId } } : {}) }, select: { id: true },
  });
  if (repetida) throw new ConflictException('Ya existe una categoría con ese nombre');
}

const limpio = (nombre: string) => nombre.trim().replace(/\s+/g, ' ');

/**
 * Categorías del POS (autorizado por el desarrollador): agrupan los productos en las pestañas de la tablet. Las
 * administra pos:manage; no se borran, se desactivan, y solo cuando ya no tienen productos activos.
 */
@Injectable()
export class PosCategoriasService {
  constructor(private readonly prisma: PrismaService) {}

  async listar() {
    const [categorias, conteos] = await Promise.all([
      this.prisma.categoriaPos.findMany({ select: selectCategoria, orderBy: [{ orden: 'asc' }, { id: 'asc' }] }),
      this.prisma.productoPos.groupBy({ by: ['categoriaId', 'activo'], _count: { _all: true } }),
    ]);
    const cuenta = (id: number, activo: boolean) => conteos.find((c) => c.categoriaId === id && c.activo === activo)?._count._all ?? 0;
    return categorias.map((categoria) => ({ ...categoria, productosActivos: cuenta(categoria.id, true), productosInactivos: cuenta(categoria.id, false) }));
  }

  async crear(data: CrearCategoriaDto) {
    const nombre = limpio(data.nombre);
    const creada = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('CategoriaPos'))`;
      await nombreRepetido(tx, nombre, null);
      const categoria = await tx.categoriaPos.create({ data: { nombre, icono: data.icono, orden: data.orden ?? 0 }, select: selectCategoria });
      await recordMutationSucceededInTransaction(tx);
      return categoria;
    });
    return { ...creada, productosActivos: 0, productosInactivos: 0 };
  }

  async actualizar(id: number, data: ActualizarCategoriaDto) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('CategoriaPos'))`;
      // Bloqueo de la fila: un producto que se crea o activa en ella espera (FOR SHARE) y ve el estado final.
      const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT "id" FROM "CategoriaPos" WHERE "id" = ${id} FOR UPDATE`;
      if (!filas.length) throw new NotFoundException('Categoría no encontrada');
      const nombre = data.nombre === undefined ? undefined : limpio(data.nombre);
      if (nombre !== undefined) await nombreRepetido(tx, nombre, id);
      if (data.activo === false) {
        const activos = await tx.productoPos.count({ where: { categoriaId: id, activo: true } });
        if (activos > 0) throw new BadRequestException(`La categoría tiene ${activos} ${activos === 1 ? 'producto activo' : 'productos activos'}: muévelos a otra categoría o desactívalos primero`);
      }
      await tx.categoriaPos.update({ where: { id }, data: { nombre, icono: data.icono, orden: data.orden, activo: data.activo } });
      await recordMutationSucceededInTransaction(tx);
    });
    return (await this.listar()).find((categoria) => categoria.id === id)!;
  }
}

/** Para crear o mover un producto: la categoría debe existir y estar activa. La bloquea para que no se desactive a la vez. */
export async function categoriaActiva(tx: Tx, categoriaId: number): Promise<void> {
  const filas = await tx.$queryRaw<Array<{ activo: boolean }>>`SELECT "activo" FROM "CategoriaPos" WHERE "id" = ${categoriaId} FOR SHARE`;
  if (!filas.length) throw new BadRequestException('La categoría no existe');
  if (!filas[0].activo) throw new BadRequestException('La categoría está desactivada; actívala o elige otra');
}
