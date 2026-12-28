import { Body, Controller, Get, HttpStatus, Param, ParseIntPipe, Post, Res } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CreateCorreccionExistenciasDto } from './dto/create-correccion-existencias.dto.js';
import { CreateRegistroExistenciasDto } from './dto/create-registro-existencias.dto.js';
import { RegistroExistenciasResponseDto } from './dto/registro-existencias-response.dto.js';
import { ExistenciasService } from './existencias.service.js';

@ApiTags('registros-existencias')
@Controller('clientes/:clienteId/registros-existencias')
export class ExistenciasController {
  constructor(private readonly existencias: ExistenciasService) {}

  @Post()
  @ApiOperation({ summary: 'Guardar existencias y generar automáticamente un pedido cuando haya faltantes' })
  @ApiCreatedResponse({ type: RegistroExistenciasResponseDto })
  @ApiBadRequestResponse({ description: 'Visita inconsistente, captura incompleta, surtido cambiado o catálogo inactivo' })
  @ApiOkResponse({ type: RegistroExistenciasResponseDto, description: 'La misma solicitud ya se había guardado y se devuelve su resultado (repetida: true)' })
  @ApiConflictResponse({ description: 'La visita ya tiene un levantamiento (se devuelve el vigente), venció el plazo o la clave se usó con otro contenido' })
  @ApiNotFoundResponse({ description: 'Cliente, repartidor o visita no encontrado' })
  async create(@Param('clienteId', ParseIntPipe) clienteId: number, @Body() data: CreateRegistroExistenciasDto, @Res({ passthrough: true }) response: Response) {
    const registro = await this.existencias.create(clienteId, data);
    if (registro.repetida) response.status(HttpStatus.OK);
    return registro;
  }

  @Post(':id/correcciones')
  @ApiOperation({ summary: 'Crear una corrección versionada del último registro de existencias' })
  @ApiCreatedResponse({ type: RegistroExistenciasResponseDto })
  @ApiBadRequestResponse({ description: 'Captura incompleta, duplicada o inválida' })
  @ApiOkResponse({ type: RegistroExistenciasResponseDto, description: 'La misma solicitud ya se había guardado y se devuelve su resultado (repetida: true)' })
  @ApiConflictResponse({ description: 'Registro ya corregido (se devuelve el vigente), surtido operativo cambiado o clave usada con otro contenido' })
  @ApiNotFoundResponse({ description: 'Registro no encontrado para este cliente' })
  async correct(@Param('clienteId', ParseIntPipe) clienteId: number, @Param('id', ParseIntPipe) id: number,
    @Body() data: CreateCorreccionExistenciasDto, @Res({ passthrough: true }) response: Response) {
    const registro = await this.existencias.correct(clienteId, id, data);
    if (registro.repetida) response.status(HttpStatus.OK);
    return registro;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Consultar un registro histórico de existencias' })
  @ApiOkResponse({ type: RegistroExistenciasResponseDto })
  @ApiNotFoundResponse({ description: 'Registro no encontrado para este cliente' })
  get(@Param('clienteId', ParseIntPipe) clienteId: number, @Param('id', ParseIntPipe) id: number) {
    return this.existencias.get(clienteId, id);
  }
}
