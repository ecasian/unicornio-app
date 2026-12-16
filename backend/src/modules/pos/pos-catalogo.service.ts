import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { aHora } from '../sucursales/horarios.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { ActualizarProductoDto, ConfigurarTicketDto, CrearProductoDto, PrecioSucursalDto } from './dto.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';
import { CARGO_CAMBIO_REGALO, REGALO_CADA } from './promocion.js';
import { categoriaActiva } from './pos-categorias.service.js';
import { promocionesDeSucursal } from './pos-promociones.service.js';
import { surtidoInsumos } from '../insumos/insumos-sucursal.ledger.js';

const selectProducto = {
  id: true, nombre: true, categoriaId: true, categoria: { select: { nombre: true } }, esHielito: true, requiereSabor: true, toppingsIncluidos: true,
  precioBase: true, orden: true, activo: true, cuentaParaRegalo: true, regaloPredeterminado: true, canjeableComoRegalo: true, litrosYogurt: true, createdAt: true, updatedAt: true,
  pedidoAnticipado: true, ventaMostrador: true, kgNatas: true, precioIgualA: { select: { id: true, nombre: true } },
  preciosSucursal: { select: { sucursalId: true, precio: true, sucursal: { select: { nombre: true } } }, orderBy: { sucursalId: 'asc' } },
  recetaInsumos: { select: { insumoId: true, piezas: true, insumo: { select: { nombre: true, activo: true } } }, orderBy: { insumo: { nombre: 'asc' } } },
} as const;

type FilaProducto = Prisma.ProductoPosGetPayload<{ select: typeof selectProducto }>;

function vistaProducto(producto: FilaProducto) {
  return {
    id: producto.id, nombre: producto.nombre, categoriaId: producto.categoriaId, categoria: producto.categoria.nombre, esHielito: producto.esHielito,
    requiereSabor: producto.requiereSabor,
    toppingsIncluidos: producto.toppingsIncluidos, precioBase: producto.precioBase.toFixed(2), orden: producto.orden, activo: producto.activo,
    cuentaParaRegalo: producto.cuentaParaRegalo, regaloPredeterminado: producto.regaloPredeterminado, canjeableComoRegalo: producto.canjeableComoRegalo,
    litrosYogurt: producto.litrosYogurt?.toFixed(3) ?? null,
    pedidoAnticipado: producto.pedidoAnticipado, ventaMostrador: producto.ventaMostrador, kgNatas: producto.kgNatas?.toFixed(3) ?? null,
    precioIgualA: producto.precioIgualA,
    createdAt: producto.createdAt, updatedAt: producto.updatedAt,
    preciosSucursal: producto.preciosSucursal.map(({ sucursalId, precio, sucursal }) => ({ sucursalId, sucursal: sucursal.nombre, precio: precio.toFixed(2) })),
    receta: producto.recetaInsumos.map(({ insumoId, piezas, insumo }) => ({ insumoId, insumo: insumo.nombre, insumoActivo: insumo.activo, piezas })),
  };
}

function nombreDuplicado(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    if (String(error.meta?.target ?? '').includes('regaloPredeterminado')) throw new ConflictException('Ya hay otro producto marcado como regalo predeterminado');
    throw new ConflictException('Ya existe un producto con ese nombre');
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError && /ProductoPos_regalo_check/.test(error.message)) {
    throw new BadRequestException('Un producto que suma para la promoción no puede ser también regalo');
  }
  throw error;
}

/** Litros de yogurt por unidad: mayores que 0 y hasta 5 (el formato lo valida el DTO). */
function litrosYogurt(valor: string | null | undefined): Prisma.Decimal | null | undefined {
  if (valor === undefined || valor === null) return valor;
  const litros = new Prisma.Decimal(valor);
  if (litros.lessThanOrEqualTo(0) || litros.greaterThan(5)) throw new BadRequestException('Los litros deben ser mayores que 0 y hasta 5, con hasta tres decimales');
  return litros;
}

/** Kilos de natas por unidad: mayores que 0 y hasta 5. */
function kilosNatas(valor: string | null | undefined): Prisma.Decimal | null | undefined {
  if (valor === undefined || valor === null) return valor;
  const kilos = new Prisma.Decimal(valor);
  if (kilos.lessThanOrEqualTo(0) || kilos.greaterThan(5)) throw new BadRequestException('Los kilos de natas deben ser mayores que 0 y hasta 5, con hasta tres decimales');
  return kilos;
}

/** Producto cuyo precio se sigue: debe existir, no ser el mismo y no seguir a su vez a otro (un solo nivel). */
async function precioIgualA(tx: Prisma.TransactionClient, valor: number | null | undefined, propioId: number | null): Promise<number | null | undefined> {
  if (valor === undefined || valor === null) return valor;
  if (valor === propioId) throw new BadRequestException('Un producto no puede seguir su propio precio');
  const origen = await tx.productoPos.findUnique({ where: { id: valor }, select: { precioIgualAId: true } });
  if (!origen) throw new BadRequestException('El producto del que se toma el precio no existe');
  if (origen.precioIgualAId !== null) throw new BadRequestException('Elige un producto con precio propio');
  if (propioId !== null && (await tx.productoPos.count({ where: { precioIgualAId: propioId } })) > 0) {
    throw new BadRequestException('Otros productos siguen el precio de este; no puede seguir el de otro');
  }
  return valor;
}

type Banderas = { cuentaParaRegalo?: boolean; regaloPredeterminado?: boolean; canjeableComoRegalo?: boolean };
function validarBanderas(data: Banderas) {
  if (data.cuentaParaRegalo && (data.regaloPredeterminado || data.canjeableComoRegalo)) {
    throw new BadRequestException('Un producto que suma para la promoción no puede ser también regalo');
  }
}

@Injectable()
export class PosCatalogoService {
  constructor(private readonly prisma: PrismaService) {}

  async listarProductos() {
    const productos = await this.prisma.productoPos.findMany({ select: selectProducto, orderBy: [{ categoria: { orden: 'asc' } }, { orden: 'asc' }, { id: 'asc' }] });
    return productos.map(vistaProducto);
  }

  async crearProducto(data: CrearProductoDto) {
    validarBanderas(data);
    const producto = await this.prisma.$transaction(async (tx) => {
      await categoriaActiva(tx, data.categoriaId);
      const creado = await tx.productoPos.create({
        data: {
          nombre: data.nombre.trim(), categoriaId: data.categoriaId, esHielito: data.esHielito ?? false, requiereSabor: data.requiereSabor,
          toppingsIncluidos: data.toppingsIncluidos ?? 0, precioBase: new Prisma.Decimal(data.precioBase), orden: data.orden ?? 0,
          cuentaParaRegalo: data.cuentaParaRegalo ?? false, regaloPredeterminado: data.regaloPredeterminado ?? false, canjeableComoRegalo: data.canjeableComoRegalo ?? false,
          litrosYogurt: litrosYogurt(data.litrosYogurt) ?? null,
          pedidoAnticipado: data.pedidoAnticipado ?? false, ventaMostrador: data.ventaMostrador ?? true, kgNatas: kilosNatas(data.kgNatas) ?? null,
          precioIgualAId: await precioIgualA(tx, data.precioIgualAId, null) ?? null,
        },
        select: selectProducto,
      });
      await recordMutationSucceededInTransaction(tx);
      return creado;
    }).catch(nombreDuplicado);
    return vistaProducto(producto);
  }

  async actualizarProducto(id: number, data: ActualizarProductoDto) {
    validarBanderas(data);
    const producto = await this.prisma.$transaction(async (tx) => {
      const existente = await tx.productoPos.findUnique({ where: { id }, select: { id: true, activo: true, categoriaId: true } });
      if (!existente) throw new NotFoundException('Producto no encontrado');
      // Un producto activo solo puede estar en una categoría activa (al moverlo o al activarlo).
      const categoriaFinal = data.categoriaId ?? existente.categoriaId;
      const quedaActivo = data.activo ?? existente.activo;
      if (quedaActivo && (data.categoriaId !== undefined || (data.activo === true && !existente.activo))) await categoriaActiva(tx, categoriaFinal);
      const actualizado = await tx.productoPos.update({
        where: { id },
        data: {
          nombre: data.nombre?.trim(), categoriaId: data.categoriaId, esHielito: data.esHielito, requiereSabor: data.requiereSabor, toppingsIncluidos: data.toppingsIncluidos,
          precioBase: data.precioBase === undefined ? undefined : new Prisma.Decimal(data.precioBase), orden: data.orden, activo: data.activo,
          cuentaParaRegalo: data.cuentaParaRegalo, regaloPredeterminado: data.regaloPredeterminado, canjeableComoRegalo: data.canjeableComoRegalo,
          litrosYogurt: litrosYogurt(data.litrosYogurt),
          pedidoAnticipado: data.pedidoAnticipado, ventaMostrador: data.ventaMostrador, kgNatas: kilosNatas(data.kgNatas),
          precioIgualAId: await precioIgualA(tx, data.precioIgualAId, id),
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
   * Receta de insumos de un producto (fase B): piezas por unidad vendida. Reemplaza la lista completa; las ventas
   * ya registradas conservan lo que descontaron.
   */
  async reemplazarReceta(id: number, insumos: Array<{ insumoId: number; piezas: number }>) {
    const ids = new Set<number>();
    for (const { insumoId } of insumos) {
      if (ids.has(insumoId)) throw new BadRequestException('No repitas insumos en la receta');
      ids.add(insumoId);
    }
    const producto = await this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "ProductoPos" WHERE id = ${id} FOR UPDATE`;
      if (!filas.length) throw new NotFoundException('Producto no encontrado');
      const previos = new Set((await tx.recetaInsumoProducto.findMany({ where: { productoId: id }, select: { insumoId: true } })).map((r) => r.insumoId));
      const existentes = ids.size ? await tx.insumo.findMany({ where: { id: { in: [...ids] } }, select: { id: true, activo: true, clase: true } }) : [];
      if (existentes.length !== ids.size) throw new BadRequestException('Algún insumo no existe');
      if (existentes.some((i) => i.clase === 'HIELITO')) throw new BadRequestException('Los hielitos no van en receta: se descuentan por el sabor vendido');
      // Un insumo inactivo solo puede quedarse si ya estaba en la receta.
      if (existentes.some((i) => !i.activo && !previos.has(i.id))) throw new BadRequestException('No se puede agregar un insumo inactivo a la receta');
      await tx.recetaInsumoProducto.deleteMany({ where: { productoId: id, insumoId: { notIn: [...ids] } } });
      for (const { insumoId, piezas } of insumos) {
        await tx.recetaInsumoProducto.upsert({
          where: { productoId_insumoId: { productoId: id, insumoId } }, create: { productoId: id, insumoId, piezas }, update: { piezas },
        });
      }
      const actualizado = await tx.productoPos.findUniqueOrThrow({ where: { id }, select: selectProducto });
      await recordMutationSucceededInTransaction(tx);
      return actualizado;
    });
    return vistaProducto(producto);
  }

  /** Datos que se imprimen en el ticket: mensaje común y dirección/teléfono por sucursal. */
  async configuracionTicket() {
    const [config, sucursales] = await Promise.all([
      this.prisma.configuracionTicketPos.findUnique({ where: { id: 1 } }),
      this.prisma.sucursal.findMany({ select: { id: true, nombre: true, activo: true, direccionTicket: true, telefonoTicket: true }, orderBy: { nombre: 'asc' } }),
    ]);
    return { mensaje: config?.mensaje ?? '¡Gracias por tu compra!', sucursales };
  }

  async configurarTicket(data: ConfigurarTicketDto) {
    const ids = new Set<number>();
    for (const { sucursalId } of data.sucursales) {
      if (ids.has(sucursalId)) throw new BadRequestException('No repitas sucursales');
      ids.add(sucursalId);
    }
    const limpio = (valor: string | null | undefined) => (valor?.trim() ? valor.trim() : null);
    await this.prisma.$transaction(async (tx) => {
      const existentes = ids.size ? await tx.sucursal.count({ where: { id: { in: [...ids] } } }) : 0;
      if (existentes !== ids.size) throw new BadRequestException('Alguna sucursal no existe');
      await tx.configuracionTicketPos.upsert({ where: { id: 1 }, create: { id: 1, mensaje: data.mensaje.trim() }, update: { mensaje: data.mensaje.trim() } });
      for (const sucursal of data.sucursales) {
        await tx.sucursal.update({ where: { id: sucursal.sucursalId }, data: { direccionTicket: limpio(sucursal.direccion), telefonoTicket: limpio(sucursal.telefono) } });
      }
      await recordMutationSucceededInTransaction(tx);
    });
    return this.configuracionTicket();
  }

  /**
   * Catálogo que descarga la terminal: productos activos con el precio efectivo de
   * su sucursal y los sabores que la sucursal vende (los que tienen stock objetivo
   * configurado por los dueños y están activos). `version` cambia con cualquier ajuste.
   */
  async catalogoTerminal(terminal: TerminalAutenticada) {
    const { sucursal } = terminal;
    const [productos, objetivos, datos, config, horarios, insumos, categorias, promociones] = await Promise.all([
      this.prisma.productoPos.findMany({
        where: { activo: true, ventaMostrador: true, categoria: { activo: true } },
        select: {
          id: true, nombre: true, categoriaId: true, esHielito: true, requiereSabor: true, toppingsIncluidos: true, precioBase: true, orden: true,
          cuentaParaRegalo: true, regaloPredeterminado: true, canjeableComoRegalo: true,
          preciosSucursal: { where: { sucursalId: sucursal.id }, select: { precio: true } },
        },
        orderBy: [{ categoria: { orden: 'asc' } }, { orden: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.stockObjetivoSucursal.findMany({
        where: { sucursalId: sucursal.id, sabor: { activo: true } },
        select: { sabor: { select: { id: true, nombre: true } } },
      }),
      this.prisma.terminalPos.findUniqueOrThrow({
        where: { id: terminal.id },
        select: { impresoraHost: true, impresoraPuerto: true, sucursal: { select: { direccionTicket: true, telefonoTicket: true } } },
      }),
      this.prisma.configuracionTicketPos.findUnique({ where: { id: 1 }, select: { mensaje: true } }),
      this.prisma.horarioTurnoSucursal.findMany({ where: { sucursalId: sucursal.id }, select: { turno: true, inicioMinutos: true, finMinutos: true }, orderBy: { inicioMinutos: 'asc' } }),
      surtidoInsumos(this.prisma, sucursal.id),
      this.prisma.categoriaPos.findMany({ where: { activo: true }, select: { id: true, nombre: true, icono: true }, orderBy: [{ orden: 'asc' }, { id: 'asc' }] }),
      promocionesDeSucursal(this.prisma, sucursal.id),
    ]);
    const contenido = {
      sucursal,
      ticket: {
        direccion: datos.sucursal.direccionTicket, telefono: datos.sucursal.telefonoTicket,
        mensaje: config?.mensaje ?? '¡Gracias por tu compra!',
      },
      impresora: datos.impresoraHost ? { host: datos.impresoraHost, puerto: datos.impresoraPuerto } : null,
      // Regalo de trigo (va aparte de las promociones del catálogo).
      promocion: { regaloCada: REGALO_CADA, cargoCambio: CARGO_CAMBIO_REGALO },
      // Promociones activas de la sucursal; la tablet revisa el día y las fechas con su hora y las aplica como el servidor.
      promociones: promociones.map((p) => ({
        id: p.id, nombre: p.nombre, tipo: p.tipo, lleva: p.lleva, paga: p.paga, porcentaje: p.porcentaje,
        precio: p.precioCentavos === null ? null : (p.precioCentavos / 100).toFixed(2), dias: p.dias, desde: p.desde, hasta: p.hasta,
        productoIds: p.productoIds, categoriaIds: p.categoriaIds,
      })),
      // Pestañas de la tablet, en orden: solo las categorías activas que tienen productos de mostrador.
      categorias: categorias.filter((categoria) => productos.some((producto) => producto.categoriaId === categoria.id)),
      // Horario de turnos de la sucursal (fase 6): el corte se habilita a la hora de fin del turno.
      horarios: horarios.map((h) => ({ turno: h.turno, inicio: aHora(h.inicioMinutos), fin: aHora(h.finMinutos) })),
      sabores: objetivos.map(({ sabor }) => sabor).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      // Insumos que la sucursal cuenta en cada cierre (fase B), en piezas.
      insumos,
      productos: productos.map(({ preciosSucursal, precioBase, ...producto }) => ({
        ...producto, precio: (preciosSucursal[0]?.precio ?? precioBase).toFixed(2),
      })),
    };
    const version = createHash('sha256').update(JSON.stringify(contenido)).digest('hex').slice(0, 16);
    return { version, ...contenido };
  }
}
