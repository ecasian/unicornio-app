import { Controller, Get, Module, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { InicioService } from './inicio.service.js';
import { PERIODOS_TABLERO, TableroService, type PeriodoTablero } from './tablero.service.js';

export class TableroQuery {
  @IsOptional() @IsIn(PERIODOS_TABLERO) periodo?: PeriodoTablero;
}

/** Inicio del ERP: pendientes que la cuenta puede resolver y tablero de indicadores. */
@ApiTags('inicio')
@Controller()
export class InicioController {
  constructor(private readonly inicio: InicioService, private readonly tablero: TableroService) {}

  @Get('inicio/pendientes')
  @ApiOperation({ summary: 'Procesos que esperan una decisión de la cuenta' })
  pendientes(@CurrentUser() user: AuthenticatedUser) {
    return this.inicio.pendientes(user);
  }

  @Get('tablero')
  @ApiOperation({ summary: 'Indicadores de ventas, reposición y pedidos del periodo (hoy por defecto)' })
  indicadores(@Query() query: TableroQuery) {
    return this.tablero.indicadores(query.periodo ?? 'HOY');
  }
}

@Module({ controllers: [InicioController], providers: [InicioService, TableroService] })
export class InicioModule {}
