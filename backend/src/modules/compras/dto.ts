import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { TipoDescuentoCompra, UnidadCompra } from '@prisma/client';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const texto = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CrearMateriaPrimaDto {
  @ApiProperty({ example: 'Leche' }) @Transform(texto) @IsString() @Length(1, 80)
  nombre!: string;

  @ApiProperty({ enum: UnidadCompra, description: 'Unidad en que se lleva su inventario' }) @IsEnum(UnidadCompra)
  unidad!: UnidadCompra;
}

export class ActualizarMateriaPrimaDto {
  @ApiPropertyOptional() @IsOptional() @Transform(texto) @IsString() @Length(1, 80)
  nombre?: string;

  @ApiPropertyOptional({ enum: UnidadCompra }) @IsOptional() @IsEnum(UnidadCompra)
  unidad?: UnidadCompra;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  activo?: boolean;
}

/** Una compra lleva una materia prima o un insumo (exactamente uno). El precio es por unidad. */
export class RegistrarCompraDto {
  @ApiProperty({ example: '2026-12-11', description: 'Día de la compra (hoy o antes)' }) @Matches(FECHA, { message: 'fecha debe tener el formato AAAA-MM-DD' })
  fecha!: string;

  @ApiProperty({ example: 'Lala' }) @Transform(texto) @IsString() @Length(1, 120)
  proveedor!: string;

  @ApiPropertyOptional({ example: 'Factura 1234' }) @IsOptional() @Transform(texto) @IsString() @Length(0, 500)
  nota?: string | null;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  materiaPrimaId?: number;

  @ApiPropertyOptional({ description: 'Insumo: se compra en piezas y suma al inventario de insumos de producción' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  insumoId?: number;

  @ApiProperty({ example: 20 }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(99_999_999)
  cantidad!: number;

  @ApiProperty({ enum: UnidadCompra }) @IsEnum(UnidadCompra)
  unidad!: UnidadCompra;

  @ApiProperty({ example: 24.5, description: 'Precio por unidad en pesos' }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(99_999_999)
  precioUnitario!: number;

  @ApiPropertyOptional({ enum: TipoDescuentoCompra }) @IsOptional() @IsEnum(TipoDescuentoCompra)
  descuentoTipo?: TipoDescuentoCompra | null;

  @ApiPropertyOptional({ description: 'Porcentaje (hasta 100) o monto en pesos del descuento' })
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(99_999_999)
  descuentoValor?: number | null;
}

export class CancelarCompraDto {
  @ApiProperty({ example: 'Se capturó dos veces' }) @Transform(texto) @IsString() @Length(3, 500)
  motivo!: string;
}

/** Filtros del reporte de compras: periodo (máximo un año), producto, proveedor y quién registró. */
export class ReporteComprasQuery {
  @ApiProperty({ example: '2026-12-01' }) @Matches(FECHA, { message: 'desde debe tener el formato AAAA-MM-DD' })
  desde!: string;

  @ApiProperty({ example: '2026-12-31' }) @Matches(FECHA, { message: 'hasta debe tener el formato AAAA-MM-DD' })
  hasta!: string;

  @ApiPropertyOptional({ example: 'materia-3', description: 'materia-<id> o insumo-<id>' })
  @IsOptional() @Matches(/^(materia|insumo)-\d{1,9}$/, { message: 'producto debe ser materia-<id> o insumo-<id>' })
  producto?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(texto) @IsString() @Length(1, 120)
  proveedor?: string;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  registroId?: number;
}

export class DetalleConteoMateriaPrimaDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1)
  materiaPrimaId!: number;

  @ApiProperty({ example: 120.5, description: 'Cantidad contada en la unidad de la materia prima' })
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(99_999_999)
  cantidad!: number;
}

/** Conteo físico: registra la diferencia de cada materia prima contada contra el sistema. */
export class RegistrarConteoMateriasPrimasDto {
  @ApiProperty({ type: [DetalleConteoMateriaPrimaDto] })
  @IsArray() @ArrayMinSize(1, { message: 'Cuenta al menos una materia prima' }) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => DetalleConteoMateriaPrimaDto)
  @ArrayUnique((item: DetalleConteoMateriaPrimaDto) => item.materiaPrimaId, { message: 'No repitas materias primas en el conteo' })
  detalles!: DetalleConteoMateriaPrimaDto[];

  @ApiPropertyOptional() @IsOptional() @Transform(texto) @IsString() @Length(0, 500)
  nota?: string | null;
}

export class RenglonRecetaDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1)
  materiaPrimaId!: number;

  @ApiProperty({ example: 0.3, description: 'Cantidad por litro de yogurt saborizado, en la unidad de la materia prima' })
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(9_999)
  cantidadPorLitro!: number;
}

/** Reemplaza la receta de saborizado de un sabor (lista vacía = sin receta). */
export class ReemplazarRecetaDto {
  @ApiProperty({ type: [RenglonRecetaDto] })
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => RenglonRecetaDto)
  @ArrayUnique((item: RenglonRecetaDto) => item.materiaPrimaId, { message: 'No repitas materias primas en la receta' })
  renglones!: RenglonRecetaDto[];
}
