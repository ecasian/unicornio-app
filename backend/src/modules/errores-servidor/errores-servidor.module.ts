import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ErroresServidorController } from './errores-servidor.controller.js';
import { ErroresServidorFilter } from './errores-servidor.filter.js';
import { ErroresServidorService } from './errores-servidor.service.js';

@Module({
  controllers: [ErroresServidorController],
  providers: [ErroresServidorService, { provide: APP_FILTER, useClass: ErroresServidorFilter }],
})
export class ErroresServidorModule {}
