import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { CategoriaProductoPos } from '@prisma/client';

const PRECIO = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/;
const PRECIO_MENSAJE = 'El precio debe ser un número no negativo con hasta dos decimales';
const CATEGORIAS = Object.values(CategoriaProductoPos);

export class CrearTerminalDto {
  @ApiProperty() @IsInt() @Min(1)
  sucursalId!: number;

  @ApiProperty({ example: 'Caja Colibrí' }) @IsString() @Length(1, 60) @Matches(/\S/)
  nombre!: string;
}

export class EmparejarTerminalDto {
  @ApiProperty({ example: 'K7MQ-2XPA' }) @IsString() @Length(1, 20)
  codigo!: string;
}

export class IniciarSesionPosDto {
  @ApiProperty() @IsString() @Length(1, 120)
  username!: string;

  @ApiProperty({ description: 'PIN de seis dígitos (empleada) o contraseña (administrador)' }) @IsString() @Length(1, 128)
  pin!: string;
}

export class CrearProductoDto {
  @ApiProperty({ example: 'Vaso chico 290 ml' }) @IsString() @Length(1, 80) @Matches(/\S/)
  nombre!: string;

  @ApiProperty({ enum: CATEGORIAS }) @IsIn(CATEGORIAS)
  categoria!: CategoriaProductoPos;

  @ApiProperty() @IsBoolean()
  requiereSabor!: boolean;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(5)
  toppingsIncluidos?: number;

  @ApiProperty({ example: '41.00' }) @IsString() @Matches(PRECIO, { message: PRECIO_MENSAJE })
  precioBase!: string;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;
}

export class ActualizarProductoDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) @Matches(/\S/)
  nombre?: string;

  @ApiPropertyOptional({ enum: CATEGORIAS }) @IsOptional() @IsIn(CATEGORIAS)
  categoria?: CategoriaProductoPos;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  requiereSabor?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(5)
  toppingsIncluidos?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(PRECIO, { message: PRECIO_MENSAJE })
  precioBase?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  activo?: boolean;
}

export class PrecioSucursalDto {
  @ApiProperty() @IsInt() @Min(1)
  sucursalId!: number;

  @ApiProperty({ example: '52.00' }) @IsString() @Matches(PRECIO, { message: PRECIO_MENSAJE })
  precio!: string;
}

export class ReemplazarPreciosSucursalDto {
  @ApiProperty({ type: [PrecioSucursalDto], description: 'Lista completa de precios específicos; las sucursales omitidas usan el precio base' })
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PrecioSucursalDto)
  precios!: PrecioSucursalDto[];
}
