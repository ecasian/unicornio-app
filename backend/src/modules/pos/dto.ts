import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsUUID, ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { IconoCategoriaPos, TipoPromocionPos } from '@prisma/client';

const PRECIO = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/;
const PRECIO_MENSAJE = 'El precio debe ser un número no negativo con hasta dos decimales';
const ICONOS = Object.values(IconoCategoriaPos);
const NOMBRE_CATEGORIA = /^(?=.*\S)[^<>]{1,40}$/;
const LITROS = /^[0-5](?:\.\d{1,3})?$/;
const LITROS_MENSAJE = 'Los litros deben ser mayores que 0 y hasta 5, con hasta tres decimales';

export class CrearCategoriaDto {
  @ApiProperty({ example: 'Bebidas' }) @IsString() @Matches(NOMBRE_CATEGORIA, { message: 'El nombre lleva de 1 a 40 caracteres' })
  nombre!: string;

  @ApiProperty({ enum: ICONOS }) @IsIn(ICONOS)
  icono!: IconoCategoriaPos;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;
}

export class ActualizarCategoriaDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(NOMBRE_CATEGORIA, { message: 'El nombre lleva de 1 a 40 caracteres' })
  nombre?: string;

  @ApiPropertyOptional({ enum: ICONOS }) @IsOptional() @IsIn(ICONOS)
  icono?: IconoCategoriaPos;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  activo?: boolean;
}

const FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIPOS_PROMOCION = Object.values(TipoPromocionPos);

/** Alta o edición completa de una promoción del POS. */
export class GuardarPromocionDto {
  @ApiProperty({ example: '2x1 en hielitos' }) @IsString() @Matches(/^(?=.*\S)[^<>]{1,60}$/, { message: 'El nombre lleva de 1 a 60 caracteres' })
  nombre!: string;

  @ApiProperty({ enum: TIPOS_PROMOCION }) @IsIn(TIPOS_PROMOCION)
  tipo!: TipoPromocionPos;

  @ApiPropertyOptional({ description: 'Lleva N (2 a 10)' }) @IsOptional() @IsInt() @Min(2) @Max(10)
  lleva?: number | null;

  @ApiPropertyOptional({ description: 'Paga M (menos de las que lleva)' }) @IsOptional() @IsInt() @Min(1) @Max(9)
  paga?: number | null;

  @ApiPropertyOptional({ description: 'Porcentaje de descuento (1 a 100)' }) @IsOptional() @IsInt() @Min(1) @Max(100)
  porcentaje?: number | null;

  @ApiPropertyOptional({ example: '35.00', description: 'Precio especial por unidad' }) @IsOptional() @IsString() @Matches(PRECIO, { message: PRECIO_MENSAJE })
  precio?: string | null;

  @ApiProperty({ example: [0, 1, 2, 3, 4, 5, 6], description: 'Días de la semana: 0 = domingo … 6 = sábado' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  dias!: number[];

  @ApiPropertyOptional({ example: '2026-12-01', nullable: true }) @IsOptional() @IsString() @Matches(FECHA, { message: 'Fecha inválida' })
  desde?: string | null;

  @ApiPropertyOptional({ example: '2026-12-31', nullable: true }) @IsOptional() @IsString() @Matches(FECHA, { message: 'Fecha inválida' })
  hasta?: string | null;

  @ApiPropertyOptional({ type: [Number] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsInt({ each: true }) @Min(1, { each: true })
  productoIds?: number[];

  @ApiPropertyOptional({ type: [Number] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) @Min(1, { each: true })
  categoriaIds?: number[];

  @ApiPropertyOptional({ type: [Number], description: 'Sucursales donde aplica; vacío = todas' }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) @Min(1, { each: true })
  sucursalIds?: number[];

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean()
  activo?: boolean;
}

export class ActivarPromocionDto {
  @ApiProperty() @IsBoolean()
  activo!: boolean;
}

export class CrearTerminalDto {
  @ApiProperty() @IsInt() @Min(1)
  sucursalId!: number;

  @ApiProperty({ example: 'Caja Colibrí' }) @IsString() @Length(1, 60) @Matches(/\S/)
  nombre!: string;
}

export class EmparejarTerminalDto {
  @ApiProperty({ example: 'K7MQ-2XPA' }) @IsString() @Length(1, 20)
  codigo!: string;
}

export class IniciarSesionPosDto {
  @ApiProperty() @IsString() @Length(1, 120)
  username!: string;

  @ApiProperty({ description: 'PIN de seis dígitos (empleada) o contraseña (administrador)' }) @IsString() @Length(1, 128)
  pin!: string;
}

export class CrearProductoDto {
  @ApiProperty({ example: 'Vaso chico 290 ml' }) @IsString() @Length(1, 80) @Matches(/\S/)
  nombre!: string;

  @ApiProperty({ description: 'Categoría activa del catálogo' }) @IsInt() @Min(1)
  categoriaId!: number;

  @ApiPropertyOptional({ default: false, description: 'Hielito: entra al 2x1 de hielitos y descuenta la pieza del hielito de su sabor' }) @IsOptional() @IsBoolean()
  esHielito?: boolean;

  @ApiProperty() @IsBoolean()
  requiereSabor!: boolean;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(5)
  toppingsIncluidos?: number;

  @ApiProperty({ example: '41.00' }) @IsString() @Matches(PRECIO, { message: PRECIO_MENSAJE })
  precioBase!: string;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;

  @ApiPropertyOptional({ default: false, description: 'Suma para ganar el regalo de la promoción' }) @IsOptional() @IsBoolean()
  cuentaParaRegalo?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Es el regalo que se agrega solo' }) @IsOptional() @IsBoolean()
  regaloPredeterminado?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Puede elegirse como regalo pagando el cargo por cambio' }) @IsOptional() @IsBoolean()
  canjeableComoRegalo?: boolean;

  @ApiPropertyOptional({ nullable: true, example: '0.290', description: 'Litros de yogurt que descuenta cada unidad del inventario de la sucursal; null = no descuenta' })
  @IsOptional() @IsString() @Matches(LITROS, { message: LITROS_MENSAJE })
  litrosYogurt?: string | null;

  @ApiPropertyOptional({ description: 'Fase 7: se puede pedir por anticipado' }) @IsOptional() @IsBoolean()
  pedidoAnticipado?: boolean;

  @ApiPropertyOptional({ description: 'Se vende en el mostrador; false = solo por pedido anticipado' }) @IsOptional() @IsBoolean()
  ventaMostrador?: boolean;

  @ApiPropertyOptional({ nullable: true, example: '0.250', description: 'Kilos de natas por unidad (cupo diario de producción)' })
  @IsOptional() @IsString() @Matches(LITROS, { message: 'Escribe los kilos con hasta tres decimales (máximo 5)' })
  kgNatas?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Cobra lo mismo que este producto en cada sucursal (su precio de sucursal o el base)' })
  @IsOptional() @IsInt() @Min(1)
  precioIgualAId?: number | null;
}

export class ActualizarProductoDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) @Matches(/\S/)
  nombre?: string;

  @ApiPropertyOptional({ description: 'Categoría activa del catálogo' }) @IsOptional() @IsInt() @Min(1)
  categoriaId?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  esHielito?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  requiereSabor?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(5)
  toppingsIncluidos?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(PRECIO, { message: PRECIO_MENSAJE })
  precioBase?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  activo?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  cuentaParaRegalo?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  regaloPredeterminado?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  canjeableComoRegalo?: boolean;

  @ApiPropertyOptional({ nullable: true, example: '0.290', description: 'Litros de yogurt que descuenta cada unidad del inventario de la sucursal; null = no descuenta' })
  @IsOptional() @IsString() @Matches(LITROS, { message: LITROS_MENSAJE })
  litrosYogurt?: string | null;

  @ApiPropertyOptional({ description: 'Fase 7: se puede pedir por anticipado' }) @IsOptional() @IsBoolean()
  pedidoAnticipado?: boolean;

  @ApiPropertyOptional({ description: 'Se vende en el mostrador; false = solo por pedido anticipado' }) @IsOptional() @IsBoolean()
  ventaMostrador?: boolean;

  @ApiPropertyOptional({ nullable: true, example: '0.250', description: 'Kilos de natas por unidad (cupo diario de producción)' })
  @IsOptional() @IsString() @Matches(LITROS, { message: 'Escribe los kilos con hasta tres decimales (máximo 5)' })
  kgNatas?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Cobra lo mismo que este producto en cada sucursal (su precio de sucursal o el base)' })
  @IsOptional() @IsInt() @Min(1)
  precioIgualAId?: number | null;
}

export class PrecioSucursalDto {
  @ApiProperty() @IsInt() @Min(1)
  sucursalId!: number;

  @ApiProperty({ example: '52.00' }) @IsString() @Matches(PRECIO, { message: PRECIO_MENSAJE })
  precio!: string;
}

export class ReemplazarPreciosSucursalDto {
  @ApiProperty({ type: [PrecioSucursalDto], description: 'Lista completa de precios específicos; las sucursales omitidas usan el precio base' })
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PrecioSucursalDto)
  precios!: PrecioSucursalDto[];
}

// ---- Fase 2: venta, ticket e impresora ----------------------------------------

const MONTO = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/;
const METODOS = ['EFECTIVO', 'TARJETA_CREDITO', 'TARJETA_DEBITO', 'TRANSFERENCIA'] as const;

export class RenglonVentaDto {
  @ApiProperty() @IsInt() @Min(1)
  productoId!: number;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1)
  saborId?: number;

  @ApiPropertyOptional({ description: 'Mitad y mitad: segundo sabor del renglón' }) @IsOptional() @IsInt() @Min(1)
  saborId2?: number;

  @ApiProperty() @IsInt() @Min(1) @Max(999)
  cantidad!: number;

  @ApiProperty({ example: '41.00' }) @IsString() @Matches(MONTO)
  precioUnitario!: string;

  @ApiProperty() @IsBoolean()
  esRegalo!: boolean;
}

/** Lo que una promoción del catálogo descontó en el ticket (la tablet lo calcula; el servidor lo compara). */
export class PromocionVentaDto {
  @ApiProperty() @IsInt() @Min(1)
  promocionId!: number;

  @ApiProperty() @IsInt() @Min(1) @Max(99999)
  unidades!: number;

  @ApiProperty({ example: '15.00' }) @IsString() @Matches(MONTO)
  descuento!: string;
}

export class PagoVentaDto {
  @ApiProperty({ enum: METODOS }) @IsIn(METODOS)
  metodo!: (typeof METODOS)[number];

  @ApiProperty({ example: '84.00', description: 'Monto aplicado a la venta con este método' }) @IsString() @Matches(MONTO)
  monto!: string;

  @ApiPropertyOptional({ example: '100.00', description: 'Solo efectivo: lo que entregó el cliente' }) @IsOptional() @IsString() @Matches(MONTO)
  recibido?: string;
}

export class RegistrarVentaDto {
  @ApiProperty({ description: 'UUID generado por la tablet; repetirlo devuelve la misma venta' }) @IsString() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  uuid!: string;

  @ApiProperty({ description: 'Consecutivo del folio en esta terminal' }) @IsInt() @Min(1) @Max(99999999)
  consecutivo!: number;

  @ApiProperty() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  vendidaAt!: string;

  @ApiProperty() @IsString() @Length(1, 64)
  versionCatalogo!: string;

  @ApiProperty({ type: [RenglonVentaDto] }) @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RenglonVentaDto)
  renglones!: RenglonVentaDto[];

  @ApiProperty({ type: [PagoVentaDto] }) @IsArray() @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => PagoVentaDto)
  pagos!: PagoVentaDto[];

  @ApiPropertyOptional({ example: '15.00', description: 'Descuento de promociones del ticket (0 si no aplica); suma del desglose' }) @IsOptional() @IsString() @Matches(MONTO)
  descuento?: string;

  @ApiPropertyOptional({ type: [PromocionVentaDto], description: 'Desglose del descuento por promoción' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PromocionVentaDto)
  promociones?: PromocionVentaDto[];

  @ApiPropertyOptional({ description: 'UUID de la solicitud de descuento aprobada en el ERP; reemplaza las promociones' }) @IsOptional() @IsUUID()
  descuentoManualUuid?: string;
}

export class ConfigurarImpresoraDto {
  @ApiPropertyOptional({ example: '192.168.1.50', nullable: true }) @IsOptional() @IsString() @Matches(/^[A-Za-z0-9.-]{1,253}$/)
  host?: string | null;

  @ApiPropertyOptional({ default: 9100 }) @IsOptional() @IsInt() @Min(1) @Max(65535)
  puerto?: number;
}

export class DatosTicketSucursalDto {
  @ApiProperty() @IsInt() @Min(1)
  sucursalId!: number;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @Length(0, 160)
  direccion?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @Length(0, 30)
  telefono?: string | null;
}

export class ConfigurarTicketDto {
  @ApiProperty({ example: '¡Gracias por tu compra!' }) @IsString() @Length(1, 200) @Matches(/\S/)
  mensaje!: string;

  @ApiProperty({ type: [DatosTicketSucursalDto] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DatosTicketSucursalDto)
  sucursales!: DatosTicketSucursalDto[];
}

// ---- Fase 3: caja -------------------------------------------------------------

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIPOS_MOVIMIENTO = ['ENTRADA', 'RETIRO', 'APERTURA_CAJON'] as const;

export class AutorizacionAdminDto {
  @ApiProperty() @IsString() @Length(1, 120)
  username!: string;

  @ApiProperty({ description: 'Contraseña del administrador; no se guarda ni se audita' }) @IsString() @Length(1, 128)
  password!: string;
}

/** Renglón de un conteo de inventario de la tablet (fase 6): litros contados de un sabor. */
export class RenglonConteoDto {
  @ApiProperty() @IsInt() @Min(1)
  saborId!: number;

  @ApiProperty({ example: '12.500' }) @IsString() @Matches(/^(?:0|[1-9]\d{0,5})(?:\.\d{1,3})?$/, { message: 'Los litros deben ser un decimal no negativo de hasta tres posiciones' })
  litros!: string;
}

export class AbrirTurnoDto {
  @ApiProperty() @IsString() @Matches(UUID_V4)
  uuid!: string;

  @ApiProperty({ example: '500.00' }) @IsString() @Matches(MONTO)
  fondoInicial!: string;

  @ApiProperty({ type: () => [RenglonConteoDto], description: 'Conteo de inventario a ciegas: todos los sabores del surtido, incluso en cero' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RenglonConteoDto)
  conteo!: RenglonConteoDto[];
}

export class MovimientoCajaDto {
  @ApiProperty() @IsString() @Matches(UUID_V4)
  uuid!: string;

  @ApiProperty({ enum: TIPOS_MOVIMIENTO }) @IsIn(TIPOS_MOVIMIENTO)
  tipo!: (typeof TIPOS_MOVIMIENTO)[number];

  @ApiProperty({ example: '300.00', description: '0 para apertura del cajón' }) @IsString() @Matches(MONTO)
  monto!: string;

  @ApiProperty({ example: 'Entrega de efectivo a Fer' }) @IsString() @Length(3, 200) @Matches(/\S{2,}/)
  motivo!: string;
}

export class CorteXDto {
  @ApiProperty({ type: AutorizacionAdminDto }) @ValidateNested() @Type(() => AutorizacionAdminDto)
  autorizacion!: AutorizacionAdminDto;
}

export class RenglonConteoInsumoDto {
  @ApiProperty() @IsInt() @Min(1)
  insumoId!: number;

  @ApiProperty({ example: 37 }) @IsInt() @Min(0) @Max(9999999)
  piezas!: number;
}

export class InsumoRecetaDto {
  @ApiProperty() @IsInt() @Min(1)
  insumoId!: number;

  @ApiProperty({ example: 1 }) @IsInt() @Min(1) @Max(1000)
  piezas!: number;
}

export class ReemplazarRecetaDto {
  @ApiProperty({ type: () => [InsumoRecetaDto] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => InsumoRecetaDto)
  insumos!: InsumoRecetaDto[];
}

export class CorteZDto {
  @ApiProperty({ example: '1840.50' }) @IsString() @Matches(MONTO)
  efectivoContado!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300)
  nota?: string;

  @ApiPropertyOptional({ type: AutorizacionAdminDto, description: 'Obligatoria para cortar el turno de otra persona o antes de la hora de fin' })
  @IsOptional() @ValidateNested() @Type(() => AutorizacionAdminDto)
  autorizacion?: AutorizacionAdminDto;

  @ApiPropertyOptional({ description: 'Motivo para cerrar antes de la hora de fin del turno (con autorización)' })
  @IsOptional() @IsString() @Length(0, 300)
  motivoCierreAnticipado?: string;

  @ApiProperty({ type: () => [RenglonConteoDto], description: 'Conteo de inventario a ciegas: todos los sabores del surtido, incluso en cero' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RenglonConteoDto)
  conteo!: RenglonConteoDto[];

  @ApiPropertyOptional({ type: () => [RenglonConteoInsumoDto], description: 'Conteo de insumos a ciegas en piezas: todos los insumos que lleva la sucursal' })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => RenglonConteoInsumoDto)
  conteoInsumos?: RenglonConteoInsumoDto[];
}

export class CancelarVentaDto {
  @ApiProperty({ example: 'El cliente cambió de opinión' }) @IsString() @Length(3, 200) @Matches(/\S{2,}/)
  motivo!: string;

  @ApiProperty({ type: AutorizacionAdminDto }) @ValidateNested() @Type(() => AutorizacionAdminDto)
  autorizacion!: AutorizacionAdminDto;
}


/** Cancelación pedida a distancia: la aprueba o rechaza un administrador en el ERP. */
export class SolicitarCancelacionDto {
  @ApiProperty({ description: 'Generado por la tablet; reenviarlo devuelve la misma solicitud' }) @IsUUID()
  uuid!: string;

  @ApiProperty({ example: 'El cliente cambió de opinión' }) @IsString() @Length(3, 200) @Matches(/\S{2,}/)
  motivo!: string;
}

/** La cajera pide un descuento para el ticket armado; un administrador lo aprueba en el ERP. */
export class SolicitarDescuentoDto {
  @ApiProperty({ description: 'Generado por la tablet; reenviarlo devuelve la misma solicitud' }) @IsUUID()
  uuid!: string;

  @ApiProperty({ enum: ['PORCENTAJE', 'MONTO'] }) @IsIn(['PORCENTAJE', 'MONTO'])
  tipo!: 'PORCENTAJE' | 'MONTO';

  @ApiProperty({ example: '10', description: 'Porcentaje entero de 1 a 99, o monto en pesos' }) @IsString() @Matches(MONTO)
  valor!: string;

  @ApiProperty({ example: 'Cliente frecuente, autorizado por la dueña' }) @IsString() @Length(3, 200) @Matches(/\S{2,}/)
  motivo!: string;

  @ApiProperty({ type: [RenglonVentaDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RenglonVentaDto)
  renglones!: RenglonVentaDto[];
}

export class RechazarCancelacionDto {
  @ApiProperty({ example: 'La venta sí se entregó' }) @IsString() @Length(3, 200) @Matches(/\S{2,}/)
  motivo!: string;
}

// ---- Fase 4: sincronización de la cola de la tablet ---------------------------

const TIPOS_OPERACION = ['ABRIR_TURNO', 'MOVIMIENTO', 'VENTA', 'CORTE_Z'] as const;

export class OperacionSincronizacionDto {
  @ApiProperty({ description: 'uuid de la operación (de la venta, del turno o del movimiento)' }) @IsString() @Matches(UUID_V4)
  uuid!: string;

  @ApiProperty({ enum: TIPOS_OPERACION }) @IsIn(TIPOS_OPERACION)
  tipo!: (typeof TIPOS_OPERACION)[number];

  @ApiProperty({ description: 'Quién la hizo en la tablet' }) @IsInt() @Min(1)
  usuarioId!: number;

  @ApiProperty({ description: 'Hora del evento en la tablet' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  ocurridoAt!: string;

  @ApiProperty({ description: 'Se hizo sin internet' }) @IsBoolean()
  sinConexion!: boolean;

  @ApiProperty({ description: 'Datos según el tipo; se validan al procesar cada operación' }) @IsObject()
  datos!: Record<string, unknown>;
}

export class SincronizarDto {
  @ApiProperty({ type: [OperacionSincronizacionDto] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => OperacionSincronizacionDto)
  operaciones!: OperacionSincronizacionDto[];
}

export class TurnoDiferidoDto {
  @IsString() @Matches(MONTO)
  fondoInicial!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RenglonConteoDto)
  conteo!: RenglonConteoDto[];
}

export class MovimientoDiferidoDto {
  @IsString() @Matches(UUID_V4)
  turnoUuid!: string;

  @IsIn(TIPOS_MOVIMIENTO)
  tipo!: (typeof TIPOS_MOVIMIENTO)[number];

  @IsString() @Matches(MONTO)
  monto!: string;

  @IsString() @Length(3, 200) @Matches(/\S{2,}/)
  motivo!: string;
}

export class VentaDiferidaDto {
  @IsString() @Matches(UUID_V4)
  turnoUuid!: string;

  @IsInt() @Min(1) @Max(99999999)
  consecutivo!: number;

  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  vendidaAt!: string;

  @IsString() @Length(1, 64)
  versionCatalogo!: string;

  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RenglonVentaDto)
  renglones!: RenglonVentaDto[];

  @IsArray() @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => PagoVentaDto)
  pagos!: PagoVentaDto[];

  @IsOptional() @IsString() @Matches(MONTO)
  descuento?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PromocionVentaDto)
  promociones?: PromocionVentaDto[];

  @IsOptional() @IsUUID()
  descuentoManualUuid?: string;
}

export class CorteZDiferidoDto {
  @IsString() @Matches(UUID_V4)
  turnoUuid!: string;

  @IsString() @Matches(MONTO)
  efectivoContado!: string;

  @IsOptional() @IsString() @Length(0, 300)
  nota?: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RenglonConteoDto)
  conteo!: RenglonConteoDto[];

  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => RenglonConteoInsumoDto)
  conteoInsumos?: RenglonConteoInsumoDto[];
}

// ---- Fase 7: pedidos anticipados ------------------------------------------------

export class DetallePedidoDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1)
  productoId!: number;

  @ApiPropertyOptional({ description: 'Sabor, solo para productos que lo requieren' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  saborId?: number;

  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(999)
  cantidad!: number;

  @ApiProperty({ example: '120.00', description: 'Precio unitario que vio la cajera; si cambió, el ERP responde conflicto' }) @IsString() @Matches(MONTO)
  precioUnitario!: string;
}

export class PagoPedidoDto {
  @ApiProperty({ enum: METODOS }) @IsIn(METODOS)
  metodo!: (typeof METODOS)[number];

  @ApiProperty({ example: '100.00' }) @IsString() @Matches(MONTO)
  monto!: string;
}

export class CrearPedidoDto {
  @ApiProperty() @IsString() @Matches(UUID_V4)
  uuid!: string;

  @ApiProperty() @IsString() @Length(2, 80) @Matches(/\S/)
  clienteNombre!: string;

  @ApiProperty({ example: '5512345678' }) @IsString() @Matches(/^\d{10}$/, { message: 'El celular debe tener 10 dígitos' })
  clienteCelular!: string;

  @ApiProperty({ example: '2026-12-24' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fechaEntrega!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300)
  nota?: string;

  @ApiProperty({ type: [DetallePedidoDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => DetallePedidoDto)
  detalles!: DetallePedidoDto[];

  @ApiProperty({ type: PagoPedidoDto, description: 'Anticipo: de la mitad al total' }) @ValidateNested() @Type(() => PagoPedidoDto)
  anticipo!: PagoPedidoDto;
}

export class EntregarPedidoDto {
  @ApiProperty({ type: [PagoPedidoDto], description: 'Pagos del resto; uno por método. Vacío si el anticipo fue el total.' })
  @IsArray() @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => PagoPedidoDto)
  pagos!: PagoPedidoDto[];
}

export class CancelarPedidoDto {
  @ApiProperty() @IsString() @Length(3, 300, { message: 'Escribe el motivo (3 a 300 caracteres)' })
  motivo!: string;

  @ApiProperty({ type: AutorizacionAdminDto }) @ValidateNested() @Type(() => AutorizacionAdminDto)
  autorizacion!: AutorizacionAdminDto;
}

export class RechazarPedidoDto {
  @ApiProperty() @IsString() @Length(3, 300, { message: 'Escribe el motivo del rechazo (3 a 300 caracteres)' })
  motivo!: string;
}

export class RangoPedidosQuery {
  @ApiProperty({ example: '2026-12-01' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  desde!: string;

  @ApiProperty({ example: '2026-12-31' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  hasta!: string;
}

export class ConfigurarPedidosDto {
  @ApiProperty({ example: '1.500' }) @IsString() @Matches(/^\d{1,2}(?:\.\d{1,3})?$/, { message: 'Escribe los kilos con hasta tres decimales' })
  cupoNatasKgDia!: string;
}
