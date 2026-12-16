import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { MetodoPagoPos, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { litrosDeRenglones, registrarVenta } from '../inventario-sucursales/inventario-vivo.ledger.js';
import { hielitosDe, piezasDeRenglones, recetasDe, registrarVentaInsumos } from '../insumos/insumos-sucursal.ledger.js';
import { formatoFolio } from './folio.js';
import { PosCajaService } from './pos-caja.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import type { RegistrarVentaDto } from './dto.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';
import { CARGO_CAMBIO_REGALO, calcularPromociones, regalosGanados, type DescuentoPromocion, type UnidadVendida } from './promocion.js';
import { promocionesVigentes } from './pos-promociones.service.js';
import { resolveBusinessDate } from '../produccion/business-date.js';
import { huellaRenglones } from './descuento-manual.js';

const D = (valor: string | number) => new Prisma.Decimal(valor);
const MARGEN_FUTURO_MS = 5 * 60 * 1000;
const ANTIGUEDAD_MAXIMA_MS = 24 * 60 * 60 * 1000;
/** Ventas hechas sin internet: se aceptan hasta 7 días después. */
const ANTIGUEDAD_DIFERIDA_MS = 7 * 24 * 60 * 60 * 1000;

export type Diferencia = { tipo: 'PRECIO' | 'PRODUCTO_INACTIVO' | 'SABOR' | 'REGALO' | 'PROMOCION' | 'DESCUENTO' | 'FOLIO'; detalle: string };

/**
 * `tolerante`: la venta ya ocurrió (vino de la cola de la tablet), así que no se
 * rechaza por cambios de catálogo: se registra tal como se cobró y se anotan las
 * diferencias. Los errores de estructura (pagos que no suman, sabor faltante) sí se rechazan.
 */
type DesgloseNuevo = { promocionId: number; nombrePromocion: string; unidades: number; descuento: Prisma.Decimal };
const centavos = (valor: number) => (valor / 100).toFixed(2);

type DetalleNuevo = {
  renglon: number; productoId: number; nombreProducto: string; saborId: number | null; nombreSabor: string | null;
  saborId2: number | null; nombreSabor2: string | null; cantidad: number; precioUnitario: Prisma.Decimal; importe: Prisma.Decimal; esRegalo: boolean;
};

export type OpcionesVenta = { tolerante?: boolean; turnoUuid?: string; sinConexion?: boolean };

export { formatoFolio };

type VentaGuardada = Prisma.VentaPosGetPayload<{ select: { id: true; uuid: true; terminalId: true; consecutivo: true; total: true; descuento: true; cambio: true; vendidaAt: true } }>;

function vista(venta: VentaGuardada, duplicada: boolean) {
  return {
    id: venta.id, uuid: venta.uuid, consecutivo: venta.consecutivo, folio: formatoFolio(venta.terminalId, venta.consecutivo),
    total: venta.total.toFixed(2), descuento: venta.descuento.toFixed(2), cambio: venta.cambio.toFixed(2), vendidaAt: venta.vendidaAt, duplicada,
  };
}

const selectVenta = { id: true, uuid: true, terminalId: true, consecutivo: true, total: true, descuento: true, cambio: true, vendidaAt: true } as const;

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

  async registrar(terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: RegistrarVentaDto, requestId?: string, opciones: OpcionesVenta = {}) {
    const tolerante = Boolean(opciones.tolerante);
    const diferencias: Diferencia[] = [];
    const previa = await this.prisma.ventaPos.findUnique({ where: { uuid: data.uuid }, select: selectVenta });
    if (previa) {
      if (previa.terminalId !== terminal.id) throw new ConflictException('El identificador de la venta ya existe en otra terminal');
      return vista(previa, true);
    }

    const vendidaAt = new Date(data.vendidaAt);
    const ahora = Date.now();
    if (Number.isNaN(vendidaAt.getTime()) || vendidaAt.getTime() > ahora + MARGEN_FUTURO_MS || vendidaAt.getTime() < ahora - (tolerante ? ANTIGUEDAD_DIFERIDA_MS : ANTIGUEDAD_MAXIMA_MS)) {
      throw new BadRequestException('La fecha de la venta no es válida; revisa la hora de la tablet');
    }
    if (!data.renglones.length) throw new BadRequestException('La venta no tiene productos');
    if (!data.pagos.length) throw new BadRequestException('La venta no tiene pagos');

    const productoIds = [...new Set(data.renglones.map((renglon) => renglon.productoId))];
    const [productos, surtido] = await Promise.all([
      this.prisma.productoPos.findMany({
        where: { id: { in: productoIds } },
        select: {
          id: true, nombre: true, categoriaId: true, activo: true, ventaMostrador: true, requiereSabor: true, precioBase: true,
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
    // En modo tolerante, los sabores fuera del surtido se registran igual (existen en el catálogo).
    const saboresFuera = tolerante
      ? await this.prisma.sabor.findMany({
        where: { id: { in: data.renglones.flatMap((r) => [r.saborId, r.saborId2].filter((id): id is number => id !== undefined && !saborPorId.has(id))) } },
        select: { id: true, nombre: true },
      })
      : [];
    const saborFueraPorId = new Map(saboresFuera.map((sabor) => [sabor.id, sabor]));
    const anotar = (diferencia: Diferencia, mensajeEstricto: string) => {
      if (!tolerante) throw new ConflictException(mensajeEstricto);
      diferencias.push(diferencia);
    };

    let total = D(0);
    let unidadesQueCuentan = 0;
    let regalos = 0;
    const unidadesPromocion: UnidadVendida[] = [];
    const detalles: DetalleNuevo[] = data.renglones.map((renglon, index) => {
      const producto = productoPorId.get(renglon.productoId);
      if (!producto) throw new BadRequestException(`El producto ${renglon.productoId} no existe`);
      if (!producto.activo || !producto.ventaMostrador) anotar({ tipo: 'PRODUCTO_INACTIVO', detalle: producto.nombre }, 'Un producto del ticket ya no está a la venta. Actualiza el catálogo.');
      const precio = D(renglon.precioUnitario);
      let sabor: { id: number; nombre: string } | undefined;
      let sabor2: { id: number; nombre: string } | undefined;
      const saborDelSurtido = (saborId: number) => {
        const delSurtido = saborPorId.get(saborId);
        if (delSurtido) return delSurtido;
        if (!tolerante) throw new ConflictException('Un sabor del ticket ya no se vende en esta sucursal. Actualiza el catálogo.');
        const fuera = saborFueraPorId.get(saborId);
        if (!fuera) throw new BadRequestException(`El sabor ${saborId} no existe`);
        diferencias.push({ tipo: 'SABOR', detalle: `${fuera.nombre} ya no se vende en la sucursal` });
        return fuera;
      };
      if (renglon.esRegalo) {
        if (renglon.saborId !== undefined || renglon.saborId2 !== undefined) throw new BadRequestException('El regalo no lleva sabor');
        const precioRegalo = producto.regaloPredeterminado ? D(0) : producto.canjeableComoRegalo ? D(CARGO_CAMBIO_REGALO) : null;
        if (!precioRegalo) {
          if (!tolerante) throw new BadRequestException(`${producto.nombre} no puede darse como regalo`);
          diferencias.push({ tipo: 'REGALO', detalle: `${producto.nombre} ya no es regalo de la promoción` });
        } else if (!precio.equals(precioRegalo)) {
          anotar({ tipo: 'REGALO', detalle: `${producto.nombre}: cobrado ${precio.toFixed(2)}, vigente ${precioRegalo.toFixed(2)}` }, 'El precio del regalo no coincide. Actualiza el catálogo.');
        }
        regalos += renglon.cantidad;
      } else {
        const vigente = producto.preciosSucursal[0]?.precio ?? producto.precioBase;
        if (!precio.equals(vigente)) {
          anotar({ tipo: 'PRECIO', detalle: `${producto.nombre}: cobrado ${precio.toFixed(2)}, vigente ${vigente.toFixed(2)}` }, `El precio de ${producto.nombre} cambió. Actualiza el catálogo.`);
        }
        if (producto.requiereSabor) {
          if (renglon.saborId === undefined) throw new BadRequestException(`Elige el sabor de ${producto.nombre}`);
          if (renglon.saborId2 === renglon.saborId) throw new BadRequestException('Mitad y mitad lleva dos sabores distintos');
          sabor = saborDelSurtido(renglon.saborId);
          if (renglon.saborId2 !== undefined) sabor2 = saborDelSurtido(renglon.saborId2);
        } else if (renglon.saborId !== undefined || renglon.saborId2 !== undefined) {
          throw new BadRequestException(`${producto.nombre} no lleva sabor`);
        }
        if (producto.cuentaParaRegalo) unidadesQueCuentan += renglon.cantidad;
        const precioCentavos = precio.mul(100).toNumber();
        for (let i = 0; i < renglon.cantidad; i += 1) unidadesPromocion.push({ productoId: producto.id, categoriaId: producto.categoriaId, precioCentavos });
      }
      const importe = precio.mul(renglon.cantidad);
      total = total.add(importe);
      return {
        renglon: index + 1, productoId: producto.id, nombreProducto: producto.nombre, saborId: sabor?.id ?? null, nombreSabor: sabor?.nombre ?? null,
        saborId2: sabor2?.id ?? null, nombreSabor2: sabor2?.nombre ?? null, cantidad: renglon.cantidad, precioUnitario: precio, importe, esRegalo: renglon.esRegalo,
      };
    });
    if (regalos > regalosGanados(unidadesQueCuentan)) {
      if (!tolerante) throw new BadRequestException('El ticket tiene más regalos de los que corresponden a la promoción');
      diferencias.push({ tipo: 'REGALO', detalle: `${regalos} regalos para ${unidadesQueCuentan} unidades que suman` });
    }
    const descuento = D(data.descuento ?? '0');
    let desglose: DesgloseNuevo[] = [];
    let solicitudDescuento: { id: number; turnoId: number } | null = null;
    if (data.descuentoManualUuid) {
      // Descuento manual aprobado en el ERP: reemplaza las promociones y lo usa una sola venta del mismo turno con los
      // mismos renglones. Sin internet (cola) se registra tal como se cobró si ya no coincide.
      solicitudDescuento = await this.descuentoManual(terminal, cajera, data, descuento, anotar);
    } else {
      desglose = await this.promociones(terminal, data, vendidaAt, descuento, unidadesPromocion, anotar);
    }
    if (descuento.gte(total)) throw new BadRequestException('El descuento no puede ser igual o mayor que el ticket');
    total = total.sub(descuento);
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

    let consecutivo = data.consecutivo;
    for (let intento = 0; ; intento += 1) {
      try {
        return await this.guardar(terminal, cajera, data, requestId, opciones, {
          consecutivo, vendidaAt, total, descuento, efectivoRecibido, cambio, detalles, diferencias, desglose, solicitudDescuento,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const target = String(error.meta?.target ?? '');
          const repetida = await this.prisma.ventaPos.findUnique({ where: { uuid: data.uuid }, select: selectVenta });
          if (repetida?.terminalId === terminal.id) return vista(repetida, true);
          if (target.includes('solicitudDescuentoId')) throw new ConflictException('El descuento autorizado ya se usó en otra venta');
          if (target.includes('consecutivo')) {
            const ultimo = await this.ultimoConsecutivo(terminal.id);
            // Una venta hecha sin internet ya imprimió su folio: se registra con el siguiente libre y se anota.
            if (tolerante && intento < 3) {
              if (!diferencias.some((d) => d.tipo === 'FOLIO')) diferencias.push({ tipo: 'FOLIO', detalle: `Folio impreso ${formatoFolio(terminal.id, data.consecutivo)} ya existía` });
              consecutivo = ultimo + 1;
              continue;
            }
            throw new ConflictException({ message: 'El folio ya se usó en esta caja', ultimoConsecutivo: ultimo });
          }
        }
        throw error;
      }
    }
  }

  /**
   * Promociones del catálogo vigentes el día local de la venta (hora de la tablet): la tablet envía lo que descontó
   * por promoción y el servidor lo compara con su cálculo. Devuelve el desglose tal como se cobró.
   */
  private async promociones(
    terminal: TerminalAutenticada, data: RegistrarVentaDto, vendidaAt: Date, descuento: Prisma.Decimal, unidadesPromocion: UnidadVendida[],
    anotar: (diferencia: Diferencia, mensajeEstricto: string) => void,
  ): Promise<DesgloseNuevo[]> {
    const fecha = resolveBusinessDate(undefined, this.caja.timezone, vendidaAt, 'today').fecha;
    const vigentes = await promocionesVigentes(this.prisma, terminal.sucursal.id, fecha);
    const calculado = calcularPromociones(unidadesPromocion, vigentes);
    const vigente = calculado.porPromocion.map((p) => ({ promocionId: p.promocionId, unidades: p.unidades, descuento: centavos(p.descuentoCentavos) }));
    let enviado = data.promociones ?? [];
    // La app anterior manda el descuento sin desglose: si coincide con el vigente se guarda el desglose del servidor;
    // si no, queda la diferencia (en línea se rechaza) y la venta sin desglose.
    const sinDesglose = data.promociones === undefined && descuento.gt(0) && !descuento.equals(D(centavos(calculado.totalCentavos)));
    if (data.promociones === undefined && descuento.gt(0) && !sinDesglose) enviado = vigente;
    const sumaEnviada = enviado.reduce((suma, p) => suma.add(D(p.descuento)), D(0));
    if (!sinDesglose && !sumaEnviada.equals(descuento)) throw new BadRequestException('El desglose de promociones no suma el descuento del ticket');
    if (new Set(enviado.map((p) => p.promocionId)).size !== enviado.length) throw new BadRequestException('No repitas promociones en el desglose');
    const texto = (lista: { promocionId: number; descuento: string }[]) => lista.map((p) => `${p.promocionId}:${D(p.descuento).toFixed(2)}`).sort().join(',');
    if (sinDesglose || texto(enviado) !== texto(vigente)) {
      anotar(
        { tipo: 'PROMOCION', detalle: `Promociones: descontado ${descuento.toFixed(2)}, vigente ${centavos(calculado.totalCentavos)}` },
        'Las promociones del ticket no coinciden. Actualiza el catálogo.',
      );
    }
    return this.desglose(enviado, calculado.porPromocion);
  }

  /** Valida el descuento manual de la venta contra su solicitud aprobada; devuelve la solicitud a ligar (o null si no aplica). */
  private async descuentoManual(
    terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: RegistrarVentaDto, descuento: Prisma.Decimal,
    anotar: (diferencia: Diferencia, mensajeEstricto: string) => void,
  ): Promise<{ id: number; turnoId: number } | null> {
    if (data.promociones?.length) throw new BadRequestException('Una venta con descuento autorizado no lleva promociones');
    const solicitud = await this.prisma.solicitudDescuentoPos.findUnique({
      where: { uuid: data.descuentoManualUuid! },
      select: { id: true, turnoId: true, terminalId: true, solicitadaPorId: true, estado: true, descuento: true, huella: true, venta: { select: { id: true } } },
    });
    if (!solicitud || solicitud.terminalId !== terminal.id) throw new BadRequestException('El descuento autorizado no existe en esta caja');
    let problema: string | null = null;
    if (solicitud.estado !== 'APROBADA') problema = 'El descuento no está aprobado';
    else if (solicitud.venta) problema = 'El descuento autorizado ya se usó en otra venta';
    else if (solicitud.solicitadaPorId !== cajera.id) problema = 'El descuento lo pidió otra persona';
    else if (solicitud.huella !== huellaRenglones(data.renglones)) problema = 'El ticket cambió después de pedir el descuento; pídelo de nuevo';
    else if (!solicitud.descuento.equals(descuento)) problema = `El descuento autorizado es de ${solicitud.descuento.toFixed(2)}`;
    if (problema) {
      anotar({ tipo: 'DESCUENTO', detalle: `${problema}: descontado ${descuento.toFixed(2)}` }, problema);
      return null;
    }
    return { id: solicitud.id, turnoId: solicitud.turnoId };
  }

  /**
   * Desglose a guardar: lo que la tablet cobró por promoción, con el nombre vigente de cada una y las unidades que el
   * servidor le asignó (las que envió la tablet si el servidor no la aplicó).
   */
  private async desglose(enviado: { promocionId: number; unidades: number; descuento: string }[], calculado: DescuentoPromocion[]): Promise<DesgloseNuevo[]> {
    const conDescuento = enviado.filter((p) => D(p.descuento).gt(0));
    if (!conDescuento.length) return [];
    const promociones = await this.prisma.promocionPos.findMany({ where: { id: { in: conDescuento.map((p) => p.promocionId) } }, select: { id: true, nombre: true } });
    const nombre = new Map(promociones.map((p) => [p.id, p.nombre]));
    return conDescuento.map((p) => {
      if (!nombre.has(p.promocionId)) throw new BadRequestException(`La promoción ${p.promocionId} no existe`);
      const servidor = calculado.find((c) => c.promocionId === p.promocionId);
      return { promocionId: p.promocionId, nombrePromocion: nombre.get(p.promocionId)!, unidades: servidor?.unidades ?? p.unidades, descuento: D(p.descuento) };
    });
  }

  private async guardar(
    terminal: TerminalAutenticada, cajera: AuthenticatedUser, data: RegistrarVentaDto, requestId: string | undefined, opciones: OpcionesVenta,
    calculado: {
      consecutivo: number; vendidaAt: Date; total: Prisma.Decimal; descuento: Prisma.Decimal; efectivoRecibido: Prisma.Decimal | null; cambio: Prisma.Decimal;
      detalles: DetalleNuevo[]; diferencias: Diferencia[]; desglose: DesgloseNuevo[]; solicitudDescuento: { id: number; turnoId: number } | null;
    },
  ) {
    const { consecutivo, vendidaAt, total, descuento, efectivoRecibido, cambio, detalles, diferencias, desglose, solicitudDescuento } = calculado;
    return this.prisma.$transaction(async (tx) => {
        const turno = opciones.turnoUuid
          ? await this.caja.turnoPorUuidBloqueado(tx, terminal.id, opciones.turnoUuid, cajera.id)
          : await this.caja.turnoPropioBloqueado(tx, terminal.id, cajera.id);
        if (solicitudDescuento && solicitudDescuento.turnoId !== turno.id) throw new ConflictException('El descuento autorizado es de otro turno');
        const venta = await tx.ventaPos.create({
          data: {
            uuid: data.uuid, terminalId: terminal.id, sucursalId: terminal.sucursal.id, usuarioId: cajera.id, consecutivo, turnoId: turno.id,
            sinConexion: Boolean(opciones.sinConexion), diferencias: diferencias.length ? diferencias : Prisma.DbNull,
            vendidaAt, total, descuento, efectivoRecibido, cambio, versionCatalogo: data.versionCatalogo,
            detalles: { create: detalles },
            descuentosPromocion: { create: desglose },
            solicitudDescuentoId: solicitudDescuento?.id ?? null,
            pagos: { create: data.pagos.map((pago) => ({ metodo: pago.metodo as MetodoPagoPos, monto: D(pago.monto) })) },
          },
          select: selectVenta,
        });
        const productos = await tx.productoPos.findMany({ where: { id: { in: [...new Set(detalles.map((d) => d.productoId))] } }, select: { id: true, litrosYogurt: true } });
        await registrarVenta(tx, { id: venta.id, sucursalId: terminal.sucursal.id, vendidaAt },
          litrosDeRenglones(detalles, new Map(productos.map((p) => [p.id, p.litrosYogurt]))));
        // Insumos por la receta de cada producto (fase B); los regalos también llevan su receta. Hielitos por sabor.
        const productoIds = [...new Set(detalles.map((d) => d.productoId))];
        await registrarVentaInsumos(tx, { id: venta.id, sucursalId: terminal.sucursal.id, vendidaAt },
          piezasDeRenglones(detalles, await recetasDe(tx, productoIds), await hielitosDe(tx, productoIds)));
        await tx.eventoAuditoria.create({ data: {
          actorUsuarioId: cajera.id, accion: 'POS_SALE_CREATED', ruta: '/api/pos/terminal/ventas', metodo: 'POST', resultado: 'SUCCESS', requestId,
          metadata: { ventaId: venta.id, terminalId: terminal.id, sucursalId: terminal.sucursal.id, ...(opciones.sinConexion ? { sinConexion: true } : {}), ...(diferencias.length ? { diferencias: diferencias.length } : {}) },
        } });
        await recordMutationSucceededInTransaction(tx);
        return { ...vista(venta, false), diferencias };
    });
  }
}
