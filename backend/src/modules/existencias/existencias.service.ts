import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPedidoProduccion, Prisma, TipoMovimiento } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { STOCK_OBJETIVO_LOCK_NAMESPACE, StockObjetivoService } from '../stock-objetivo/stock-objetivo.service.js';
import { mensajeVencida, plazoDeVisita, plazoVisitas } from '../visitas/plazo-visita.js';
import { conflictoReparto, solicitudRepetida, versionAuditada, type IntencionReparto } from '../visitas/solicitud-reparto.js';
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

      const repartidor = await transaction.repartidor.findUnique({ where: { id: repartidorId } });
      if (!repartidor) throw new NotFoundException('Repartidor no encontrado');
      if (!repartidor.activo) throw new BadRequestException('El repartidor está inactivo');

      const operativo = await this.stockObjetivo.getOperativoInTransaction(transaction, clienteId);
      return operativo;
  }

  private async saveSnapshot(transaction: Prisma.TransactionClient, clienteId: number, repartidorId: number,
    visitaClienteId: number, existencias: Existencia[],
    operativo: Awaited<ReturnType<StockObjetivoService['getOperativoInTransaction']>>,
    corrigeRegistroExistenciasId: number | null, claveSolicitud: string | undefined) {
      const createdAt = new Date();
      const registro = await transaction.registroExistencias.create({
        data: {
          clienteId, repartidorId, visitaClienteId, corrigeRegistroExistenciasId, claveSolicitud: claveSolicitud ?? null, createdAt,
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
        throw conflictoReparto('YA_REGISTRADA', LEVANTAMIENTO_DUPLICADO);
      }
      throw error;
    }
  }

  /** Si la solicitud ya se había guardado, su registro y su pedido tal como quedaron: no recalcula nada. */
  private async repetida(transaction: Prisma.TransactionClient, clave: string | undefined, intencion: IntencionReparto) {
    const id = await solicitudRepetida(transaction, clave, intencion);
    if (id === null) return null;
    const registro = this.toResponse(await transaction.registroExistencias.findUniqueOrThrow({ where: { id }, include: registroDetails }));
    await recordMutationSucceededInTransaction(transaction, versionAuditada('RegistroExistencias', id, intencion, false));
    return { ...registro, repetida: true };
  }

  /** El registro vigente de la visita, para que la pantalla lo compare con lo que se quiso guardar. */
  private async vigenteDe(transaction: Prisma.TransactionClient, visitaClienteId: number) {
    const vigente = await transaction.registroExistencias.findFirst({ where: { visitaClienteId, corregidoPor: null }, include: registroDetails });
    return vigente && this.toResponse(vigente);
  }

  private async createOriginal(clienteId: number, data: CreateRegistroExistenciasDto, keys: string[]) {
    const intencion: IntencionReparto = {
      operacion: 'LEVANTAMIENTO', clienteId, visitaId: data.visitaClienteId, repartidorId: data.repartidorId, versionEsperada: null, renglones: data.existencias,
    };
    return this.prisma.$transaction(async (transaction) => {
      const repetida = await this.repetida(transaction, data.claveSolicitud, intencion);
      if (repetida) return repetida;
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
      const operativo = await this.lockAndGetOperativo(transaction, clienteId, data.repartidorId);
      if (operativo.length === 0) throw new BadRequestException('El cliente no tiene surtido operativo para registrar');
      const visita = await transaction.visitaCliente.findUnique({ where: { id: data.visitaClienteId } });
      if (!visita) throw new NotFoundException('Visita no encontrada');
      if (visita.clienteId !== clienteId || visita.repartidorId !== data.repartidorId) {
        throw new BadRequestException('La visita no corresponde al cliente y repartidor seleccionados');
      }
      // El advisory lock por cliente serializa esta comprobación; el índice único parcial es la última defensa.
      const vigente = await this.vigenteDe(transaction, visita.id);
      if (vigente) throw conflictoReparto('YA_REGISTRADA', LEVANTAMIENTO_DUPLICADO, { vigente, correccionPermitida: true });
      // Producción agrupa por el día local de llegada. Fuera del plazo (DN-4) el pedido caería en una fecha ya consultada.
      // La hora se toma con el candado: decide el instante en que se guarda, no el de la petición.
      if (plazoDeVisita(visita.llegadaAt, plazoVisitas(this.timezone, new Date())) === 'VENCIDA') {
        throw conflictoReparto('PLAZO_VENCIDO', mensajeVencida('el levantamiento'));
      }
      const expected = new Set(operativo.map((item) => `${item.saborId}:${item.presentacionId}`));
      if (keys.length !== expected.size || keys.some((key) => !expected.has(key))) {
        throw new BadRequestException('El surtido operativo cambió. Recarga el levantamiento antes de guardar.');
      }

      const result = await this.saveSnapshot(transaction, clienteId, data.repartidorId, visita.id, data.existencias, operativo, null, data.claveSolicitud);
      await recordMutationSucceededInTransaction(transaction, versionAuditada('RegistroExistencias', result.id, intencion, true));
      return { ...result, repetida: false };
    }, { maxWait: 15000, timeout: 15000 });
  }

  async correct(clienteId: number, registroId: number, data: CreateCorreccionExistenciasDto) {
    const keys = this.validateKeys(data.existencias);
    return this.prisma.$transaction(async (transaction) => {
      // Visita y repartidor de un registro no cambian: se leen antes del candado para reconocer un reintento.
      const corregido = await transaction.registroExistencias.findUnique({ where: { id: registroId }, select: { clienteId: true, visitaClienteId: true, repartidorId: true } });
      if (!corregido || corregido.clienteId !== clienteId) throw new NotFoundException('Registro de existencias no encontrado');
      const intencion: IntencionReparto = {
        operacion: 'CORRECCION_EXISTENCIAS', clienteId, visitaId: corregido.visitaClienteId, repartidorId: corregido.repartidorId, versionEsperada: registroId, renglones: data.existencias,
      };
      const repetida = await this.repetida(transaction, data.claveSolicitud, intencion);
      if (repetida) return repetida;
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
      await transaction.$queryRaw`SELECT id FROM "RegistroExistencias" WHERE id = ${registroId} AND "clienteId" = ${clienteId} FOR UPDATE`;
      const original = await transaction.registroExistencias.findUnique({
        where: { id: registroId },
        include: { detalles: true, pedidoProduccion: true, corregidoPor: { select: { id: true } }, visitaCliente: true },
      });
      if (!original || original.clienteId !== clienteId) throw new NotFoundException('Registro de existencias no encontrado');
      if (original.corregidoPor) {
        throw conflictoReparto('VERSION_ANTERIOR', 'Este levantamiento ya fue corregido. Recarga la información antes de continuar.', {
          vigente: original.visitaClienteId && await this.vigenteDe(transaction, original.visitaClienteId), correccionPermitida: true,
        });
      }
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
        const { count } = await transaction.pedidoProduccion.updateMany({
          where: { id: original.pedidoProduccion.id, estado: EstadoPedidoProduccion.VIGENTE }, data: { estado: EstadoPedidoProduccion.SUSTITUIDO },
        });
        if (count !== 1) throw new ConflictException('El pedido del levantamiento ya fue sustituido');
      }
      const result = await this.saveSnapshot(transaction, clienteId, original.repartidorId, original.visitaClienteId,
        data.existencias, operativo, original.id, data.claveSolicitud);
      await recordMutationSucceededInTransaction(transaction, versionAuditada('RegistroExistencias', result.id, intencion, true));
      return { ...result, repetida: false };
    }, { maxWait: 15000, timeout: 15000 });
  }
}
