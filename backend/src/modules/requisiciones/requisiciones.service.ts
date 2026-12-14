import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoRequisicion, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { TerminalAutenticada } from '../pos/pos-terminales.service.js';
import { CancelarRequisicionDto, CancelarRequisicionTabletDto, CrearRequisicionDto, RequisicionesQueryDto } from './dto.js';

const DIAS_HISTORIAL = 31;
const persona = { select: { id: true, nombre: true } } as const;
export const requisicionInclude = {
  sucursal: { select: { id: true, nombre: true } },
  solicitadaPor: persona,
  canceladaPor: persona,
  sabores: { include: { sabor: { select: { id: true, nombre: true } } }, orderBy: { saborId: 'asc' as const } },
  insumos: { include: { insumo: { select: { id: true, nombre: true, clase: true } } }, orderBy: { insumoId: 'asc' as const } },
} satisfies Prisma.RequisicionSucursalInclude;
type RequisicionCompleta = Prisma.RequisicionSucursalGetPayload<{ include: typeof requisicionInclude }>;
type Tx = Prisma.TransactionClient;

const textoLimpio = (valor?: string) => (valor?.trim() ? valor.trim() : null);

export function serializarRequisicion(r: RequisicionCompleta) {
  return {
    id: r.id, uuid: r.uuid, sucursal: r.sucursal, estado: r.estado, solicitadaPor: r.solicitadaPor, creadaAt: r.createdAt, nota: r.nota,
    traspasoId: r.traspasoId, atendidaAt: r.atendidaAt, notaAtencion: r.notaAtencion,
    canceladaPor: r.canceladaPor, canceladaAt: r.canceladaAt, motivoCancelacion: r.motivoCancelacion,
    sabores: r.sabores.map((d) => ({ saborId: d.saborId, sabor: d.sabor.nombre, litros: d.litros.toString() })),
    insumos: r.insumos.map((d) => ({ insumoId: d.insumoId, insumo: d.insumo.nombre, clase: d.insumo.clase, piezas: d.piezas })),
  };
}

/**
 * Al enviar un traspaso que atiende requisiciones (fase C): deben estar abiertas y ser de la sucursal destino. Si el
 * traspaso surte menos de lo pedido (sumando las requisiciones) en algún sabor o insumo, quedan atendidas
 * parcialmente y la nota es obligatoria. Debe llamarse dentro de la transacción del traspaso.
 */
export async function validarRequisicionesDeTraspaso(
  tx: Tx, ids: number[], sucursalId: number, litrosEnviados: Map<number, Prisma.Decimal>, piezasEnviadas: Map<number, number>, nota: string | null,
) {
  if (!ids.length) return { parcial: false };
  await tx.$queryRaw`SELECT id FROM "RequisicionSucursal" WHERE id = ANY(${ids}::int[]) FOR UPDATE`;
  const requisiciones = await tx.requisicionSucursal.findMany({ where: { id: { in: ids } }, include: { sabores: true, insumos: true } });
  if (requisiciones.length !== ids.length || requisiciones.some((r) => r.sucursalId !== sucursalId || r.estado !== EstadoRequisicion.ABIERTA)) {
    throw new ConflictException('Solo se atienden requisiciones abiertas de la sucursal destino; actualiza la lista');
  }
  const litrosPedidos = new Map<number, Prisma.Decimal>();
  const piezasPedidas = new Map<number, number>();
  for (const r of requisiciones) {
    for (const d of r.sabores) litrosPedidos.set(d.saborId, (litrosPedidos.get(d.saborId) ?? new Prisma.Decimal(0)).plus(d.litros));
    for (const d of r.insumos) piezasPedidas.set(d.insumoId, (piezasPedidas.get(d.insumoId) ?? 0) + d.piezas);
  }
  const parcial = [...litrosPedidos].some(([saborId, litros]) => (litrosEnviados.get(saborId) ?? new Prisma.Decimal(0)).lessThan(litros))
    || [...piezasPedidas].some(([insumoId, piezas]) => (piezasEnviadas.get(insumoId) ?? 0) < piezas);
  if (parcial && (!nota || nota.length < 3)) {
    throw new BadRequestException('El traspaso surte menos de lo pedido en las requisiciones: explica en la nota qué faltó (3 a 500 caracteres)');
  }
  return { parcial };
}

export async function marcarRequisicionesAtendidas(tx: Tx, ids: number[], traspasoId: number, parcial: boolean, nota: string | null) {
  if (!ids.length) return;
  await tx.requisicionSucursal.updateMany({ where: { id: { in: ids } }, data: {
    estado: parcial ? EstadoRequisicion.ATENDIDA_PARCIAL : EstadoRequisicion.ATENDIDA, traspasoId, atendidaAt: new Date(), notaAtencion: nota && nota.length >= 3 ? nota : null,
  } });
}

/** Cancelar un traspaso en camino regresa sus requisiciones a abiertas para atenderlas en otro. */
export async function reabrirRequisicionesDeTraspaso(tx: Tx, traspasoId: number) {
  await tx.requisicionSucursal.updateMany({ where: { traspasoId }, data: { estado: EstadoRequisicion.ABIERTA, traspasoId: null, atendidaAt: null, notaAtencion: null } });
}

/** Requisiciones extraordinarias de las sucursales (fase C de insumos). */
@Injectable()
export class RequisicionesService {
  constructor(private readonly prisma: PrismaService) {}

  /** La empleada levanta una requisición en la tablet (requiere internet). Idempotente por uuid. */
  async crear(terminal: TerminalAutenticada, actor: AuthenticatedUser, data: CrearRequisicionDto) {
    const sucursalId = terminal.sucursal.id;
    const previa = await this.prisma.requisicionSucursal.findUnique({ where: { uuid: data.uuid }, include: requisicionInclude });
    if (previa) {
      if (previa.sucursalId !== sucursalId) throw new ConflictException('Ese identificador ya se usó en otra sucursal');
      return serializarRequisicion(previa);
    }
    if (!data.sabores.length && !data.insumos.length) throw new BadRequestException('Agrega al menos un sabor o un insumo a la requisición');
    const saborIds = data.sabores.map((s) => s.saborId);
    const insumoIds = data.insumos.map((i) => i.insumoId);
    if (new Set(saborIds).size !== saborIds.length || new Set(insumoIds).size !== insumoIds.length) throw new BadRequestException('No repitas sabores ni insumos en la requisición');
    const litros = data.sabores.map((s) => new Prisma.Decimal(s.litros));
    if (litros.some((l) => l.lte(0))) throw new BadRequestException('Los litros de cada sabor deben ser mayores a cero');
    const [surtido, insumos] = await Promise.all([
      this.prisma.stockObjetivoSucursal.count({ where: { sucursalId, saborId: { in: saborIds }, sabor: { activo: true } } }),
      this.prisma.stockObjetivoInsumoSucursal.count({ where: { sucursalId, insumoId: { in: insumoIds }, insumo: { activo: true } } }),
    ]);
    if (surtido !== saborIds.length) throw new ConflictException('Algún sabor ya no está en el surtido de la sucursal; actualiza el catálogo');
    if (insumos !== insumoIds.length) throw new ConflictException('Algún insumo ya no lo lleva la sucursal; actualiza el catálogo');
    return this.prisma.$transaction(async (tx) => {
      try {
        const creada = await tx.requisicionSucursal.create({ data: {
          uuid: data.uuid, sucursalId, terminalId: terminal.id, solicitadaPorId: actor.id, nota: textoLimpio(data.nota),
          sabores: { createMany: { data: data.sabores.map((s, i) => ({ saborId: s.saborId, litros: litros[i] })) } },
          insumos: { createMany: { data: data.insumos.map((i) => ({ insumoId: i.insumoId, piezas: i.piezas })) } },
        }, include: requisicionInclude });
        await recordMutationSucceededInTransaction(tx);
        return serializarRequisicion(creada);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('La requisición ya se registró; actualiza la lista');
        throw error;
      }
    });
  }

  /** Requisiciones de la sucursal para la tablet: las abiertas y las de los últimos 31 días. Sin saldos. */
  async deSucursal(sucursalId: number) {
    const desde = new Date(Date.now() - DIAS_HISTORIAL * 86_400_000);
    const lista = await this.prisma.requisicionSucursal.findMany({
      where: { sucursalId, OR: [{ estado: EstadoRequisicion.ABIERTA }, { createdAt: { gte: desde } }] },
      include: requisicionInclude, orderBy: { id: 'desc' },
    });
    return { requisiciones: lista.map(serializarRequisicion) };
  }

  /** Consulta del ERP: abiertas de todas las sucursales y las de los últimos 31 días, con filtros. */
  async listar(query: RequisicionesQueryDto) {
    const desde = new Date(Date.now() - DIAS_HISTORIAL * 86_400_000);
    const lista = await this.prisma.requisicionSucursal.findMany({
      where: {
        ...(query.sucursalId ? { sucursalId: query.sucursalId } : {}),
        ...(query.estado ? { estado: query.estado } : {}),
        OR: [{ estado: EstadoRequisicion.ABIERTA }, { createdAt: { gte: desde } }],
      },
      include: requisicionInclude, orderBy: { id: 'desc' },
    });
    return { requisiciones: lista.map(serializarRequisicion) };
  }

  /** En la tablet, solo quien la hizo cancela una requisición abierta. */
  async cancelarEnTablet(terminal: TerminalAutenticada, actor: AuthenticatedUser, id: number, data: CancelarRequisicionTabletDto) {
    return this.cancelar(id, actor, textoLimpio(data.motivo), (r) => {
      if (r.sucursalId !== terminal.sucursal.id) throw new NotFoundException('Requisición no encontrada en esta sucursal');
      if (r.solicitadaPorId !== actor.id) throw new ForbiddenException('Solo quien hizo la requisición la cancela en la tablet; un administrador puede cancelarla en el ERP');
    });
  }

  /** Un administrador cancela desde el ERP, con motivo. */
  async cancelarEnErp(id: number, actor: AuthenticatedUser, data: CancelarRequisicionDto) {
    const motivo = data.motivo.trim();
    if (motivo.length < 3) throw new BadRequestException('Escribe el motivo de la cancelación (3 a 500 caracteres)');
    return this.cancelar(id, actor, motivo, () => undefined);
  }

  private async cancelar(id: number, actor: AuthenticatedUser, motivo: string | null, autorizar: (r: { sucursalId: number; solicitadaPorId: number }) => void) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT "id" FROM "RequisicionSucursal" WHERE "id" = ${id} FOR UPDATE`);
      if (!rows.length) throw new NotFoundException('Requisición no encontrada');
      const actual = await tx.requisicionSucursal.findUniqueOrThrow({ where: { id }, select: { sucursalId: true, solicitadaPorId: true, estado: true } });
      autorizar(actual);
      if (actual.estado !== EstadoRequisicion.ABIERTA) throw new ConflictException('Solo se cancela una requisición abierta');
      const cancelada = await tx.requisicionSucursal.update({ where: { id }, data: {
        estado: EstadoRequisicion.CANCELADA, canceladaPorId: actor.id, canceladaAt: new Date(), motivoCancelacion: motivo,
      }, include: requisicionInclude });
      await recordMutationSucceededInTransaction(tx);
      return serializarRequisicion(cancelada);
    });
  }
}
