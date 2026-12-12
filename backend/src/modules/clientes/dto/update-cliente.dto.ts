import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { celularOpcional } from './create-cliente.dto.js';

export class UpdateClienteDto {
  @ApiPropertyOptional()
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'nombre no debe estar vacío' })
  nombre?: string;

  @ApiPropertyOptional({ nullable: true, description: 'Vacío o null lo quita' })
  @Transform(celularOpcional)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  celular?: string | null;

  @ApiPropertyOptional()
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'direccion no debe estar vacía' })
  direccion?: string;

  @ApiPropertyOptional()
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  manejaMedioLitro?: boolean;

  @ApiPropertyOptional({ example: false })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  activo?: boolean;
}
