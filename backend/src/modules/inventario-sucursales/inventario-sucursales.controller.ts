import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, Req } from '@nestjs/common';
import { CurrentUser, RequirePermission } from '../autenticacion/auth.security.js';
import type { AuthenticatedRequest, AuthenticatedUser } from '../autenticacion/auth.security.js';
import { AbrirCierreDto, ConfirmarCierreDto, CapturaInventarioQueryDto, CorregirInventarioDto, GuardarInventarioDto, TurnoInventarioQueryDto } from './dto.js';
import { InventarioSucursalesService } from './inventario-sucursales.service.js';

@Controller('inventario-sucursales')
export class InventarioSucursalesController {
  constructor(private readonly service: InventarioSucursalesService) {}

  @Post('cierre/abrir') abrirCierre(@Body() body: AbrirCierreDto, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.service.abrirCierre(body.sucursalId, body.turno, user, request.sessionId, body.ubicacion);
  }

  @RequirePermission('inventario-sucursales:manage')
  @Get('captura') captura(@CurrentUser() user?: AuthenticatedUser, @Req() request?: AuthenticatedRequest) { return this.service.captura(user?.sucursalId, user, request?.sessionId); }

  @RequirePermission('inventario-sucursales:manage')
  @Get('reporte') reporte(@Query() query: CapturaInventarioQueryDto, @CurrentUser() user?: AuthenticatedUser, @Req() request?: AuthenticatedRequest) {
    return this.service.reporte(query.sucursalId, query.fecha, query.turno, user?.sucursalId, user, request?.sessionId);
  }

  @Put('reportes') guardar(@Body() data: GuardarInventarioDto, @CurrentUser() user?: AuthenticatedUser, @Req() request?: AuthenticatedRequest) { return this.service.guardar(data, user?.sucursalId, user, request?.sessionId); }

  @Post('reportes/:id/confirmacion') confirmar(@Param('id', ParseIntPipe) id: number, @Body() data: ConfirmarCierreDto, @CurrentUser() user?: AuthenticatedUser, @Req() request?: AuthenticatedRequest) {
    return this.service.confirmar(id, user, request?.sessionId, data?.ubicacion);
  }

  @Post('reportes/:id/correcciones') corregir(@Param('id', ParseIntPipe) id: number, @Body() data: CorregirInventarioDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.corregir(id, data, user);
  }

  @Get() consultar(@Query() query: TurnoInventarioQueryDto, @CurrentUser() user?: AuthenticatedUser) { return this.service.consultar(query.fecha, query.turno, user?.sucursalId); }
}
