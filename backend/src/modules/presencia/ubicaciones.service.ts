import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { ConfigurarUbicacionDto, ProbarUbicacionDto } from './dto.js';
import { PRECISION_MAXIMA_M, RADIO_INICIAL_M, evaluarPresencia, puntoDeLugar } from './presencia.js';

const coordenada = (value: { toString(): string } | null) => (value === null ? null : Number(value.toString()));
const sucursalSelect = { id: true, nombre: true, latitud: true, longitud: true, radioMetros: true } as const;

/** Configuración y calibración de la ubicación de sucursales y producción (solo administrador). */
@Injectable()
export class UbicacionesService {
  constructor(private readonly prisma: PrismaService) {}

  async listar() {
    const [produccion, sucursales] = await Promise.all([
      this.prisma.ubicacionProduccion.findUnique({ where: { id: 1 } }),
      this.prisma.sucursal.findMany({ where: { activo: true }, orderBy: { nombre: 'asc' }, select: sucursalSelect }),
    ]);
    return {
      precisionMaximaM: PRECISION_MAXIMA_M,
      produccion: { latitud: coordenada(produccion?.latitud ?? null), longitud: coordenada(produccion?.longitud ?? null), radioMetros: produccion?.radioMetros ?? RADIO_INICIAL_M },
      sucursales: sucursales.map((item) => ({ ...item, latitud: coordenada(item.latitud), longitud: coordenada(item.longitud) })),
    };
  }

  async configurarProduccion(data: ConfigurarUbicacionDto) {
    return this.prisma.$transaction(async (tx) => {
      const fila = await tx.ubicacionProduccion.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
      await recordMutationSucceededInTransaction(tx);
      return { latitud: coordenada(fila.latitud), longitud: coordenada(fila.longitud), radioMetros: fila.radioMetros };
    });
  }

  async configurarSucursal(id: number, data: ConfigurarUbicacionDto) {
    return this.prisma.$transaction(async (tx) => {
      const existe = await tx.sucursal.findUnique({ where: { id }, select: { activo: true } });
      if (!existe?.activo) throw new NotFoundException('Sucursal activa no encontrada');
      const fila = await tx.sucursal.update({ where: { id }, data, select: sucursalSelect });
      await recordMutationSucceededInTransaction(tx);
      return { ...fila, latitud: coordenada(fila.latitud), longitud: coordenada(fila.longitud) };
    });
  }

  /** Calibración: compara una lectura con el punto configurado sin guardar nada. */
  async probar(data: ProbarUbicacionDto) {
    const lugar = data.sucursalId ? { tipo: 'SUCURSAL' as const, sucursalId: data.sucursalId } : { tipo: 'PRODUCCION' as const };
    const { punto } = await puntoDeLugar(this.prisma, lugar);
    if (!punto) return { configurada: false as const, precisionM: Math.round(data.ubicacion.precision) };
    return { configurada: true as const, ...evaluarPresencia(punto, data.ubicacion) };
  }
}
