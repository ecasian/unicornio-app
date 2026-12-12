import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { CreateSaborDto } from './dto/create-sabor.dto.js';
import { UpdateSaborDto } from './dto/update-sabor.dto.js';

@Injectable()
export class CatalogoService {
  constructor(private readonly prisma: PrismaService) {}

  listSabores(activo?: boolean) {
    return this.prisma.sabor.findMany({
      where: activo === undefined ? undefined : { activo },
      orderBy: { id: 'asc' },
    });
  }

  async getSabor(id: number) {
    const sabor = await this.prisma.sabor.findUnique({ where: { id } });
    if (!sabor) throw new NotFoundException('Sabor no encontrado');
    return sabor;
  }

  createSabor(data: CreateSaborDto) {
    return this.prisma.$transaction(async (transaction) => {
      const result = await transaction.sabor.create({ data: { nombre: data.nombre, activo: true } });
      await recordMutationSucceededInTransaction(transaction);
      return result;
    });
  }

  async updateSabor(id: number, data: UpdateSaborDto) {
    return this.prisma.$transaction(async (transaction) => {
      if (!await transaction.sabor.findUnique({ where: { id }, select: { id: true } })) throw new NotFoundException('Sabor no encontrado');
      const result = await transaction.sabor.update({ where: { id }, data });
      await recordMutationSucceededInTransaction(transaction);
      return result;
    });
  }

  listPresentaciones() {
    return this.prisma.presentacion.findMany({ orderBy: { id: 'asc' } });
  }

}
