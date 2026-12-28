import { applyDecorators, ConflictException } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';

/**
 * Identidad de las escrituras del repartidor (levantamiento, entrega y sus correcciones). La clave dice qué intención es;
 * la versión esperada, qué vio la persona. Son independientes: repetir la clave devuelve lo guardado, y una versión
 * anterior nunca sustituye a una más reciente aunque la clave sea nueva.
 */
export type OperacionReparto = 'LEVANTAMIENTO' | 'CORRECCION_EXISTENCIAS' | 'ENTREGA' | 'CORRECCION_ENTREGA';

type Renglon = { saborId: number; presentacionId: number } & ({ cantidad: number } | { entregado: number; merma: number });

export type IntencionReparto = {
  operacion: OperacionReparto;
  clienteId: number;
  visitaId: number | null;
  repartidorId: number;
  /** Registro o entrega que se corrige; nulo al crear. */
  versionEsperada: number | null;
  renglones: Renglon[];
};

export type CodigoConflicto = 'CLAVE_EN_USO' | 'YA_REGISTRADA' | 'VERSION_ANTERIOR' | 'PLAZO_VENCIDO' | 'SOLO_MISMO_DIA';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** El mismo UUID en mayúsculas o con espacios es la misma clave; PostgreSQL lo guarda en minúsculas. */
export const normalizarClave = (valor: string) => valor.trim().toLowerCase();

/** Campo `claveSolicitud` de las cuatro escrituras. Opcional solo mientras haya pantallas anteriores abiertas. */
export function ClaveSolicitud() {
  return applyDecorators(
    ApiPropertyOptional({ format: 'uuid', description: 'UUID v4 de esta intención de guardar. Repetirla con el mismo contenido devuelve lo ya guardado' }),
    Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? normalizarClave(value) : value)),
    IsOptional(),
    Matches(UUID_V4, { message: 'La clave de la solicitud no es válida' }),
  );
}

/** Representación única del contenido: dos solicitudes son la misma si su texto es igual, sin importar el orden de los renglones. */
export function contenidoDe({ operacion, clienteId, visitaId, repartidorId, versionEsperada, renglones }: IntencionReparto): string {
  const filas = renglones
    .map((r) => [r.saborId, r.presentacionId, ...('cantidad' in r ? [r.cantidad] : [r.entregado, r.merma])] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return JSON.stringify([operacion, clienteId, visitaId, repartidorId, versionEsperada, filas]);
}

export function conflictoReparto(codigo: CodigoConflicto, message: string, extra: Record<string, unknown> = {}) {
  return new ConflictException({ statusCode: 409, error: 'Conflict', codigo, message, ...extra });
}

/** Lo guardado con una clave, en cualquiera de las cuatro escrituras. La intención se reconstruye de los registros, que no cambian. */
export async function buscarSolicitud(db: Prisma.TransactionClient, clave: string): Promise<{ id: number; intencion: IntencionReparto } | null> {
  const renglon = { saborId: true, presentacionId: true } as const;
  const registro = await db.registroExistencias.findUnique({
    where: { claveSolicitud: clave },
    select: {
      id: true, clienteId: true, repartidorId: true, visitaClienteId: true, corrigeRegistroExistenciasId: true,
      detalles: { select: { ...renglon, cantidad: true } },
    },
  });
  if (registro) {
    const versionEsperada = registro.corrigeRegistroExistenciasId;
    return { id: registro.id, intencion: {
      operacion: versionEsperada === null ? 'LEVANTAMIENTO' : 'CORRECCION_EXISTENCIAS', versionEsperada,
      clienteId: registro.clienteId, visitaId: registro.visitaClienteId, repartidorId: registro.repartidorId, renglones: registro.detalles,
    } };
  }
  const entrega = await db.entregaVisita.findUnique({
    where: { claveSolicitud: clave },
    select: {
      id: true, visitaClienteId: true, corrigeEntregaId: true, visitaCliente: { select: { clienteId: true, repartidorId: true } },
      detalles: { select: { ...renglon, entregado: true, merma: true } },
    },
  });
  if (!entrega) return null;
  const versionEsperada = entrega.corrigeEntregaId;
  return { id: entrega.id, intencion: {
    operacion: versionEsperada === null ? 'ENTREGA' : 'CORRECCION_ENTREGA', versionEsperada,
    clienteId: entrega.visitaCliente.clienteId, visitaId: entrega.visitaClienteId, repartidorId: entrega.visitaCliente.repartidorId,
    renglones: entrega.detalles,
  } };
}

/**
 * Primer paso de cada escritura: toma el candado de la clave y devuelve el id de lo que ya guardó, o nulo si es nueva. Una
 * copia simultánea espera aquí a que termine la primera. Va antes que el candado de la tienda y que el plazo: lo que ya se
 * guardó se confirma aunque hoy no pudiera guardarse. Sin clave (pantallas anteriores) no hay reintento que reconocer.
 */
export async function solicitudRepetida(tx: Prisma.TransactionClient, clave: string | null | undefined, intencion: IntencionReparto): Promise<number | null> {
  if (!clave) return null;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`solicitud-reparto:${clave}`}, 0))`;
  const previa = await buscarSolicitud(tx, clave);
  if (!previa) return null;
  if (contenidoDe(previa.intencion) !== contenidoDe(intencion)) {
    throw conflictoReparto('CLAVE_EN_USO', 'Este envío no coincide con el que ya se había recibido y no se guardó. Vuelve a cargar la tienda y revisa lo que está registrado.');
  }
  return previa.id;
}

/**
 * Lo que identifica en la auditoría a una versión y a su responsable. El actor autenticado va en `actorUsuarioId`; aquí va el
 * repartidor de la visita, que puede ser otra persona. `creada: false` es un reintento: quien repite no es quien la registró.
 */
export const versionAuditada = (recurso: 'RegistroExistencias' | 'EntregaVisita', id: number, intencion: IntencionReparto, creada: boolean) => ({
  recurso, targetId: String(id), creada, operacion: intencion.operacion, clienteId: intencion.clienteId, visitaId: intencion.visitaId,
  repartidorId: intencion.repartidorId, corrigeId: intencion.versionEsperada,
}) satisfies Prisma.InputJsonObject;
