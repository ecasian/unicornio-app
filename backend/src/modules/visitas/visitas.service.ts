import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { DEFAULT_BUSINESS_TIMEZONE, type BusinessDateWindow } from '../produccion/business-date.js';
import { STOCK_OBJETIVO_LOCK_NAMESPACE } from '../stock-objetivo/stock-objetivo.service.js';
import { CreateVisitaClienteDto } from './dto/create-visita-cliente.dto.js';
import { plazoVisitas } from './plazo-visita.js';
import type { VisitaHoyDto } from './dto/visita-cliente-response.dto.js';

const avance = {
  registrosExistencias: { where: { corregidoPor: null }, select: { id: true } },
  entregas: { where: { corregidaPor: null }, select: { id: true } },
} satisfies Prisma.VisitaClienteInclude;

/**
 * Visitas de un repartidor a una tienda. La identidad de una visita es tienda, repartidor, día local y número dentro
 * del día: repetir una llegada (recarga, reconexión o doble toque) devuelve la misma visita, y una segunda visita
 * legítima se registra pidiendo el número siguiente. El avance se deriva del levantamiento y la entrega vigentes.
 * Una visita sin terminar se retoma hasta las 06:00 del día siguiente con su día original (DN-4).
 */
@Injectable()
export class VisitasService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async hoy(clienteId: number, repartidorId: number) {
    if (!(await this.prisma.cliente.findUnique({ where: { id: clienteId }, select: { id: true } }))) throw new NotFoundException('Cliente no encontrado');
    const ahora = new Date();
    const { hoy, ayer, limite } = plazoVisitas(this.timezone, ahora);
    const [visitas, deAyer] = await Promise.all([hoy, ayer].map((dia) => this.delDia(this.prisma, clienteId, repartidorId, dia)));
    // Las de ayer se informan también vencidas: la pantalla explica qué quedó sin terminar.
    return { fecha: hoy.fecha, timezone: hoy.timezone, ahora, terminaAt: hoy.end, visitas, diaAnterior: { fecha: ayer.fecha, limite, visitas: deAyer } };
  }

  async create(clienteId: number, data: CreateVisitaClienteDto): Promise<{ visita: VisitaHoyDto; retomada: boolean }> {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        // El candado de la tienda serializa llegadas, levantamientos y entregas; el índice único es la última defensa.
        await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
        await transaction.$queryRaw`SELECT id FROM "Cliente" WHERE id = ${clienteId} FOR SHARE`;
        await transaction.$queryRaw`SELECT id FROM "Repartidor" WHERE id = ${data.repartidorId} FOR SHARE`;

        const cliente = await transaction.cliente.findUnique({ where: { id: clienteId } });
        if (!cliente) throw new NotFoundException('Cliente no encontrado');
        if (!cliente.activo) throw new BadRequestException('El cliente está inactivo');

        const repartidor = await transaction.repartidor.findUnique({ where: { id: data.repartidorId } });
        if (!repartidor) throw new NotFoundException('Repartidor no encontrado');
        if (!repartidor.activo) throw new BadRequestException('El repartidor está inactivo');

        // La hora se toma con el candado: día, número y llegada salen del mismo instante aunque se cruce la medianoche.
        const llegadaAt = new Date();
        const { hoy, ayer, enPlazo } = plazoVisitas(this.timezone, llegadaAt);
        const visitas = await this.delDia(transaction, clienteId, data.repartidorId, hoy);
        const deOtroDia = await this.deAyer(transaction, clienteId, data, { hoy, ayer, enPlazo, hayDeHoy: visitas.length > 0 });
        if (deOtroDia) {
          await recordMutationSucceededInTransaction(transaction);
          return { visita: deOtroDia, retomada: true };
        }
        const siguiente = visitas.length + 1;
        const numero = data.numeroDelDia ?? Math.max(visitas.length, 1);
        if (numero > siguiente) throw new ConflictException('Las visitas de hoy cambiaron. Vuelve a cargar la tienda.');

        const existente = visitas[numero - 1];
        if (!existente && visitas.at(-1)?.estado === 'LLEGADA') {
          throw new ConflictException('La visita anterior no tiene levantamiento. Retómala en lugar de registrar otra.');
        }
        const visita = existente ?? vista(await transaction.visitaCliente.create({
          data: { clienteId, repartidorId: data.repartidorId, llegadaAt, fechaLocal: new Date(`${hoy.fecha}T00:00:00.000Z`), numeroDelDia: siguiente },
          include: avance,
        }), siguiente, hoy.fecha);
        await recordMutationSucceededInTransaction(transaction);
        return { visita, retomada: Boolean(existente) };
      }, { maxWait: 15000, timeout: 15000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Las visitas de hoy cambiaron. Vuelve a cargar la tienda.');
      }
      throw error;
    }
  }

  /**
   * La visita de ayer que se retoma en lugar de registrar una de hoy, o nulo si la llegada es de hoy. Con fecha, se pide
   * una llegada concreta: repetida después de medianoche es la misma, y si nunca se guardó se avisa que cambió el día.
   * Sin fecha (pantallas anteriores), una visita sin terminar dentro del plazo va antes que registrar otra.
   */
  private async deAyer(db: Prisma.TransactionClient, clienteId: number, data: CreateVisitaClienteDto,
    { hoy, ayer, enPlazo, hayDeHoy }: { hoy: BusinessDateWindow; ayer: BusinessDateWindow; enPlazo: boolean; hayDeHoy: boolean }) {
    if (data.fecha === hoy.fecha) return null;
    if (data.fecha === undefined) {
      if (!enPlazo || hayDeHoy) return null;
      return (await this.delDia(db, clienteId, data.repartidorId, ayer)).filter((visita) => visita.estado !== 'ENTREGADA').at(-1) ?? null;
    }
    const pedida = enPlazo && data.fecha === ayer.fecha
      ? (await this.delDia(db, clienteId, data.repartidorId, ayer))[(data.numeroDelDia ?? 1) - 1] : undefined;
    if (!pedida) throw new ConflictException('Empezó otro día. Vuelve a cargar la tienda: ahí verás lo que quedó registrado y podrás registrar tu llegada de hoy.');
    return pedida;
  }

  /**
   * Visitas del día por hora de llegada. El número es la posición, así que también numera las registradas antes de
   * existir `numeroDelDia` sin modificarlas.
   */
  private async delDia(db: Prisma.TransactionClient, clienteId: number, repartidorId: number, dia: BusinessDateWindow) {
    const visitas = await db.visitaCliente.findMany({
      where: { clienteId, repartidorId, llegadaAt: { gte: dia.start, lt: dia.end } }, include: avance, orderBy: [{ llegadaAt: 'asc' }, { id: 'asc' }],
    });
    return visitas.map((visita, indice) => vista(visita, indice + 1, dia.fecha));
  }
}

function vista(visita: Prisma.VisitaClienteGetPayload<{ include: typeof avance }>, numeroDelDia: number, fecha: string): VisitaHoyDto {
  const registroVigenteId = visita.registrosExistencias[0]?.id ?? null;
  const entregaVigenteId = visita.entregas[0]?.id ?? null;
  return {
    id: visita.id, clienteId: visita.clienteId, repartidorId: visita.repartidorId, llegadaAt: visita.llegadaAt, numeroDelDia, fecha,
    estado: entregaVigenteId ? 'ENTREGADA' : registroVigenteId ? 'LEVANTADA' : 'LLEGADA', registroVigenteId, entregaVigenteId,
  };
}
