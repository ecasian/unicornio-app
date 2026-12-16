import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { DIAS_POR_DEFECTO, MAX_DIAS } from './errores-servidor.service.js';

export class ErroresServidorQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_DIAS, default: DIAS_POR_DEFECTO, type: Number })
  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value)
  @IsInt()
  @Min(1)
  @Max(MAX_DIAS)
  dias: number = DIAS_POR_DEFECTO;
}
