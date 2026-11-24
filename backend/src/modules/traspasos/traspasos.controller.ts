import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { CancelarTraspasoDto, EnviarTraspasoDto, RecibirTraspasoDto, ResolverTraspasoDto, TraspasosQueryDto } from './dto.js';
import { TraspasosService } from './traspasos.service.js';

@Controller('traspasos')
export class TraspasosController {
  constructor(private readonly service: TraspasosService) {}

  @Get() listar(@Query() query: TraspasosQueryDto) { return this.service.listar(query); }

  @Get('recepcion/:sucursalId') pendientes(@Param('sucursalId', ParseIntPipe) sucursalId: number) { return this.service.pendientesDeSucursal(sucursalId); }

  @Post() enviar(@Body() data: EnviarTraspasoDto, @CurrentUser() user: AuthenticatedUser) { return this.service.enviar(data, user); }

  @Post(':id/recepcion') recibir(@Param('id', ParseIntPipe) id: number, @Body() data: RecibirTraspasoDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.recibir(id, data, user);
  }

  @Post(':id/resolucion') resolver(@Param('id', ParseIntPipe) id: number, @Body() data: ResolverTraspasoDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.resolver(id, data, user);
  }

  @Post(':id/cancelacion') cancelar(@Param('id', ParseIntPipe) id: number, @Body() data: CancelarTraspasoDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.cancelar(id, data, user);
  }
}
