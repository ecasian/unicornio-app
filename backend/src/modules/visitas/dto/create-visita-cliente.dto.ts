import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Matches, Min, ValidateIf } from 'class-validator';

export class CreateVisitaClienteDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  repartidorId!: number;

  @ApiPropertyOptional({
    example: 1,
    description: 'Número de la visita dentro del día. Si ya existe, se devuelve esa visita; la siguiente se registra pidiendo su número. Sin número se retoma la más reciente de hoy, o la pendiente de ayer dentro del plazo, o se registra la primera.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  numeroDelDia?: number;

  @ApiPropertyOptional({
    example: '2026-12-24',
    description: 'Día operativo al que pertenece el número, tal como lo informó visitas/hoy. Obligatorio con numeroDelDia: así, repetir una llegada después de medianoche no registra otra visita.',
  })
  @ValidateIf((data: CreateVisitaClienteDto) => data.numeroDelDia !== undefined || data.fecha !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'fecha debe tener el formato AAAA-MM-DD' })
  fecha?: string;
}
