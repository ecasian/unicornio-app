import { Body, Controller, Get, Module, Param, ParseIntPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { ActualizarInsumoDto, CrearInsumoDto, RegistrarConteoInsumosDto, RegistrarEntradaInsumoDto, ReemplazarObjetivosInsumosDto } from './dto.js';
import { InsumosService } from './insumos.service.js';

@ApiTags('insumos')
@Controller()
export class InsumosController {
  constructor(private readonly insumos: InsumosService) {}

  @Get('insumos')
  @ApiOperation({ summary: 'Catálogo de insumos (activos e inactivos)' })
  listar() { return this.insumos.listar(); }

  @Post('insumos')
  @ApiOperation({ summary: 'Dar de alta un insumo (se cuenta en piezas)' })
  crear(@Body() data: CrearInsumoDto) { return this.insumos.crear(data); }

  @Patch('insumos/:id')
  @ApiOperation({ summary: 'Editar, activar o desactivar un insumo' })
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() data: ActualizarInsumoDto) { return this.insumos.actualizar(id, data); }

  @Get('inventario-insumos')
  @ApiOperation({ summary: 'Saldo de insumos en producción, avisos de mínimo y últimos movimientos' })
  inventario() { return this.insumos.inventario(); }

  @Post('inventario-insumos/entradas')
  @ApiOperation({ summary: 'Registrar una entrada del proveedor (presencia en producción, salvo ADMIN_GENERAL)' })
  entrada(@Body() data: RegistrarEntradaInsumoDto, @CurrentUser() user: AuthenticatedUser) { return this.insumos.registrarEntrada(data, user); }

  @Post('inventario-insumos/conteos')
  @ApiOperation({ summary: 'Registrar un conteo físico de insumos (presencia en producción, salvo ADMIN_GENERAL)' })
  conteo(@Body() data: RegistrarConteoInsumosDto, @CurrentUser() user: AuthenticatedUser) { return this.insumos.registrarConteo(data, user); }

  @Get('sucursales/:id/insumos-objetivo')
  @ApiOperation({ summary: 'Mínimo y máximo de piezas por insumo de una sucursal' })
  objetivos(@Param('id', ParseIntPipe) id: number) { return this.insumos.objetivosSucursal(id); }

  @Put('sucursales/:id/insumos-objetivo')
  @ApiOperation({ summary: 'Reemplazar el mínimo y máximo de insumos de una sucursal' })
  reemplazarObjetivos(@Param('id', ParseIntPipe) id: number, @Body() data: ReemplazarObjetivosInsumosDto) { return this.insumos.reemplazarObjetivos(id, data); }
}

@Module({ controllers: [InsumosController], providers: [InsumosService] })
export class InsumosModule {}
