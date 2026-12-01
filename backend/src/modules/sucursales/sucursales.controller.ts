import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Put } from '@nestjs/common';
import { SucursalDto, UpdateSucursalDto } from './dto/sucursal.dto.js';
import { SucursalesService } from './sucursales.service.js';
import { GuardarHorariosDto, HorariosService } from './horarios.service.js';

@Controller()
export class SucursalesController {
  constructor(private readonly service: SucursalesService, private readonly horarios: HorariosService) {}

  @Get('sucursales/horarios') listarHorarios() { return this.horarios.listar(); }
  @Put('sucursales/:id/horarios') guardarHorarios(@Param('id', ParseIntPipe) id: number, @Body() data: GuardarHorariosDto) { return this.horarios.guardar(id, data); }

  @Get('sucursales') list() { return this.service.listSucursales(); }
  @Get('sucursales/sabores') listSabores() { return this.service.listSabores(); }
  @Post('sucursales') create(@Body() data: SucursalDto) { return this.service.createSucursal(data); }
  @Patch('sucursales/:id') update(@Param('id', ParseIntPipe) id: number, @Body() data: UpdateSucursalDto) { return this.service.updateSucursal(id, data); }
}
