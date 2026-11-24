import { Body, Controller, Get, Post } from '@nestjs/common';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { RegistrarConteoProduccionDto } from './dto.js';
import { InventarioProduccionService } from './inventario-produccion.service.js';

@Controller('inventario-produccion')
export class InventarioProduccionController {
  constructor(private readonly service: InventarioProduccionService) {}

  @Get() consultar() { return this.service.consultar(); }

  @Post('conteos') registrarConteo(@Body() data: RegistrarConteoProduccionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.registrarConteo(data, user);
  }
}
