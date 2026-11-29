import { Module } from '@nestjs/common';
import { TraspasosController } from './traspasos.controller.js';
import { TraspasosService } from './traspasos.service.js';

@Module({ controllers: [TraspasosController], providers: [TraspasosService], exports: [TraspasosService] })
export class TraspasosModule {}
