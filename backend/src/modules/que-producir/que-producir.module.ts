import { Controller, Get, Module, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AbastecimientoSucursalesModule } from '../abastecimiento-sucursales/abastecimiento-sucursales.module.js';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { ProduccionQueryDto } from '../produccion/dto/produccion-query.dto.js';
import { ProduccionModule } from '../produccion/produccion.module.js';
import { QueProducirService, seccionesDe } from './que-producir.service.js';

@ApiTags('produccion')
@Controller('produccion/que-producir')
export class QueProducirController {
  constructor(private readonly queProducir: QueProducirService) {}

  @Get()
  @ApiOperation({ summary: 'Qué producir el día (hoy por defecto): tiendas del día anterior, sucursales del día y pedidos anticipados del día siguiente' })
  consultar(@Query() query: ProduccionQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.queProducir.calcular(query.fecha, seccionesDe(user.permissions));
  }
}

@Module({
  imports: [ProduccionModule, AbastecimientoSucursalesModule],
  controllers: [QueProducirController],
  providers: [QueProducirService],
  exports: [QueProducirService],
})
export class QueProducirModule {}
