import { Module } from '@nestjs/common';
import { VisitasController } from './visitas.controller.js';
import { VisitasService } from './visitas.service.js';
import { EntregasController, EntregasService } from './entregas.js';

@Module({
  controllers: [VisitasController, EntregasController],
  providers: [VisitasService, EntregasService],
})
export class VisitasModule {}
