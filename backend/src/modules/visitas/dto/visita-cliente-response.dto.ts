import { ApiProperty } from '@nestjs/swagger';

export const ESTADOS_VISITA = ['LLEGADA', 'LEVANTADA', 'ENTREGADA'] as const;
export type EstadoVisita = (typeof ESTADOS_VISITA)[number];

export class VisitaHoyDto {
  @ApiProperty() id!: number;
  @ApiProperty() clienteId!: number;
  @ApiProperty() repartidorId!: number;
  @ApiProperty({ type: String, format: 'date-time' }) llegadaAt!: Date;
  @ApiProperty({ description: 'Posición de la visita entre las de hoy de esta tienda y repartidor' }) numeroDelDia!: number;
  @ApiProperty({ enum: ESTADOS_VISITA, description: 'Se deriva de lo capturado; no se guarda' }) estado!: EstadoVisita;
  @ApiProperty({ type: Number, nullable: true }) registroVigenteId!: number | null;
  @ApiProperty({ type: Number, nullable: true }) entregaVigenteId!: number | null;
}

export class VisitaClienteResponseDto extends VisitaHoyDto {
  @ApiProperty({ description: 'La visita ya existía: no se registró otra llegada' }) retomada!: boolean;
}

export class VisitasHoyResponseDto {
  @ApiProperty({ example: '2026-12-24' }) fecha!: string;
  @ApiProperty({ example: 'America/Mexico_City' }) timezone!: string;
  @ApiProperty({ type: [VisitaHoyDto] }) visitas!: VisitaHoyDto[];
}
