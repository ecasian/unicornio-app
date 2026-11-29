import { Body, Controller, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { ConfigurarUbicacionDto, ProbarUbicacionDto } from './dto.js';
import { UbicacionesService } from './ubicaciones.service.js';

@Controller('ubicaciones')
export class UbicacionesController {
  constructor(private readonly service: UbicacionesService) {}

  @Get() listar() { return this.service.listar(); }

  @Put('produccion') configurarProduccion(@Body() data: ConfigurarUbicacionDto) { return this.service.configurarProduccion(data); }

  @Put('sucursales/:id') configurarSucursal(@Param('id', ParseIntPipe) id: number, @Body() data: ConfigurarUbicacionDto) { return this.service.configurarSucursal(id, data); }

  @Post('prueba') probar(@Body() data: ProbarUbicacionDto) { return this.service.probar(data); }
}
