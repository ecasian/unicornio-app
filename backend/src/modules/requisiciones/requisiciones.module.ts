import { Module } from '@nestjs/common';
import { RequisicionesController } from './requisiciones.controller.js';
import { RequisicionesService } from './requisiciones.service.js';

@Module({ controllers: [RequisicionesController], providers: [RequisicionesService], exports: [RequisicionesService] })
export class RequisicionesModule {}
