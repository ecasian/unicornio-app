import { RequisicionesModule } from '../requisiciones/requisiciones.module.js';
import { Module } from '@nestjs/common';
import { PosAdminController } from './pos-admin.controller.js';
import { PedidosAnticipadosController } from './pedidos-anticipados.controller.js';
import { PosPedidosService } from './pos-pedidos.service.js';
import { PosCajaService } from './pos-caja.service.js';
import { PosSincronizacionService } from './pos-sincronizacion.service.js';
import { PosCatalogoService } from './pos-catalogo.service.js';
import { PosTerminalController } from './pos-terminal.controller.js';
import { PosTerminalGuard } from './pos-terminal.guard.js';
import { PosTerminalesService } from './pos-terminales.service.js';
import { PosVentasService } from './pos-ventas.service.js';
import { TraspasosModule } from '../traspasos/traspasos.module.js';

@Module({
  imports: [TraspasosModule, RequisicionesModule],
  controllers: [PosAdminController, PosTerminalController, PedidosAnticipadosController],
  providers: [PosTerminalesService, PosCatalogoService, PosVentasService, PosCajaService, PosSincronizacionService, PosPedidosService, PosTerminalGuard],
})
export class PosModule {}
