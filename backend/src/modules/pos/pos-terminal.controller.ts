import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PosTerminalRoute } from '../autenticacion/auth.security.js';
import { AbrirTurnoDto, CancelarPedidoDto, CancelarVentaDto, SolicitarCancelacionDto, SolicitarDescuentoDto, CrearPedidoDto, EntregarPedidoDto, RangoPedidosQuery, CorteXDto, CorteZDto, EmparejarTerminalDto, IniciarSesionPosDto, MovimientoCajaDto, RegistrarVentaDto, SincronizarDto } from './dto.js';
import { PosSincronizacionService } from './pos-sincronizacion.service.js';
import { esTokenBienFormado } from './pos-tokens.js';
import { CABECERA_SESION_POS } from './pos-terminal.guard.js';
import { PosCajaService } from './pos-caja.service.js';
import { PosCancelacionesRemotasService } from './pos-cancelaciones-remotas.service.js';
import { PosDescuentosService } from './pos-descuentos.service.js';
import { PosCatalogoService } from './pos-catalogo.service.js';
import { PosTerminalesService } from './pos-terminales.service.js';
import { PosVentasService } from './pos-ventas.service.js';
import { PosPedidosService } from './pos-pedidos.service.js';
import { PosTerminalGuard } from './pos-terminal.guard.js';
import type { PosRequest } from './pos-terminal.guard.js';
import { TraspasosService } from '../traspasos/traspasos.service.js';
import { HistorialTraspasosQuery, RecibirTraspasoDto } from '../traspasos/dto.js';
import { RequisicionesService } from '../requisiciones/requisiciones.service.js';
import { CancelarRequisicionTabletDto, CrearRequisicionDto } from '../requisiciones/dto.js';

/**
 * API de la tablet de caja. Se autentica con `Authorization: Bearer <token de terminal>`
 * y, para operar como cajera, `X-Pos-Sesion: <token de sesión>`. No usa cookies.
 */
@ApiTags('pos-terminal')
@ApiHeader({ name: 'Authorization', description: 'Bearer <token de terminal>', required: false })
@UseGuards(PosTerminalGuard)
@Controller('pos/terminal')
export class PosTerminalController {
  constructor(
    private readonly terminales: PosTerminalesService, private readonly catalogo: PosCatalogoService,
    private readonly ventas: PosVentasService, private readonly caja: PosCajaService,
    private readonly sincronizacion: PosSincronizacionService, private readonly traspasos: TraspasosService,
    private readonly pedidos: PosPedidosService, private readonly requisiciones: RequisicionesService,
    private readonly cancelacionesRemotas: PosCancelacionesRemotasService, private readonly descuentos: PosDescuentosService,
  ) {}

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

  @Post('sincronizacion')
  @HttpCode(200)
  @PosTerminalRoute('terminal')
  @ApiHeader({ name: 'X-Pos-Sesion', description: 'Sesión de la cajera actual (opcional)', required: false })
  @ApiOperation({ summary: 'Subir en orden la cola de operaciones de la tablet (idempotente por uuid)' })
  async sincronizar(@Body() data: SincronizarDto, @Req() request: PosRequest) {
    const token = request.headers[CABECERA_SESION_POS];
    const sesion = esTokenBienFormado(token) ? await this.terminales.autenticarSesion(request.posTerminal!, token) : null;
    return this.sincronizacion.sincronizar(request.posTerminal!, sesion?.user ?? null, data.operaciones, request.auditRequestId);
  }

  @Get('turno')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Turno de caja abierto en la terminal (sin efectivo esperado)' })
  turno(@Req() request: PosRequest) {
    return this.caja.consultarTurno(request.posTerminal!, request.authUser!);
  }

  @Post('turnos')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Abrir turno de caja con fondo inicial (idempotente por uuid)' })
  abrirTurno(@Body() data: AbrirTurnoDto, @Req() request: PosRequest) {
    return this.caja.abrir(request.posTerminal!, request.authUser!, data, request.auditRequestId);
  }

  @Get('traspasos')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Traspasos de producción en camino a la sucursal de la terminal' })
  traspasosPendientes(@Req() request: PosRequest) {
    return this.traspasos.pendientesDeSucursal(request.posTerminal!.sucursal.id);
  }

  @Get('traspasos/historial')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Historial de traspasos de la sucursal de la terminal, con fecha y turno de recepción (sin saldos)' })
  historialTraspasos(@Query() query: HistorialTraspasosQuery, @Req() request: PosRequest) {
    return this.traspasos.historialDeSucursal(request.posTerminal!.sucursal.id, query.desde, query.hasta);
  }

  @Post('traspasos/:id/recepcion')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Recibir un traspaso con la cantidad realmente recibida (requiere internet)' })
  recibirTraspaso(@Param('id', ParseIntPipe) id: number, @Body() data: RecibirTraspasoDto, @Req() request: PosRequest) {
    return this.traspasos.recibir(id, data, request.authUser!, request.posTerminal!.sucursal.id);
  }

  // ---- Fase 7: pedidos anticipados (requieren internet) ----

  @Get('requisiciones')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Requisiciones extraordinarias de la sucursal: abiertas y de los últimos 31 días (sin saldos)' })
  requisicionesSucursal(@Req() request: PosRequest) {
    return this.requisiciones.deSucursal(request.posTerminal!.sucursal.id);
  }

  @Post('requisiciones')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Levantar una requisición extraordinaria de yogurt e insumos (idempotente por uuid)' })
  crearRequisicion(@Body() data: CrearRequisicionDto, @Req() request: PosRequest) {
    return this.requisiciones.crear(request.posTerminal!, request.authUser!, data);
  }

  @Post('requisiciones/:id/cancelacion')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Cancelar una requisición abierta (solo quien la hizo)' })
  cancelarRequisicion(@Param('id', ParseIntPipe) id: number, @Body() data: CancelarRequisicionTabletDto, @Req() request: PosRequest) {
    return this.requisiciones.cancelarEnTablet(request.posTerminal!, request.authUser!, id, data);
  }

  @Get('pedidos/catalogo')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Productos que se pueden pedir, sabores y fechas permitidas' })
  catalogoPedidos(@Req() request: PosRequest) {
    return this.pedidos.catalogo(request.posTerminal!);
  }

  @Get('pedidos')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Calendario de pedidos de todas las sucursales con el cupo de natas' })
  calendarioPedidos(@Query() query: RangoPedidosQuery, @Req() request: PosRequest) {
    return this.pedidos.calendario(query.desde, query.hasta, { sucursalId: request.posTerminal!.sucursal.id });
  }

  @Get('pedidos/por-atender')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Pedidos de la sucursal listos para entregar o con anticipo por devolver' })
  pedidosPorAtender(@Req() request: PosRequest) {
    return this.pedidos.porAtender(request.posTerminal!.sucursal.id);
  }

  @Post('pedidos')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Capturar un pedido anticipado con su anticipo (idempotente por uuid)' })
  crearPedido(@Body() data: CrearPedidoDto, @Req() request: PosRequest) {
    return this.pedidos.crear(request.posTerminal!, request.authUser!, data, request.auditRequestId);
  }

  @Post('pedidos/:id/entrega')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Entregar un pedido que llegó a la sucursal cobrando el resto' })
  entregarPedido(@Param('id', ParseIntPipe) id: number, @Body() data: EntregarPedidoDto, @Req() request: PosRequest) {
    return this.pedidos.entregar(request.posTerminal!, request.authUser!, id, data, request.auditRequestId);
  }

  @Post('pedidos/:id/cancelacion')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Cancelar un pedido a petición del cliente (autorización de administrador; devuelve el anticipo)' })
  cancelarPedido(@Param('id', ParseIntPipe) id: number, @Body() data: CancelarPedidoDto, @Req() request: PosRequest) {
    return this.pedidos.cancelar(request.posTerminal!, request.authUser!, id, data, request.auditRequestId);
  }

  @Post('pedidos/:id/devolucion')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Devolver en efectivo el anticipo de un pedido rechazado por producción' })
  devolverAnticipo(@Param('id', ParseIntPipe) id: number, @Req() request: PosRequest) {
    return this.pedidos.devolverAnticipo(request.posTerminal!, request.authUser!, id, request.auditRequestId);
  }

  @Post('turno/movimientos')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Entrada o retiro de efectivo, o apertura del cajón sin venta' })
  movimiento(@Body() data: MovimientoCajaDto, @Req() request: PosRequest) {
    return this.caja.registrarMovimiento(request.posTerminal!, request.authUser!, data, request.auditRequestId);
  }

  @Post('turno/corte-x')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Corte X (resumen sin cerrar), autorizado por un administrador' })
  corteX(@Body() data: CorteXDto, @Req() request: PosRequest) {
    return this.caja.corteX(request.posTerminal!, request.authUser!, data.autorizacion, request.auditRequestId);
  }

  @Post('turno/corte-z')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Corte Z a ciegas: cierra el turno con el efectivo contado' })
  corteZ(@Body() data: CorteZDto, @Req() request: PosRequest) {
    return this.caja.corteZ(request.posTerminal!, request.authUser!, data, request.auditRequestId);
  }

  @Get('turno/ventas')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Ventas del turno abierto' })
  ventasDelTurno(@Req() request: PosRequest) {
    return this.caja.ventasDelTurno(request.posTerminal!);
  }

  @Post('ventas/:id/cancelacion')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Cancelar una venta del turno abierto con autorización de administrador' })
  cancelarVenta(@Param('id', ParseIntPipe) id: number, @Body() data: CancelarVentaDto, @Req() request: PosRequest) {
    return this.caja.cancelarVenta(request.posTerminal!, request.authUser!, id, data, request.auditRequestId);
  }

  @Post('ventas/:id/solicitud-cancelacion')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Pedir que un administrador apruebe a distancia la cancelación de una venta del turno abierto' })
  solicitarCancelacion(@Param('id', ParseIntPipe) id: number, @Body() data: SolicitarCancelacionDto, @Req() request: PosRequest) {
    return this.cancelacionesRemotas.solicitar(request.posTerminal!, request.authUser!, id, data, request.auditRequestId);
  }

  @Get('turno/solicitudes-cancelacion')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Cancelaciones pedidas a distancia en el turno abierto y su respuesta' })
  solicitudesCancelacion(@Req() request: PosRequest) {
    return this.cancelacionesRemotas.delTurno(request.posTerminal!);
  }

  @Post('descuentos')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Pedir que un administrador apruebe un descuento para el ticket armado' })
  solicitarDescuento(@Body() data: SolicitarDescuentoDto, @Req() request: PosRequest) {
    return this.descuentos.solicitar(request.posTerminal!, request.authUser!, data, request.auditRequestId);
  }

  @Post('descuentos/:uuid/retiro')
  @HttpCode(200)
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Retirar la solicitud de descuento pendiente' })
  retirarDescuento(@Param('uuid', new ParseUUIDPipe()) uuid: string, @Req() request: PosRequest) {
    return this.descuentos.retirar(request.posTerminal!, uuid);
  }

  @Get('turno/descuentos')
  @PosTerminalRoute('cajera')
  @ApiOperation({ summary: 'Descuentos pedidos en el turno abierto y su respuesta' })
  descuentosDelTurno(@Req() request: PosRequest) {
    return this.descuentos.delTurno(request.posTerminal!);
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
