import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Min } from 'class-validator';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedRequest, AuthenticatedUser } from '../autenticacion/auth.security.js';
import { ActivarPromocionDto, ActualizarCategoriaDto, CrearCategoriaDto, GuardarPromocionDto } from './dto.js';
import { PosPromocionesService } from './pos-promociones.service.js';
import { ActualizarProductoDto, ConfigurarImpresoraDto, ConfigurarTicketDto, CrearProductoDto, CrearTerminalDto, ReemplazarPreciosSucursalDto, ReemplazarRecetaDto } from './dto.js';
import { PosCajaService } from './pos-caja.service.js';
import { PosCatalogoService } from './pos-catalogo.service.js';
import { PosCategoriasService } from './pos-categorias.service.js';
import { PosTerminalesService } from './pos-terminales.service.js';

class CortesQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  sucursalId?: number;
}

/** Administración del punto de venta desde el ERP web (permiso pos:manage). */
@ApiTags('pos-admin')
@Controller('pos')
export class PosAdminController {
  constructor(
    private readonly terminales: PosTerminalesService, private readonly catalogo: PosCatalogoService, private readonly caja: PosCajaService,
    private readonly categorias: PosCategoriasService, private readonly promociones: PosPromocionesService,
  ) {}

  @Get('promociones')
  @ApiOperation({ summary: 'Promociones del punto de venta' })
  listarPromociones() {
    return this.promociones.listar();
  }

  @Post('promociones')
  crearPromocion(@Body() data: GuardarPromocionDto) {
    return this.promociones.crear(data);
  }

  @Put('promociones/:id')
  @ApiOperation({ summary: 'Reemplazar una promoción completa (reglas, días, fechas, productos, categorías y sucursales)' })
  actualizarPromocion(@Param('id', ParseIntPipe) id: number, @Body() data: GuardarPromocionDto) {
    return this.promociones.actualizar(id, data);
  }

  @Patch('promociones/:id')
  @ApiOperation({ summary: 'Activar o desactivar una promoción' })
  activarPromocion(@Param('id', ParseIntPipe) id: number, @Body() data: ActivarPromocionDto) {
    return this.promociones.activar(id, data.activo);
  }

  @Get('categorias')
  @ApiOperation({ summary: 'Categorías del punto de venta con cuántos productos tiene cada una' })
  listarCategorias() {
    return this.categorias.listar();
  }

  @Post('categorias')
  crearCategoria(@Body() data: CrearCategoriaDto) {
    return this.categorias.crear(data);
  }

  @Patch('categorias/:id')
  @ApiOperation({ summary: 'Renombrar, cambiar ícono u orden, activar o desactivar (sin productos activos) una categoría' })
  actualizarCategoria(@Param('id', ParseIntPipe) id: number, @Body() data: ActualizarCategoriaDto) {
    return this.categorias.actualizar(id, data);
  }

  @Get('terminales')
  @ApiOperation({ summary: 'Listar terminales de caja' })
  listarTerminales() {
    return this.terminales.listar();
  }

  @Post('terminales')
  @ApiOperation({ summary: 'Registrar la terminal de caja de una sucursal y obtener su código de emparejamiento' })
  crearTerminal(@Body() data: CrearTerminalDto, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.terminales.crear(data.sucursalId, data.nombre, user.id, request.auditRequestId);
  }

  @Post('terminales/:id/codigo')
  @ApiOperation({ summary: 'Generar un código nuevo para emparejar o reemplazar la tablet' })
  regenerarCodigo(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.terminales.regenerarCodigo(id, user.id, request.auditRequestId);
  }

  @Post('terminales/:id/revocacion')
  @ApiOperation({ summary: 'Revocar la terminal: la tablet deja de funcionar de inmediato' })
  revocar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.terminales.revocar(id, user.id, request.auditRequestId);
  }

  @Put('terminales/:id/impresora')
  @ApiOperation({ summary: 'Configurar la impresora de tickets de la terminal (vacío para quitarla)' })
  configurarImpresora(@Param('id', ParseIntPipe) id: number, @Body() data: ConfigurarImpresoraDto) {
    return this.terminales.configurarImpresora(id, data.host, data.puerto);
  }

  @Get('cortes')
  @ApiOperation({ summary: 'Cortes de caja de un día (por apertura del turno), con diferencias' })
  cortes(@Query() query: CortesQuery) {
    return this.caja.cortes(query.fecha, query.sucursalId);
  }

  @Get('ticket')
  @ApiOperation({ summary: 'Datos impresos en el ticket' })
  configuracionTicket() {
    return this.catalogo.configuracionTicket();
  }

  @Put('ticket')
  configurarTicket(@Body() data: ConfigurarTicketDto) {
    return this.catalogo.configurarTicket(data);
  }

  @Get('productos')
  @ApiOperation({ summary: 'Listar productos del punto de venta con sus precios' })
  listarProductos() {
    return this.catalogo.listarProductos();
  }

  @Post('productos')
  crearProducto(@Body() data: CrearProductoDto) {
    return this.catalogo.crearProducto(data);
  }

  @Patch('productos/:id')
  actualizarProducto(@Param('id', ParseIntPipe) id: number, @Body() data: ActualizarProductoDto) {
    return this.catalogo.actualizarProducto(id, data);
  }

  @Put('productos/:id/receta')
  @ApiOperation({ summary: 'Reemplazar la receta de insumos del producto (piezas por unidad vendida)' })
  reemplazarReceta(@Param('id', ParseIntPipe) id: number, @Body() data: ReemplazarRecetaDto) {
    return this.catalogo.reemplazarReceta(id, data.insumos);
  }

  @Put('productos/:id/precios-sucursal')
  @ApiOperation({ summary: 'Reemplazar los precios específicos por sucursal (las omitidas usan el precio base)' })
  reemplazarPrecios(@Param('id', ParseIntPipe) id: number, @Body() data: ReemplazarPreciosSucursalDto) {
    return this.catalogo.reemplazarPreciosSucursal(id, data.precios);
  }
}
