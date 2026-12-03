import { Controller, Get, Module, Param, ParseIntPipe, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { escribirExcel, escribirPdf, nombreArchivo } from './reporte-ventas.export.js';
import { ReporteVentasQuery, TicketsReporteQuery } from './reporte-ventas.dto.js';
import { ReporteVentasService, type FiltrosReporte } from './reporte-ventas.service.js';

const filtrosDe = (q: ReporteVentasQuery): FiltrosReporte => ({ desde: q.desde, hasta: q.hasta, sucursalIds: [...new Set(q.sucursalIds)], cajeraId: q.cajeraId, productoId: q.productoId });

/** Reporte de ventas del POS para administradores (permiso reportes-ventas:read), con descarga en Excel y PDF. */
@ApiTags('reportes')
@Controller('reportes/ventas')
export class ReportesController {
  constructor(private readonly ventas: ReporteVentasService) {}

  @Get('opciones')
  @ApiOperation({ summary: 'Sucursales, cajeras, productos y fecha de hoy para los filtros del reporte' })
  opciones() {
    return this.ventas.opciones();
  }

  @Get()
  @ApiOperation({ summary: 'Reporte de ventas del periodo por sucursal, día, producto, sabor, pago y cajera, con cancelaciones y pedidos aparte' })
  reporte(@Query() query: ReporteVentasQuery) {
    return this.ventas.reporte(filtrosDe(query));
  }

  @Get('tickets')
  @ApiOperation({ summary: 'Tickets del periodo por páginas, del más reciente al más antiguo' })
  tickets(@Query() query: TicketsReporteQuery) {
    return this.ventas.tickets(filtrosDe(query), query.pagina ?? 1);
  }

  @Get('tickets/:id')
  @ApiOperation({ summary: 'Un ticket con sus productos, pagos y cancelación' })
  ticket(@Param('id', ParseIntPipe) id: number) {
    return this.ventas.ticket(id);
  }

  @Get('excel')
  @ApiOperation({ summary: 'Descarga el reporte en Excel (.xlsx)' })
  async excel(@Query() query: ReporteVentasQuery, @CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const filtros = filtrosDe(query);
    const reporte = await this.ventas.reporte(filtros);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo(reporte, 'xlsx')}"`);
    res.setHeader('Cache-Control', 'no-store');
    await escribirExcel(res, reporte, this.ventas, filtros, user.nombre);
  }

  @Get('pdf')
  @ApiOperation({ summary: 'Descarga el reporte en PDF' })
  async pdf(@Query() query: ReporteVentasQuery, @CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const filtros = filtrosDe(query);
    const reporte = await this.ventas.reporte(filtros);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo(reporte, 'pdf')}"`);
    res.setHeader('Cache-Control', 'no-store');
    await escribirPdf(res, reporte, this.ventas, filtros, user.nombre);
  }
}

@Module({ controllers: [ReportesController], providers: [ReporteVentasService] })
export class ReportesModule {}
