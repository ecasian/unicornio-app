import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { ConfigurarPedidosDto, RangoPedidosQuery, RechazarPedidoDto } from './dto.js';
import { PosPedidosService } from './pos-pedidos.service.js';

/** Calendario de pedidos anticipados para producción en el ERP web (fase 7). */
@ApiTags('pedidos-anticipados')
@Controller('pedidos-anticipados')
export class PedidosAnticipadosController {
  constructor(private readonly pedidos: PosPedidosService) {}

  @Get()
  @ApiOperation({ summary: 'Calendario de pedidos de todas las sucursales con el cupo de natas por día' })
  calendario(@Query() query: RangoPedidosQuery, @CurrentUser() user: AuthenticatedUser) {
    // Producción no necesita el celular del cliente; solo los administradores lo ven.
    return this.pedidos.calendario(query.desde, query.hasta, { todos: user.roles.includes('ADMIN_GENERAL') });
  }

  @Get('pendientes')
  @ApiOperation({ summary: 'Número de pedidos por confirmar (aviso de producción)' })
  pendientes() {
    return this.pedidos.pendientes();
  }

  @Get('configuracion')
  configuracion() {
    return this.pedidos.configuracion();
  }

  @Put('configuracion')
  @ApiOperation({ summary: 'Fijar el cupo diario de natas en kilos' })
  configurar(@Body() data: ConfigurarPedidosDto) {
    return this.pedidos.configurar(data.cupoNatasKgDia);
  }

  @Post(':id/confirmacion')
  confirmar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.pedidos.confirmar(id, user);
  }

  @Post(':id/rechazo')
  rechazar(@Param('id', ParseIntPipe) id: number, @Body() data: RechazarPedidoDto, @CurrentUser() user: AuthenticatedUser) {
    return this.pedidos.rechazar(id, data.motivo, user);
  }
}
