import { Module } from '@nestjs/common';
import { PosAdminController } from './pos-admin.controller.js';
import { PosCajaService } from './pos-caja.service.js';
import { PosSincronizacionService } from './pos-sincronizacion.service.js';
import { PosCatalogoService } from './pos-catalogo.service.js';
import { PosTerminalController } from './pos-terminal.controller.js';
import { PosTerminalGuard } from './pos-terminal.guard.js';
import { PosTerminalesService } from './pos-terminales.service.js';
import { PosVentasService } from './pos-ventas.service.js';

@Module({
  controllers: [PosAdminController, PosTerminalController],
  providers: [PosTerminalesService, PosCatalogoService, PosVentasService, PosCajaService, PosSincronizacionService, PosTerminalGuard],
})
export class PosModule {}
