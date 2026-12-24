import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate, type BusinessDateWindow } from '../produccion/business-date.js';
import { STOCK_OBJETIVO_LOCK_NAMESPACE } from '../stock-objetivo/stock-objetivo.service.js';
import { CreateVisitaClienteDto } from './dto/create-visita-cliente.dto.js';
import type { VisitaHoyDto } from './dto/visita-cliente-response.dto.js';

const avance = {
  registrosExistencias: { where: { corregidoPor: null }, select: { id: true } },
  entregas: { where: { corregidaPor: null }, select: { id: true } },
} satisfies Prisma.VisitaClienteInclude;

/**
 * Visitas de un repartidor a una tienda. La identidad de una visita es tienda, repartidor, día local y número dentro
 * del día: repetir una llegada (recarga, reconexión o doble toque) devuelve la misma visita, y una segunda visita
 * legítima se registra pidiendo el número siguiente. El avance se deriva del levantamiento y la entrega vigentes.
 */
@Injectable()
export class VisitasService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async hoy(clienteId: number, repartidorId: number) {
    if (!(await this.prisma.cliente.findUnique({ where: { id: clienteId }, select: { id: true } }))) throw new NotFoundException('Cliente no encontrado');
    const dia = resolveBusinessDate(undefined, this.timezone, new Date(), 'today');
    return { fecha: dia.fecha, timezone: dia.timezone, visitas: await this.delDia(this.prisma, clienteId, repartidorId, dia) };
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
        const dia = resolveBusinessDate(undefined, this.timezone, llegadaAt, 'today');
        const visitas = await this.delDia(transaction, clienteId, data.repartidorId, dia);
        const siguiente = visitas.length + 1;
        const numero = data.numeroDelDia ?? Math.max(visitas.length, 1);
        if (numero > siguiente) throw new ConflictException('Las visitas de hoy cambiaron. Vuelve a cargar la tienda.');

        const existente = visitas[numero - 1];
        if (!existente && visitas.at(-1)?.estado === 'LLEGADA') {
          throw new ConflictException('La visita anterior no tiene levantamiento. Retómala en lugar de registrar otra.');
        }
        const visita = existente ?? vista(await transaction.visitaCliente.create({
          data: { clienteId, repartidorId: data.repartidorId, llegadaAt, fechaLocal: new Date(`${dia.fecha}T00:00:00.000Z`), numeroDelDia: siguiente },
          include: avance,
        }), siguiente);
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
   * Visitas del día por hora de llegada. El número es la posición, así que también numera las registradas antes de
   * existir `numeroDelDia` sin modificarlas.
   */
  private async delDia(db: Prisma.TransactionClient, clienteId: number, repartidorId: number, dia: BusinessDateWindow) {
    const visitas = await db.visitaCliente.findMany({
      where: { clienteId, repartidorId, llegadaAt: { gte: dia.start, lt: dia.end } }, include: avance, orderBy: [{ llegadaAt: 'asc' }, { id: 'asc' }],
    });
    return visitas.map((visita, indice) => vista(visita, indice + 1));
  }
}

function vista(visita: Prisma.VisitaClienteGetPayload<{ include: typeof avance }>, numeroDelDia: number): VisitaHoyDto {
  const registroVigenteId = visita.registrosExistencias[0]?.id ?? null;
  const entregaVigenteId = visita.entregas[0]?.id ?? null;
  return {
    id: visita.id, clienteId: visita.clienteId, repartidorId: visita.repartidorId, llegadaAt: visita.llegadaAt, numeroDelDia,
    estado: entregaVigenteId ? 'ENTREGADA' : registroVigenteId ? 'LEVANTADA' : 'LLEGADA', registroVigenteId, entregaVigenteId,
  };
}
