import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AcondicionarDto, CrearLoteDto, RendimientoQueryDto, YogurtBaseQueryDto } from './dto.js';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { YogurtBaseService } from './yogurt-base.service.js';

@ApiTags('yogurt-base')
@Controller('yogurt-base')
export class YogurtBaseController {
  constructor(private readonly service: YogurtBaseService) {}

  @Get()
  @ApiOperation({ summary: 'Consultar lotes, base disponible, acondicionamientos y el total de «Qué producir» del día como referencia' })
  list(@Query() query: YogurtBaseQueryDto) { return this.service.list(query.fecha); }

  @Get('rendimiento')
  @ApiOperation({ summary: 'Leche usada, YogurtBase y natas obtenidos por día de elaboración, con el rendimiento' })
  rendimiento(@Query() query: RendimientoQueryDto) { return this.service.rendimiento(query.desde, query.hasta); }

  @Post('lotes')
  @ApiCreatedResponse({ description: 'Lote nocturno de YogurtBase registrado' })
  createLot(@Body() data: CrearLoteDto, @CurrentUser() user?: AuthenticatedUser) { return this.service.createLot(data, user); }

  @Post('acondicionamientos')
  @ApiCreatedResponse({ description: 'Movimiento confirmado y persistido de forma transaccional' })
  condition(@Body() data: AcondicionarDto, @CurrentUser() user?: AuthenticatedUser) { return this.service.condition(data, user); }
}
