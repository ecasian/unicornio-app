import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PosEnVivoService } from './pos-en-vivo.service.js';

/** Vista remota de los dueños: sucursales en vivo, solo lectura (permiso vista-remota:read). */
@ApiTags('pos-admin')
@Controller('pos/en-vivo')
export class EnVivoController {
  constructor(private readonly service: PosEnVivoService) {}

  @Get()
  @ApiOperation({ summary: 'Cada sucursal ahora mismo: tablet, caja abierta, venta del día y avisos' })
  resumen() { return this.service.resumen(); }

  @Get(':sucursalId')
  @ApiOperation({ summary: 'Detalle de una sucursal con sus últimos tickets del día y lo que está en el mínimo' })
  detalle(@Param('sucursalId', ParseIntPipe) sucursalId: number) { return this.service.detalle(sucursalId); }
}
