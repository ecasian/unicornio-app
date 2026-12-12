import { ArrayMaxSize, ArrayUnique, IsArray, IsDateString, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class CrearPropuestaDto {
  @IsInt() @Min(1) sucursalId!: number;
  @IsDateString({ strict: true }) fecha!: string;
}

export class ListarPropuestasQueryDto {
  @IsDateString({ strict: true }) fecha!: string;
}

export class GuardarDecisionesDto {
  @IsInt() @Min(1) saborId!: number;
  @ValidateIf((_item, value) => value !== null) @IsString() @Matches(/^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/) decisionLitros!: string | null;
}

export class DecisionInsumoDto {
  @IsInt() @Min(1) insumoId!: number;
  @ValidateIf((_item, value) => value !== null) @IsInt() @Min(0) @Max(9_999_999) decisionPiezas!: number | null;
}

export class ReemplazarDecisionesDto {
  @IsArray() @ArrayUnique((item: GuardarDecisionesDto) => item.saborId) @ValidateNested({ each: true }) @Type(() => GuardarDecisionesDto)
  decisiones!: GuardarDecisionesDto[];
  /** Fase B3: piezas de cada insumo. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ArrayUnique((item: DecisionInsumoDto) => item.insumoId) @ValidateNested({ each: true }) @Type(() => DecisionInsumoDto)
  insumos?: DecisionInsumoDto[];
}

export class PropuestaAprobadaQueryDto {
  @Type(() => Number) @IsInt() @Min(1) sucursalId!: number;
  @IsDateString({ strict: true }) fecha!: string;
}
