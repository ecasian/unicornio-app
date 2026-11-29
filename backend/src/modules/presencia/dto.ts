import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, IsPositive, Max, Min, ValidateNested } from 'class-validator';
import { UbicacionDto } from './presencia.js';

export class ConfigurarUbicacionDto {
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-90) @Max(90) latitud!: number;
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-180) @Max(180) longitud!: number;
  @Type(() => Number) @IsInt() @Min(5, { message: 'El radio mínimo es 5 m' }) @Max(500, { message: 'El radio máximo es 500 m' }) radioMetros!: number;
}

export class ProbarUbicacionDto {
  /** Sin sucursal se prueba contra producción. */
  @IsOptional() @Type(() => Number) @IsInt() @IsPositive() sucursalId?: number;
  @ValidateNested() @Type(() => UbicacionDto) ubicacion!: UbicacionDto;
}
