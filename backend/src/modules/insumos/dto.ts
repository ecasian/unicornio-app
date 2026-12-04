import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { UbicacionDto } from '../presencia/presencia.js';

const PIEZAS_MAX = 9_999_999;

export class CrearInsumoDto {
  @ApiProperty({ example: 'Envase de litro' }) @IsString() @Length(1, 80) @Matches(/\S/)
  nombre!: string;

  @ApiPropertyOptional({ example: 30, description: 'Presentación de entrega (piezas por paquete); nulo si no aplica' })
  @IsOptional() @IsInt() @Min(1) @Max(100000)
  piezasPorPaquete?: number | null;

  @ApiPropertyOptional({ example: 300, description: 'Aviso cuando el saldo de producción baja de estas piezas; nulo = sin aviso' })
  @IsOptional() @IsInt() @Min(0) @Max(PIEZAS_MAX)
  minimoProduccion?: number | null;
}

export class ActualizarInsumoDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) @Matches(/\S/)
  nombre?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100000)
  piezasPorPaquete?: number | null;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(PIEZAS_MAX)
  minimoProduccion?: number | null;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  activo?: boolean;
}

export class RegistrarEntradaInsumoDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1)
  insumoId!: number;

  @ApiProperty({ description: 'Piezas que entraron' }) @Type(() => Number) @IsInt() @Min(1) @Max(PIEZAS_MAX)
  piezas!: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 500)
  nota?: string;

  @ApiPropertyOptional() @IsOptional() @ValidateNested() @Type(() => UbicacionDto)
  ubicacion?: UbicacionDto;
}

export class DetalleConteoInsumoDto {
  @Type(() => Number) @IsInt() @Min(1) insumoId!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(PIEZAS_MAX) piezas!: number;
}

export class RegistrarConteoInsumosDto {
  @IsArray() @ArrayMinSize(1, { message: 'Cuenta al menos un insumo' }) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => DetalleConteoInsumoDto)
  @ArrayUnique((item: DetalleConteoInsumoDto) => item.insumoId, { message: 'No repitas insumos en el conteo' })
  detalles!: DetalleConteoInsumoDto[];

  @IsOptional() @ValidateNested() @Type(() => UbicacionDto)
  ubicacion?: UbicacionDto;
}

export class ObjetivoInsumoDto {
  @Type(() => Number) @IsInt() @Min(1) insumoId!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(PIEZAS_MAX) minimo!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(PIEZAS_MAX) maximo!: number;
}

export class ReemplazarObjetivosInsumosDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ObjetivoInsumoDto)
  @ArrayUnique((item: ObjetivoInsumoDto) => item.insumoId, { message: 'No repitas insumos en los objetivos' })
  objetivos!: ObjetivoInsumoDto[];
}
