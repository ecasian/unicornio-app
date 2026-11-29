import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPedidoProduccion, Prisma, TipoMovimiento } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { STOCK_OBJETIVO_LOCK_NAMESPACE, StockObjetivoService } from '../stock-objetivo/stock-objetivo.service.js';
import { CreateRegistroExistenciasDto } from './dto/create-registro-existencias.dto.js';
import { CreateCorreccionExistenciasDto } from './dto/create-correccion-existencias.dto.js';

type Existencia = { saborId: number; presentacionId: number; cantidad: number };

const registroDetails = {
  cliente: { select: { id: true, nombre: true } },
  repartidor: { select: { id: true, nombre: true } },
  detalles: {
    include: { sabor: { select: { id: true, nombre: true } }, presentacion: { select: { id: true, nombre: true } } },
    orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
  },
  movimiento: { select: { id: true, tipo: true, createdAt: true } },
  pedidoProduccion: {
    include: {
      detalles: {
        include: { sabor: { select: { id: true, nombre: true } }, presentacion: { select: { id: true, nombre: true } } },
        orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
      },
      movimiento: { select: { id: true, tipo: true, createdAt: true } },
    },
  },
  corregidoPor: { select: { id: true } },
} satisfies Prisma.RegistroExistenciasInclude;

const LEVANTAMIENTO_DUPLICADO = 'Esta visita ya tiene un levantamiento. Si hubo un error, corrígelo en lugar de registrar otro.';

// El índice único parcial RegistroExistencias_visita_original_key solo puede violarse por visitaClienteId
// al crear un levantamiento original; Prisma informa el campo, no el nombre del índice.
function isLevantamientoDuplicado(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false;
  const meta = error.meta as { modelName?: string; target?: unknown } | undefined;
  const target = Array.isArray(meta?.target) ? meta.target : [meta?.target];
  return meta?.modelName === 'RegistroExistencias' && (target.includes('visitaClienteId') || target.includes('RegistroExistencias_visita_original_key'));
}

@Injectable()
export class ExistenciasService {
  private readonly timezone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stockObjetivo: StockObjetivoService,
    config: ConfigService,
  ) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
    try {
      resolveBusinessDate(undefined, this.timezone);
    } catch {
      throw new Error(`BUSINESS_TIMEZONE no es una zona horaria válida: ${this.timezone}`);
    }
  }

  async get(clienteId: number, id: number) {
    const registro = await this.prisma.registroExistencias.findUnique({
      where: { id }, include: registroDetails,
    });
    if (!registro || registro.clienteId !== clienteId) {
      throw new NotFoundException('Registro de existencias no encontrado');
    }
    return this.toResponse(registro);
  }

  private toResponse(registro: Prisma.RegistroExistenciasGetPayload<{ include: typeof registroDetails }>) {
    const { corregidoPor, ...rest } = registro;
    return { ...rest, corregidoPorRegistroExistenciasId: corregidoPor?.id ?? null,
      vigente: corregidoPor === null, requiereProduccion: registro.pedidoProduccion !== null };
  }

  private validateKeys(existencias: Existencia[]) {
    const keys = existencias.map((item) => `${item.saborId}:${item.presentacionId}`);
    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException('No repitas una combinación de sabor y presentación');
    }
    return keys;
  }

  private async lockAndGetOperativo(transaction: Prisma.TransactionClient, clienteId: number, repartidorId: number) {
      // El lock por cliente estabiliza StockObjetivo. Los locks de filas impiden
      // cambios de catálogo entre su validación y la escritura del snapshot.
      // READ COMMITTED toma estas lecturas después de esperar el advisory lock.
      await transaction.$queryRaw`SELECT id FROM "Cliente" WHERE id = ${clienteId} FOR SHARE`;
      await transaction.$queryRaw`SELECT id FROM "Repartidor" WHERE id = ${repartidorId} FOR SHARE`;
      await transaction.$queryRaw`
        SELECT s.id FROM "Sabor" s
        JOIN "StockObjetivo" so ON so."saborId" = s.id
        WHERE so."clienteId" = ${clienteId}
        ORDER BY s.id, so."presentacionId"
        FOR SHARE OF s
      `;
      await transaction.$queryRaw`
        SELECT sp."saborId", sp."presentacionId" FROM "SaborPresentacion" sp
        JOIN "StockObjetivo" so ON so."saborId" = sp."saborId" AND so."presentacionId" = sp."presentacionId"
        WHERE so."clienteId" = ${clienteId}
        ORDER BY sp."saborId", sp."presentacionId"
        FOR SHARE OF sp
      `;

      const repartidor = await transaction.repartidor.findUnique({ where: { id: repartidorId } });
      if (!repartidor) throw new NotFoundException('Repartidor no encontrado');
      if (!repartidor.activo) throw new BadRequestException('El repartidor está inactivo');

      const operativo = await this.stockObjetivo.getOperativoInTransaction(transaction, clienteId);
      return operativo;
  }

  private async saveSnapshot(transaction: Prisma.TransactionClient, clienteId: number, repartidorId: number,
    visitaClienteId: number, existencias: Existencia[],
    operativo: Awaited<ReturnType<StockObjetivoService['getOperativoInTransaction']>>,
    corrigeRegistroExistenciasId?: number) {
      const createdAt = new Date();
      const registro = await transaction.registroExistencias.create({
        data: {
          clienteId, repartidorId, visitaClienteId, corrigeRegistroExistenciasId, createdAt,
          detalles: { create: existencias.map(({ saborId, presentacionId, cantidad }) => ({ saborId, presentacionId, cantidad })) },
        },
        include: { detalles: true },
      });
      const objetivos = new Map(operativo.map((item) => [`${item.saborId}:${item.presentacionId}`, item.cantidad]));
      const faltantes = registro.detalles.flatMap(({ saborId, presentacionId, cantidad }) => {
        const objetivo = objetivos.get(`${saborId}:${presentacionId}`);
        if (objetivo === undefined) throw new Error('Detalle fuera del surtido validado');
        const cantidadNecesaria = Math.max(objetivo - cantidad, 0);
        return cantidadNecesaria > 0
          ? [{ saborId, presentacionId, cantidadSugerida: cantidadNecesaria, cantidadSolicitada: cantidadNecesaria }]
          : [];
      });
      if (faltantes.length > 0) {
        const pedido = await transaction.pedidoProduccion.create({
          data: {
            clienteId, repartidorId, registroExistenciasId: registro.id, createdAt,
            detalles: { create: faltantes },
          },
        });
        await transaction.movimientoBitacora.create({
          data: {
            clienteId, repartidorId, tipo: TipoMovimiento.PEDIDO_PRODUCCION,
            pedidoProduccionId: pedido.id, createdAt,
          },
        });
      }
      await transaction.movimientoBitacora.create({
        data: {
          clienteId, repartidorId, tipo: TipoMovimiento.REGISTRO_EXISTENCIAS,
          registroExistenciasId: registro.id, createdAt,
        },
      });
      const complete = await transaction.registroExistencias.findUniqueOrThrow({ where: { id: registro.id }, include: registroDetails });
      return this.toResponse(complete);
  }

  async create(clienteId: number, data: CreateRegistroExistenciasDto) {
    const keys = this.validateKeys(data.existencias);
    try {
      return await this.createOriginal(clienteId, data, keys);
    } catch (error) {
      if (isLevantamientoDuplicado(error)) {
        throw new ConflictException(LEVANTAMIENTO_DUPLICADO);
      }
      throw error;
    }
  }

  private async createOriginal(clienteId: number, data: CreateRegistroExistenciasDto, keys: string[]) {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
      const operativo = await this.lockAndGetOperativo(transaction, clienteId, data.repartidorId);
      if (operativo.length === 0) throw new BadRequestException('El cliente no tiene surtido operativo para registrar');
      const visita = await transaction.visitaCliente.findUnique({ where: { id: data.visitaClienteId } });
      if (!visita) throw new NotFoundException('Visita no encontrada');
      if (visita.clienteId !== clienteId || visita.repartidorId !== data.repartidorId) {
        throw new BadRequestException('La visita no corresponde al cliente y repartidor seleccionados');
      }
      // Producción agrupa por el día local de llegada: una visita de otro día enviaría el pedido a una fecha ya consultada.
      const hoy = resolveBusinessDate(undefined, this.timezone, new Date(), 'today');
      if (visita.llegadaAt < hoy.start || visita.llegadaAt >= hoy.end) {
        throw new ConflictException('La llegada no es de hoy. Registra una nueva llegada antes del levantamiento.');
      }
      // El advisory lock por cliente serializa esta comprobación; el índice único parcial es la última defensa.
      const existente = await transaction.registroExistencias.findFirst({
        where: { visitaClienteId: visita.id, corrigeRegistroExistenciasId: null }, select: { id: true },
      });
      if (existente) {
        throw new ConflictException(LEVANTAMIENTO_DUPLICADO);
      }
      const expected = new Set(operativo.map((item) => `${item.saborId}:${item.presentacionId}`));
      if (keys.length !== expected.size || keys.some((key) => !expected.has(key))) {
        throw new BadRequestException('El surtido operativo cambió. Recarga el levantamiento antes de guardar.');
      }

      const result = await this.saveSnapshot(transaction, clienteId, data.repartidorId, visita.id, data.existencias, operativo);
      await recordMutationSucceededInTransaction(transaction);
      return result;
    }, { maxWait: 15000, timeout: 15000 });
  }

  async correct(clienteId: number, registroId: number, data: CreateCorreccionExistenciasDto) {
    const keys = this.validateKeys(data.existencias);
    return this.prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
      await transaction.$queryRaw`SELECT id FROM "RegistroExistencias" WHERE id = ${registroId} AND "clienteId" = ${clienteId} FOR UPDATE`;
      const original = await transaction.registroExistencias.findUnique({
        where: { id: registroId },
        include: { detalles: true, pedidoProduccion: true, corregidoPor: { select: { id: true } }, visitaCliente: true },
      });
      if (!original || original.clienteId !== clienteId) throw new NotFoundException('Registro de existencias no encontrado');
      if (original.corregidoPor) throw new ConflictException('Este levantamiento ya fue corregido. Recarga la información antes de continuar.');
      if (!original.visitaClienteId || !original.visitaCliente ||
          original.visitaCliente.clienteId !== clienteId || original.visitaCliente.repartidorId !== original.repartidorId) {
        throw new ConflictException('Este registro histórico no tiene una visita válida para corregir');
      }
      const operativo = await this.lockAndGetOperativo(transaction, clienteId, original.repartidorId);
      const originalKeys = new Set(original.detalles.map((item) => `${item.saborId}:${item.presentacionId}`));
      const currentKeys = new Set(operativo.map((item) => `${item.saborId}:${item.presentacionId}`));
      if (originalKeys.size !== currentKeys.size || [...originalKeys].some((key) => !currentKeys.has(key))) {
        throw new ConflictException('El surtido operativo cambió. Este levantamiento no puede corregirse sin revisar la configuración.');
      }
      if (keys.length !== originalKeys.size || keys.some((key) => !originalKeys.has(key))) {
        throw new BadRequestException('La corrección debe incluir exactamente las combinaciones del levantamiento original');
      }
      if (original.pedidoProduccion) {
        if (original.pedidoProduccion.estado !== EstadoPedidoProduccion.VIGENTE) {
          throw new ConflictException('El pedido del levantamiento ya fue sustituido');
        }
        await transaction.pedidoProduccion.update({
          where: { id: original.pedidoProduccion.id }, data: { estado: EstadoPedidoProduccion.SUSTITUIDO },
        });
      }
      const result = await this.saveSnapshot(transaction, clienteId, original.repartidorId, original.visitaClienteId,
        data.existencias, operativo, original.id);
      await recordMutationSucceededInTransaction(transaction);
      return result;
    }, { maxWait: 15000, timeout: 15000 });
  }
}
