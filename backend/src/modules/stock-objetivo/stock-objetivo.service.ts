import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Cliente, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { ReplaceStockObjetivoDto } from './dto/replace-stock-objetivo.dto.js';

const details = {
  sabor: { select: { id: true, nombre: true, activo: true } },
  presentacion: { select: { id: true, nombre: true, litrosEquivalentes: true } },
} as const;

type StockConDetalles = Prisma.StockObjetivoGetPayload<{ include: typeof details }>;

// Todo sabor activo se maneja en 1 litro y en 1/2 litro; el stock objetivo de cada tienda decide cuáles
// y cuántos. El 1/2 litro solo aplica a tiendas que lo manejan.
function motivoNoOperable(saborActivo: boolean, litrosEquivalentes: number | undefined, manejaMedioLitro: boolean) {
  if (!saborActivo) return 'sabor-inactivo';
  if (litrosEquivalentes === 0.5 && !manejaMedioLitro) return 'medio-litro-no-permitido';
  return null;
}

const esOperable = (cliente: Cliente, { sabor, presentacion }: StockConDetalles) =>
  !motivoNoOperable(sabor.activo, presentacion.litrosEquivalentes, cliente.manejaMedioLitro);

function filtrarOperativo(cliente: Cliente | null, stock: StockConDetalles[]) {
  if (!cliente) throw new NotFoundException('Cliente no encontrado');
  if (!cliente.activo) throw new BadRequestException('El cliente está inactivo');
  return stock.filter((item) => esOperable(cliente, item));
}

// Espacio de claves de dos enteros: el segundo es el ID del cliente.
export const STOCK_OBJETIVO_LOCK_NAMESPACE = 1398034243;

@Injectable()
export class StockObjetivoService {
  constructor(private readonly prisma: PrismaService) {}

  async get(clienteId: number) {
    const cliente = await this.prisma.cliente.findUnique({ where: { id: clienteId } });
    if (!cliente) throw new NotFoundException('Cliente no encontrado');
    return this.prisma.stockObjetivo.findMany({
      where: { clienteId },
      include: details,
      orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
    });
  }

  async getOperativo(clienteId: number) {
    const [cliente, stock] = await this.prisma.$transaction([
      this.prisma.cliente.findUnique({ where: { id: clienteId } }),
      this.prisma.stockObjetivo.findMany({
        where: { clienteId }, include: details,
        orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
      }),
    ], { isolationLevel: 'RepeatableRead' });
    return filtrarOperativo(cliente, stock);
  }

  async getOperativoInTransaction(transaction: Prisma.TransactionClient, clienteId: number) {
    const cliente = await transaction.cliente.findUnique({ where: { id: clienteId } });

    const stock = await transaction.stockObjetivo.findMany({
      where: { clienteId },
      include: details,
      orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
    });
    return filtrarOperativo(cliente, stock);
  }

  async replace(clienteId: number, data: ReplaceStockObjetivoDto) {
    const keys = data.combinaciones.map(({ saborId, presentacionId }) => `${saborId}:${presentacionId}`);
    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException('No repitas una combinación de sabor y presentación');
    }

    return this.prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
      const cliente = await transaction.cliente.findUnique({ where: { id: clienteId } });
      if (!cliente) throw new NotFoundException('Cliente no encontrado');
      if (!cliente.activo) throw new BadRequestException('El cliente está inactivo');

      const saborIds = [...new Set(data.combinaciones.map((item) => item.saborId))];
      const sabores = await transaction.sabor.findMany({ where: { id: { in: saborIds } } });
      const presentaciones = await transaction.presentacion.findMany({
        where: { id: { in: [...new Set(data.combinaciones.map((item) => item.presentacionId))] } },
      });

      for (const { saborId, presentacionId } of data.combinaciones) {
        const sabor = sabores.find((item) => item.id === saborId);
        if (!sabor) throw new NotFoundException(`Sabor ${saborId} no encontrado`);
        const presentacion = presentaciones.find((item) => item.id === presentacionId);
        if (!presentacion) throw new NotFoundException(`Presentación ${presentacionId} no encontrada`);
        const motivo = motivoNoOperable(sabor.activo, presentacion.litrosEquivalentes, cliente.manejaMedioLitro);
        if (motivo === 'sabor-inactivo') throw new BadRequestException(`El sabor ${sabor.nombre} está inactivo`);
        if (motivo === 'medio-litro-no-permitido') throw new BadRequestException('El cliente no maneja 1/2 litro');
      }

      // Solo se elimina lo operable que se desmarcó. Los sabores inactivos y el 1/2 litro que la tienda no maneja no se
      // ven ni se editan en la pantalla: su objetivo se conserva y vuelve a operar cuando se reactivan.
      const incluidas = new Set(keys);
      const anteriores = await transaction.stockObjetivo.findMany({ where: { clienteId }, include: details });
      const desmarcadas = anteriores
        .filter((item) => esOperable(cliente, item) && !incluidas.has(`${item.saborId}:${item.presentacionId}`))
        .map(({ saborId, presentacionId }) => ({ saborId, presentacionId }));
      if (desmarcadas.length) await transaction.stockObjetivo.deleteMany({ where: { clienteId, OR: desmarcadas } });
      for (const { saborId, presentacionId, cantidad } of data.combinaciones) {
        await transaction.stockObjetivo.upsert({
          where: { clienteId_saborId_presentacionId: { clienteId, saborId, presentacionId } },
          create: { clienteId, saborId, presentacionId, cantidad },
          update: { cantidad },
        });
      }
      const result = await transaction.stockObjetivo.findMany({
        where: { clienteId },
        include: details,
        orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
      });
      await recordMutationSucceededInTransaction(transaction);
      return result;
    }, { maxWait: 15000, timeout: 15000 });
  }
}
