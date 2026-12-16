import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sucursalesEnMinimo } from '../inventario-sucursales/minimos.js';
import { EstadoRequisicion, EstadoPedidoAnticipado, EstadoPropuestaAbastecimiento, EstadoTraspaso, EstadoTurnoCaja, Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { insumosBajoMinimo } from '../insumos/insumos.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate, type BusinessDateWindow } from '../produccion/business-date.js';

export type TipoPendiente = 'CANCELACIONES_POR_APROBAR' | 'DESCUENTOS_POR_APROBAR' | 'PEDIDOS_POR_CONFIRMAR' | 'TRASPASOS_CON_DIFERENCIA' | 'PROPUESTAS_EN_BORRADOR' | 'CORTES_CON_DIFERENCIA' | 'INSUMOS_BAJO_MINIMO' | 'REQUISICIONES_ABIERTAS' | 'SUCURSALES_EN_MINIMO' | 'ERRORES_SERVIDOR';
export type Pendiente = { tipo: TipoPendiente; cantidad: number; fecha?: string };

/** Permiso que permite actuar sobre cada pendiente: solo se cuenta lo que la cuenta puede resolver. */
export const PERMISO_PENDIENTE: Record<TipoPendiente, string> = {
  CANCELACIONES_POR_APROBAR: 'pos:cancelaciones-remotas',
  DESCUENTOS_POR_APROBAR: 'pos:descuentos',
  PEDIDOS_POR_CONFIRMAR: 'pedidos-anticipados:manage',
  TRASPASOS_CON_DIFERENCIA: 'traspasos:resolve',
  PROPUESTAS_EN_BORRADOR: 'abastecimiento:manage',
  CORTES_CON_DIFERENCIA: 'pos:manage',
  INSUMOS_BAJO_MINIMO: 'insumos:manage',
  REQUISICIONES_ABIERTAS: 'traspasos:manage',
  SUCURSALES_EN_MINIMO: 'traspasos:manage',
  ERRORES_SERVIDOR: 'errores-servidor:read',
};

const diaUtc = (fecha: string) => new Date(`${fecha}T00:00:00.000Z`);

/**
 * Pendientes del inicio: procesos que esperan una decisión. Solo cuenta lo que ya existe en
 * cada módulo (no crea estados nuevos) y omite los tipos en cero.
 */
@Injectable()
export class InicioService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  async pendientes(user: AuthenticatedUser, now = new Date()) {
    const puede = (tipo: TipoPendiente) => user.permissions.includes(PERMISO_PENDIENTE[tipo]);
    const hoy = resolveBusinessDate(undefined, this.timezone, now, 'today');
    const ayer = resolveBusinessDate(undefined, this.timezone, now, 'yesterday');
    const pendientes: Pendiente[] = [];
    const agregar = (pendiente: Pendiente) => { if (pendiente.cantidad > 0) pendientes.push(pendiente); };

    // Primero: una cajera espera la respuesta con el cliente enfrente.
    if (puede('CANCELACIONES_POR_APROBAR')) {
      agregar({ tipo: 'CANCELACIONES_POR_APROBAR', cantidad: await this.prisma.solicitudCancelacionVentaPos.count({ where: { estado: 'PENDIENTE' } }) });
    }
    if (puede('DESCUENTOS_POR_APROBAR')) {
      agregar({ tipo: 'DESCUENTOS_POR_APROBAR', cantidad: await this.prisma.solicitudDescuentoPos.count({ where: { estado: 'PENDIENTE' } }) });
    }
    if (puede('PEDIDOS_POR_CONFIRMAR')) {
      agregar({ tipo: 'PEDIDOS_POR_CONFIRMAR', cantidad: await this.prisma.pedidoAnticipado.count({ where: { estado: EstadoPedidoAnticipado.PENDIENTE } }) });
    }
    if (puede('TRASPASOS_CON_DIFERENCIA')) {
      agregar({ tipo: 'TRASPASOS_CON_DIFERENCIA', cantidad: await this.prisma.traspasoSucursal.count({ where: { estado: EstadoTraspaso.CON_DIFERENCIA } }) });
    }
    if (puede('PROPUESTAS_EN_BORRADOR')) agregar(await this.propuestasEnBorrador(hoy.fecha));
    if (puede('REQUISICIONES_ABIERTAS')) {
      agregar({ tipo: 'REQUISICIONES_ABIERTAS', cantidad: await this.prisma.requisicionSucursal.count({ where: { estado: EstadoRequisicion.ABIERTA, sucursal: { activo: true } } }) });
    }
    if (puede('SUCURSALES_EN_MINIMO')) agregar({ tipo: 'SUCURSALES_EN_MINIMO', cantidad: (await sucursalesEnMinimo(this.prisma)).length });
    if (puede('INSUMOS_BAJO_MINIMO')) agregar({ tipo: 'INSUMOS_BAJO_MINIMO', cantidad: (await insumosBajoMinimo(this.prisma)).length });
    if (puede('CORTES_CON_DIFERENCIA')) {
      for (const dia of [ayer, hoy]) agregar({ tipo: 'CORTES_CON_DIFERENCIA', cantidad: await this.cortesConDiferencia(dia), fecha: dia.fecha });
    }
    if (puede('ERRORES_SERVIDOR')) {
      // Errores internos del servidor de las últimas 24 horas (solo el superadministrador).
      const desde = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      agregar({ tipo: 'ERRORES_SERVIDOR', cantidad: await this.prisma.errorServidor.count({ where: { createdAt: { gte: desde } } }) });
    }
    return { fecha: hoy.fecha, timezone: hoy.timezone, pendientes };
  }

  /** Propuestas de hoy en adelante cuya versión más reciente sigue en borrador (sucursales activas). */
  private async propuestasEnBorrador(hoy: string): Promise<Pendiente> {
    const versiones = await this.prisma.propuestaAbastecimiento.findMany({
      where: { fecha: { gte: diaUtc(hoy) }, sucursal: { activo: true } },
      select: { sucursalId: true, fecha: true, version: true, estado: true },
      orderBy: [{ fecha: 'asc' }, { version: 'desc' }],
    });
    const vistas = new Set<string>();
    const borradores: string[] = [];
    for (const propuesta of versiones) {
      const fecha = propuesta.fecha.toISOString().slice(0, 10);
      const clave = `${propuesta.sucursalId}:${fecha}`;
      if (vistas.has(clave)) continue;
      vistas.add(clave);
      if (propuesta.estado === EstadoPropuestaAbastecimiento.BORRADOR) borradores.push(fecha);
    }
    return { tipo: 'PROPUESTAS_EN_BORRADOR', cantidad: borradores.length, ...(borradores.length ? { fecha: borradores[0] } : {}) };
  }

  /** Turnos abiertos ese día (como la consulta de cortes) con diferencia de efectivo o ventas con diferencias de catálogo. */
  private cortesConDiferencia(dia: BusinessDateWindow) {
    return this.prisma.turnoCaja.count({
      where: {
        abiertoAt: { gte: dia.start, lt: dia.end },
        OR: [
          { estado: EstadoTurnoCaja.CERRADO, diferencia: { not: 0 } },
          { ventas: { some: { NOT: { diferencias: { equals: Prisma.DbNull } } } } },
        ],
      },
    });
  }
}
