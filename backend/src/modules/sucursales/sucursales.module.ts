import { Module } from '@nestjs/common';
import { SucursalesController } from './sucursales.controller.js';
import { SucursalesService } from './sucursales.service.js';
import { HorariosService } from './horarios.service.js';

@Module({ controllers: [SucursalesController], providers: [SucursalesService, HorariosService], exports: [HorariosService] })
export class SucursalesModule {}
