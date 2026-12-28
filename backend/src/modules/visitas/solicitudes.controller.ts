import { Controller, Get, Param, ParseIntPipe, ParseUUIDPipe } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../db/prisma.service.js';
import { ExistenciasService } from '../existencias/existencias.service.js';
import { EntregasService } from './entregas.js';
import { buscarSolicitud, normalizarClave } from './solicitud-reparto.js';

@ApiTags('visitas-cliente')
@Controller('clientes/:clienteId/visitas/:visitaId/solicitudes')
export class SolicitudesController {
  constructor(private readonly prisma: PrismaService, private readonly existencias: ExistenciasService, private readonly entregas: EntregasService) {}

  /**
   * `SIN_CONFIRMAR` no significa que falló: la solicitud puede venir en camino o seguir guardándose. Solo un reintento con la
   * misma clave es seguro. Una clave de otra visita responde lo mismo, sin revelar que existe.
   */
  @Get(':clave')
  @ApiOperation({ summary: 'Qué se guardó con una clave de solicitud en esta visita' })
  @ApiOkResponse({ description: 'GUARDADA con su levantamiento o su entrega (vigente o ya corregida), o SIN_CONFIRMAR' })
  async consultar(
    @Param('clienteId', ParseIntPipe) clienteId: number,
    @Param('visitaId', ParseIntPipe) visitaId: number,
    @Param('clave', new ParseUUIDPipe({ version: '4' })) clave: string,
  ) {
    const guardada = await buscarSolicitud(this.prisma, normalizarClave(clave));
    if (!guardada || guardada.intencion.clienteId !== clienteId || guardada.intencion.visitaId !== visitaId) return { estado: 'SIN_CONFIRMAR' as const };
    const { operacion } = guardada.intencion;
    const deExistencias = operacion === 'LEVANTAMIENTO' || operacion === 'CORRECCION_EXISTENCIAS';
    return {
      estado: 'GUARDADA' as const, operacion,
      existencias: deExistencias ? await this.existencias.get(clienteId, guardada.id) : null,
      entrega: deExistencias ? null : await this.entregas.porId(guardada.id),
    };
  }
}
