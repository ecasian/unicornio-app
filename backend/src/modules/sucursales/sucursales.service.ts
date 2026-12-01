import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { SucursalDto, UpdateSucursalDto } from './dto/sucursal.dto.js';

// Catálogo de sucursales. El concentrado de necesidades se retiró (lo sustituye la propuesta de
// abastecimiento); sus tablas e historial se conservan sin rutas.
@Injectable()
export class SucursalesService {
  constructor(private readonly prisma: PrismaService) {}

  listSucursales() { return this.prisma.sucursal.findMany({ orderBy: { id: 'asc' } }); }
  listSabores() { return this.prisma.sabor.findMany({ where: { activo: true }, orderBy: { nombre: 'asc' }, select: { id: true, nombre: true } }); }
  async createSucursal(data: SucursalDto) {
    const nombre = data.nombre.trim();
    if (!nombre) throw new BadRequestException('nombre no debe estar vacío');
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.sucursal.create({ data: { nombre } });
      await recordMutationSucceededInTransaction(tx);
      return result;
    });
  }
  async updateSucursal(id: number, data: UpdateSucursalDto) {
    const nombre = data.nombre?.trim();
    if (data.nombre !== undefined && !nombre) throw new BadRequestException('nombre no debe estar vacío');
    return this.prisma.$transaction(async (tx) => {
      if (!await tx.sucursal.findUnique({ where: { id }, select: { id: true } })) throw new NotFoundException('Sucursal no encontrada');
      const result = await tx.sucursal.update({ where: { id }, data: { ...data, nombre } });
      await recordMutationSucceededInTransaction(tx);
      return result;
    });
  }
}
