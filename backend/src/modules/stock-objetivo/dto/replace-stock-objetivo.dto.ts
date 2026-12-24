import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsInt, Max, Min, ValidateNested } from 'class-validator';

export class StockObjetivoItemDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  saborId!: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  presentacionId!: number;

  @ApiProperty({ example: 0, minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  cantidad!: number;
}

export class ReplaceStockObjetivoDto {
  @ApiProperty({ type: [StockObjetivoItemDto], description: 'Surtido operable completo; lo operable que se omite se elimina ([] lo elimina todo). Los objetivos de sabores inactivos y de 1/2 litro no permitido se conservan' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StockObjetivoItemDto)
  combinaciones!: StockObjetivoItemDto[];
}
