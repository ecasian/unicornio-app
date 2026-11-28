import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction, setAuditActor } from '../autenticacion/audit-transaction.js';
import { AuthService } from '../autenticacion/auth.service.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { burnPasswordCheck, verifyPassword } from '../autenticacion/password-hasher.js';
import {
  CODIGO_VIGENCIA_MS, SESION_POS_VIGENCIA_MS, generarCodigoEmparejamiento, generarToken, normalizarCodigo, sha256,
} from './pos-tokens.js';

const ROL_EMPLEADA = 'CAPTURISTA_SUCURSAL';
const PERMISO_VENDER = 'pos:vender';
const LIMITE_EMPAREJAMIENTO_IP = 10;
const LIMITE_PIN_USUARIO = 10;
const LIMITE_PIN_TERMINAL = 40;
const ULTIMO_USO_MINIMO_MS = 60 * 1000;
/** Ventana para considerar a alguien personal frecuente de una caja. */
const FRECUENTE_DIAS = 30;

export type TerminalAutenticada = { id: number; nombre: string; sucursal: { id: number; nombre: string } };
export type EstadoTerminal = 'PENDIENTE' | 'ACTIVA' | 'REVOCADA';

type FilaTerminal = {
  id: number; nombre: string; tokenHash: string | null; codigoVenceAt: Date | null; emparejadaAt: Date | null;
  revocadaAt: Date | null; ultimoUsoAt: Date | null; createdAt: Date; sucursal: { id: number; nombre: string };
};

const selectTerminal = {
  id: true, nombre: true, tokenHash: true, codigoVenceAt: true, emparejadaAt: true, revocadaAt: true, ultimoUsoAt: true, createdAt: true,
  sucursal: { select: { id: true, nombre: true } },
} as const;

function estado(terminal: Pick<FilaTerminal, 'revocadaAt' | 'tokenHash'>): EstadoTerminal {
  if (terminal.revocadaAt) return 'REVOCADA';
  return terminal.tokenHash ? 'ACTIVA' : 'PENDIENTE';
}

function vista(terminal: FilaTerminal) {
  const codigoVigente = terminal.codigoVenceAt && terminal.codigoVenceAt > new Date() ? terminal.codigoVenceAt : null;
  return {
    id: terminal.id, nombre: terminal.nombre, sucursal: terminal.sucursal, estado: estado(terminal),
    emparejadaAt: terminal.emparejadaAt, ultimoUsoAt: terminal.ultimoUsoAt, revocadaAt: terminal.revocadaAt,
    codigoVenceAt: codigoVigente, createdAt: terminal.createdAt,
  };
}

function esConflictoUnico(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class PosTerminalesService {
  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService) {}

  // ---- Administración (ERP web, permiso pos:manage) -------------------------

  async listar() {
    const terminales = await this.prisma.terminalPos.findMany({ select: { ...selectTerminal, impresoraHost: true, impresoraPuerto: true }, orderBy: [{ revocadaAt: { sort: 'desc', nulls: 'first' } }, { id: 'asc' }] });
    return terminales.map((terminal) => ({ ...vista(terminal), impresoraHost: terminal.impresoraHost, impresoraPuerto: terminal.impresoraPuerto }));
  }

  async crear(sucursalId: number, nombre: string, actorId: number, requestId?: string) {
    const codigo = generarCodigoEmparejamiento();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const sucursal = await tx.sucursal.findUnique({ where: { id: sucursalId }, select: { activo: true } });
        if (!sucursal) throw new NotFoundException('Sucursal no encontrada');
        if (!sucursal.activo) throw new BadRequestException('La sucursal está inactiva');
        const terminal = await tx.terminalPos.create({
          data: { sucursalId, nombre: nombre.trim(), codigoHash: sha256(codigo), codigoVenceAt: new Date(Date.now() + CODIGO_VIGENCIA_MS) },
          select: selectTerminal,
        });
        await tx.eventoAuditoria.create({ data: {
          actorUsuarioId: actorId, accion: 'POS_TERMINAL_CREATED', ruta: '/api/pos/terminales', metodo: 'POST', resultado: 'SUCCESS', requestId,
          metadata: { terminalId: terminal.id, sucursalId },
        } });
        await recordMutationSucceededInTransaction(tx);
        return { ...vista(terminal), codigo };
      });
    } catch (error) {
      if (esConflictoUnico(error)) throw new ConflictException('La sucursal ya tiene una terminal de caja; revócala antes de crear otra');
      throw error;
    }
  }

  /** Genera un código nuevo para emparejar (o reemplazar) la tablet de una terminal no revocada. */
  async regenerarCodigo(id: number, actorId: number, requestId?: string) {
    const codigo = generarCodigoEmparejamiento();
    return this.prisma.$transaction(async (tx) => {
      const actualizada = await tx.terminalPos.updateMany({
        where: { id, revocadaAt: null },
        data: { codigoHash: sha256(codigo), codigoVenceAt: new Date(Date.now() + CODIGO_VIGENCIA_MS) },
      });
      if (!actualizada.count) throw new NotFoundException('Terminal vigente no encontrada');
      const terminal = await tx.terminalPos.findUniqueOrThrow({ where: { id }, select: selectTerminal });
      await tx.eventoAuditoria.create({ data: {
        actorUsuarioId: actorId, accion: 'POS_TERMINAL_CODE_CREATED', ruta: `/api/pos/terminales/${id}/codigo`, metodo: 'POST', resultado: 'SUCCESS', requestId,
        metadata: { terminalId: id },
      } });
      await recordMutationSucceededInTransaction(tx);
      return { ...vista(terminal), codigo };
    });
  }

  async revocar(id: number, actorId: number, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const actualizada = await tx.terminalPos.updateMany({
        where: { id, revocadaAt: null },
        data: { revocadaAt: now, tokenHash: null, emparejadaAt: null, codigoHash: null, codigoVenceAt: null },
      });
      if (!actualizada.count) throw new NotFoundException('Terminal vigente no encontrada');
      await tx.sesionPos.updateMany({ where: { terminalId: id, revokedAt: null }, data: { revokedAt: now } });
      await tx.eventoAuditoria.create({ data: {
        actorUsuarioId: actorId, accion: 'POS_TERMINAL_REVOKED', ruta: `/api/pos/terminales/${id}/revocacion`, metodo: 'POST', resultado: 'SUCCESS', requestId,
        metadata: { terminalId: id },
      } });
      await recordMutationSucceededInTransaction(tx);
      return vista(await tx.terminalPos.findUniqueOrThrow({ where: { id }, select: selectTerminal }));
    });
  }

  /** Impresora de tickets de la terminal (IP o nombre en la red de la sucursal). */
  async configurarImpresora(id: number, host: string | null | undefined, puerto: number | undefined) {
    const actualizada = await this.prisma.terminalPos.updateMany({
      where: { id, revocadaAt: null },
      data: { impresoraHost: host?.trim() ? host.trim() : null, ...(puerto ? { impresoraPuerto: puerto } : {}) },
    });
    if (!actualizada.count) throw new NotFoundException('Terminal vigente no encontrada');
    const terminal = await this.prisma.terminalPos.findUniqueOrThrow({ where: { id }, select: { ...selectTerminal, impresoraHost: true, impresoraPuerto: true } });
    return { ...vista(terminal), impresoraHost: terminal.impresoraHost, impresoraPuerto: terminal.impresoraPuerto };
  }

  // ---- Terminal (tablet) -----------------------------------------------------

  /** Canjea el código de un solo uso por el token de la terminal. Reemplaza cualquier tablet anterior. */
  async emparejar(codigoCapturado: string, ip: string, requestId?: string) {
    await this.auth.consumeRateLimit(`pos-pairing-ip\0${ip}`, LIMITE_EMPAREJAMIENTO_IP);
    const codigo = normalizarCodigo(codigoCapturado);
    const token = generarToken();
    const resultado = codigo ? await this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<Array<{ id: number }>>`SELECT id FROM "TerminalPos" WHERE "codigoHash" = ${sha256(codigo)} FOR UPDATE`;
      if (!filas.length) return null;
      const terminal = await tx.terminalPos.findUniqueOrThrow({ where: { id: filas[0].id }, select: { ...selectTerminal, codigoVenceAt: true } });
      if (terminal.revocadaAt || !terminal.codigoVenceAt || terminal.codigoVenceAt <= new Date()) return null;
      const now = new Date();
      await tx.terminalPos.update({
        where: { id: terminal.id },
        data: { tokenHash: sha256(token), emparejadaAt: now, ultimoUsoAt: now, codigoHash: null, codigoVenceAt: null },
      });
      // La tablet anterior (si la había) deja de servir: sus sesiones se cierran.
      await tx.sesionPos.updateMany({ where: { terminalId: terminal.id, revokedAt: null }, data: { revokedAt: now } });
      await tx.eventoAuditoria.create({ data: {
        accion: 'POS_TERMINAL_PAIRED', ruta: '/api/pos/terminal/emparejamiento', metodo: 'POST', resultado: 'SUCCESS', requestId,
        metadata: { terminalId: terminal.id, sucursalId: terminal.sucursal.id },
      } });
      await recordMutationSucceededInTransaction(tx);
      return { id: terminal.id, nombre: terminal.nombre, sucursal: terminal.sucursal };
    }) : null;
    if (!resultado) {
      await this.prisma.eventoAuditoria.create({ data: { accion: 'POS_TERMINAL_PAIRING_FAILED', ruta: '/api/pos/terminal/emparejamiento', metodo: 'POST', resultado: 'DENIED', requestId } });
      throw new UnauthorizedException('Código inválido o vencido');
    }
    return { token, terminal: resultado };
  }

  /** Valida el token de la terminal; devuelve null si no existe, está revocada o la sucursal está inactiva. */
  async autenticarTerminal(token: string): Promise<TerminalAutenticada | null> {
    const terminal = await this.prisma.terminalPos.findUnique({
      where: { tokenHash: sha256(token) },
      select: { id: true, nombre: true, revocadaAt: true, ultimoUsoAt: true, sucursal: { select: { id: true, nombre: true, activo: true } } },
    });
    if (!terminal || terminal.revocadaAt || !terminal.sucursal.activo) return null;
    if (!terminal.ultimoUsoAt || Date.now() - terminal.ultimoUsoAt.getTime() > ULTIMO_USO_MINIMO_MS) {
      await this.prisma.terminalPos.update({ where: { id: terminal.id }, data: { ultimoUsoAt: new Date() } });
    }
    return { id: terminal.id, nombre: terminal.nombre, sucursal: { id: terminal.sucursal.id, nombre: terminal.sucursal.nombre } };
  }

  /**
   * Inicio de sesión de la cajera en la terminal. Las empleadas usan su PIN de seis
   * dígitos; las cuentas sin rol de empleada (administradores) usan su contraseña.
   */
  async iniciarSesion(terminal: TerminalAutenticada, usernameInput: string, pin: string, requestId?: string) {
    const username = usernameInput.trim().toLowerCase();
    const usuario = await this.prisma.usuarioInterno.findUnique({
      where: { username },
      select: { id: true, activo: true, eliminadoAt: true, passwordHash: true, roles: { select: { rol: { select: { codigo: true } } } } },
    });
    await this.auth.consumeRateLimit(`pos-pin-terminal\0${terminal.id}`, LIMITE_PIN_TERMINAL);
    await this.auth.consumeRateLimit(`pos-pin-user\0${usuario ? `user:${usuario.id}` : `unknown:${username}`}`, LIMITE_PIN_USUARIO);
    const esEmpleada = usuario?.roles.some(({ rol }) => rol.codigo === ROL_EMPLEADA) ?? false;
    const formatoValido = esEmpleada ? /^\d{6}$/.test(pin) : pin.length >= 12;
    const puedeVerificar = usuario && usuario.activo && !usuario.eliminadoAt && usuario.passwordHash && formatoValido;
    const coincide = puedeVerificar ? await verifyPassword(pin, usuario.passwordHash) : (await burnPasswordCheck(pin), false);
    let user: AuthenticatedUser | null = null;
    if (usuario && coincide) {
      user = await this.auth.loadActiveUser(usuario.id).catch(() => null);
    }
    if (!usuario || !coincide || !user || !user.permissions.includes(PERMISO_VENDER)) {
      await this.prisma.eventoAuditoria.create({ data: {
        actorUsuarioId: user?.id ?? null, accion: 'POS_LOGIN_FAILED', ruta: '/api/pos/terminal/sesiones', metodo: 'POST', resultado: 'DENIED', requestId,
        metadata: { terminalId: terminal.id },
      } });
      throw new UnauthorizedException('Usuario o PIN incorrectos');
    }
    setAuditActor(user.id);
    const token = generarToken();
    const expiraAt = new Date(Date.now() + SESION_POS_VIGENCIA_MS);
    const cajera = user;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "UsuarioInterno" WHERE id = ${cajera.id} FOR UPDATE`;
      const vigente = await tx.usuarioInterno.findUnique({ where: { id: cajera.id }, select: { activo: true, passwordHash: true } });
      if (!vigente?.activo || vigente.passwordHash !== usuario.passwordHash) throw new UnauthorizedException('Usuario o PIN incorrectos');
      // Una sola caja: al entrar una cajera se cierran las sesiones previas de la terminal.
      await tx.sesionPos.updateMany({ where: { terminalId: terminal.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.sesionPos.create({ data: { terminalId: terminal.id, usuarioId: cajera.id, tokenHash: sha256(token), expiresAt: expiraAt } });
      await tx.eventoAuditoria.create({ data: {
        actorUsuarioId: cajera.id, accion: 'POS_LOGIN', ruta: '/api/pos/terminal/sesiones', metodo: 'POST', resultado: 'SUCCESS', requestId,
        metadata: { terminalId: terminal.id, sucursalId: terminal.sucursal.id },
      } });
      await recordMutationSucceededInTransaction(tx);
    });
    return { sesionToken: token, expiraAt, usuario: { id: cajera.id, nombre: cajera.nombre, username: cajera.username } };
  }

  /**
   * Personas que pueden entrar en la caja, para elegirse en una lista y capturar
   * solo su PIN: empleadas con PIN activado y administradores (con contraseña).
   * No devuelve hashes ni datos de contacto.
   */
  async listarCajeras(terminalId: number) {
    const usuarios = await this.prisma.usuarioInterno.findMany({
      where: {
        activo: true, eliminadoAt: null, passwordHash: { not: '' },
        roles: { some: { rol: { permisos: { some: { permiso: { codigo: PERMISO_VENDER } } } } } },
      },
      select: { id: true, nombre: true, username: true, roles: { select: { rol: { select: { codigo: true } } } } },
    });
    // Orden por uso: primero quien entró a esta caja en los últimos días (más veces y
    // más reciente arriba); después el resto en orden alfabético. Nadie lo configura.
    const desde = new Date(Date.now() - FRECUENTE_DIAS * 24 * 60 * 60 * 1000);
    const uso = await this.prisma.sesionPos.groupBy({
      by: ['usuarioId'], where: { terminalId, createdAt: { gte: desde } }, _count: { _all: true }, _max: { createdAt: true },
    });
    const usoPorUsuario = new Map(uso.map((fila) => [fila.usuarioId, { veces: fila._count._all, ultima: fila._max.createdAt?.getTime() ?? 0 }]));
    return usuarios
      .map(({ roles, ...usuario }) => ({
        ...usuario,
        metodo: roles.some(({ rol }) => rol.codigo === ROL_EMPLEADA) ? 'PIN' as const : 'CONTRASENA' as const,
        frecuente: usoPorUsuario.has(usuario.id),
      }))
      .sort((a, b) => {
        if (a.metodo !== b.metodo) return a.metodo === 'PIN' ? -1 : 1;
        const ua = usoPorUsuario.get(a.id);
        const ub = usoPorUsuario.get(b.id);
        if (ua && ub) return ub.veces - ua.veces || ub.ultima - ua.ultima;
        if (ua || ub) return ua ? -1 : 1;
        return a.nombre.localeCompare(b.nombre, 'es');
      });
  }

  /** Valida la sesión de cajera y que pertenezca a esta terminal; recarga roles y permisos vigentes. */
  async autenticarSesion(terminal: TerminalAutenticada, token: string): Promise<{ user: AuthenticatedUser; sesionId: string } | null> {
    const sesion = await this.prisma.sesionPos.findUnique({
      where: { tokenHash: sha256(token) },
      select: { id: true, terminalId: true, usuarioId: true, revokedAt: true, expiresAt: true },
    });
    if (!sesion || sesion.terminalId !== terminal.id || sesion.revokedAt || sesion.expiresAt <= new Date()) return null;
    const user = await this.auth.loadActiveUser(sesion.usuarioId).catch(() => null);
    if (!user || !user.permissions.includes(PERMISO_VENDER)) return null;
    return { user, sesionId: sesion.id };
  }

  async cerrarSesion(sesionId: string, actorId: number, terminalId: number, requestId?: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.sesionPos.updateMany({ where: { id: sesionId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.eventoAuditoria.create({ data: {
        actorUsuarioId: actorId, accion: 'POS_LOGOUT', ruta: '/api/pos/terminal/sesiones/cierre', metodo: 'POST', resultado: 'SUCCESS', requestId,
        metadata: { terminalId },
      } });
      await recordMutationSucceededInTransaction(tx);
    });
    return { ok: true as const };
  }
}
