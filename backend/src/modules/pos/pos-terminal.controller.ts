import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PosTerminalRoute } from '../autenticacion/auth.security.js';
import { EmparejarTerminalDto, IniciarSesionPosDto, RegistrarVentaDto } from './dto.js';
import { PosCatalogoService } from './pos-catalogo.service.js';
import { PosTerminalesService } from './pos-terminales.service.js';
import { PosVentasService } from './pos-ventas.service.js';
import { PosTerminalGuard } from './pos-terminal.guard.js';
import type { PosRequest } from './pos-terminal.guard.js';

/**
 * API de la tablet de caja. Se autentica con `Authorization: Bearer <token de terminal>`
 * y, para operar como cajera, `X-Pos-Sesion: <token de sesión>`. No usa cookies.
 */
@ApiTags('pos-terminal')
@ApiHeader({ name: 'Authorization', description: 'Bearer <token de terminal>', required: false })
@UseGuards(PosTerminalGuard)
@Controller('pos/terminal')
export class PosTerminalController {
  constructor(private readonly terminales: PosTerminalesService, private readonly catalogo: PosCatalogoService, private readonly ventas: PosVentasService) {}

  @Post('emparejamiento')
  @HttpCode(200)
  @PosTerminalRoute('emparejamiento')
  @ApiOperation({ summary: 'Canjear el código de emparejamiento por el token de la terminal' })
  emparejar(@Body() data: EmparejarTerminalDto, @Req() request: PosRequest) {
    return this.terminales.emparejar(data.codigo, request.ip || request.socket.remoteAddress || 'unknown', request.auditRequestId);
  }

  @Get()
  @PosTerminalRoute('terminal')
  @ApiOperation({ summary: 'Datos de la terminal autenticada' })
  async terminal(@Req() request: PosRequest) {
    return { ...request.posTerminal!, ultimoConsecutivo: await this.ventas.ultimoConsecutivo(request.posTerminal!.id) };
  }

  @Get('catalogo')
  @PosTerminalRoute('terminal')
  @ApiOperation({ summary: 'Catálogo con precios de la sucursal de la terminal' })
  catalogoTerminal(@Req() request: PosRequest) {
    return this.catalogo.catalogoTerminal(request.posTerminal!);
  }

  @Get('cajeras')
  @PosTerminalRoute('terminal')
  @ApiOperation({ summary: 'Personas que pueden iniciar sesión en la caja (se eligen en lista y capturan su PIN)' })
  cajeras(@Req() request: PosRequest) {
    return this.terminales.listarCajeras(request.posTerminal!.id);
  }

  @Post('ventas')
  @PosTerminalRoute('cajera')
  @ApiHeader({ name: 'X-Pos-Sesion', description: 'Token de sesión de cajera' })
  @ApiOperation({ summary: 'Registrar una venta cobrada (idempotente por uuid)' })
  registrarVenta(@Body() data: RegistrarVentaDto, @Req() request: PosRequest) {
    return this.ventas.registrar(request.posTerminal!, request.authUser!, data, request.auditRequestId);
  }

  @Post('sesiones')
  @PosTerminalRoute('terminal')
  @ApiOperation({ summary: 'Iniciar sesión de cajera con usuario y PIN' })
  iniciarSesion(@Body() data: IniciarSesionPosDto, @Req() request: PosRequest) {
    return this.terminales.iniciarSesion(request.posTerminal!, data.username, data.pin, request.auditRequestId);
  }

  @Get('sesiones/actual')
  @PosTerminalRoute('cajera')
  @ApiHeader({ name: 'X-Pos-Sesion', description: 'Token de sesión de cajera' })
  sesionActual(@Req() request: PosRequest) {
    const user = request.authUser!;
    return { terminal: request.posTerminal!, usuario: { id: user.id, nombre: user.nombre, username: user.username } };
  }

  @Post('sesiones/cierre')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiHeader({ name: 'X-Pos-Sesion', description: 'Token de sesión de cajera' })
  cerrarSesion(@Req() request: PosRequest) {
    return this.terminales.cerrarSesion(request.posSesionId!, request.authUser!.id, request.posTerminal!.id, request.auditRequestId);
  }
}
