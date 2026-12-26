import { Body, Controller, Get, HttpStatus, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CreateVisitaClienteDto } from './dto/create-visita-cliente.dto.js';
import { VisitaClienteResponseDto, VisitasHoyResponseDto } from './dto/visita-cliente-response.dto.js';
import { VisitasHoyQueryDto } from './dto/visitas-hoy-query.dto.js';
import { VisitasService } from './visitas.service.js';

@ApiTags('visitas-cliente')
@Controller('clientes/:clienteId/visitas')
export class VisitasController {
  constructor(private readonly visitas: VisitasService) {}

  @Get('hoy')
  @ApiOperation({ summary: 'Visitas de hoy y del día anterior de un repartidor a un cliente, con su avance' })
  @ApiOkResponse({ type: VisitasHoyResponseDto })
  @ApiNotFoundResponse({ description: 'Cliente no encontrado' })
  hoy(@Param('clienteId', ParseIntPipe) clienteId: number, @Query() query: VisitasHoyQueryDto) {
    return this.visitas.hoy(clienteId, query.repartidorId);
  }

  @Post()
  @ApiOperation({ summary: 'Registrar la llegada a un cliente o retomar la visita ya registrada' })
  @ApiCreatedResponse({ type: VisitaClienteResponseDto, description: 'Se registró la llegada' })
  @ApiOkResponse({ type: VisitaClienteResponseDto, description: 'La visita ya existía y se retoma' })
  @ApiBadRequestResponse({ description: 'Cliente o repartidor inactivo, o payload inválido' })
  @ApiNotFoundResponse({ description: 'Cliente o repartidor no encontrado' })
  @ApiConflictResponse({ description: 'La visita anterior no tiene levantamiento, el número no es el siguiente o cambió el día' })
  async create(@Param('clienteId', ParseIntPipe) clienteId: number, @Body() data: CreateVisitaClienteDto, @Res({ passthrough: true }) response: Response) {
    const { visita, retomada } = await this.visitas.create(clienteId, data);
    if (retomada) response.status(HttpStatus.OK);
    return { ...visita, retomada };
  }
}
