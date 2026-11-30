import { BadRequestException, ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../../db/prisma.service.js';
import { AuthService } from '../autenticacion/auth.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { CorteZDiferidoDto, MovimientoDiferidoDto, OperacionSincronizacionDto, TurnoDiferidoDto, VentaDiferidaDto } from './dto.js';
import { PosCajaService, momentoDiferido } from './pos-caja.service.js';
import type { TerminalAutenticada } from './pos-terminales.service.js';
import { PosVentasService } from './pos-ventas.service.js';

const PERMISO_VENDER = 'pos:vender';
/** Ventana para aceptar operaciones sin sesión: la persona debió entrar a esta caja en estos días. */
const DIAS_CAJA_CONOCIDA = 30;

export type ResultadoOperacion = { uuid: string; estado: 'OK' | 'DUPLICADA' | 'ERROR'; mensaje?: string; datos?: unknown };

async function validarDatos<T extends object>(clase: new () => T, datos: unknown): Promise<T> {
  const instancia = plainToInstance(clase, datos ?? {});
  const errores = await validate(instancia, { whitelist: true, forbidNonWhitelisted: true });
  if (errores.length) {
    const mensajes = errores.flatMap((error) => Object.values(error.constraints ?? {}).concat(error.children?.length ? [`${error.property} inválido`] : []));
    throw new BadRequestException(mensajes.join(', ') || 'Datos inválidos');
  }
  return instancia;
}

/**
 * Sincronización de la cola de la tablet. Procesa las operaciones en orden y es
 * idempotente: cada una lleva su uuid. Un error de negocio (4xx) se informa en esa
 * operación y se sigue con las demás; un error del servidor corta el lote para que
 * la tablet lo reintente completo.
 */
@Injectable()
export class PosSincronizacionService {
  constructor(
    private readonly prisma: PrismaService, private readonly auth: AuthService,
    private readonly caja: PosCajaService, private readonly ventas: PosVentasService,
  ) {}

  /**
   * Quién hizo la operación. Con la sesión vigente de esa persona, normal. Sin sesión,
   * solo si la operación se hizo sin internet y la persona ya había entrado a esta caja
   * en los últimos 30 días (la misma regla que permite su PIN sin red en la tablet).
   */
  private async usuarioDeOperacion(terminal: TerminalAutenticada, operacion: OperacionSincronizacionDto, sesion: AuthenticatedUser | null): Promise<AuthenticatedUser> {
    if (sesion && sesion.id === operacion.usuarioId) return sesion;
    if (!operacion.sinConexion) throw new UnauthorizedException('La operación requiere la sesión de quien la hizo');
    const usuario = await this.auth.loadActiveUser(operacion.usuarioId).catch(() => null);
    if (!usuario || !usuario.permissions.includes(PERMISO_VENDER)) throw new ForbiddenException('La persona ya no puede operar en la caja');
    const desde = new Date(Date.now() - DIAS_CAJA_CONOCIDA * 24 * 60 * 60 * 1000);
    const conocida = await this.prisma.sesionPos.count({ where: { terminalId: terminal.id, usuarioId: usuario.id, createdAt: { gte: desde } } });
    if (!conocida) throw new ForbiddenException('La persona no había entrado a esta caja; su operación sin internet no se acepta');
    return usuario;
  }

  async sincronizar(terminal: TerminalAutenticada, sesion: AuthenticatedUser | null, operaciones: OperacionSincronizacionDto[], requestId?: string) {
    const resultados: ResultadoOperacion[] = [];
    for (const operacion of operaciones) {
      try {
        const usuario = await this.usuarioDeOperacion(terminal, operacion, sesion);
        const ocurridoAt = momentoDiferido(operacion.ocurridoAt, 'la operación');
        const opciones = { ocurridoAt, sinConexion: operacion.sinConexion };
        let datos: { duplicado?: boolean; duplicada?: boolean } & Record<string, unknown>;
        switch (operacion.tipo) {
          case 'ABRIR_TURNO': {
            const turno = await validarDatos(TurnoDiferidoDto, operacion.datos);
            datos = await this.caja.abrir(terminal, usuario, { uuid: operacion.uuid, fondoInicial: turno.fondoInicial, conteo: turno.conteo }, requestId, opciones);
            break;
          }
          case 'MOVIMIENTO': {
            const movimiento = await validarDatos(MovimientoDiferidoDto, operacion.datos);
            datos = await this.caja.registrarMovimiento(terminal, usuario, { uuid: operacion.uuid, tipo: movimiento.tipo, monto: movimiento.monto, motivo: movimiento.motivo }, requestId, { ...opciones, turnoUuid: movimiento.turnoUuid });
            break;
          }
          case 'VENTA': {
            const venta = await validarDatos(VentaDiferidaDto, operacion.datos);
            const { turnoUuid, ...resto } = venta;
            datos = await this.ventas.registrar(terminal, usuario, { ...resto, uuid: operacion.uuid }, requestId, { tolerante: true, turnoUuid, sinConexion: operacion.sinConexion });
            break;
          }
          case 'CORTE_Z': {
            const corte = await validarDatos(CorteZDiferidoDto, operacion.datos);
            datos = await this.caja.corteZDiferido(terminal, usuario, corte, requestId, opciones);
            break;
          }
        }
        resultados.push({ uuid: operacion.uuid, estado: datos.duplicado || datos.duplicada ? 'DUPLICADA' : 'OK', datos });
      } catch (error) {
        if (error instanceof HttpException && error.getStatus() < 500) {
          const respuesta = error.getResponse();
          const mensaje = typeof respuesta === 'object' && respuesta && 'message' in respuesta ? String((respuesta as { message: unknown }).message) : error.message;
          resultados.push({ uuid: operacion.uuid, estado: 'ERROR', mensaje });
          continue;
        }
        throw error;
      }
    }
    if (resultados.some((resultado) => resultado.estado === 'ERROR')) {
      await this.prisma.eventoAuditoria.create({ data: {
        actorUsuarioId: sesion?.id ?? null, accion: 'POS_SYNC_REJECTED_OPERATIONS', ruta: '/api/pos/terminal/sincronizacion', metodo: 'POST', resultado: 'FAILED', requestId,
        metadata: { terminalId: terminal.id, rechazadas: resultados.filter((resultado) => resultado.estado === 'ERROR').map((resultado) => resultado.uuid) },
      } });
    }
    return { resultados };
  }
}
