import { Body, Controller, Get, Module, Param, ParseIntPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../autenticacion/auth.security.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { escribirExcel, escribirPdf, nombreArchivo } from './compras.export.js';
import { ComprasService, type FiltrosCompras } from './compras.service.js';
import { ActualizarMateriaPrimaDto, CancelarCompraDto, CrearMateriaPrimaDto, ReemplazarRecetaDto, RegistrarCompraDto, RegistrarConteoMateriasPrimasDto, ReporteComprasQuery } from './dto.js';
import { InventarioMateriasPrimasService } from './inventario-materias-primas.service.js';

const filtrosDe = (q: ReporteComprasQuery): FiltrosCompras => ({ desde: q.desde, hasta: q.hasta, producto: q.producto, proveedor: q.proveedor, registroId: q.registroId });

@ApiTags('compras')
@Controller('materias-primas')
export class MateriasPrimasController {
  constructor(private readonly compras: ComprasService, private readonly inventarioMaterias: InventarioMateriasPrimasService) {}

  @Get('inventario')
  @ApiOperation({ summary: 'Inventario de materias primas de producción: saldo por materia prima y movimientos recientes' })
  inventario() { return this.inventarioMaterias.inventario(); }

  @Post('conteos')
  @ApiOperation({ summary: 'Conteo físico de materias primas: registra la diferencia contra el sistema' })
  conteo(@Body() data: RegistrarConteoMateriasPrimasDto, @CurrentUser() user: AuthenticatedUser) { return this.inventarioMaterias.registrarConteo(data, user); }

  @Get('recetas')
  @ApiOperation({ summary: 'Recetas fijas de saborizado por sabor' })
  recetas() { return this.inventarioMaterias.recetas(); }

  @Put('recetas/:saborId')
  @ApiOperation({ summary: 'Reemplazar la receta de saborizado de un sabor (cantidad por litro obtenido)' })
  receta(@Param('saborId', ParseIntPipe) saborId: number, @Body() data: ReemplazarRecetaDto) { return this.inventarioMaterias.reemplazarReceta(saborId, data.renglones); }

  @Get()
  @ApiOperation({ summary: 'Catálogo de materias primas (activas e inactivas)' })
  listar() { return this.compras.listarMaterias(); }

  @Post()
  @ApiOperation({ summary: 'Dar de alta una materia prima' })
  crear(@Body() data: CrearMateriaPrimaDto) { return this.compras.crearMateria(data); }

  @Patch(':id')
  @ApiOperation({ summary: 'Editar, activar o desactivar una materia prima' })
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() data: ActualizarMateriaPrimaDto) { return this.compras.actualizarMateria(id, data); }
}

/** Compras de materias primas e insumos (permisos compras:read y compras:manage, solo administradores). */
@ApiTags('compras')
@Controller('compras')
export class ComprasController {
  constructor(private readonly compras: ComprasService) {}

  @Get('opciones')
  @ApiOperation({ summary: 'Productos, proveedores, quién ha registrado y fecha de hoy para el registro y los filtros' })
  opciones() { return this.compras.opciones(); }

  @Get()
  @ApiOperation({ summary: 'Reporte de compras del periodo: total, por producto, por proveedor, por día o mes y la lista de compras' })
  reporte(@Query() query: ReporteComprasQuery) { return this.compras.reporte(filtrosDe(query)); }

  @Post()
  @ApiOperation({ summary: 'Registrar una compra (la de un insumo suma sus piezas al inventario de producción)' })
  registrar(@Body() data: RegistrarCompraDto, @CurrentUser() user: AuthenticatedUser) { return this.compras.registrar(data, user); }

  @Post(':id/cancelacion')
  @ApiOperation({ summary: 'Cancelar una compra con motivo (no se modifica ni se borra)' })
  cancelar(@Param('id', ParseIntPipe) id: number, @Body() data: CancelarCompraDto, @CurrentUser() user: AuthenticatedUser) {
    return this.compras.cancelar(id, data.motivo, user);
  }

  @Get('excel')
  @ApiOperation({ summary: 'Descarga el reporte de compras en Excel (.xlsx)' })
  async excel(@Query() query: ReporteComprasQuery, @CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const filtros = filtrosDe(query);
    const [reporte, lista] = await Promise.all([this.compras.reporte(filtros), this.compras.lista(filtros)]);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo(reporte, 'xlsx')}"`);
    res.setHeader('Cache-Control', 'no-store');
    await escribirExcel(res, reporte, lista, user.nombre);
  }

  @Get('pdf')
  @ApiOperation({ summary: 'Descarga el reporte de compras en PDF' })
  async pdf(@Query() query: ReporteComprasQuery, @CurrentUser() user: AuthenticatedUser, @Res() res: Response) {
    const filtros = filtrosDe(query);
    const [reporte, lista] = await Promise.all([this.compras.reporte(filtros), this.compras.lista(filtros)]);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo(reporte, 'pdf')}"`);
    res.setHeader('Cache-Control', 'no-store');
    await escribirPdf(res, reporte, lista, user.nombre);
  }
}

@Module({ controllers: [MateriasPrimasController, ComprasController], providers: [ComprasService, InventarioMateriasPrimasService] })
export class ComprasModule {}
