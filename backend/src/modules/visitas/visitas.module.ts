import { Module } from '@nestjs/common';
import { ExistenciasModule } from '../existencias/existencias.module.js';
import { SolicitudesController } from './solicitudes.controller.js';
import { VisitasController } from './visitas.controller.js';
import { VisitasService } from './visitas.service.js';
import { EntregasController, EntregasService } from './entregas.js';

@Module({
  imports: [ExistenciasModule],
  controllers: [VisitasController, EntregasController, SolicitudesController],
  providers: [VisitasService, EntregasService],
})
export class VisitasModule {}
