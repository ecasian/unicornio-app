import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import { InventarioVivoService } from './inventario-vivo.service.js';

/** Inventario de yogurt en tiempo real por sucursal. Solo lectura (permiso inventario-sucursales:read). */
@Controller('inventario-sucursales/vivo')
export class InventarioVivoController {
  constructor(private readonly service: InventarioVivoService) {}

  @Get() resumen() { return this.service.resumen(); }

  @Get(':sucursalId') detalle(@Param('sucursalId', ParseIntPipe) sucursalId: number) { return this.service.detalle(sucursalId); }
}
