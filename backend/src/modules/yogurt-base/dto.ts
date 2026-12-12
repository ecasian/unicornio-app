import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsNumber, IsPositive, IsUUID, Matches, Max, Min } from 'class-validator';

export class CrearLoteDto {
  @IsDateString({ strict: true }) fechaElaboracion!: string;
  @Type(() => Number) @IsInt() @Min(0) cubetas10L!: number;
  @Type(() => Number) @IsInt() @Min(0) cubetas6L!: number;
  @Type(() => Number) @IsInt() @Min(0) cubetas4L!: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() litrosReales!: number;
  /** Materia prima de la leche usada (en litros); se descuenta de su inventario. */
  @Type(() => Number) @IsInt() @IsPositive() lecheMateriaPrimaId!: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() @Max(99_999) litrosLeche!: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(99_999) natasKg!: number;
}

export class AcondicionarDto {
  @Type(() => Number) @IsInt() @IsPositive() loteId!: number;
  @Type(() => Number) @IsInt() @IsPositive() saborId!: number;
  @IsUUID() claveSolicitud!: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() litrosConsumidos!: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() litrosObtenidos!: number;
}

export class YogurtBaseQueryDto {
  @IsDateString({ strict: true }) fecha!: string;
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
export class RendimientoQueryDto {
  @Matches(FECHA, { message: 'desde debe tener el formato AAAA-MM-DD' }) desde!: string;
  @Matches(FECHA, { message: 'hasta debe tener el formato AAAA-MM-DD' }) hasta!: string;
}
