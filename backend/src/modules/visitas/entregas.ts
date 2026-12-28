import { BadRequestException, Body, ConflictException, Controller, Get, HttpStatus, Injectable, NotFoundException, Param, ParseIntPipe, Post, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiConflictResponse, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Prisma, TipoMovimientoProduccion } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsInt, Max, Min, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { CurrentUser, type AuthenticatedUser } from '../autenticacion/auth.security.js';
import { lockInventarioProduccion } from '../inventario-produccion/inventario-produccion.ledger.js';
import { DEFAULT_BUSINESS_TIMEZONE } from '../produccion/business-date.js';
import { STOCK_OBJETIVO_LOCK_NAMESPACE } from '../stock-objetivo/stock-objetivo.service.js';
import { mensajeVencida, plazoDeVisita, plazoVisitas } from './plazo-visita.js';
import { ClaveSolicitud, conflictoReparto, solicitudRepetida, versionAuditada, type CodigoConflicto, type IntencionReparto } from './solicitud-reparto.js';

export class DetalleEntregaDto {
  @ApiProperty() @IsInt() @Min(1) saborId!: number;
  @ApiProperty() @IsInt() @Min(1) presentacionId!: number;
  @ApiProperty({ description: 'Envases que se dejaron en la tienda' }) @IsInt() @Min(0) @Max(100000) entregado!: number;
  @ApiProperty({ description: 'Envases retirados por caducidad' }) @IsInt() @Min(0) @Max(100000) merma!: number;
}

export class RegistrarEntregaDto {
  @ApiProperty() @IsInt() @Min(1) repartidorId!: number;
  @ApiProperty({ type: [DetalleEntregaDto], description: 'Las mismas combinaciones del levantamiento vigente de la visita, incluso en cero' })
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => DetalleEntregaDto)
  detalles!: DetalleEntregaDto[];

  @ClaveSolicitud()
  claveSolicitud?: string;
}

const entregaInclude = {
  detalles: {
    include: { sabor: { select: { id: true, nombre: true } }, presentacion: { select: { id: true, nombre: true, litrosEquivalentes: true } } },
    orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
  },
  corregidaPor: { select: { id: true } },
} satisfies Prisma.EntregaVisitaInclude;

type Entrega = Prisma.EntregaVisitaGetPayload<{ include: typeof entregaInclude }>;

const vista = (e: Entrega) => ({
  id: e.id, visitaClienteId: e.visitaClienteId, corrigeEntregaId: e.corrigeEntregaId, createdAt: e.createdAt, vigente: e.corregidaPor === null,
  descuentaProduccion: e.descuentaProduccion,
  detalles: e.detalles.map((d) => ({
    saborId: d.saborId, sabor: d.sabor.nombre, presentacionId: d.presentacionId, presentacion: d.presentacion.nombre, entregado: d.entregado, merma: d.merma,
  })),
});

/**
 * Entrega real y merma de una visita a tienda (requisito de la predicción de ventas): se capturan después del
 * levantamiento, con sus mismas combinaciones. Registrar y corregir son acciones distintas: una creación nunca se convierte
 * en corrección, y una corrección indica la versión que sustituye (el mismo día de la visita). Una visita de anoche registra
 * aquí su entrega faltante hasta las 06:00 (DN-4), pero ya no corrige una registrada. Repetir una solicitud no guarda nada.
 * Lo entregado sale del inventario de producción (litros equivalentes por sabor); una corrección registra solo la
 * diferencia. Descuentan las entregas nuevas con el conteo inicial de producción hecho; si la primera versión de
 * una visita no descontó, sus correcciones tampoco. Se permite saldo negativo: el yogurt ya se entregó.
 */
@Injectable()
export class EntregasService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async vigente(clienteId: number, visitaId: number) {
    const visita = await this.prisma.visitaCliente.findUnique({ where: { id: visitaId }, select: { clienteId: true } });
    if (!visita || visita.clienteId !== clienteId) throw new NotFoundException('Visita no encontrada');
    const entrega = await this.prisma.entregaVisita.findFirst({ where: { visitaClienteId: visitaId, corregidaPor: null }, include: entregaInclude });
    return { entrega: entrega ? vista(entrega) : null };
  }

  /** Una entrega guardada, vigente o no, con la forma de las demás respuestas. */
  async porId(id: number) {
    return vista(await this.prisma.entregaVisita.findUniqueOrThrow({ where: { id }, include: entregaInclude }));
  }

  /** Primera entrega de la visita. Si ya hay una, nunca la corrige: responde un conflicto con la vigente. */
  registrar(clienteId: number, visitaId: number, data: RegistrarEntregaDto, actor?: AuthenticatedUser) {
    return this.guardar(clienteId, visitaId, null, data, actor);
  }

  /** Corrección explícita de la versión que la persona vio. Si ya no es la vigente, responde un conflicto con la que sí. */
  corregir(clienteId: number, visitaId: number, entregaId: number, data: RegistrarEntregaDto, actor?: AuthenticatedUser) {
    return this.guardar(clienteId, visitaId, entregaId, data, actor);
  }

  private async guardar(clienteId: number, visitaId: number, versionEsperada: number | null, data: RegistrarEntregaDto, actor?: AuthenticatedUser) {
    const claves = data.detalles.map((d) => `${d.saborId}:${d.presentacionId}`);
    if (new Set(claves).size !== claves.length) throw new BadRequestException('No repitas una combinación de sabor y presentación');
    const intencion: IntencionReparto = {
      operacion: versionEsperada === null ? 'ENTREGA' : 'CORRECCION_ENTREGA', clienteId, visitaId, repartidorId: data.repartidorId, versionEsperada, renglones: data.detalles,
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const repetidaId = await solicitudRepetida(tx, data.claveSolicitud, intencion);
        if (repetidaId !== null) {
          const guardada = await tx.entregaVisita.findUniqueOrThrow({ where: { id: repetidaId }, include: entregaInclude });
          await recordMutationSucceededInTransaction(tx, versionAuditada('EntregaVisita', repetidaId, intencion, false));
          return { ...vista(guardada), repetida: true, registroVigenteId: (await levantamientoVigente(tx, visitaId))?.id ?? null };
        }
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
        const visita = await tx.visitaCliente.findUnique({ where: { id: visitaId } });
        if (!visita || visita.clienteId !== clienteId) throw new NotFoundException('Visita no encontrada');
        if (visita.repartidorId !== data.repartidorId) throw new BadRequestException('La visita no corresponde al repartidor seleccionado');
        const plazo = plazoDeVisita(visita.llegadaAt, plazoVisitas(this.timezone, new Date()));
        const vigente = await tx.entregaVisita.findFirst({ where: { visitaClienteId: visitaId, corregidaPor: null }, include: entregaInclude });
        await this.comprobarVersion(tx, visitaId, versionEsperada, vigente, plazo);
        // Se entrega sobre lo contado: exige el levantamiento vigente de la visita y sus mismas combinaciones. Que el conteo
        // se haya corregido mientras se capturaba no impide registrar la entrega: es un hecho físico.
        const levantamiento = await levantamientoVigente(tx, visitaId);
        if (!levantamiento) throw new ConflictException('Primero registra el levantamiento de la visita');
        const esperadas = new Set(levantamiento.detalles.map((d) => `${d.saborId}:${d.presentacionId}`));
        if (claves.length !== esperadas.size || claves.some((c) => !esperadas.has(c))) {
          throw new BadRequestException('Captura la entrega y la merma de cada combinación del levantamiento, incluso en cero');
        }
        // Siempre después del candado del cliente: candado del inventario de producción.
        await lockInventarioProduccion(tx);
        const conConteoInicial = Boolean(await tx.conteoProduccion.findFirst({ select: { id: true } }));
        const descuentaProduccion = vigente ? vigente.descuentaProduccion : conConteoInicial;
        const entrega = await tx.entregaVisita.create({
          data: {
            visitaClienteId: visitaId, corrigeEntregaId: versionEsperada, claveSolicitud: data.claveSolicitud ?? null, descuentaProduccion,
            detalles: { create: data.detalles.map(({ saborId, presentacionId, entregado, merma }) => ({ saborId, presentacionId, entregado, merma })) },
          },
          include: entregaInclude,
        });
        if (descuentaProduccion) await descontarDeProduccion(tx, entrega, visitaId, versionEsperada !== null, actor?.id ?? null);
        await recordMutationSucceededInTransaction(tx, versionAuditada('EntregaVisita', entrega.id, intencion, true));
        return { ...vista(entrega), repetida: false, registroVigenteId: levantamiento.id };
      }, { maxWait: 15000, timeout: 15000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('La entrega cambió mientras guardabas; vuelve a cargar la visita');
      }
      throw error;
    }
  }

  /** Con el candado de la tienda: crear exige que no haya entrega; corregir, que la versión vista siga vigente y sea del mismo día. */
  private async comprobarVersion(tx: Prisma.TransactionClient, visitaId: number, versionEsperada: number | null, vigente: Entrega | null, plazo: ReturnType<typeof plazoDeVisita>) {
    const correccionPermitida = plazo === 'HOY';
    const conflicto = (codigo: CodigoConflicto, mensaje: string) => conflictoReparto(codigo, mensaje, { vigente: vigente && vista(vigente), correccionPermitida });
    if (versionEsperada === null) {
      if (vigente) throw conflicto('YA_REGISTRADA', correccionPermitida ? YA_REGISTRADA : SOLO_MISMO_DIA);
      if (plazo === 'VENCIDA') throw conflictoReparto('PLAZO_VENCIDO', mensajeVencida('la entrega'));
      return;
    }
    if (vigente?.id !== versionEsperada) {
      const esDeLaVisita = await tx.entregaVisita.findFirst({ where: { id: versionEsperada, visitaClienteId: visitaId }, select: { id: true } });
      if (!esDeLaVisita) throw new NotFoundException('La entrega que quieres corregir no es de esta visita');
      throw conflicto('VERSION_ANTERIOR', 'La entrega de esta visita cambió después de que la abriste y no se modificó. Revisa la que está registrada antes de corregirla.');
    }
    if (!correccionPermitida) throw conflicto('SOLO_MISMO_DIA', SOLO_MISMO_DIA);
  }
}

const YA_REGISTRADA = 'Esta visita ya tiene una entrega registrada y no se cambió. Para corregirla, recarga la página y toca «Corregir entrega».';
const SOLO_MISMO_DIA = 'La entrega de esta visita ya está registrada y solo se corrige el mismo día de la visita. Se conserva la que está guardada; si hay un error, avisa a un administrador.';

const levantamientoVigente = (tx: Prisma.TransactionClient, visitaId: number) => tx.registroExistencias.findFirst({
  where: { visitaClienteId: visitaId, corregidoPor: null }, select: { id: true, detalles: { select: { saborId: true, presentacionId: true } } },
});

/**
 * Lleva el inventario de producción a «menos lo entregado» en esta visita: compara los litros de la versión nueva
 * con lo que ya descontaron las versiones anteriores y registra la diferencia por sabor.
 */
async function descontarDeProduccion(
  tx: Prisma.TransactionClient,
  entrega: Entrega,
  visitaId: number,
  esCorreccion: boolean,
  actorUsuarioId: number | null,
) {
  const objetivo = new Map<number, Prisma.Decimal>();
  for (const d of entrega.detalles) {
    const litros = new Prisma.Decimal(d.presentacion.litrosEquivalentes).times(d.entregado);
    objetivo.set(d.saborId, (objetivo.get(d.saborId) ?? new Prisma.Decimal(0)).minus(litros));
  }
  const previos = await tx.movimientoInventarioProduccion.groupBy({
    by: ['saborId'], where: { entregaVisita: { visitaClienteId: visitaId }, NOT: { entregaVisitaId: entrega.id } }, _sum: { litros: true },
  });
  const descontado = new Map(previos.map((p) => [p.saborId, p._sum.litros ?? new Prisma.Decimal(0)]));
  const saborIds = [...new Set([...objetivo.keys(), ...descontado.keys()])].sort((a, b) => a - b);
  const movimientos = saborIds
    .map((saborId) => ({ saborId, litros: (objetivo.get(saborId) ?? new Prisma.Decimal(0)).minus(descontado.get(saborId) ?? new Prisma.Decimal(0)) }))
    .filter(({ litros }) => !litros.isZero())
    .map(({ saborId, litros }) => ({
      saborId, litros, entregaVisitaId: entrega.id, actorUsuarioId,
      tipo: esCorreccion ? TipoMovimientoProduccion.AJUSTE_ENTREGA_TIENDA : TipoMovimientoProduccion.ENTREGA_TIENDA,
    }));
  if (movimientos.length) await tx.movimientoInventarioProduccion.createMany({ data: movimientos });
}

@ApiTags('visitas-cliente')
@Controller('clientes/:clienteId/visitas/:visitaId/entrega')
export class EntregasController {
  constructor(private readonly entregas: EntregasService) {}

  @Get()
  @ApiOperation({ summary: 'Entrega y merma vigentes de una visita' })
  vigente(@Param('clienteId', ParseIntPipe) clienteId: number, @Param('visitaId', ParseIntPipe) visitaId: number) {
    return this.entregas.vigente(clienteId, visitaId);
  }

  @Post()
  @ApiOperation({ summary: 'Registrar la primera entrega real y merma de una visita' })
  @ApiCreatedResponse({ description: 'Se registró la entrega' })
  @ApiOkResponse({ description: 'La misma solicitud ya se había guardado y se devuelve su resultado (repetida: true)' })
  @ApiConflictResponse({ description: 'Ya hay una entrega (se devuelve la vigente), venció el plazo o la clave se usó con otro contenido' })
  async registrar(
    @Param('clienteId', ParseIntPipe) clienteId: number,
    @Param('visitaId', ParseIntPipe) visitaId: number,
    @Body() data: RegistrarEntregaDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const entrega = await this.entregas.registrar(clienteId, visitaId, data, actor);
    if (entrega.repetida) response.status(HttpStatus.OK);
    return entrega;
  }

  @Post(':entregaId/correcciones')
  @ApiOperation({ summary: 'Corregir el mismo día la versión vigente de la entrega' })
  @ApiCreatedResponse({ description: 'Se registró la corrección' })
  @ApiOkResponse({ description: 'La misma solicitud ya se había guardado y se devuelve su resultado (repetida: true)' })
  @ApiConflictResponse({ description: 'La versión indicada ya no es la vigente (se devuelve la vigente), no es del mismo día o la clave se usó con otro contenido' })
  async corregir(
    @Param('clienteId', ParseIntPipe) clienteId: number,
    @Param('visitaId', ParseIntPipe) visitaId: number,
    @Param('entregaId', ParseIntPipe) entregaId: number,
    @Body() data: RegistrarEntregaDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const entrega = await this.entregas.corregir(clienteId, visitaId, entregaId, data, actor);
    if (entrega.repetida) response.status(HttpStatus.OK);
    return entrega;
  }
}
