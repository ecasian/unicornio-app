import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { ConfigurarUbicacionDto, ProbarUbicacionDto } from './dto.js';
import { PRECISION_MAXIMA_M, RADIO_INICIAL_M, evaluarPresencia, puntoDeLugar } from './presencia.js';

const coordenada = (value: { toString(): string } | null) => (value === null ? null : Number(value.toString()));

/** Configuración y calibración de la ubicación de producción (solo administrador). */
@Injectable()
export class UbicacionesService {
  constructor(private readonly prisma: PrismaService) {}

  async listar() {
    const produccion = await this.prisma.ubicacionProduccion.findUnique({ where: { id: 1 } });
    return {
      precisionMaximaM: PRECISION_MAXIMA_M,
      produccion: { latitud: coordenada(produccion?.latitud ?? null), longitud: coordenada(produccion?.longitud ?? null), radioMetros: produccion?.radioMetros ?? RADIO_INICIAL_M },
    };
  }

  async configurarProduccion(data: ConfigurarUbicacionDto) {
    return this.prisma.$transaction(async (tx) => {
      const fila = await tx.ubicacionProduccion.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
      await recordMutationSucceededInTransaction(tx);
      return { latitud: coordenada(fila.latitud), longitud: coordenada(fila.longitud), radioMetros: fila.radioMetros };
    });
  }


  /** Calibración: compara una lectura con el punto configurado sin guardar nada. */
  async probar(data: ProbarUbicacionDto) {
    const { punto } = await puntoDeLugar(this.prisma);
    if (!punto) return { configurada: false as const, precisionM: Math.round(data.ubicacion.precision) };
    return { configurada: true as const, ...evaluarPresencia(punto, data.ubicacion) };
  }
}
