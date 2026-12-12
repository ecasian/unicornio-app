import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../autenticacion/auth.security.js';
import { CancelarRequisicionDto, RequisicionesQueryDto } from './dto.js';
import { RequisicionesService } from './requisiciones.service.js';

/** Consulta y cancelación de requisiciones extraordinarias en el ERP (fase C de insumos). */
@ApiTags('requisiciones')
@Controller('requisiciones')
export class RequisicionesController {
  constructor(private readonly service: RequisicionesService) {}

  @Get()
  @ApiOperation({ summary: 'Requisiciones abiertas y de los últimos 31 días' })
  listar(@Query() query: RequisicionesQueryDto) { return this.service.listar(query); }

  @Post(':id/cancelacion')
  @ApiOperation({ summary: 'Cancelar una requisición abierta (administrador, con motivo)' })
  cancelar(@Param('id', ParseIntPipe) id: number, @Body() data: CancelarRequisicionDto, @Req() request: AuthenticatedRequest) {
    return this.service.cancelarEnErp(id, request.authUser!, data);
  }
}
