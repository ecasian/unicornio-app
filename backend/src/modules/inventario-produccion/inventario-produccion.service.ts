import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, TipoMovimientoProduccion } from '@prisma/client';
import { verificarPresencia } from '../presencia/presencia.js';
import { PrismaService } from '../../db/prisma.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { RegistrarConteoProduccionDto } from './dto.js';
import { lockInventarioProduccion, saldosProduccion } from './inventario-produccion.ledger.js';

const NOMBRE_TIPO: Readonly<Record<TipoMovimientoProduccion, string>> = {
  CONTEO: 'Ajuste por conteo físico',
  SABORIZADO: 'Entrada por saborizado',
  TRASPASO_SALIDA: 'Salida por traspaso a sucursal',
  AJUSTE_TRASPASO: 'Ajuste por resolución de traspaso',
  CANCELACION_TRASPASO: 'Regresó por cancelación de traspaso',
  ENTREGA_TIENDA: 'Salida por entrega a tienda',
  AJUSTE_ENTREGA_TIENDA: 'Ajuste por corrección de entrega a tienda',
};

@Injectable()
export class InventarioProduccionService {
  constructor(private readonly prisma: PrismaService) {}

  async consultar() {
    return this.prisma.$transaction(async (tx) => {
      const [sabores, saldos, ultimoConteo, movimientos] = await Promise.all([
        tx.sabor.findMany({ select: { id: true, nombre: true, activo: true }, orderBy: { nombre: 'asc' } }),
        saldosProduccion(tx),
        tx.conteoProduccion.findFirst({ orderBy: { id: 'desc' }, select: { id: true, createdAt: true, actor: { select: { nombre: true } } } }),
        tx.movimientoInventarioProduccion.findMany({
          orderBy: { id: 'desc' }, take: 50,
          select: {
            id: true, tipo: true, litros: true, createdAt: true, traspasoId: true, sabor: { select: { nombre: true } }, actor: { select: { nombre: true } },
            entregaVisita: { select: { visitaCliente: { select: { cliente: { select: { nombre: true } } } } } },
          },
        }),
      ]);
      return {
        conteoInicialRegistrado: Boolean(ultimoConteo),
        ultimoConteo: ultimoConteo ? { id: ultimoConteo.id, fecha: ultimoConteo.createdAt, actor: ultimoConteo.actor.nombre } : null,
        // Se muestran los sabores activos y los inactivos que todavía tienen saldo.
        saldos: sabores
          .map((sabor) => ({ saborId: sabor.id, sabor: sabor.nombre, activo: sabor.activo, litros: saldos.get(sabor.id) ?? new Prisma.Decimal(0) }))
          .filter((item) => item.activo || !item.litros.isZero())
          .map((item) => ({ ...item, litros: item.litros.toString() })),
        movimientos: movimientos.map((item) => ({
          id: item.id, tipo: item.tipo, descripcion: NOMBRE_TIPO[item.tipo], sabor: item.sabor.nombre,
          litros: item.litros.toString(), fecha: item.createdAt, actor: item.actor?.nombre ?? null, traspasoId: item.traspasoId,
          tienda: item.entregaVisita?.visitaCliente.cliente.nombre ?? null,
        })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /**
   * Conteo físico: para cada sabor contado guarda el saldo del sistema y lo contado, y registra la diferencia
   * como movimiento. El primer conteo funciona como inventario inicial. Los sabores no contados no cambian.
   */
  async registrarConteo(data: RegistrarConteoProduccionDto, actor: AuthenticatedUser) {
    const ids = data.detalles.map(({ saborId }) => saborId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('No repitas sabores en el conteo');
    return this.prisma.$transaction(async (tx) => {
      await lockInventarioProduccion(tx);
      const presencia = await verificarPresencia(tx, data.ubicacion, actor);
      const activos = await tx.sabor.findMany({ where: { id: { in: ids }, activo: true }, select: { id: true } });
      if (activos.length !== ids.length) throw new BadRequestException('Todos los sabores contados deben existir y estar activos');
      const saldos = await saldosProduccion(tx, ids);
      const conteo = await tx.conteoProduccion.create({ data: { actorUsuarioId: actor.id, distanciaM: presencia?.distanciaM, precisionM: presencia?.precisionM } });
      const detalles = data.detalles.map(({ saborId, litros }) => ({
        conteoId: conteo.id, saborId, litrosSistema: saldos.get(saborId) ?? new Prisma.Decimal(0), litrosContados: new Prisma.Decimal(litros),
      }));
      await tx.detalleConteoProduccion.createMany({ data: detalles });
      const ajustes = detalles
        .map((item) => ({ saborId: item.saborId, litros: item.litrosContados.minus(item.litrosSistema) }))
        .filter((item) => !item.litros.isZero());
      if (ajustes.length) {
        await tx.movimientoInventarioProduccion.createMany({
          data: ajustes.map((item) => ({ ...item, tipo: TipoMovimientoProduccion.CONTEO, conteoId: conteo.id, actorUsuarioId: actor.id })),
        });
      }
      await recordMutationSucceededInTransaction(tx);
      return {
        id: conteo.id,
        fecha: conteo.createdAt,
        detalles: detalles.map((item) => ({
          saborId: item.saborId, litrosSistema: item.litrosSistema.toString(), litrosContados: item.litrosContados.toString(),
          diferencia: item.litrosContados.minus(item.litrosSistema).toString(),
        })),
      };
    });
  }
}
