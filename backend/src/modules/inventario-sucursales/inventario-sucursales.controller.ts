import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { CorregirInventarioDto, TurnoInventarioQueryDto } from './dto.js';
import { InventarioSucursalesService } from './inventario-sucursales.service.js';

/** Consulta y corrección de los conteos de inventario de las sucursales (los conteos se hacen en la tablet). */
@Controller('inventario-sucursales')
export class InventarioSucursalesController {
  constructor(private readonly service: InventarioSucursalesService) {}

  @Post('reportes/:id/correcciones') corregir(@Param('id', ParseIntPipe) id: number, @Body() data: CorregirInventarioDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.corregir(id, data, user);
  }

  @Get() consultar(@Query() query: TurnoInventarioQueryDto) { return this.service.consultar(query.fecha, query.turno); }
}
