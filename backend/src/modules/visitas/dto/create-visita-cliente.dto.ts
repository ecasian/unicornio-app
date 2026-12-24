import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Min } from 'class-validator';

export class CreateVisitaClienteDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  repartidorId!: number;

  @ApiPropertyOptional({
    example: 1,
    description: 'Número de la visita dentro del día. Si ya existe, se devuelve esa visita; la siguiente se registra pidiendo su número. Sin número se retoma la más reciente de hoy o se registra la primera.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  numeroDelDia?: number;
}
