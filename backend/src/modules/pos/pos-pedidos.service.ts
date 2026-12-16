import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPedidoAnticipado, MetodoPagoPos, Prisma, TipoPagoPedidoAnticipado } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import type { CancelarPedidoDto, CrearPedidoDto, EntregarPedidoDto, PagoPedidoDto } from './dto.js';
import { PosCajaService } from './pos-caja.service.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';

const D = (valor: string | number) => new Prisma.Decimal(valor);
type Tx = Prisma.TransactionClient;

/** Días máximos hacia adelante para la fecha de entrega y para consultar el calendario. */
const DIAS_MAXIMOS = 90;
const RANGO_MAXIMO = 62;
/** Producción entrega los pedidos en un máximo de 48 horas. */
const DIAS_ENTREGA = 2;
/** Pedidos que ocupan cupo de natas (los rechazados y cancelados lo liberan). */
const OCUPAN_CUPO: EstadoPedidoAnticipado[] = ['PENDIENTE', 'CONFIRMADO', 'EN_CAMINO', 'EN_SUCURSAL', 'ENTREGADO'];

const persona = { select: { id: true, nombre: true } } as const;
const selectPedido = {
  id: true, uuid: true, clienteNombre: true, clienteCelular: true, fechaEntrega: true, nota: true, total: true, anticipo: true, kgNatas: true,
  estado: true, createdAt: true, revisadoAt: true, motivoRechazo: true, traspasoId: true, entregadoAt: true, canceladoAt: true, motivoCancelacion: true,
  sucursal: { select: { id: true, nombre: true } }, creadoPor: persona, revisadoPor: persona, entregadoPor: persona, canceladoPor: persona,
  detalles: { select: { productoId: true, saborId: true, nombreProducto: true, nombreSabor: true, cantidad: true, precioUnitario: true }, orderBy: { id: 'asc' } },
  pagos: { select: { tipo: true, metodo: true, monto: true, createdAt: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.PedidoAnticipadoSelect;
type FilaPedido = Prisma.PedidoAnticipadoGetPayload<{ select: typeof selectPedido }>;

/** Precio de un producto en una sucursal: el de la sucursal o el base; si sigue a otro producto, el de ese. */
const conPrecio = (sucursalId: number) => ({
  precioBase: true, preciosSucursal: { where: { sucursalId }, select: { precio: true } },
  precioIgualA: { select: { precioBase: true, preciosSucursal: { where: { sucursalId }, select: { precio: true } } } },
} as const);
type ConPrecio = { precioBase: Prisma.Decimal; preciosSucursal: { precio: Prisma.Decimal }[]; precioIgualA: { precioBase: Prisma.Decimal; preciosSucursal: { precio: Prisma.Decimal }[] } | null };
export const precioEnSucursal = (p: ConPrecio) => {
  const origen = p.precioIgualA ?? p;
  return origen.preciosSucursal[0]?.precio ?? origen.precioBase;
};

const fechaIso = (fecha: Date) => fecha.toISOString().slice(0, 10);
const fechaDb = (fecha: string) => new Date(`${fecha}T00:00:00.000Z`);
/** La fecha YYYY-MM-DD existe en el calendario (rechaza 2026-02-31, que JavaScript recorrería al 3 de marzo). */
const fechaReal = (fecha: string) => /^\d{4}-\d{2}-\d{2}$/.test(fecha) && !Number.isNaN(fechaDb(fecha).getTime()) && fechaIso(fechaDb(fecha)) === fecha;
const sumarDias = (fecha: string, dias: number) => fechaIso(new Date(fechaDb(fecha).getTime() + dias * 86_400_000));

/** Vista de un pedido. Sin `conCelular` se omite el celular del cliente (pedidos de otras sucursales). */
export function vistaPedido(pedido: FilaPedido, conCelular = true) {
  const pagado = (tipo: TipoPagoPedidoAnticipado) => pedido.pagos.filter((p) => p.tipo === tipo).reduce((suma, p) => suma.add(p.monto), D(0));
  return {
    id: pedido.id, uuid: pedido.uuid, sucursal: pedido.sucursal, estado: pedido.estado,
    clienteNombre: pedido.clienteNombre, clienteCelular: conCelular ? pedido.clienteCelular : null,
    fechaEntrega: fechaIso(pedido.fechaEntrega), nota: pedido.nota,
    total: pedido.total.toFixed(2), anticipo: pedido.anticipo.toFixed(2), resto: pedido.total.sub(pedido.anticipo).toFixed(2), kgNatas: pedido.kgNatas.toFixed(3),
    creadoPor: pedido.creadoPor, createdAt: pedido.createdAt,
    revisadoPor: pedido.revisadoPor, revisadoAt: pedido.revisadoAt, motivoRechazo: pedido.motivoRechazo, traspasoId: pedido.traspasoId,
    entregadoPor: pedido.entregadoPor, entregadoAt: pedido.entregadoAt,
    canceladoPor: pedido.canceladoPor, canceladoAt: pedido.canceladoAt, motivoCancelacion: pedido.motivoCancelacion,
    anticipoDevuelto: pagado('DEVOLUCION').gt(0),
    detalles: pedido.detalles.map((d) => ({
      productoId: d.productoId, saborId: d.saborId, producto: d.nombreProducto, sabor: d.nombreSabor, cantidad: d.cantidad,
      precioUnitario: d.precioUnitario.toFixed(2), importe: d.precioUnitario.mul(d.cantidad).toFixed(2),
    })),
    pagos: pedido.pagos.map((p) => ({ tipo: p.tipo, metodo: p.metodo, monto: p.monto.toFixed(2), createdAt: p.createdAt })),
  };
}
export type VistaPedido = ReturnType<typeof vistaPedido>;

/**
 * Pedidos anticipados (fase 7). La sucursal los captura en la tablet con un anticipo de al menos la mitad;
 * producción los ve de inmediato en su calendario y los confirma o rechaza; los envía ligados a un traspaso
 * y la sucursal los entrega cobrando el resto. Las natas tienen cupo diario. Todo requiere internet.
 */
@Injectable()
export class PosPedidosService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, private readonly caja: PosCajaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  private hoy(): string {
    return resolveBusinessDate(undefined, this.timezone, new Date(), 'today').fecha;
  }

  private async cupoNatas(tx: Tx | PrismaService = this.prisma): Promise<Prisma.Decimal> {
    return (await tx.configuracionPedidosAnticipados.findUnique({ where: { id: 1 }, select: { cupoNatasKgDia: true } }))?.cupoNatasKgDia ?? D('1.5');
  }

  private async natasPorDia(desde: string, hasta: string, tx: Tx | PrismaService = this.prisma) {
    const filas = await tx.pedidoAnticipado.groupBy({
      by: ['fechaEntrega'], where: { fechaEntrega: { gte: fechaDb(desde), lte: fechaDb(hasta) }, estado: { in: OCUPAN_CUPO } }, _sum: { kgNatas: true },
    });
    return new Map(filas.map((f) => [fechaIso(f.fechaEntrega), f._sum.kgNatas ?? D(0)]));
  }

  private validarRango(desde: string, hasta: string) {
    if (!fechaReal(desde) || !fechaReal(hasta) || hasta < desde) throw new BadRequestException('El rango de fechas no es válido');
    if (fechaDb(hasta).getTime() - fechaDb(desde).getTime() > RANGO_MAXIMO * 86_400_000) throw new BadRequestException(`Consulta como máximo ${RANGO_MAXIMO} días`);
  }

  /**
   * Calendario de pedidos de todas las sucursales entre dos fechas, con el cupo de natas de cada día. El celular
   * del cliente solo se incluye en los pedidos de `sucursalId` (tablet) o, en el ERP, para administradores.
   */
  async calendario(desde: string, hasta: string, celularDe: { sucursalId: number } | { todos: boolean }) {
    this.validarRango(desde, hasta);
    const [pedidos, natas, cupo, pendientes] = await Promise.all([
      this.prisma.pedidoAnticipado.findMany({
        where: { fechaEntrega: { gte: fechaDb(desde), lte: fechaDb(hasta) } }, select: selectPedido, orderBy: [{ fechaEntrega: 'asc' }, { id: 'asc' }],
      }),
      this.natasPorDia(desde, hasta),
      this.cupoNatas(),
      this.prisma.pedidoAnticipado.count({ where: { estado: 'PENDIENTE' } }),
    ]);
    const dias = [];
    for (let fecha = desde; fecha <= hasta; fecha = sumarDias(fecha, 1)) {
      const usados = natas.get(fecha) ?? D(0);
      dias.push({ fecha, natasKg: usados.toFixed(3), natasLibresKg: Prisma.Decimal.max(cupo.sub(usados), 0).toFixed(3), pedidos: pedidos.filter((p) => fechaIso(p.fechaEntrega) === fecha).length });
    }
    return {
      hoy: this.hoy(), cupoNatasKgDia: cupo.toFixed(3), pendientesDeConfirmar: pendientes, dias,
      pedidos: pedidos.map((p) => vistaPedido(p, 'todos' in celularDe ? celularDe.todos : p.sucursal.id === celularDe.sucursalId)),
    };
  }

  /** Pedidos de la sucursal que la cajera tiene que atender: listos para entregar o rechazados con anticipo por devolver. */
  async porAtender(sucursalId: number) {
    const pedidos = await this.prisma.pedidoAnticipado.findMany({
      where: { sucursalId, OR: [{ estado: 'EN_SUCURSAL' }, { estado: 'RECHAZADO', pagos: { none: { tipo: 'DEVOLUCION' } } }] },
      select: selectPedido, orderBy: [{ fechaEntrega: 'asc' }, { id: 'asc' }],
    });
    return { pedidos: pedidos.map((p) => vistaPedido(p)) };
  }

  /** Productos que se pueden pedir con el precio de la sucursal y todos los sabores activos. */
  async catalogo(terminal: TerminalAutenticada) {
    const [productos, sabores, cupo] = await Promise.all([
      this.prisma.productoPos.findMany({
        where: { activo: true, pedidoAnticipado: true },
        select: { id: true, nombre: true, categoria: { select: { nombre: true } }, requiereSabor: true, kgNatas: true, orden: true, ...conPrecio(terminal.sucursal.id) },
        orderBy: [{ categoria: { orden: 'asc' } }, { orden: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.sabor.findMany({ where: { activo: true }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } }),
      this.cupoNatas(),
    ]);
    return {
      // Producción entrega en un máximo de 48 horas: la tablet propone pasado mañana; el cliente puede pedir otra fecha.
      hoy: this.hoy(), primeraFecha: sumarDias(this.hoy(), 1), fechaSugerida: sumarDias(this.hoy(), DIAS_ENTREGA), ultimaFecha: sumarDias(this.hoy(), DIAS_MAXIMOS), cupoNatasKgDia: cupo.toFixed(3), sabores,
      productos: productos.map(({ preciosSucursal, precioBase, precioIgualA, kgNatas, categoria, ...p }) => ({ ...p, categoria: categoria.nombre, precio: precioEnSucursal({ preciosSucursal, precioBase, precioIgualA }).toFixed(2), kgNatas: kgNatas?.toFixed(3) ?? null })),
    };
  }

  private async leer(id: number, tx: Tx | PrismaService = this.prisma) {
    return tx.pedidoAnticipado.findUniqueOrThrow({ where: { id }, select: selectPedido });
  }

  /** Bloquea el pedido para la transacción y verifica que sea de la sucursal indicada (si se indica). */
  private async bloquear(tx: Tx, id: number, sucursalId?: number) {
    const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "PedidoAnticipado" WHERE id = ${id} FOR UPDATE`;
    if (!filas.length) throw new NotFoundException('Pedido no encontrado');
    const pedido = await tx.pedidoAnticipado.findUniqueOrThrow({ where: { id }, select: { id: true, sucursalId: true, estado: true, total: true, anticipo: true, pagos: { select: { tipo: true } } } });
    if (sucursalId !== undefined && pedido.sucursalId !== sucursalId) throw new NotFoundException('Pedido no encontrado en esta sucursal');
    return pedido;
  }

  private evento(tx: Tx, actorId: number, accion: string, ruta: string, metadata: Record<string, unknown>, requestId?: string) {
    return tx.eventoAuditoria.create({ data: { actorUsuarioId: actorId, accion, ruta, metodo: 'POST', resultado: 'SUCCESS', requestId, metadata: metadata as Prisma.InputJsonValue } });
  }

  // ---- Tablet ------------------------------------------------------------------

  /** Captura un pedido con su anticipo (entra al corte del turno abierto). Idempotente por uuid. */
  async crear(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: CrearPedidoDto, requestId?: string) {
    const previo = await this.prisma.pedidoAnticipado.findUnique({ where: { uuid: data.uuid }, select: { id: true, terminalId: true } });
    if (previo) {
      if (previo.terminalId !== terminal.id) throw new ConflictException('El identificador del pedido ya existe en otra terminal');
      return { pedido: vistaPedido(await this.leer(previo.id)), duplicado: true };
    }
    const hoy = this.hoy();
    if (!fechaReal(data.fechaEntrega)) throw new BadRequestException('La fecha de entrega no existe en el calendario');
    if (data.fechaEntrega <= hoy || data.fechaEntrega > sumarDias(hoy, DIAS_MAXIMOS)) {
      throw new BadRequestException(`La fecha de entrega debe ser a partir de mañana y dentro de ${DIAS_MAXIMOS} días`);
    }
    const claves = data.detalles.map((d) => `${d.productoId}:${d.saborId ?? 0}`);
    if (new Set(claves).size !== claves.length) throw new BadRequestException('No repitas el mismo producto y sabor en el pedido');
    const productoIds = [...new Set(data.detalles.map((d) => d.productoId))];
    const saborIds = [...new Set(data.detalles.flatMap((d) => (d.saborId ? [d.saborId] : [])))];
    const [productos, sabores] = await Promise.all([
      this.prisma.productoPos.findMany({
        where: { id: { in: productoIds } },
        select: { id: true, nombre: true, activo: true, pedidoAnticipado: true, requiereSabor: true, kgNatas: true, ...conPrecio(terminal.sucursal.id) },
      }),
      this.prisma.sabor.findMany({ where: { id: { in: saborIds }, activo: true }, select: { id: true, nombre: true } }),
    ]);
    let total = D(0);
    let kgNatas = D(0);
    const renglones = data.detalles.map((d) => {
      const producto = productos.find((p) => p.id === d.productoId);
      if (!producto?.activo || !producto.pedidoAnticipado) throw new ConflictException('Un producto del pedido ya no se puede pedir. Actualiza el catálogo.');
      const sabor = d.saborId ? sabores.find((s) => s.id === d.saborId) : undefined;
      if (producto.requiereSabor && !sabor) throw new BadRequestException(`Elige un sabor activo para ${producto.nombre}`);
      if (!producto.requiereSabor && d.saborId) throw new BadRequestException(`${producto.nombre} no lleva sabor`);
      const precio = precioEnSucursal(producto);
      if (!precio.equals(D(d.precioUnitario))) throw new ConflictException(`El precio de ${producto.nombre} cambió a $${precio.toFixed(2)}. Actualiza el catálogo.`);
      total = total.add(precio.mul(d.cantidad));
      if (producto.kgNatas) kgNatas = kgNatas.add(producto.kgNatas.mul(d.cantidad));
      return {
        productoId: producto.id, saborId: sabor?.id ?? null, nombreProducto: producto.nombre, nombreSabor: sabor?.nombre ?? null,
        cantidad: d.cantidad, precioUnitario: precio, kgNatasUnidad: producto.kgNatas,
      };
    });
    if (total.lte(0)) throw new BadRequestException('El pedido debe tener un total mayor a cero');
    const anticipo = D(data.anticipo.monto);
    if (anticipo.mul(2).lt(total) || anticipo.gt(total)) {
      throw new BadRequestException(`El anticipo debe ser de $${total.div(2).toDecimalPlaces(2, Prisma.Decimal.ROUND_UP).toFixed(2)} (la mitad) a $${total.toFixed(2)}`);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const turno = await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
        if (kgNatas.gt(0)) {
          // El cupo de natas se valida con un candado global para que dos sucursales no tomen el mismo kilo.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pedidos-anticipados-natas'))`;
          const cupo = await this.cupoNatas(tx);
          const usados = (await this.natasPorDia(data.fechaEntrega, data.fechaEntrega, tx)).get(data.fechaEntrega) ?? D(0);
          if (usados.add(kgNatas).gt(cupo)) {
            throw new ConflictException(`Ya no hay cupo de natas para el ${data.fechaEntrega}: quedan ${Prisma.Decimal.max(cupo.sub(usados), 0).toFixed(3)} kg y el pedido lleva ${kgNatas.toFixed(3)} kg. Elige otro día.`);
          }
        }
        const pedido = await tx.pedidoAnticipado.create({
          data: {
            uuid: data.uuid, sucursalId: terminal.sucursal.id, terminalId: terminal.id, turnoCajaId: turno.id, creadoPorId: cajera.id,
            clienteNombre: data.clienteNombre.trim(), clienteCelular: data.clienteCelular, fechaEntrega: fechaDb(data.fechaEntrega),
            nota: data.nota?.trim() || null, total, anticipo, kgNatas,
            detalles: { createMany: { data: renglones } },
            pagos: { create: { turnoCajaId: turno.id, usuarioId: cajera.id, tipo: 'ANTICIPO', metodo: data.anticipo.metodo, monto: anticipo } },
          },
          select: { id: true },
        });
        await this.evento(tx, cajera.id, 'POS_PREORDER_CREATED', '/api/pos/terminal/pedidos', { pedidoId: pedido.id, terminalId: terminal.id, turnoId: turno.id }, requestId);
        await recordMutationSucceededInTransaction(tx);
        return { pedido: vistaPedido(await this.leer(pedido.id, tx)), duplicado: false };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const otro = await this.prisma.pedidoAnticipado.findUnique({ where: { uuid: data.uuid }, select: { id: true } });
        if (otro) return { pedido: vistaPedido(await this.leer(otro.id)), duplicado: true };
      }
      throw error;
    }
  }

  private pagosValidos(pagos: PagoPedidoDto[], esperado: Prisma.Decimal) {
    const metodos = pagos.map((p) => p.metodo);
    if (new Set(metodos).size !== metodos.length) throw new BadRequestException('Registra un solo pago por método');
    if (pagos.some((p) => D(p.monto).lte(0))) throw new BadRequestException('Cada pago debe ser mayor a cero');
    const suma = pagos.reduce((total, p) => total.add(D(p.monto)), D(0));
    if (!suma.equals(esperado)) throw new BadRequestException(`Los pagos deben sumar el resto: $${esperado.toFixed(2)}`);
  }

  /** Entrega el pedido que llegó a la sucursal cobrando el resto. */
  async entregar(terminal: TerminalAutenticada, cajera: AuthenticatedUser, id: number, data: EntregarPedidoDto, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const turno = await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
      const pedido = await this.bloquear(tx, id, terminal.sucursal.id);
      if (pedido.estado === 'ENTREGADO') throw new ConflictException('El pedido ya se entregó');
      if (pedido.estado !== 'EN_SUCURSAL') throw new ConflictException('El pedido todavía no llega a la sucursal; se entrega cuando se recibe su traspaso');
      const resto = pedido.total.sub(pedido.anticipo);
      this.pagosValidos(data.pagos, resto);
      if (data.pagos.length) {
        await tx.pagoPedidoAnticipado.createMany({ data: data.pagos.map((p) => ({
          pedidoId: id, turnoCajaId: turno.id, usuarioId: cajera.id, tipo: 'LIQUIDACION' as const, metodo: p.metodo as MetodoPagoPos, monto: D(p.monto),
        })) });
      }
      await tx.pedidoAnticipado.update({ where: { id }, data: { estado: 'ENTREGADO', entregadoPorId: cajera.id, entregadoAt: new Date() } });
      await this.evento(tx, cajera.id, 'POS_PREORDER_DELIVERED', `/api/pos/terminal/pedidos/${id}/entrega`, { pedidoId: id, turnoId: turno.id }, requestId);
      await recordMutationSucceededInTransaction(tx);
      return { pedido: vistaPedido(await this.leer(id, tx)) };
    });
  }

  /** Devuelve en efectivo el anticipo (sale del efectivo del turno abierto; no puede exceder lo esperado). */
  private async devolver(tx: Tx, pedidoId: number, anticipo: Prisma.Decimal, turnoId: number, cajeraId: number) {
    const esperado = D((await this.caja.resumen(turnoId, tx)).efectivoEsperado);
    if (anticipo.gt(esperado)) throw new ConflictException(`No hay suficiente efectivo en la caja para devolver $${anticipo.toFixed(2)}`);
    await tx.pagoPedidoAnticipado.create({ data: { pedidoId, turnoCajaId: turnoId, usuarioId: cajeraId, tipo: 'DEVOLUCION', metodo: 'EFECTIVO', monto: anticipo } });
  }

  /** El cliente cancela: con motivo y autorización de administrador; el anticipo se devuelve en efectivo. */
  async cancelar(terminal: TerminalAutenticada, cajera: AuthenticatedUser, id: number, data: CancelarPedidoDto, requestId?: string) {
    const actual = await this.prisma.pedidoAnticipado.findUnique({ where: { id }, select: { sucursalId: true, estado: true } });
    if (!actual || actual.sucursalId !== terminal.sucursal.id) throw new NotFoundException('Pedido no encontrado en esta sucursal');
    if (!['PENDIENTE', 'CONFIRMADO', 'EN_CAMINO', 'EN_SUCURSAL'].includes(actual.estado)) throw new ConflictException('Este pedido ya no se puede cancelar');
    const admin = await this.caja.autorizar(terminal, data.autorizacion, 'cancelacion-pedido', requestId);
    return this.prisma.$transaction(async (tx) => {
      const turno = await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
      const pedido = await this.bloquear(tx, id, terminal.sucursal.id);
      if (!['PENDIENTE', 'CONFIRMADO', 'EN_CAMINO', 'EN_SUCURSAL'].includes(pedido.estado)) throw new ConflictException('Este pedido ya no se puede cancelar');
      await this.devolver(tx, id, pedido.anticipo, turno.id, cajera.id);
      await tx.pedidoAnticipado.update({ where: { id }, data: {
        estado: 'CANCELADO', canceladoPorId: cajera.id, canceladoAt: new Date(), motivoCancelacion: data.motivo.trim(), cancelacionAutorizadaPorId: admin.id,
      } });
      await this.evento(tx, cajera.id, 'POS_PREORDER_CANCELLED', `/api/pos/terminal/pedidos/${id}/cancelacion`, { pedidoId: id, turnoId: turno.id, autorizadoPorId: admin.id }, requestId);
      await recordMutationSucceededInTransaction(tx);
      return { pedido: vistaPedido(await this.leer(id, tx)), efectivoDevuelto: pedido.anticipo.toFixed(2), autorizadoPor: admin.nombre };
    });
  }

  /** Producción rechazó el pedido: la cajera devuelve el anticipo en efectivo (sin autorización). */
  async devolverAnticipo(terminal: TerminalAutenticada, cajera: AuthenticatedUser, id: number, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const turno = await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
      const pedido = await this.bloquear(tx, id, terminal.sucursal.id);
      if (pedido.estado !== 'RECHAZADO') throw new ConflictException('Solo se devuelve aquí el anticipo de un pedido rechazado por producción');
      if (pedido.pagos.some((p) => p.tipo === 'DEVOLUCION')) throw new ConflictException('El anticipo ya se devolvió');
      await this.devolver(tx, id, pedido.anticipo, turno.id, cajera.id);
      await this.evento(tx, cajera.id, 'POS_PREORDER_REFUNDED', `/api/pos/terminal/pedidos/${id}/devolucion`, { pedidoId: id, turnoId: turno.id }, requestId);
      await recordMutationSucceededInTransaction(tx);
      return { pedido: vistaPedido(await this.leer(id, tx)), efectivoDevuelto: pedido.anticipo.toFixed(2) };
    });
  }

  // ---- Producción (ERP) ------------------------------------------------------------

  async confirmar(id: number, actor: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const pedido = await this.bloquear(tx, id);
      if (pedido.estado !== 'PENDIENTE') throw new ConflictException('Solo se confirma un pedido pendiente');
      await tx.pedidoAnticipado.update({ where: { id }, data: { estado: 'CONFIRMADO', revisadoPorId: actor.id, revisadoAt: new Date() } });
      await recordMutationSucceededInTransaction(tx);
      return vistaPedido(await this.leer(id, tx));
    });
  }

  async rechazar(id: number, motivo: string, actor: AuthenticatedUser) {
    const limpio = motivo.trim();
    if (limpio.length < 3 || limpio.length > 300) throw new BadRequestException('Escribe el motivo del rechazo (3 a 300 caracteres)');
    return this.prisma.$transaction(async (tx) => {
      const pedido = await this.bloquear(tx, id);
      if (pedido.estado !== 'PENDIENTE' && pedido.estado !== 'CONFIRMADO') throw new ConflictException('Solo se rechaza un pedido pendiente o confirmado que no se ha enviado');
      await tx.pedidoAnticipado.update({ where: { id }, data: { estado: 'RECHAZADO', revisadoPorId: actor.id, revisadoAt: new Date(), motivoRechazo: limpio } });
      await recordMutationSucceededInTransaction(tx);
      return vistaPedido(await this.leer(id, tx));
    });
  }

  async configuracion() {
    return { cupoNatasKgDia: (await this.cupoNatas()).toFixed(3) };
  }

  async configurar(cupoNatasKgDia: string) {
    const cupo = D(cupoNatasKgDia);
    await this.prisma.$transaction(async (tx) => {
      await tx.configuracionPedidosAnticipados.upsert({ where: { id: 1 }, create: { id: 1, cupoNatasKgDia: cupo }, update: { cupoNatasKgDia: cupo } });
      await recordMutationSucceededInTransaction(tx);
    });
    return this.configuracion();
  }

  /** Número de pedidos por confirmar, para el aviso de producción en el ERP. */
  async pendientes() {
    return { pendientesDeConfirmar: await this.prisma.pedidoAnticipado.count({ where: { estado: 'PENDIENTE' } }) };
  }
}
