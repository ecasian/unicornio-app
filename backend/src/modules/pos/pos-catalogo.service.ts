import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { ActualizarProductoDto, CrearProductoDto, PrecioSucursalDto } from './dto.js';

const selectProducto = {
  id: true, nombre: true, categoria: true, requiereSabor: true, toppingsIncluidos: true, precioBase: true, orden: true, activo: true,
  createdAt: true, updatedAt: true,
  preciosSucursal: { select: { sucursalId: true, precio: true, sucursal: { select: { nombre: true } } }, orderBy: { sucursalId: 'asc' } },
} as const;

type FilaProducto = Prisma.ProductoPosGetPayload<{ select: typeof selectProducto }>;

function vistaProducto(producto: FilaProducto) {
  return {
    id: producto.id, nombre: producto.nombre, categoria: producto.categoria, requiereSabor: producto.requiereSabor,
    toppingsIncluidos: producto.toppingsIncluidos, precioBase: producto.precioBase.toFixed(2), orden: producto.orden, activo: producto.activo,
    createdAt: producto.createdAt, updatedAt: producto.updatedAt,
    preciosSucursal: producto.preciosSucursal.map(({ sucursalId, precio, sucursal }) => ({ sucursalId, sucursal: sucursal.nombre, precio: precio.toFixed(2) })),
  };
}

function nombreDuplicado(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ya existe un producto con ese nombre');
  throw error;
}

@Injectable()
export class PosCatalogoService {
  constructor(private readonly prisma: PrismaService) {}

  async listarProductos() {
    const productos = await this.prisma.productoPos.findMany({ select: selectProducto, orderBy: [{ categoria: 'asc' }, { orden: 'asc' }, { id: 'asc' }] });
    return productos.map(vistaProducto);
  }

  async crearProducto(data: CrearProductoDto) {
    const producto = await this.prisma.$transaction(async (tx) => {
      const creado = await tx.productoPos.create({
        data: {
          nombre: data.nombre.trim(), categoria: data.categoria, requiereSabor: data.requiereSabor,
          toppingsIncluidos: data.toppingsIncluidos ?? 0, precioBase: new Prisma.Decimal(data.precioBase), orden: data.orden ?? 0,
        },
        select: selectProducto,
      });
      await recordMutationSucceededInTransaction(tx);
      return creado;
    }).catch(nombreDuplicado);
    return vistaProducto(producto);
  }

  async actualizarProducto(id: number, data: ActualizarProductoDto) {
    const producto = await this.prisma.$transaction(async (tx) => {
      const existente = await tx.productoPos.findUnique({ where: { id }, select: { id: true } });
      if (!existente) throw new NotFoundException('Producto no encontrado');
      const actualizado = await tx.productoPos.update({
        where: { id },
        data: {
          nombre: data.nombre?.trim(), categoria: data.categoria, requiereSabor: data.requiereSabor, toppingsIncluidos: data.toppingsIncluidos,
          precioBase: data.precioBase === undefined ? undefined : new Prisma.Decimal(data.precioBase), orden: data.orden, activo: data.activo,
        },
        select: selectProducto,
      });
      await recordMutationSucceededInTransaction(tx);
      return actualizado;
    }).catch(nombreDuplicado);
    return vistaProducto(producto);
  }

  /** Reemplaza la lista completa de precios específicos por sucursal de un producto. */
  async reemplazarPreciosSucursal(id: number, precios: PrecioSucursalDto[]) {
    const ids = new Set<number>();
    for (const { sucursalId } of precios) {
      if (ids.has(sucursalId)) throw new BadRequestException('No repitas sucursales en los precios');
      ids.add(sucursalId);
    }
    const producto = await this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "ProductoPos" WHERE id = ${id} FOR UPDATE`;
      if (!filas.length) throw new NotFoundException('Producto no encontrado');
      const sucursales = ids.size ? await tx.sucursal.findMany({ where: { id: { in: [...ids] } }, select: { id: true } }) : [];
      if (sucursales.length !== ids.size) throw new BadRequestException('Alguna sucursal no existe');
      await tx.precioProductoPosSucursal.deleteMany({ where: { productoId: id, sucursalId: { notIn: [...ids] } } });
      for (const { sucursalId, precio } of precios) {
        await tx.precioProductoPosSucursal.upsert({
          where: { productoId_sucursalId: { productoId: id, sucursalId } },
          create: { productoId: id, sucursalId, precio: new Prisma.Decimal(precio) },
          update: { precio: new Prisma.Decimal(precio) },
        });
      }
      const actualizado = await tx.productoPos.findUniqueOrThrow({ where: { id }, select: selectProducto });
      await recordMutationSucceededInTransaction(tx);
      return actualizado;
    });
    return vistaProducto(producto);
  }

  /**
   * Catálogo que descarga la terminal: productos activos con el precio efectivo de
   * su sucursal y los sabores que la sucursal vende (los que tienen stock objetivo
   * configurado por los dueños y están activos). `version` cambia con cualquier ajuste.
   */
  async catalogoTerminal(sucursal: { id: number; nombre: string }) {
    const [productos, objetivos] = await Promise.all([
      this.prisma.productoPos.findMany({
        where: { activo: true },
        select: {
          id: true, nombre: true, categoria: true, requiereSabor: true, toppingsIncluidos: true, precioBase: true, orden: true,
          preciosSucursal: { where: { sucursalId: sucursal.id }, select: { precio: true } },
        },
        orderBy: [{ categoria: 'asc' }, { orden: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.stockObjetivoSucursal.findMany({
        where: { sucursalId: sucursal.id, sabor: { activo: true } },
        select: { sabor: { select: { id: true, nombre: true } } },
      }),
    ]);
    const contenido = {
      sucursal,
      sabores: objetivos.map(({ sabor }) => sabor).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      productos: productos.map(({ preciosSucursal, precioBase, ...producto }) => ({
        ...producto, precio: (preciosSucursal[0]?.precio ?? precioBase).toFixed(2),
      })),
    };
    const version = createHash('sha256').update(JSON.stringify(contenido)).digest('hex').slice(0, 16);
    return { version, ...contenido };
  }
}
