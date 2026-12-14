import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { RechazarCancelacionDto } from './dto.js';
import { PosCancelacionesRemotasService } from './pos-cancelaciones-remotas.service.js';

/** Cancelaciones pedidas en la tablet que un administrador general aprueba o rechaza (permiso pos:cancelaciones-remotas). */
@ApiTags('pos-admin')
@Controller('pos/cancelaciones-remotas')
export class CancelacionesRemotasController {
  constructor(private readonly service: PosCancelacionesRemotasService) {}

  @Get()
  @ApiOperation({ summary: 'Solicitudes pendientes y las respondidas hoy' })
  listar() { return this.service.listar(); }

  @Post(':id/aprobacion')
  @ApiOperation({ summary: 'Aprobar: cancela la venta como si se autorizara en la tablet' })
  aprobar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) { return this.service.aprobar(id, user); }

  @Post(':id/rechazo')
  @ApiOperation({ summary: 'Rechazar con motivo: la venta no se cancela' })
  rechazar(@Param('id', ParseIntPipe) id: number, @Body() data: RechazarCancelacionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.rechazar(id, user, data.motivo);
  }
}
