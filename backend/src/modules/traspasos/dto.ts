import { Type } from 'class-transformer';
import { EstadoTraspaso, FormatoTraspaso, ResolucionTraspaso } from '@prisma/client';
import { UbicacionDto } from '../presencia/presencia.js';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsOptional, IsPositive, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

export class DetalleEnvioTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() saborId!: number;
  @IsEnum(FormatoTraspaso) formato!: FormatoTraspaso;
  @Type(() => Number) @IsInt() @Min(1) @Max(999) cantidad!: number;
}

/** Fase B2 de insumos: piezas de un insumo que viajan en el traspaso. */
export class InsumoEnvioTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() insumoId!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(9999999) piezas!: number;
}

export class InsumoRecepcionTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() insumoId!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(9999999) piezasRecibidas!: number;
}

export class EnviarTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() sucursalId!: number;
  @IsArray() @ValidateNested({ each: true }) @Type(() => DetalleEnvioTraspasoDto)
  detalles!: DetalleEnvioTraspasoDto[];
  /** Fase 7: pedidos anticipados confirmados de la sucursal que viajan en este traspaso. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @Type(() => Number) @IsInt({ each: true }) @IsPositive({ each: true })
  pedidoIds?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => InsumoEnvioTraspasoDto)
  insumos?: InsumoEnvioTraspasoDto[];
  /** Fase C: requisiciones abiertas de la sucursal que atiende este traspaso. Si surte menos, la nota es obligatoria. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @Type(() => Number) @IsInt({ each: true }) @IsPositive({ each: true })
  requisicionIds?: number[];
  @IsOptional() @IsString() @Length(0, 500) nota?: string;
  @IsOptional() @ValidateNested() @Type(() => UbicacionDto) ubicacion?: UbicacionDto;
}

export class DetalleRecepcionTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() saborId!: number;
  @IsEnum(FormatoTraspaso) formato!: FormatoTraspaso;
  @Type(() => Number) @IsInt() @Min(0) @Max(999) cantidadRecibida!: number;
}

/** Rango de días locales del historial de traspasos en la tablet (máximo 31; por defecto los últimos 7). */
export class HistorialTraspasosQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) desde?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) hasta?: string;
}

export class RecibirTraspasoDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => DetalleRecepcionTraspasoDto)
  detalles!: DetalleRecepcionTraspasoDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => InsumoRecepcionTraspasoDto)
  insumos?: InsumoRecepcionTraspasoDto[];
  @IsOptional() @IsString() @Length(0, 500) nota?: string;
}

export class ResolverTraspasoDto {
  @IsEnum(ResolucionTraspaso) resolucion!: ResolucionTraspaso;
  @IsString() @Length(3, 500, { message: 'Explica la resolución (3 a 500 caracteres)' }) nota!: string;
}

export class CancelarTraspasoDto {
  @IsString() @Length(3, 500, { message: 'Escribe el motivo de la cancelación (3 a 500 caracteres)' }) motivo!: string;
}

export class TraspasosQueryDto {
  @IsOptional() @IsEnum(EstadoTraspaso) estado?: EstadoTraspaso;
  @IsOptional() @Type(() => Number) @IsInt() @IsPositive() sucursalId?: number;
}
