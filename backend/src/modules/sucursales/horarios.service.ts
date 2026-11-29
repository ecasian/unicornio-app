import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsString, Matches, ValidateNested } from 'class-validator';
import { TurnoInventarioSucursal } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import { aHora, aMinutos, validarHorarios } from './horarios.js';

const HORA = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export class HorarioTurnoDto {
  @IsIn(Object.values(TurnoInventarioSucursal)) turno!: TurnoInventarioSucursal;
  @IsString() @Matches(HORA, { message: 'La hora debe tener el formato HH:MM' }) inicio!: string;
  @IsString() @Matches(HORA, { message: 'La hora debe tener el formato HH:MM' }) fin!: string;
}

export class GuardarHorariosDto {
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(2) @ValidateNested({ each: true }) @Type(() => HorarioTurnoDto)
  horarios!: HorarioTurnoDto[];
}

/** Horarios de turno por sucursal (fase 6 del POS); los edita `ADMIN_GENERAL`. */
@Injectable()
export class HorariosService {
  constructor(private readonly prisma: PrismaService) {}

  async listar() {
    const sucursales = await this.prisma.sucursal.findMany({
      select: { id: true, nombre: true, activo: true, horarios: { select: { turno: true, inicioMinutos: true, finMinutos: true } } },
      orderBy: { nombre: 'asc' },
    });
    return {
      sucursales: sucursales.map((sucursal) => ({
        id: sucursal.id, nombre: sucursal.nombre, activo: sucursal.activo,
        horarios: [...sucursal.horarios]
          .sort((a, b) => a.inicioMinutos - b.inicioMinutos)
          .map((h) => ({ turno: h.turno, inicio: aHora(h.inicioMinutos), fin: aHora(h.finMinutos) })),
      })),
    };
  }

  async guardar(sucursalId: number, data: GuardarHorariosDto) {
    const horarios = data.horarios.map((h) => ({ turno: h.turno, inicioMinutos: aMinutos(h.inicio), finMinutos: aMinutos(h.fin) }));
    const error = validarHorarios(horarios);
    if (error) throw new BadRequestException(error);
    await this.prisma.$transaction(async (tx) => {
      const sucursal = await tx.sucursal.findUnique({ where: { id: sucursalId }, select: { id: true } });
      if (!sucursal) throw new NotFoundException('Sucursal no encontrada');
      for (const h of horarios) {
        await tx.horarioTurnoSucursal.upsert({
          where: { sucursalId_turno: { sucursalId, turno: h.turno } },
          create: { sucursalId, ...h }, update: { inicioMinutos: h.inicioMinutos, finMinutos: h.finMinutos },
        });
      }
      await recordMutationSucceededInTransaction(tx);
    });
    return (await this.listar()).sucursales.find((s) => s.id === sucursalId);
  }
}
