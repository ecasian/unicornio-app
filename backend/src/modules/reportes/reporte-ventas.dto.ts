import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Filtros del reporte de ventas: periodo (máximo un año), sucursales marcadas, cajera y producto opcionales. */
export class ReporteVentasQuery {
  @ApiProperty({ example: '2026-12-01' }) @Matches(FECHA, { message: 'desde debe tener el formato AAAA-MM-DD' })
  desde!: string;

  @ApiProperty({ example: '2026-12-07' }) @Matches(FECHA, { message: 'hasta debe tener el formato AAAA-MM-DD' })
  hasta!: string;

  @ApiProperty({ example: '1,3', description: 'IDs de sucursal separados por coma' })
  @Transform(({ value }) => (Array.isArray(value) ? value : String(value ?? '').split(',')).filter((v: string) => String(v).trim() !== '').map(Number))
  @IsArray() @ArrayMinSize(1, { message: 'Marca al menos una sucursal' }) @ArrayMaxSize(100) @IsInt({ each: true }) @Min(1, { each: true })
  sucursalIds!: number[];

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  cajeraId?: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  productoId?: number;
}

export class TicketsReporteQuery extends ReporteVentasQuery {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000)
  pagina?: number;
}
