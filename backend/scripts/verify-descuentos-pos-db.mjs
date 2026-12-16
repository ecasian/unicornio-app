// Verificador PostgreSQL del descuento manual del POS: la cajera pide en la tablet un descuento (porcentaje o monto) para
// el ticket armado (idempotente, una pendiente por turno: la nueva retira la anterior), el administrador lo aprueba o lo
// rechaza en el ERP, la venta lo usa una sola vez con los mismos renglones y sin promociones, el corte y el reporte lo
// muestran aparte, la cola sin internet lo registra con diferencia si ya no coincide, vence con el corte Z, pendientes
// del inicio y reglas de datos. Exige la base local aislada descuentos_pos_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { InicioService } from '../dist/modules/inicio/inicio.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosDescuentosService } from '../dist/modules/pos/pos-descuentos.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { ReporteVentasService } from '../dist/modules/reportes/reporte-ventas.service.js';
import { resolveBusinessDate } from '../dist/modules/produccion/business-date.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/descuentos_pos_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado descuentos_pos_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const caja = new PosCajaService(prisma, auth, config);
const ventas = new PosVentasService(prisma, caja);
const descuentos = new PosDescuentosService(prisma, caja, config);
const inicio = new InicioService(prisma, config);
const reporte = new ReporteVentasService(prisma, config);
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);

try {
  assert.equal(await prisma.solicitudDescuentoPos.count(), 0, 'La base debe estar vacía de solicitudes');
  const fresa = await prisma.sabor.create({ data: { nombre: `Fresa ${s}` } });
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Descuentos ${s} Colibrí` } });
  await prisma.stockObjetivoSucursal.create({ data: { sucursalId: sucursal.id, saborId: fresa.id, litros: 10 } });
  await prisma.horarioTurnoSucursal.createMany({ data: [{ sucursalId: sucursal.id, turno: 'MATUTINO', inicioMinutos: 0, finMinutos: 1438 }, { sucursalId: sucursal.id, turno: 'VESPERTINO', inicioMinutos: 1438, finMinutos: 1440 }] });
  const conteo = [{ saborId: fresa.id, litros: '10' }];
  const yaEsHora = () => prisma.turnoCaja.updateMany({ where: { sucursalId: sucursal.id, estado: 'ABIERTO' }, data: { cierreProgramadoAt: new Date(Date.now() - 60_000) } });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, permissions) => {
    const u = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${s}`, username: `verif-descuentos-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword('clave-segura-123456'), roles: { create: [{ rolId: await rol(codigo) }] } } });
    return { id: u.id, username: u.username, nombre: u.nombre, repartidorId: null, roles: [codigo], permissions };
  };
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', ['pos:vender']);
  const rosa = await usuario('Rosa', 'CAPTURISTA_SUCURSAL', ['pos:vender']);
  const admin = await usuario('Admin', 'ADMIN_GENERAL', ['pos:descuentos']);
  // La migración da el permiso a los administradores generales.
  assert.equal(await prisma.rolPermiso.count({ where: { rol: { codigo: 'ADMIN_GENERAL' }, permiso: { codigo: 'pos:descuentos' } } }), 1);

  const vaso = await catalogo.crearProducto({ nombre: `Descuentos ${s} Vaso`, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '40', toppingsIncluidos: 0, orden: 0, litrosYogurt: '0.5' });
  const alta = await terminales.crear(sucursal.id, 'Caja descuentos', admin.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.8.0.12')).token);
  const cat = await catalogo.catalogoTerminal(terminal);
  const ticket = (cantidad = 2) => [{ productoId: vaso.id, saborId: fresa.id, cantidad, precioUnitario: '40.00', esRegalo: false }];
  let consecutivo = 0;
  const vender = (extra, opciones) => {
    const total = (80 - Number(extra.descuento ?? 0)).toFixed(2);
    return ventas.registrar(terminal, ana, {
      uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version,
      renglones: ticket(), pagos: [{ metodo: 'EFECTIVO', monto: total }], ...extra,
    }, undefined, opciones);
  };
  const pedir = (tipo, valor, renglones = ticket(), cajera = ana, uuid = randomUUID()) => descuentos.solicitar(terminal, cajera, { uuid, tipo, valor, motivo: ' Cliente frecuente ', renglones });

  // Turno 1 y apertura del turno 2.
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '0', conteo });
  await yaEsHora();
  await caja.corteZ(terminal, ana, { efectivoContado: '0', conteo });
  await caja.abrir(terminal, ana, { uuid: randomUUID(), fondoInicial: '100', conteo });
  const turnoId = (await prisma.turnoCaja.findFirstOrThrow({ where: { terminalId: terminal.id, estado: 'ABIERTO' } })).id;

  // Pedir: el servidor calcula el descuento; idempotente por uuid; solo la dueña del turno.
  await rechaza(pedir('PORCENTAJE', '100'), /1 a 99/, 'Porcentaje de 100');
  await rechaza(pedir('MONTO', '80'), /menor al total/, 'Monto igual al ticket');
  const uuid1 = randomUUID();
  const s1 = await pedir('MONTO', '10', ticket(), ana, uuid1);
  assert.deepEqual([s1.estado, s1.tipo, s1.valor, s1.subtotal, s1.descuento, s1.total, s1.motivo], ['PENDIENTE', 'MONTO', '10.00', '80.00', '10.00', '70.00', 'Cliente frecuente']);
  assert.equal(s1.renglones[0].sabor, `Fresa ${s}`);
  assert.equal((await pedir('MONTO', '30', ticket(), ana, uuid1)).id, s1.id, 'Reenviar devuelve la misma');
  await rechaza(pedir('MONTO', '10', ticket(), rosa), /turno de/, 'Otra cajera');
  assert.deepEqual((await inicio.pendientes(admin)).pendientes.find((p) => p.tipo === 'DESCUENTOS_POR_APROBAR'), { tipo: 'DESCUENTOS_POR_APROBAR', cantidad: 1 });
  assert.equal((await inicio.pendientes({ ...admin, permissions: [] })).pendientes.length, 0, 'Sin permiso no se cuenta');

  // Una nueva solicitud retira la pendiente anterior; una venta no usa un descuento sin aprobar.
  const s2 = await pedir('PORCENTAJE', '10');
  assert.deepEqual([s2.descuento, s2.total], ['8.00', '72.00']);
  assert.equal((await prisma.solicitudDescuentoPos.findUniqueOrThrow({ where: { id: s1.id } })).estado, 'RETIRADA');
  await rechaza(descuentos.aprobar(s1.id, admin), /se retiró/, 'Aprobar una retirada');
  await rechaza(vender({ descuento: '8.00', descuentoManualUuid: s2.uuid }), /no está aprobado/, 'Sin aprobar');
  assert.deepEqual((await descuentos.listar()).pendientes.map((x) => x.id), [s2.id]);

  // Aprobar y usar una sola vez, con los mismos renglones, el mismo descuento y sin promociones.
  const a2 = await descuentos.aprobar(s2.id, admin);
  assert.deepEqual([a2.estado, a2.respondidaPor.nombre], ['APROBADA', admin.nombre]);
  await rechaza(descuentos.rechazar(s2.id, admin, 'Ya no'), /ya fue respondida/, 'Rechazar una aprobada');
  await rechaza(ventas.registrar(terminal, ana, { uuid: randomUUID(), consecutivo: consecutivo + 1, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version, renglones: ticket(3), pagos: [{ metodo: 'EFECTIVO', monto: '112.00' }], descuento: '8.00', descuentoManualUuid: s2.uuid }),
    /ticket cambió/, 'Otros renglones');
  await rechaza(vender({ descuento: '9.00', descuentoManualUuid: s2.uuid }), /es de 8.00/, 'Otro descuento');
  await rechaza(vender({ descuento: '8.00', descuentoManualUuid: s2.uuid, promociones: [{ promocionId: 1, unidades: 1, descuento: '8.00' }] }), /no lleva promociones/, 'Con promociones');
  await rechaza(ventas.registrar(terminal, rosa, { uuid: randomUUID(), consecutivo: 99, vendidaAt: new Date().toISOString(), versionCatalogo: cat.version, renglones: ticket(), pagos: [{ metodo: 'EFECTIVO', monto: '72.00' }], descuento: '8.00', descuentoManualUuid: s2.uuid }),
    /otra persona/, 'Otra cajera');
  await rechaza(vender({ descuento: '8.00', descuentoManualUuid: randomUUID() }), /no existe en esta caja/, 'Solicitud inexistente');
  const v1 = await vender({ descuento: '8.00', descuentoManualUuid: s2.uuid });
  assert.deepEqual([v1.total, v1.descuento], ['72.00', '8.00']);
  const guardada = await prisma.ventaPos.findUniqueOrThrow({ where: { id: v1.id }, select: { solicitudDescuentoId: true, descuentosPromocion: true } });
  assert.deepEqual([guardada.solicitudDescuentoId, guardada.descuentosPromocion.length], [s2.id, 0]);
  await rechaza(vender({ descuento: '8.00', descuentoManualUuid: s2.uuid }), /ya se usó/, 'Usarlo dos veces');
  assert.equal((await descuentos.listar()).respondidas[0].folio, v1.folio, 'El ERP muestra el folio que lo usó');

  // Rechazar con motivo; retirar una pendiente.
  const s3 = await pedir('MONTO', '5');
  await rechaza(descuentos.rechazar(s3.id, admin, 'no'), /3 a 200/, 'Rechazo sin motivo');
  const r3 = await descuentos.rechazar(s3.id, admin, 'No aplica hoy');
  assert.deepEqual([r3.estado, r3.motivoRechazo], ['RECHAZADA', 'No aplica hoy']);
  await rechaza(vender({ descuento: '5.00', descuentoManualUuid: s3.uuid }), /no está aprobado/, 'Usar una rechazada');
  const s4 = await pedir('MONTO', '4');
  assert.equal((await descuentos.retirar(terminal, s4.uuid)).estado, 'RETIRADA');
  assert.equal((await descuentos.retirar(terminal, s4.uuid)).estado, 'RETIRADA', 'Retirar otra vez no falla');

  // Cola sin internet: si ya no coincide se registra tal como se cobró, con diferencia y sin ligar la solicitud.
  const s5 = await pedir('MONTO', '6');
  await descuentos.aprobar(s5.id, admin);
  const diferida = await vender({ descuento: '7.00', descuentoManualUuid: s5.uuid }, { tolerante: true, sinConexion: true });
  assert.deepEqual(diferida.diferencias.map((d) => d.tipo), ['DESCUENTO']);
  assert.equal((await prisma.ventaPos.findUniqueOrThrow({ where: { id: diferida.id } })).solicitudDescuentoId, null);

  // Corte y reporte: el descuento autorizado va aparte.
  const resumen = await caja.resumen(turnoId);
  assert.deepEqual(resumen.descuentosAutorizados, { ventas: 1, total: '8.00' });
  assert.equal(resumen.totalVentas, '145.00');
  const hoy = resolveBusinessDate(undefined, 'America/Mexico_City', new Date(), 'today').fecha;
  const rep = await reporte.reporte({ desde: hoy, hasta: hoy, sucursalIds: [sucursal.id] });
  assert.deepEqual([rep.resumen.descuentos, rep.resumen.descuentosAutorizados], ['7.00', { tickets: 1, total: '8.00' }]);
  assert.deepEqual([rep.porSucursal[0].descuentos, rep.porSucursal[0].descuentosAutorizados], ['7.00', '8.00']);
  const tickets = (await reporte.tickets({ desde: hoy, hasta: hoy, sucursalIds: [sucursal.id] })).tickets;
  assert.deepEqual(tickets.find((t) => t.id === v1.id).descuentoAutorizado, { motivo: 'Cliente frecuente', autorizo: admin.nombre });
  assert.equal(tickets.find((t) => t.id === diferida.id).descuentoAutorizado, null);
  assert.equal((await reporte.ticket(v1.id)).descuentoAutorizado.autorizo, admin.nombre);

  // El corte Z vence lo pendiente; aprobar después no sirve.
  const s6 = await pedir('MONTO', '3');
  assert.deepEqual((await descuentos.delTurno(terminal)).solicitudes.map((x) => x.estado), ['PENDIENTE', 'APROBADA', 'RETIRADA', 'RECHAZADA', 'APROBADA', 'RETIRADA']);
  await yaEsHora();
  await caja.corteZ(terminal, ana, { efectivoContado: '245', conteo: [{ saborId: fresa.id, litros: '7' }] });
  assert.equal((await prisma.solicitudDescuentoPos.findUniqueOrThrow({ where: { id: s6.id } })).estado, 'VENCIDA');
  await rechaza(descuentos.aprobar(s6.id, admin), /venció/, 'Aprobar después del corte');
  assert.deepEqual((await descuentos.delTurno(terminal)).solicitudes, [], 'Sin turno abierto no hay solicitudes');
  await rechaza(pedir('MONTO', '3'), /Abre tu turno/, 'Pedir sin turno');

  // Reglas de datos.
  await rechaza(prisma.solicitudDescuentoPos.update({ where: { id: s3.id }, data: { motivoRechazo: 'Otro' } }), /ya fue respondida/, 'Cambiar una respondida');
  await rechaza(prisma.solicitudDescuentoPos.delete({ where: { id: s3.id } }), /no se borran/, 'Borrar');
  const fila = { uuid: randomUUID(), turnoId, terminalId: terminal.id, sucursalId: sucursal.id, solicitadaPorId: ana.id, motivo: 'Directo', tipo: 'PORCENTAJE', subtotal: '80', descuento: '80', huella: 'x', renglones: [] };
  await rechaza(prisma.solicitudDescuentoPos.create({ data: { ...fila, valor: '100' } }), /SolicitudDescuentoPos_valores_check/, 'Porcentaje de 100 directo');
  await rechaza(prisma.descuentoPromocionVentaPos.create({ data: { ventaId: v1.id, promocionId: 1, nombrePromocion: 'Directo', unidades: 1, descuento: '1' } }), /no lleva promociones/, 'Promoción en venta con descuento autorizado');

  console.log('Descuento manual verificado en PostgreSQL: solicitud idempotente con descuento calculado por el servidor, una pendiente por turno, aprobación y rechazo en el ERP, uso único con los mismos renglones y sin promociones, cola sin internet con diferencia, corte y reporte aparte, vencimiento por corte Z, pendientes del inicio y reglas de datos.');
} finally {
  await prisma.$disconnect();
}
