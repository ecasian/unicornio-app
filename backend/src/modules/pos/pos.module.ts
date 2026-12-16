import { RequisicionesModule } from '../requisiciones/requisiciones.module.js';
import { Module } from '@nestjs/common';
import { PosAdminController } from './pos-admin.controller.js';
import { CancelacionesRemotasController } from './cancelaciones-remotas.controller.js';
import { DescuentosController } from './descuentos.controller.js';
import { PosDescuentosService } from './pos-descuentos.service.js';
import { EnVivoController } from './en-vivo.controller.js';
import { PosEnVivoService } from './pos-en-vivo.service.js';
import { PosCancelacionesRemotasService } from './pos-cancelaciones-remotas.service.js';
import { PedidosAnticipadosController } from './pedidos-anticipados.controller.js';
import { PosPedidosService } from './pos-pedidos.service.js';
import { PosCajaService } from './pos-caja.service.js';
import { PosSincronizacionService } from './pos-sincronizacion.service.js';
import { PosCatalogoService } from './pos-catalogo.service.js';
import { PosCategoriasService } from './pos-categorias.service.js';
import { PosPromocionesService } from './pos-promociones.service.js';
import { PosTerminalController } from './pos-terminal.controller.js';
import { PosTerminalGuard } from './pos-terminal.guard.js';
import { PosTerminalesService } from './pos-terminales.service.js';
import { PosVentasService } from './pos-ventas.service.js';
import { TraspasosModule } from '../traspasos/traspasos.module.js';

@Module({
  imports: [TraspasosModule, RequisicionesModule],
  controllers: [PosAdminController, PosTerminalController, PedidosAnticipadosController, CancelacionesRemotasController, DescuentosController, EnVivoController],
  providers: [PosTerminalesService, PosCatalogoService, PosCategoriasService, PosPromocionesService, PosVentasService, PosCajaService, PosSincronizacionService, PosPedidosService, PosCancelacionesRemotasService, PosDescuentosService, PosEnVivoService, PosTerminalGuard],
})
export class PosModule {}
