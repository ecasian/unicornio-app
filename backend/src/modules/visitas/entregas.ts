import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Prisma, TipoMovimientoProduccion } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsInt, Max, Min, ValidateNested } from 'class-validator';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { CurrentUser, type AuthenticatedUser } from '../autenticacion/auth.security.js';
import { lockInventarioProduccion } from '../inventario-produccion/inventario-produccion.ledger.js';
import { DEFAULT_BUSINESS_TIMEZONE } from '../produccion/business-date.js';
import { STOCK_OBJETIVO_LOCK_NAMESPACE } from '../stock-objetivo/stock-objetivo.service.js';
import { mensajeVencida, plazoDeVisita, plazoVisitas } from './plazo-visita.js';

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
}

const entregaInclude = {
  detalles: {
    include: { sabor: { select: { id: true, nombre: true } }, presentacion: { select: { id: true, nombre: true, litrosEquivalentes: true } } },
    orderBy: [{ saborId: 'asc' }, { presentacionId: 'asc' }],
  },
  corregidaPor: { select: { id: true } },
} satisfies Prisma.EntregaVisitaInclude;

const vista = (e: Prisma.EntregaVisitaGetPayload<{ include: typeof entregaInclude }>) => ({
  id: e.id, visitaClienteId: e.visitaClienteId, corrigeEntregaId: e.corrigeEntregaId, createdAt: e.createdAt, vigente: e.corregidaPor === null,
  descuentaProduccion: e.descuentaProduccion,
  detalles: e.detalles.map((d) => ({
    saborId: d.saborId, sabor: d.sabor.nombre, presentacionId: d.presentacionId, presentacion: d.presentacion.nombre, entregado: d.entregado, merma: d.merma,
  })),
});

/**
 * Entrega real y merma de una visita a tienda (requisito de la predicción de ventas): se capturan después del
 * levantamiento, con sus mismas combinaciones. Volver a registrar el mismo día crea una corrección versionada.
 * Una visita de anoche registra aquí su entrega faltante hasta las 06:00 (DN-4), pero ya no corrige una registrada.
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

  async registrar(clienteId: number, visitaId: number, data: RegistrarEntregaDto, actor?: AuthenticatedUser) {
    const claves = data.detalles.map((d) => `${d.saborId}:${d.presentacionId}`);
    if (new Set(claves).size !== claves.length) throw new BadRequestException('No repitas una combinación de sabor y presentación');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_OBJETIVO_LOCK_NAMESPACE}::integer, ${clienteId}::integer)`;
        const visita = await tx.visitaCliente.findUnique({ where: { id: visitaId } });
        if (!visita || visita.clienteId !== clienteId) throw new NotFoundException('Visita no encontrada');
        if (visita.repartidorId !== data.repartidorId) throw new BadRequestException('La visita no corresponde al repartidor seleccionado');
        const plazo = plazoDeVisita(visita.llegadaAt, plazoVisitas(this.timezone, new Date()));
        if (plazo === 'VENCIDA') throw new ConflictException(mensajeVencida('la entrega'));
        // Se entrega sobre lo contado: exige el levantamiento vigente de la visita y sus mismas combinaciones.
        const levantamiento = await tx.registroExistencias.findFirst({
          where: { visitaClienteId: visitaId, corregidoPor: null }, select: { detalles: { select: { saborId: true, presentacionId: true } } },
        });
        if (!levantamiento) throw new ConflictException('Primero registra el levantamiento de la visita');
        const esperadas = new Set(levantamiento.detalles.map((d) => `${d.saborId}:${d.presentacionId}`));
        if (claves.length !== esperadas.size || claves.some((c) => !esperadas.has(c))) {
          throw new BadRequestException('Captura la entrega y la merma de cada combinación del levantamiento, incluso en cero');
        }
        await tx.$queryRaw`SELECT id FROM "EntregaVisita" WHERE "visitaClienteId" = ${visitaId} FOR UPDATE`;
        const anterior = await tx.entregaVisita.findFirst({ where: { visitaClienteId: visitaId, corregidaPor: null }, select: { id: true, descuentaProduccion: true } });
        if (anterior && plazo !== 'HOY') {
          throw new ConflictException('La entrega de esta visita ya está registrada y solo se corrige el mismo día de la visita. Se conserva la que está guardada; si hay un error, avisa a un administrador.');
        }
        // Siempre después del candado del cliente: candado del inventario de producción.
        await lockInventarioProduccion(tx);
        const conConteoInicial = Boolean(await tx.conteoProduccion.findFirst({ select: { id: true } }));
        const descuentaProduccion = anterior ? anterior.descuentaProduccion : conConteoInicial;
        const entrega = await tx.entregaVisita.create({
          data: {
            visitaClienteId: visitaId, corrigeEntregaId: anterior?.id ?? null, descuentaProduccion,
            detalles: { create: data.detalles.map(({ saborId, presentacionId, entregado, merma }) => ({ saborId, presentacionId, entregado, merma })) },
          },
          include: entregaInclude,
        });
        if (descuentaProduccion) await descontarDeProduccion(tx, entrega, visitaId, Boolean(anterior), actor?.id ?? null);
        await recordMutationSucceededInTransaction(tx);
        return vista(entrega);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('La entrega cambió mientras guardabas; vuelve a cargar la visita');
      }
      throw error;
    }
  }
}

/**
 * Lleva el inventario de producción a «menos lo entregado» en esta visita: compara los litros de la versión nueva
 * con lo que ya descontaron las versiones anteriores y registra la diferencia por sabor.
 */
async function descontarDeProduccion(
  tx: Prisma.TransactionClient,
  entrega: Prisma.EntregaVisitaGetPayload<{ include: typeof entregaInclude }>,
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
  @ApiOperation({ summary: 'Registrar (o corregir el mismo día) la entrega real y la merma de una visita' })
  registrar(
    @Param('clienteId', ParseIntPipe) clienteId: number,
    @Param('visitaId', ParseIntPipe) visitaId: number,
    @Body() data: RegistrarEntregaDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.entregas.registrar(clienteId, visitaId, data, actor);
  }
}
