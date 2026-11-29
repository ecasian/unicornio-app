import { Type } from 'class-transformer';
import { ArrayMinSize, ArrayUnique, IsArray, IsInt, IsOptional, IsPositive, IsString, Matches, ValidateNested } from 'class-validator';
import { UbicacionDto } from '../presencia/presencia.js';

export class DetalleConteoProduccionDto {
  @Type(() => Number) @IsInt() @IsPositive() saborId!: number;
  @IsString() @Matches(/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/, { message: 'litros debe ser un decimal no negativo de hasta tres posiciones' }) litros!: string;
}

export class RegistrarConteoProduccionDto {
  @IsArray() @ArrayMinSize(1, { message: 'Cuenta al menos un sabor' }) @ValidateNested({ each: true }) @Type(() => DetalleConteoProduccionDto)
  @ArrayUnique((item: DetalleConteoProduccionDto) => item.saborId, { message: 'No repitas sabores en el conteo' })
  detalles!: DetalleConteoProduccionDto[];
  @IsOptional() @ValidateNested() @Type(() => UbicacionDto) ubicacion?: UbicacionDto;
}
