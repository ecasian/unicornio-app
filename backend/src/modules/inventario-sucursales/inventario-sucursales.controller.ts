import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.security.js';
import type { AuthenticatedUser } from '../auth/auth.security.js';
import { CapturaInventarioQueryDto, GuardarInventarioDto, TurnoInventarioQueryDto } from './dto.js';
import { InventarioSucursalesService } from './inventario-sucursales.service.js';

@Controller('inventario-sucursales')
export class InventarioSucursalesController {
  constructor(private readonly service: InventarioSucursalesService) {}

  @Get('captura') captura(@CurrentUser() user?: AuthenticatedUser) { return this.service.captura(user?.sucursalId); }

  @Get('reporte') reporte(@Query() query: CapturaInventarioQueryDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.service.reporte(query.sucursalId, query.fecha, query.turno, user?.sucursalId);
  }

  @Put('reportes') guardar(@Body() data: GuardarInventarioDto, @CurrentUser() user?: AuthenticatedUser) { return this.service.guardar(data, user?.sucursalId); }

  @Post('reportes/:id/confirmacion') confirmar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthenticatedUser) { return this.service.confirmar(id, user); }

  @Get() consultar(@Query() query: TurnoInventarioQueryDto, @CurrentUser() user?: AuthenticatedUser) { return this.service.consultar(query.fecha, query.turno, user?.sucursalId); }
}
