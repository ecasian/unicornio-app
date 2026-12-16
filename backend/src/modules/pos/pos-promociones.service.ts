import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type TipoPromocionPos } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { GuardarPromocionDto } from './dto.js';
import { vigenteEn, type PromocionConVigencia } from './promocion.js';

type Tx = Prisma.TransactionClient;
type Lector = Pick<PrismaService, 'promocionPos'> | Pick<Tx, 'promocionPos'>;

const selectPromocion = {
  id: true, nombre: true, tipo: true, lleva: true, paga: true, porcentaje: true, precio: true, dias: true, desde: true, hasta: true, activo: true,
  createdAt: true, updatedAt: true,
  productos: { select: { producto: { select: { id: true, nombre: true, activo: true } } }, orderBy: { producto: { nombre: 'asc' } } },
  categorias: { select: { categoria: { select: { id: true, nombre: true, activo: true } } }, orderBy: { categoria: { orden: 'asc' } } },
  sucursales: { select: { sucursal: { select: { id: true, nombre: true } } }, orderBy: { sucursal: { nombre: 'asc' } } },
} as const;
type FilaPromocion = Prisma.PromocionPosGetPayload<{ select: typeof selectPromocion }>;

const fechaTexto = (fecha: Date | null) => (fecha ? fecha.toISOString().slice(0, 10) : null);

function vista(p: FilaPromocion) {
  return {
    id: p.id, nombre: p.nombre, tipo: p.tipo, lleva: p.lleva, paga: p.paga, porcentaje: p.porcentaje, precio: p.precio?.toFixed(2) ?? null,
    dias: [...p.dias].sort((a, b) => a - b), desde: fechaTexto(p.desde), hasta: fechaTexto(p.hasta), activo: p.activo, createdAt: p.createdAt, updatedAt: p.updatedAt,
    productos: p.productos.map(({ producto }) => producto),
    categorias: p.categorias.map(({ categoria }) => categoria),
    sucursales: p.sucursales.map(({ sucursal }) => sucursal),
  };
}

/** Promoción con sus alcances, lista para decidir si aplica (fechas como YYYY-MM-DD y precio en centavos). */
function conVigencia(p: {
  id: number; nombre: string; tipo: TipoPromocionPos; lleva: number | null; paga: number | null; porcentaje: number | null; precio: Prisma.Decimal | null;
  dias: number[]; desde: Date | null; hasta: Date | null; productos: { productoId: number }[]; categorias: { categoriaId: number }[]; sucursales: { sucursalId: number }[];
}): PromocionConVigencia {
  return {
    id: p.id, nombre: p.nombre, tipo: p.tipo, lleva: p.lleva, paga: p.paga, porcentaje: p.porcentaje, precioCentavos: p.precio === null ? null : p.precio.mul(100).toNumber(),
    dias: p.dias, desde: fechaTexto(p.desde), hasta: fechaTexto(p.hasta),
    productoIds: p.productos.map((x) => x.productoId), categoriaIds: p.categorias.map((x) => x.categoriaId), sucursalIds: p.sucursales.map((x) => x.sucursalId),
  };
}

const selectVigencia = {
  id: true, nombre: true, tipo: true, lleva: true, paga: true, porcentaje: true, precio: true, dias: true, desde: true, hasta: true,
  productos: { select: { productoId: true } }, categorias: { select: { categoriaId: true } }, sucursales: { select: { sucursalId: true } },
} as const;

/** Promociones activas que pueden aplicar en la sucursal (la fecha y el día los revisa quien vende). */
export async function promocionesDeSucursal(prisma: Lector, sucursalId: number): Promise<PromocionConVigencia[]> {
  const filas = await prisma.promocionPos.findMany({
    where: { activo: true, OR: [{ sucursales: { none: {} } }, { sucursales: { some: { sucursalId } } }] },
    select: selectVigencia, orderBy: { id: 'asc' },
  });
  return filas.map(conVigencia);
}

/** Promociones que aplican en la sucursal el día local `fecha` (YYYY-MM-DD). */
export async function promocionesVigentes(prisma: Lector, sucursalId: number, fecha: string): Promise<PromocionConVigencia[]> {
  return (await promocionesDeSucursal(prisma, sucursalId)).filter((p) => vigenteEn(p, fecha, sucursalId));
}

const limpio = (nombre: string) => nombre.trim().replace(/\s+/g, ' ');
const sinRepetir = (ids: number[] | undefined) => [...new Set(ids ?? [])];

/**
 * Catálogo de promociones del POS (autorizado por el desarrollador). Solo pos:manage lo administra. No se borran:
 * se desactivan. Editar una promoción no cambia las ventas registradas (guardan el nombre y lo descontado).
 */
@Injectable()
export class PosPromocionesService {
  constructor(private readonly prisma: PrismaService) {}

  async listar() {
    const filas = await this.prisma.promocionPos.findMany({ select: selectPromocion, orderBy: [{ activo: 'desc' }, { nombre: 'asc' }] });
    return filas.map(vista);
  }

  async crear(data: GuardarPromocionDto) {
    return this.guardar(null, data);
  }

  async actualizar(id: number, data: GuardarPromocionDto) {
    return this.guardar(id, data);
  }

  private async guardar(id: number | null, data: GuardarPromocionDto) {
    const reglas = validar(data);
    const productoIds = sinRepetir(data.productoIds);
    const categoriaIds = sinRepetir(data.categoriaIds);
    const sucursalIds = sinRepetir(data.sucursalIds);
    if (!productoIds.length && !categoriaIds.length) throw new BadRequestException('Marca al menos un producto o una categoría');
    const nombre = limpio(data.nombre);
    const fila = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('PromocionPos'))`;
      if (id !== null && !(await tx.promocionPos.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Promoción no encontrada');
      const repetida = await tx.promocionPos.findFirst({ where: { nombre: { equals: nombre, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
      if (repetida) throw new ConflictException('Ya existe una promoción con ese nombre');
      const [productos, categorias, sucursales] = await Promise.all([
        productoIds.length ? tx.productoPos.count({ where: { id: { in: productoIds } } }) : 0,
        categoriaIds.length ? tx.categoriaPos.count({ where: { id: { in: categoriaIds } } }) : 0,
        sucursalIds.length ? tx.sucursal.count({ where: { id: { in: sucursalIds } } }) : 0,
      ]);
      if (productos !== productoIds.length) throw new BadRequestException('Algún producto no existe');
      if (categorias !== categoriaIds.length) throw new BadRequestException('Alguna categoría no existe');
      if (sucursales !== sucursalIds.length) throw new BadRequestException('Alguna sucursal no existe');
      const campos = {
        nombre, ...reglas, dias: [...new Set(data.dias)].sort((a, b) => a - b),
        desde: data.desde ? new Date(`${data.desde}T00:00:00Z`) : null, hasta: data.hasta ? new Date(`${data.hasta}T00:00:00Z`) : null,
        activo: data.activo ?? true,
      };
      const promocion = id === null
        ? await tx.promocionPos.create({ data: campos, select: { id: true } })
        : await tx.promocionPos.update({ where: { id }, data: campos, select: { id: true } });
      if (id !== null) {
        await tx.promocionPosProducto.deleteMany({ where: { promocionId: id } });
        await tx.promocionPosCategoria.deleteMany({ where: { promocionId: id } });
        await tx.promocionPosSucursal.deleteMany({ where: { promocionId: id } });
      }
      if (productoIds.length) await tx.promocionPosProducto.createMany({ data: productoIds.map((productoId) => ({ promocionId: promocion.id, productoId })) });
      if (categoriaIds.length) await tx.promocionPosCategoria.createMany({ data: categoriaIds.map((categoriaId) => ({ promocionId: promocion.id, categoriaId })) });
      if (sucursalIds.length) await tx.promocionPosSucursal.createMany({ data: sucursalIds.map((sucursalId) => ({ promocionId: promocion.id, sucursalId })) });
      const guardada = await tx.promocionPos.findUniqueOrThrow({ where: { id: promocion.id }, select: selectPromocion });
      await recordMutationSucceededInTransaction(tx);
      return guardada;
    });
    return vista(fila);
  }

  async activar(id: number, activo: boolean) {
    const fila = await this.prisma.$transaction(async (tx) => {
      const existente = await tx.promocionPos.findUnique({ where: { id }, select: { id: true } });
      if (!existente) throw new NotFoundException('Promoción no encontrada');
      const actualizada = await tx.promocionPos.update({ where: { id }, data: { activo }, select: selectPromocion });
      await recordMutationSucceededInTransaction(tx);
      return actualizada;
    });
    return vista(fila);
  }
}

/** Campos de cada tipo; los que no corresponden quedan nulos. */
function validar(data: GuardarPromocionDto) {
  for (const fecha of [data.desde, data.hasta]) {
    if (fecha && new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) throw new BadRequestException('Fecha inválida');
  }
  if (data.desde && data.hasta && data.desde > data.hasta) throw new BadRequestException('La fecha de inicio no puede ser posterior a la de fin');
  const vacio = { lleva: null, paga: null, porcentaje: null, precio: null };
  if (data.tipo === 'NXM') {
    if (!data.lleva || !data.paga || data.lleva < 2 || data.lleva > 10 || data.paga < 1 || data.paga >= data.lleva) {
      throw new BadRequestException('Indica cuántas lleva (2 a 10) y cuántas paga (menos de las que lleva)');
    }
    return { tipo: data.tipo, ...vacio, lleva: data.lleva, paga: data.paga };
  }
  if (data.tipo === 'PORCENTAJE') {
    if (!data.porcentaje || data.porcentaje < 1 || data.porcentaje > 100) throw new BadRequestException('El porcentaje va de 1 a 100');
    return { tipo: data.tipo, ...vacio, porcentaje: data.porcentaje };
  }
  if (data.precio === undefined || data.precio === null) throw new BadRequestException('Indica el precio especial');
  return { tipo: data.tipo, ...vacio, precio: new Prisma.Decimal(data.precio) };
}
