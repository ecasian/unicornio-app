import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClaseInsumo, EstadoTraspaso, FormatoTraspaso, Prisma, ResolucionTraspaso, TipoMovimientoInsumo, TipoMovimientoProduccion, TurnoInventarioSucursal } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { LITROS_POR_FORMATO, NOMBRE_FORMATO, litrosDeLinea, lockInventarioProduccion, saldosProduccion } from '../inventario-produccion/inventario-produccion.ledger.js';
import { registrarTraspasoRecibido } from '../inventario-sucursales/inventario-vivo.ledger.js';
import { lockInsumos, saldosInsumos } from '../insumos/insumos.service.js';
import { registrarTraspasoRecibidoInsumos } from '../insumos/insumos-sucursal.ledger.js';
import { verificarPresencia } from '../presencia/presencia.js';
import { DEFAULT_BUSINESS_TIMEZONE, businessCalendarDaysBetween, resolveBusinessDate } from '../produccion/business-date.js';
import { marcarRequisicionesAtendidas, reabrirRequisicionesDeTraspaso, validarRequisicionesDeTraspaso } from '../requisiciones/requisiciones.service.js';
import { CancelarTraspasoDto, EnviarTraspasoDto, RecibirTraspasoDto, ResolverTraspasoDto, TraspasosQueryDto } from './dto.js';

const persona = { select: { id: true, nombre: true } } as const;
const traspasoInclude = {
  sucursal: { select: { id: true, nombre: true } },
  enviadoPor: persona,
  recibidoPor: persona,
  resueltoPor: persona,
  canceladoPor: persona,
  pedidosAnticipados: {
    select: { id: true, clienteNombre: true, fechaEntrega: true, estado: true, detalles: { select: { nombreProducto: true, nombreSabor: true, cantidad: true }, orderBy: { id: 'asc' as const } } },
    orderBy: { id: 'asc' as const },
  },
  detalles: { include: { sabor: { select: { id: true, nombre: true } } }, orderBy: [{ saborId: 'asc' as const }, { formato: 'asc' as const }] },
  insumos: { include: { insumo: { select: { id: true, nombre: true, clase: true } } }, orderBy: { insumoId: 'asc' as const } },
  requisiciones: { select: { id: true, estado: true, notaAtencion: true }, orderBy: { id: 'asc' as const } },
} satisfies Prisma.TraspasoSucursalInclude;
type TraspasoCompleto = Prisma.TraspasoSucursalGetPayload<{ include: typeof traspasoInclude }>;

const clave = (saborId: number, formato: FormatoTraspaso) => `${saborId}:${formato}`;
const notaLimpia = (nota?: string) => (nota?.trim() ? nota.trim() : null);
const DIAS_MAXIMOS_HISTORIAL = 31;
const sumarDias = (fecha: string, dias: number) => {
  const [y, m, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
};

/**
 * Turno de sucursal en que se recibió un traspaso, según el horario vigente de la sucursal: antes del inicio
 * del vespertino es matutino; desde ahí, vespertino. Sin horario configurado no hay turno.
 */
export function turnoDeRecepcion(horarios: { turno: TurnoInventarioSucursal; inicioMinutos: number }[], recibidoAt: Date, timezone: string) {
  const dia = resolveBusinessDate(undefined, timezone, recibidoAt, 'today');
  const vespertino = horarios.find((h) => h.turno === TurnoInventarioSucursal.VESPERTINO);
  if (!vespertino || !horarios.some((h) => h.turno === TurnoInventarioSucursal.MATUTINO)) return { fecha: dia.fecha, turno: null };
  const minuto = (recibidoAt.getTime() - dia.start.getTime()) / 60_000;
  return { fecha: dia.fecha, turno: minuto < vespertino.inicioMinutos ? TurnoInventarioSucursal.MATUTINO : TurnoInventarioSucursal.VESPERTINO };
}

@Injectable()
export class TraspasosService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, @Optional() config?: ConfigService) {
    this.timezone = config?.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async listar(query: TraspasosQueryDto) {
    const traspasos = await this.prisma.traspasoSucursal.findMany({
      where: { estado: query.estado, sucursalId: query.sucursalId },
      include: traspasoInclude, orderBy: { id: 'desc' }, take: 100,
    });
    return traspasos.map((item) => this.serialize(item));
  }

  /** Traspasos pendientes de recibir en una sucursal; los muestra la tablet de esa sucursal. */
  async pendientesDeSucursal(sucursalId: number) {
    const sucursal = await this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { id: true, nombre: true, activo: true } });
    if (!sucursal?.activo) throw new NotFoundException('Sucursal activa no encontrada');
    const traspasos = await this.prisma.traspasoSucursal.findMany({
      where: { sucursalId, estado: EstadoTraspaso.ENVIADO }, include: traspasoInclude, orderBy: { id: 'asc' },
    });
    return { sucursal: { id: sucursal.id, nombre: sucursal.nombre }, traspasos: traspasos.map((item) => this.serialize(item)) };
  }

  /**
   * Historial de traspasos de una sucursal para su tablet (todos los estados), con la fecha y el turno en que
   * se recibió cada uno. Sin saldos de inventario. Rango por días locales, máximo 31; por defecto, los últimos 7.
   */
  async historialDeSucursal(sucursalId: number, desde?: string, hasta?: string) {
    let fin;
    let inicio;
    try {
      fin = resolveBusinessDate(hasta, this.timezone, new Date(), 'today');
      inicio = resolveBusinessDate(desde ?? sumarDias(fin.fecha, -6), this.timezone);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Fecha inválida');
    }
    const dias = businessCalendarDaysBetween(inicio.fecha, fin.fecha);
    if (dias < 0) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final');
    if (dias >= DIAS_MAXIMOS_HISTORIAL) throw new BadRequestException(`Consulta como máximo ${DIAS_MAXIMOS_HISTORIAL} días`);
    const sucursal = await this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { id: true, nombre: true, activo: true } });
    if (!sucursal?.activo) throw new NotFoundException('Sucursal activa no encontrada');
    const ventana = { gte: inicio.start, lt: fin.end };
    const [traspasos, horarios] = await Promise.all([
      this.prisma.traspasoSucursal.findMany({
        where: { sucursalId, OR: [{ enviadoAt: ventana }, { recibidoAt: ventana }] }, include: traspasoInclude, orderBy: { enviadoAt: 'desc' },
      }),
      this.prisma.horarioTurnoSucursal.findMany({ where: { sucursalId }, select: { turno: true, inicioMinutos: true } }),
    ]);
    return {
      sucursal: { id: sucursal.id, nombre: sucursal.nombre }, desde: inicio.fecha, hasta: fin.fecha, timezone: this.timezone,
      traspasos: traspasos.map((item) => ({ ...this.serialize(item), recepcion: item.recibidoAt ? turnoDeRecepcion(horarios, item.recibidoAt, this.timezone) : null })),
    };
  }

  /**
   * Envía un traspaso: descuenta de producción los litros de cada sabor y las piezas de cada insumo; no permite
   * enviar más del saldo. Hielitos, cereales y extras viajan en piezas sin tocar producción (no lleva su inventario).
   */
  async enviar(data: EnviarTraspasoDto, actor: AuthenticatedUser) {
    const claves = data.detalles.map(({ saborId, formato }) => clave(saborId, formato));
    if (new Set(claves).size !== claves.length) throw new BadRequestException('No repitas el mismo sabor y formato en el traspaso');
    const pedidoIds = [...new Set(data.pedidoIds ?? [])];
    const requisicionIds = [...new Set(data.requisicionIds ?? [])];
    const insumos = data.insumos ?? [];
    const insumoIds = insumos.map(({ insumoId }) => insumoId);
    if (new Set(insumoIds).size !== insumoIds.length) throw new BadRequestException('No repitas insumos en el traspaso');
    if (requisicionIds.length && !data.detalles.length && !insumos.length) throw new BadRequestException('Agrega lo que surtes de las requisiciones (yogurt o insumos)');
    if (!data.detalles.length && !pedidoIds.length && !insumos.length) throw new BadRequestException('Agrega al menos un sabor, un insumo o un pedido al traspaso');
    const saborIds = [...new Set(data.detalles.map(({ saborId }) => saborId))];
    return this.prisma.$transaction(async (tx) => {
      // Siempre en este orden: candado de yogurt y luego el de insumos.
      await lockInventarioProduccion(tx);
      await lockInsumos(tx);
      const presencia = await verificarPresencia(tx, data.ubicacion, actor);
      if (data.detalles.length && !(await tx.conteoProduccion.findFirst({ select: { id: true } }))) {
        throw new ConflictException('Producción todavía no registra su conteo inicial. Regístralo en Inventario de producción antes de enviar traspasos.');
      }
      const activos = insumos.length ? await tx.insumo.findMany({ where: { id: { in: insumoIds }, activo: true }, select: { id: true, nombre: true, clase: true } }) : [];
      if (activos.length !== insumoIds.length) throw new BadRequestException('Todos los insumos deben existir y estar activos');
      const deProduccion = new Set(activos.filter((i) => i.clase === ClaseInsumo.INSUMO).map((i) => i.id));
      const insumosProduccion = insumos.filter((i) => deProduccion.has(i.insumoId));
      if (insumosProduccion.length) {
        if (!(await tx.conteoInsumoProduccion.findFirst({ select: { id: true } }))) {
          throw new ConflictException('Producción todavía no registra el conteo inicial de insumos. Regístralo en Producción → Insumos antes de enviar insumos.');
        }
        const saldos = await saldosInsumos(tx, [...deProduccion]);
        const faltan = activos.filter(({ id }) => deProduccion.has(id)).filter(({ id }) => (saldos.get(id) ?? 0) < insumos.find((i) => i.insumoId === id)!.piezas)
          .map(({ id, nombre }) => `${nombre} (hay ${saldos.get(id) ?? 0}, se envían ${insumos.find((i) => i.insumoId === id)!.piezas})`);
        if (faltan.length) throw new ConflictException(`Producción no tiene suficientes insumos: ${faltan.join('; ')}. Registra un conteo si el saldo no coincide con lo físico.`);
      }
      const sucursal = await tx.sucursal.findUnique({ where: { id: data.sucursalId }, select: { activo: true } });
      if (!sucursal?.activo) throw new NotFoundException('Sucursal activa no encontrada');
      const sabores = await tx.sabor.findMany({ where: { id: { in: saborIds }, activo: true }, select: { id: true, nombre: true } });
      if (sabores.length !== saborIds.length) throw new BadRequestException('Todos los sabores deben existir y estar activos');
      const litrosPorSabor = new Map<number, Prisma.Decimal>();
      for (const linea of data.detalles) {
        litrosPorSabor.set(linea.saborId, (litrosPorSabor.get(linea.saborId) ?? new Prisma.Decimal(0)).plus(litrosDeLinea(linea.formato, linea.cantidad)));
      }
      const saldos = await saldosProduccion(tx, saborIds);
      const insuficientes = sabores.filter(({ id }) => (saldos.get(id) ?? new Prisma.Decimal(0)).lessThan(litrosPorSabor.get(id)!))
        .map(({ id, nombre }) => `${nombre} (hay ${(saldos.get(id) ?? new Prisma.Decimal(0)).toString()} L, se envían ${litrosPorSabor.get(id)!.toString()} L)`);
      if (insuficientes.length) {
        throw new ConflictException(`Producción no tiene suficiente inventario: ${insuficientes.join('; ')}. Registra un conteo si el saldo no coincide con lo físico.`);
      }
      if (pedidoIds.length) {
        // Los pedidos se bloquean y deben estar confirmados y ser de la sucursal destino.
        await tx.$queryRaw`SELECT id FROM "PedidoAnticipado" WHERE id = ANY(${pedidoIds}::int[]) FOR UPDATE`;
        const validos = await tx.pedidoAnticipado.count({ where: { id: { in: pedidoIds }, sucursalId: data.sucursalId, estado: 'CONFIRMADO' } });
        if (validos !== pedidoIds.length) throw new ConflictException('Solo se envían pedidos confirmados de la sucursal destino; actualiza la lista');
      }
      const requisicionesParcial = (await validarRequisicionesDeTraspaso(
        tx, requisicionIds, data.sucursalId, litrosPorSabor, new Map(insumos.map((i) => [i.insumoId, i.piezas])), notaLimpia(data.nota),
      )).parcial;
      const traspaso = await tx.traspasoSucursal.create({ data: {
        sucursalId: data.sucursalId, enviadoPorId: actor.id, notaEnvio: notaLimpia(data.nota),
        envioDistanciaM: presencia?.distanciaM, envioPrecisionM: presencia?.precisionM,
        detalles: { createMany: { data: data.detalles.map(({ saborId, formato, cantidad }) => ({ saborId, formato, cantidadEnviada: cantidad })) } },
        insumos: { createMany: { data: insumos.map(({ insumoId, piezas }) => ({ insumoId, piezasEnviadas: piezas })) } },
      } });
      if (litrosPorSabor.size) {
        await tx.movimientoInventarioProduccion.createMany({ data: [...litrosPorSabor].map(([saborId, litros]) => ({
          saborId, tipo: TipoMovimientoProduccion.TRASPASO_SALIDA, litros: litros.negated(), traspasoId: traspaso.id, actorUsuarioId: actor.id,
        })) });
      }
      if (insumosProduccion.length) {
        await tx.movimientoInsumoProduccion.createMany({ data: insumosProduccion.map(({ insumoId, piezas }) => ({
          insumoId, tipo: TipoMovimientoInsumo.TRASPASO_SALIDA, piezas: -piezas, traspasoId: traspaso.id, actorUsuarioId: actor.id,
        })) });
      }
      if (pedidoIds.length) await tx.pedidoAnticipado.updateMany({ where: { id: { in: pedidoIds } }, data: { estado: 'EN_CAMINO', traspasoId: traspaso.id } });
      await marcarRequisicionesAtendidas(tx, requisicionIds, traspaso.id, requisicionesParcial, notaLimpia(data.nota));
      const result = this.serialize(await tx.traspasoSucursal.findUniqueOrThrow({ where: { id: traspaso.id }, include: traspasoInclude }));
      await recordMutationSucceededInTransaction(tx);
      return result;
    });
  }

  /**
   * Recepción en sucursal: la empleada registra lo realmente recibido en cada línea. A la sucursal solo se le
   * acredita lo recibido; si algo difiere, el traspaso queda CON_DIFERENCIA para que lo resuelva el administrador.
   */
  /** Recepción en la tablet de la sucursal: la terminal emparejada a la sucursal da la presencia (fase 6). */
  async recibir(id: number, data: RecibirTraspasoDto, actor: AuthenticatedUser, sucursalId: number) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "TraspasoSucursal" WHERE "id" = ${id} FOR UPDATE`);
      if (!rows.length) throw new NotFoundException('Traspaso no encontrado');
      const traspaso = await tx.traspasoSucursal.findUniqueOrThrow({ where: { id }, include: { detalles: true, insumos: true } });
      if (traspaso.estado === EstadoTraspaso.CANCELADO) throw new ConflictException('Este traspaso fue cancelado; ya no se puede recibir');
      if (traspaso.estado !== EstadoTraspaso.ENVIADO) throw new ConflictException('Este traspaso ya fue recibido');
      if (traspaso.sucursalId !== sucursalId) throw new NotFoundException('Traspaso no encontrado en esta sucursal');
      const recibidas = new Map(data.detalles.map((linea) => [clave(linea.saborId, linea.formato), linea.cantidadRecibida]));
      if (recibidas.size !== data.detalles.length || recibidas.size !== traspaso.detalles.length
        || traspaso.detalles.some((linea) => !recibidas.has(clave(linea.saborId, linea.formato)))) {
        throw new BadRequestException('Registra la cantidad recibida de cada línea del traspaso, incluso cero');
      }
      const piezasRecibidas = new Map((data.insumos ?? []).map((linea) => [linea.insumoId, linea.piezasRecibidas]));
      if (piezasRecibidas.size !== (data.insumos ?? []).length || piezasRecibidas.size !== traspaso.insumos.length || traspaso.insumos.some((linea) => !piezasRecibidas.has(linea.insumoId))) {
        throw new BadRequestException('Registra las piezas recibidas de cada insumo del traspaso, incluso cero');
      }
      const conDiferencia = traspaso.detalles.some((linea) => recibidas.get(clave(linea.saborId, linea.formato)) !== linea.cantidadEnviada)
        || traspaso.insumos.some((linea) => piezasRecibidas.get(linea.insumoId) !== linea.piezasEnviadas);
      // Si no coincide con lo enviado, la nota es obligatoria: es lo que necesita el administrador para resolver.
      const notaRecepcion = notaLimpia(data.nota);
      if (conDiferencia && (notaRecepcion?.length ?? 0) < 3) {
        throw new BadRequestException('Lo recibido no coincide con lo enviado: explica la diferencia en la nota (3 a 500 caracteres)');
      }
      const litrosRecibidos = new Map<number, Prisma.Decimal>();
      for (const linea of traspaso.detalles) {
        const cantidadRecibida = recibidas.get(clave(linea.saborId, linea.formato))!;
        litrosRecibidos.set(linea.saborId, (litrosRecibidos.get(linea.saborId) ?? new Prisma.Decimal(0)).plus(litrosDeLinea(linea.formato, cantidadRecibida)));
        await tx.detalleTraspaso.update({
          where: { traspasoId_saborId_formato: { traspasoId: id, saborId: linea.saborId, formato: linea.formato } }, data: { cantidadRecibida },
        });
      }
      for (const linea of traspaso.insumos) {
        await tx.detalleTraspasoInsumo.update({ where: { traspasoId_insumoId: { traspasoId: id, insumoId: linea.insumoId } }, data: { piezasRecibidas: piezasRecibidas.get(linea.insumoId)! } });
      }
      const recibidoAt = new Date();
      await tx.traspasoSucursal.update({ where: { id }, data: {
        estado: conDiferencia ? EstadoTraspaso.CON_DIFERENCIA : EstadoTraspaso.RECIBIDO,
        recibidoPorId: actor.id, recibidoAt, notaRecepcion,
      } });
      // Los pedidos que viajaban en el traspaso quedan en la sucursal para entregarse (salvo los que el cliente canceló).
      await tx.pedidoAnticipado.updateMany({ where: { traspasoId: id, estado: 'EN_CAMINO' }, data: { estado: 'EN_SUCURSAL' } });
      // A la sucursal solo se le acredita lo realmente recibido.
      await registrarTraspasoRecibido(tx, { id, sucursalId: traspaso.sucursalId, recibidoAt }, litrosRecibidos);
      await registrarTraspasoRecibidoInsumos(tx, { id, sucursalId: traspaso.sucursalId, recibidoAt }, piezasRecibidas);
      const result = this.serialize(await tx.traspasoSucursal.findUniqueOrThrow({ where: { id }, include: traspasoInclude }));
      await recordMutationSucceededInTransaction(tx);
      return result;
    });
  }

  /**
   * Resolución del administrador. AJUSTAR_PRODUCCION corrige el inventario de producción a lo que realmente
   * salió (regresa lo no recibido o descuenta lo recibido de más). PERDIDA deja la diferencia como pérdida.
   */
  async resolver(id: number, data: ResolverTraspasoDto, actor: AuthenticatedUser) {
    const nota = data.nota.trim();
    if (nota.length < 3 || nota.length > 500) throw new BadRequestException('Explica la resolución (3 a 500 caracteres)');
    return this.prisma.$transaction(async (tx) => {
      await lockInventarioProduccion(tx);
      await lockInsumos(tx);
      const rows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "TraspasoSucursal" WHERE "id" = ${id} FOR UPDATE`);
      if (!rows.length) throw new NotFoundException('Traspaso no encontrado');
      const traspaso = await tx.traspasoSucursal.findUniqueOrThrow({ where: { id }, include: { detalles: true, insumos: { include: { insumo: { select: { clase: true } } } } } });
      if (traspaso.estado !== EstadoTraspaso.CON_DIFERENCIA) throw new ConflictException('Solo se resuelven traspasos con diferencia pendiente');
      if (data.resolucion === ResolucionTraspaso.AJUSTAR_PRODUCCION) {
        const ajustes = new Map<number, Prisma.Decimal>();
        for (const linea of traspaso.detalles) {
          const faltante = linea.cantidadEnviada - (linea.cantidadRecibida ?? 0);
          if (faltante !== 0) ajustes.set(linea.saborId, (ajustes.get(linea.saborId) ?? new Prisma.Decimal(0)).plus(litrosDeLinea(linea.formato, faltante)));
        }
        const movimientos = [...ajustes].filter(([, litros]) => !litros.isZero());
        if (movimientos.length) {
          await tx.movimientoInventarioProduccion.createMany({ data: movimientos.map(([saborId, litros]) => ({
            saborId, tipo: TipoMovimientoProduccion.AJUSTE_TRASPASO, litros, traspasoId: id, actorUsuarioId: actor.id,
          })) });
        }
        // Insumos: regresa a producción lo no recibido (o descuenta lo recibido de más). Hielitos, cereales y extras no.
        const ajustesInsumos = traspaso.insumos.filter((linea) => linea.insumo.clase === ClaseInsumo.INSUMO).map((linea) => ({ insumoId: linea.insumoId, piezas: linea.piezasEnviadas - (linea.piezasRecibidas ?? 0) })).filter((a) => a.piezas !== 0);
        if (ajustesInsumos.length) {
          await tx.movimientoInsumoProduccion.createMany({ data: ajustesInsumos.map((a) => ({ ...a, tipo: TipoMovimientoInsumo.AJUSTE_TRASPASO, traspasoId: id, actorUsuarioId: actor.id })) });
        }
      }
      await tx.traspasoSucursal.update({ where: { id }, data: {
        estado: EstadoTraspaso.RESUELTO, resueltoPorId: actor.id, resueltoAt: new Date(), resolucion: data.resolucion, notaResolucion: nota,
      } });
      const result = this.serialize(await tx.traspasoSucursal.findUniqueOrThrow({ where: { id }, include: traspasoInclude }));
      await recordMutationSucceededInTransaction(tx);
      return result;
    });
  }

  /**
   * Cancela un traspaso en camino: solo el administrador general o quien lo envió, con motivo obligatorio.
   * Los litros regresan completos a producción. Un traspaso recibido ya no se cancela.
   */
  async cancelar(id: number, data: CancelarTraspasoDto, actor: AuthenticatedUser) {
    const motivo = data.motivo.trim();
    if (motivo.length < 3 || motivo.length > 500) throw new BadRequestException('Escribe el motivo de la cancelación (3 a 500 caracteres)');
    return this.prisma.$transaction(async (tx) => {
      await lockInventarioProduccion(tx);
      await lockInsumos(tx);
      const rows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "TraspasoSucursal" WHERE "id" = ${id} FOR UPDATE`);
      if (!rows.length) throw new NotFoundException('Traspaso no encontrado');
      const traspaso = await tx.traspasoSucursal.findUniqueOrThrow({ where: { id }, include: { detalles: true, insumos: { include: { insumo: { select: { clase: true } } } } } });
      if (!actor.roles.includes('ADMIN_GENERAL') && traspaso.enviadoPorId !== actor.id) {
        throw new ForbiddenException('Solo el administrador o quien envió el traspaso puede cancelarlo');
      }
      if (traspaso.estado === EstadoTraspaso.CANCELADO) throw new ConflictException('Este traspaso ya estaba cancelado');
      if (traspaso.estado !== EstadoTraspaso.ENVIADO) throw new ConflictException('Solo se cancela un traspaso en camino; este ya fue recibido');
      const regreso = new Map<number, Prisma.Decimal>();
      for (const linea of traspaso.detalles) {
        regreso.set(linea.saborId, (regreso.get(linea.saborId) ?? new Prisma.Decimal(0)).plus(litrosDeLinea(linea.formato, linea.cantidadEnviada)));
      }
      if (regreso.size) {
        await tx.movimientoInventarioProduccion.createMany({ data: [...regreso].map(([saborId, litros]) => ({
          saborId, tipo: TipoMovimientoProduccion.CANCELACION_TRASPASO, litros, traspasoId: id, actorUsuarioId: actor.id,
        })) });
      }
      const insumosProduccion = traspaso.insumos.filter((linea) => linea.insumo.clase === ClaseInsumo.INSUMO);
      if (insumosProduccion.length) {
        await tx.movimientoInsumoProduccion.createMany({ data: insumosProduccion.map((linea) => ({
          insumoId: linea.insumoId, tipo: TipoMovimientoInsumo.CANCELACION_TRASPASO, piezas: linea.piezasEnviadas, traspasoId: id, actorUsuarioId: actor.id,
        })) });
      }
      // Los pedidos del traspaso cancelado regresan a confirmados para enviarse en otro.
      await tx.pedidoAnticipado.updateMany({ where: { traspasoId: id, estado: 'EN_CAMINO' }, data: { estado: 'CONFIRMADO', traspasoId: null } });
      await reabrirRequisicionesDeTraspaso(tx, id);
      await tx.traspasoSucursal.update({ where: { id }, data: {
        estado: EstadoTraspaso.CANCELADO, canceladoPorId: actor.id, canceladoAt: new Date(), motivoCancelacion: motivo,
      } });
      const result = this.serialize(await tx.traspasoSucursal.findUniqueOrThrow({ where: { id }, include: traspasoInclude }));
      await recordMutationSucceededInTransaction(tx);
      return result;
    });
  }

  private serialize(traspaso: TraspasoCompleto) {
    const totalEnviado = traspaso.detalles.reduce((sum, linea) => sum.plus(litrosDeLinea(linea.formato, linea.cantidadEnviada)), new Prisma.Decimal(0));
    const recibido = traspaso.recibidoAt !== null;
    const totalRecibido = recibido
      ? traspaso.detalles.reduce((sum, linea) => sum.plus(litrosDeLinea(linea.formato, linea.cantidadRecibida ?? 0)), new Prisma.Decimal(0))
      : null;
    return {
      id: traspaso.id,
      sucursal: traspaso.sucursal,
      estado: traspaso.estado,
      enviadoPor: traspaso.enviadoPor,
      enviadoAt: traspaso.enviadoAt,
      notaEnvio: traspaso.notaEnvio,
      recibidoPor: traspaso.recibidoPor,
      recibidoAt: traspaso.recibidoAt,
      notaRecepcion: traspaso.notaRecepcion,
      resueltoPor: traspaso.resueltoPor,
      resueltoAt: traspaso.resueltoAt,
      resolucion: traspaso.resolucion,
      notaResolucion: traspaso.notaResolucion,
      canceladoPor: traspaso.canceladoPor,
      canceladoAt: traspaso.canceladoAt,
      motivoCancelacion: traspaso.motivoCancelacion,
      litrosEnviados: totalEnviado.toString(),
      litrosRecibidos: totalRecibido?.toString() ?? null,
      pedidos: traspaso.pedidosAnticipados.map((p) => ({
        id: p.id, clienteNombre: p.clienteNombre, fechaEntrega: p.fechaEntrega.toISOString().slice(0, 10), estado: p.estado,
        detalles: p.detalles.map((d) => `${d.cantidad} × ${d.nombreProducto}${d.nombreSabor ? ` ${d.nombreSabor}` : ''}`),
      })),
      detalles: traspaso.detalles.map((linea) => ({
        saborId: linea.saborId, sabor: linea.sabor.nombre, formato: linea.formato, formatoNombre: NOMBRE_FORMATO[linea.formato],
        litrosPorUnidad: LITROS_POR_FORMATO[linea.formato], cantidadEnviada: linea.cantidadEnviada, cantidadRecibida: linea.cantidadRecibida,
      })),
      insumos: traspaso.insumos.map((linea) => ({
        insumoId: linea.insumoId, insumo: linea.insumo.nombre, clase: linea.insumo.clase, piezasEnviadas: linea.piezasEnviadas, piezasRecibidas: linea.piezasRecibidas,
      })),
      requisiciones: traspaso.requisiciones,
    };
  }
}
