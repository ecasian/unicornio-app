import { Module } from '@nestjs/common';
import { InventarioSucursalesController } from './inventario-sucursales.controller.js';
import { InventarioSucursalesService } from './inventario-sucursales.service.js';
import { InventarioVivoController } from './inventario-vivo.controller.js';
import { InventarioVivoService } from './inventario-vivo.service.js';

@Module({ controllers: [InventarioSucursalesController, InventarioVivoController], providers: [InventarioSucursalesService, InventarioVivoService] })
export class InventarioSucursalesModule {}
