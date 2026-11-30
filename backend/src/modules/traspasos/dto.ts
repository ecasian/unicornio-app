import { Type } from 'class-transformer';
import { EstadoTraspaso, FormatoTraspaso, ResolucionTraspaso } from '@prisma/client';
import { UbicacionDto } from '../presencia/presencia.js';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsOptional, IsPositive, IsString, Length, Max, Min, ValidateNested } from 'class-validator';

export class DetalleEnvioTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() saborId!: number;
  @IsEnum(FormatoTraspaso) formato!: FormatoTraspaso;
  @Type(() => Number) @IsInt() @Min(1) @Max(999) cantidad!: number;
}

export class EnviarTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() sucursalId!: number;
  @IsArray() @ValidateNested({ each: true }) @Type(() => DetalleEnvioTraspasoDto)
  detalles!: DetalleEnvioTraspasoDto[];
  /** Fase 7: pedidos anticipados confirmados de la sucursal que viajan en este traspaso. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @Type(() => Number) @IsInt({ each: true }) @IsPositive({ each: true })
  pedidoIds?: number[];
  @IsOptional() @IsString() @Length(0, 500) nota?: string;
  @IsOptional() @ValidateNested() @Type(() => UbicacionDto) ubicacion?: UbicacionDto;
}

export class DetalleRecepcionTraspasoDto {
  @Type(() => Number) @IsInt() @IsPositive() saborId!: number;
  @IsEnum(FormatoTraspaso) formato!: FormatoTraspaso;
  @Type(() => Number) @IsInt() @Min(0) @Max(999) cantidadRecibida!: number;
}

export class RecibirTraspasoDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => DetalleRecepcionTraspasoDto)
  detalles!: DetalleRecepcionTraspasoDto[];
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
