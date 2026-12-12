import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsOptional, IsPositive, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { EstadoRequisicion } from '@prisma/client';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LITROS = /^\d{1,4}(\.\d{1,3})?$/;

export class SaborRequisicionDto {
  @Type(() => Number) @IsInt() @IsPositive() saborId!: number;
  /** Litros en texto decimal con hasta 3 decimales. */
  @IsString() @Matches(LITROS, { message: 'Los litros deben ser un número con hasta 3 decimales' }) litros!: string;
}

export class InsumoRequisicionDto {
  @Type(() => Number) @IsInt() @IsPositive() insumoId!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(9_999_999) piezas!: number;
}

/** Requisición extraordinaria que levanta la empleada en la tablet (fase C de insumos). */
export class CrearRequisicionDto {
  @ApiProperty() @IsString() @Matches(UUID_V4) uuid!: string;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => SaborRequisicionDto) sabores!: SaborRequisicionDto[];
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => InsumoRequisicionDto) insumos!: InsumoRequisicionDto[];
  @IsOptional() @IsString() @Length(0, 500) nota?: string;
}

export class CancelarRequisicionTabletDto {
  @IsOptional() @IsString() @Length(0, 500) motivo?: string;
}

export class CancelarRequisicionDto {
  @IsString() @Length(3, 500) motivo!: string;
}

export class RequisicionesQueryDto {
  @IsOptional() @IsEnum(EstadoRequisicion) estado?: EstadoRequisicion;
  @IsOptional() @Type(() => Number) @IsInt() @IsPositive() sucursalId?: number;
}
