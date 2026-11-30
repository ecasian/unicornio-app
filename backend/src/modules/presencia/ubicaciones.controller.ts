import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { ConfigurarUbicacionDto, ProbarUbicacionDto } from './dto.js';
import { UbicacionesService } from './ubicaciones.service.js';

@Controller('ubicaciones')
export class UbicacionesController {
  constructor(private readonly service: UbicacionesService) {}

  @Get() listar() { return this.service.listar(); }

  @Put('produccion') configurarProduccion(@Body() data: ConfigurarUbicacionDto) { return this.service.configurarProduccion(data); }

  @Post('prueba') probar(@Body() data: ProbarUbicacionDto) { return this.service.probar(data); }
}
