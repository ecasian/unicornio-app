import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** El celular es opcional: vacío se guarda como null. */
export const celularOpcional = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : typeof value === 'string' ? value.trim() : value);

export class CreateClienteDto {
  @ApiProperty({ example: 'Punto Fresco' })
  @IsString()
  @Matches(/\S/, { message: 'nombre no debe estar vacío' })
  nombre!: string;

  @ApiPropertyOptional({ example: '3121234567', nullable: true })
  @Transform(celularOpcional)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  celular?: string | null;

  @ApiProperty({ example: 'Av. Ejemplo 123' })
  @IsString()
  @Matches(/\S/, { message: 'direccion no debe estar vacía' })
  direccion!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  manejaMedioLitro!: boolean;
}
