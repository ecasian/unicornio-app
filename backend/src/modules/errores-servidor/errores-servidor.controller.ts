import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErroresServidorQueryDto } from './errores-servidor.dto.js';
import { ErroresServidorService } from './errores-servidor.service.js';

/** Errores internos del servidor, solo lectura (permiso errores-servidor:read, superadministrador). */
@ApiTags('errores-servidor')
@Controller('errores-servidor')
export class ErroresServidorController {
  constructor(private readonly service: ErroresServidorService) {}

  @Get()
  @ApiOperation({ summary: 'Errores internos del servidor de los últimos días (7 por defecto, hasta 31)' })
  listar(@Query() query: ErroresServidorQueryDto) { return this.service.listar(query.dias); }
}
