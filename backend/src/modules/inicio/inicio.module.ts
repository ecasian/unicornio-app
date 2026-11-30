import { Controller, Get, Module } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { InicioService } from './inicio.service.js';

/** Inicio del ERP: pendientes que la cuenta puede resolver, filtrados por sus permisos. */
@ApiTags('inicio')
@Controller('inicio')
export class InicioController {
  constructor(private readonly inicio: InicioService) {}

  @Get('pendientes')
  @ApiOperation({ summary: 'Procesos que esperan una decisión de la cuenta' })
  pendientes(@CurrentUser() user: AuthenticatedUser) {
    return this.inicio.pendientes(user);
  }
}

@Module({ controllers: [InicioController], providers: [InicioService] })
export class InicioModule {}
