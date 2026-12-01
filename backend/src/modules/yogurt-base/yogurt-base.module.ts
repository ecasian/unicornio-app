import { Module } from '@nestjs/common';
import { YogurtBaseController } from './yogurt-base.controller.js';
import { QueProducirModule } from '../que-producir/que-producir.module.js';
import { YogurtBaseService } from './yogurt-base.service.js';

@Module({ imports: [QueProducirModule], controllers: [YogurtBaseController], providers: [YogurtBaseService] })
export class YogurtBaseModule {}
