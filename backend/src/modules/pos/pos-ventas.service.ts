import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { MetodoPagoPos, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { formatoFolio } from './folio.js';
import { PosCajaService } from './pos-caja.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import type { RegistrarVentaDto } from './dto.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';
import { CARGO_CAMBIO_REGALO, regalosGanados } from './promocion.js';

const D = (valor: string | number) => new Prisma.Decimal(valor);
const MARGEN_FUTURO_MS = 5 * 60 * 1000;
const ANTIGUEDAD_MAXIMA_MS = 24 * 60 * 60 * 1000;

export { formatoFolio };

type VentaGuardada = Prisma.VentaPosGetPayload<{ select: { id: true; uuid: true; terminalId: true; consecutivo: true; total: true; cambio: true; vendidaAt: true } }>;

function vista(venta: VentaGuardada, duplicada: boolean) {
  return {
    id: venta.id, uuid: venta.uuid, consecutivo: venta.consecutivo, folio: formatoFolio(venta.terminalId, venta.consecutivo),
    total: venta.total.toFixed(2), cambio: venta.cambio.toFixed(2), vendidaAt: venta.vendidaAt, duplicada,
  };
}

const selectVenta = { id: true, uuid: true, terminalId: true, consecutivo: true, total: true, cambio: true, vendidaAt: true } as const;

/**
 * Registro de ventas de la terminal. La tablet arma el ticket y el servidor lo
 * valida contra el catálogo vigente de la sucursal antes de guardarlo. Reenviar la
 * misma venta (mismo uuid) devuelve la ya registrada sin duplicarla.
 */
@Injectable()
export class PosVentasService {
  constructor(private readonly prisma: PrismaService, private readonly caja: PosCajaService) {}

  async ultimoConsecutivo(terminalId: number): Promise<number> {
    const ultima = await this.prisma.ventaPos.aggregate({ where: { terminalId }, _max: { consecutivo: true } });
    return ultima._max.consecutivo ?? 0;
  }

  async registrar(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: RegistrarVentaDto, requestId?: string) {
    const previa = await this.prisma.ventaPos.findUnique({ where: { uuid: data.uuid }, select: selectVenta });
    if (previa) {
      if (previa.terminalId !== terminal.id) throw new ConflictException('El identificador de la venta ya existe en otra terminal');
      return vista(previa, true);
    }

    const vendidaAt = new Date(data.vendidaAt);
    const ahora = Date.now();
    if (Number.isNaN(vendidaAt.getTime()) || vendidaAt.getTime() > ahora + MARGEN_FUTURO_MS || vendidaAt.getTime() < ahora - ANTIGUEDAD_MAXIMA_MS) {
      throw new BadRequestException('La fecha de la venta no es válida; revisa la hora de la tablet');
    }
    if (!data.renglones.length) throw new BadRequestException('La venta no tiene productos');
    if (!data.pagos.length) throw new BadRequestException('La venta no tiene pagos');

    const productoIds = [...new Set(data.renglones.map((renglon) => renglon.productoId))];
    const [productos, surtido] = await Promise.all([
      this.prisma.productoPos.findMany({
        where: { id: { in: productoIds } },
        select: {
          id: true, nombre: true, activo: true, requiereSabor: true, precioBase: true,
          cuentaParaRegalo: true, regaloPredeterminado: true, canjeableComoRegalo: true,
          preciosSucursal: { where: { sucursalId: terminal.sucursal.id }, select: { precio: true } },
        },
      }),
      this.prisma.stockObjetivoSucursal.findMany({
        where: { sucursalId: terminal.sucursal.id, sabor: { activo: true } },
        select: { sabor: { select: { id: true, nombre: true } } },
      }),
    ]);
    const productoPorId = new Map(productos.map((producto) => [producto.id, producto]));
    const saborPorId = new Map(surtido.map(({ sabor }) => [sabor.id, sabor]));

    let total = D(0);
    let unidadesQueCuentan = 0;
    let regalos = 0;
    const detalles = data.renglones.map((renglon, index) => {
      const producto = productoPorId.get(renglon.productoId);
      if (!producto?.activo) throw new ConflictException('Un producto del ticket ya no está a la venta. Actualiza el catálogo.');
      const precio = D(renglon.precioUnitario);
      let sabor: { id: number; nombre: string } | undefined;
      if (renglon.esRegalo) {
        if (renglon.saborId !== undefined) throw new BadRequestException('El regalo no lleva sabor');
        const precioRegalo = producto.regaloPredeterminado ? D(0) : producto.canjeableComoRegalo ? D(CARGO_CAMBIO_REGALO) : null;
        if (!precioRegalo) throw new BadRequestException(`${producto.nombre} no puede darse como regalo`);
        if (!precio.equals(precioRegalo)) throw new ConflictException('El precio del regalo no coincide. Actualiza el catálogo.');
        regalos += renglon.cantidad;
      } else {
        const vigente = producto.preciosSucursal[0]?.precio ?? producto.precioBase;
        if (!precio.equals(vigente)) throw new ConflictException(`El precio de ${producto.nombre} cambió. Actualiza el catálogo.`);
        if (producto.requiereSabor) {
          if (renglon.saborId === undefined) throw new BadRequestException(`Elige el sabor de ${producto.nombre}`);
          sabor = saborPorId.get(renglon.saborId);
          if (!sabor) throw new ConflictException('Un sabor del ticket ya no se vende en esta sucursal. Actualiza el catálogo.');
        } else if (renglon.saborId !== undefined) {
          throw new BadRequestException(`${producto.nombre} no lleva sabor`);
        }
        if (producto.cuentaParaRegalo) unidadesQueCuentan += renglon.cantidad;
      }
      const importe = precio.mul(renglon.cantidad);
      total = total.add(importe);
      return {
        renglon: index + 1, productoId: producto.id, nombreProducto: producto.nombre, saborId: sabor?.id ?? null, nombreSabor: sabor?.nombre ?? null,
        cantidad: renglon.cantidad, precioUnitario: precio, importe, esRegalo: renglon.esRegalo,
      };
    });
    if (regalos > regalosGanados(unidadesQueCuentan)) throw new BadRequestException('El ticket tiene más regalos de los que corresponden a la promoción');
    if (total.lte(0)) throw new BadRequestException('El total de la venta debe ser mayor a cero');

    const metodos = new Set<string>();
    let pagado = D(0);
    let efectivoRecibido: Prisma.Decimal | null = null;
    let cambio = D(0);
    for (const pago of data.pagos) {
      if (metodos.has(pago.metodo)) throw new BadRequestException('No repitas el método de pago');
      metodos.add(pago.metodo);
      const monto = D(pago.monto);
      if (monto.lte(0)) throw new BadRequestException('Cada pago debe ser mayor a cero');
      pagado = pagado.add(monto);
      if (pago.metodo === 'EFECTIVO') {
        const recibido = pago.recibido === undefined ? monto : D(pago.recibido);
        if (recibido.lt(monto)) throw new BadRequestException('El efectivo recibido es menor al monto cobrado en efectivo');
        efectivoRecibido = recibido;
        cambio = recibido.sub(monto);
      } else if (pago.recibido !== undefined) {
        throw new BadRequestException('Solo el efectivo registra lo recibido');
      }
    }
    if (!pagado.equals(total)) throw new BadRequestException(`Los pagos (${pagado.toFixed(2)}) no suman el total (${total.toFixed(2)})`);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const turno = await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
        const venta = await tx.ventaPos.create({
          data: {
            uuid: data.uuid, terminalId: terminal.id, sucursalId: terminal.sucursal.id, usuarioId: cajera.id, consecutivo: data.consecutivo, turnoId: turno.id,
            vendidaAt, total, efectivoRecibido, cambio, versionCatalogo: data.versionCatalogo,
            detalles: { create: detalles },
            pagos: { create: data.pagos.map((pago) => ({ metodo: pago.metodo as MetodoPagoPos, monto: D(pago.monto) })) },
          },
          select: selectVenta,
        });
        await tx.eventoAuditoria.create({ data: {
          actorUsuarioId: cajera.id, accion: 'POS_SALE_CREATED', ruta: '/api/pos/terminal/ventas', metodo: 'POST', resultado: 'SUCCESS', requestId,
          metadata: { ventaId: venta.id, terminalId: terminal.id, sucursalId: terminal.sucursal.id },
        } });
        await recordMutationSucceededInTransaction(tx);
        return vista(venta, false);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = String(error.meta?.target ?? '');
        const repetida = await this.prisma.ventaPos.findUnique({ where: { uuid: data.uuid }, select: selectVenta });
        if (repetida?.terminalId === terminal.id) return vista(repetida, true);
        if (target.includes('consecutivo')) {
          throw new ConflictException({ message: 'El folio ya se usó en esta caja', ultimoConsecutivo: await this.ultimoConsecutivo(terminal.id) });
        }
      }
      throw error;
    }
  }
}
