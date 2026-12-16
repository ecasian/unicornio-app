import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { RechazarCancelacionDto } from './dto.js';
import { PosDescuentosService } from './pos-descuentos.service.js';

/** Descuentos pedidos en la tablet que un administrador general aprueba o rechaza (permiso pos:descuentos). */
@ApiTags('pos-admin')
@Controller('pos/descuentos')
export class DescuentosController {
  constructor(private readonly service: PosDescuentosService) {}

  @Get()
  @ApiOperation({ summary: 'Solicitudes pendientes y las respondidas hoy' })
  listar() { return this.service.listar(); }

  @Post(':id/aprobacion')
  @ApiOperation({ summary: 'Aprobar: la cajera cobra el ticket con el descuento' })
  aprobar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) { return this.service.aprobar(id, user); }

  @Post(':id/rechazo')
  @ApiOperation({ summary: 'Rechazar con motivo' })
  rechazar(@Param('id', ParseIntPipe) id: number, @Body() data: RechazarCancelacionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.rechazar(id, user, data.motivo);
  }
}
