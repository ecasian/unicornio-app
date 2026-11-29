import { Module } from '@nestjs/common';
import { InventarioProduccionController } from './inventario-produccion.controller.js';
import { InventarioProduccionService } from './inventario-produccion.service.js';

@Module({ controllers: [InventarioProduccionController], providers: [InventarioProduccionService] })
export class InventarioProduccionModule {}
