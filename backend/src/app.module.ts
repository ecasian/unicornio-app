import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './db/prisma.module.js';
import { HealthModule } from './health/health.module.js';
import { ClientesModule } from './modules/clientes/clientes.module.js';
import { RepartidoresModule } from './modules/repartidores/repartidores.module.js';
import { CatalogoModule } from './modules/catalogo/catalogo.module.js';
import { StockObjetivoModule } from './modules/stock-objetivo/stock-objetivo.module.js';
import { ExistenciasModule } from './modules/existencias/existencias.module.js';
import { VisitasModule } from './modules/visitas/visitas.module.js';
import { ProduccionModule } from './modules/produccion/produccion.module.js';
import { AdminVisitasModule } from './modules/admin-visitas/admin-visitas.module.js';
import { SucursalesModule } from './modules/sucursales/sucursales.module.js';
import { YogurtBaseModule } from './modules/yogurt-base/yogurt-base.module.js';
import { InventarioSucursalesModule } from './modules/inventario-sucursales/inventario-sucursales.module.js';
import { StockObjetivoSucursalesModule } from './modules/stock-objetivo-sucursales/stock-objetivo-sucursales.module.js';
import { PropuestaAbastecimientoModule } from './modules/propuesta-abastecimiento/propuesta-abastecimiento.module.js';
import { AbastecimientoSucursalesModule } from './modules/abastecimiento-sucursales/abastecimiento-sucursales.module.js';
import { InventarioProduccionModule } from './modules/inventario-produccion/inventario-produccion.module.js';
import { UbicacionesModule } from './modules/presencia/ubicaciones.module.js';
import { InicioModule } from './modules/inicio/inicio.module.js';
import { ReportesModule } from './modules/reportes/reportes.module.js';
import { InsumosModule } from './modules/insumos/insumos.module.js';
import { RequisicionesModule } from './modules/requisiciones/requisiciones.module.js';
import { ComprasModule } from './modules/compras/compras.module.js';
import { QueProducirModule } from './modules/que-producir/que-producir.module.js';
import { TraspasosModule } from './modules/traspasos/traspasos.module.js';
import { AuthModule } from './modules/autenticacion/auth.module.js';
import { PosModule } from './modules/pos/pos.module.js';
import { ErroresServidorModule } from './modules/errores-servidor/errores-servidor.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../.env'],
    }),
    PrismaModule,
    AuthModule,
    HealthModule,
    ClientesModule,
    RepartidoresModule,
    CatalogoModule,
    StockObjetivoModule,
    ExistenciasModule,
    VisitasModule,
    ProduccionModule,
    AdminVisitasModule,
    SucursalesModule,
    YogurtBaseModule,
    InventarioSucursalesModule,
    StockObjetivoSucursalesModule,
    PropuestaAbastecimientoModule,
    AbastecimientoSucursalesModule,
    InventarioProduccionModule,
    TraspasosModule,
    UbicacionesModule,
    InicioModule,
    ReportesModule,
    InsumosModule,
    RequisicionesModule,
    ComprasModule,
    QueProducirModule,
    PosModule,
    ErroresServidorModule,
  ],
})
export class AppModule {}
