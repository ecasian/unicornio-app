// Verificador PostgreSQL del POS (fase 6): turnos de caja ligados al horario y conteos en la tablet.
// Horario por sucursal, apertura con conteo a ciegas, corte solo desde la hora de fin (antes, con
// administrador y motivo), conteo de cierre antes del corte, cola sin internet, inventario en vivo,
// consulta con la diferencia por persona, corrección de un conteo, recepción de traspasos en la
// tablet y empleadas sin acceso al ERP web.
// Exige la base local aislada turnos_tablet_test. Los conteos quedan en el libro append-only, así que
// el verificador no borra lo que crea: usa nombres únicos por corrida y es repetible.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { InventarioProduccionService } from '../dist/modules/inventario-produccion/inventario-produccion.service.js';
import { InventarioSucursalesService } from '../dist/modules/inventario-sucursales/inventario-sucursales.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosSincronizacionService } from '../dist/modules/pos/pos-sincronizacion.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { HorariosService } from '../dist/modules/sucursales/horarios.service.js';
import { TraspasosService } from '../dist/modules/traspasos/traspasos.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/turnos_tablet_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado turnos_tablet_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const caja = new PosCajaService(prisma, auth, config);
const ventas = new PosVentasService(prisma, caja);
const sync = new PosSincronizacionService(prisma, auth, caja, ventas);
const horarios = new HorariosService(prisma);
const inventario = new InventarioSucursalesService(prisma, config);
const produccion = new InventarioProduccionService(prisma);
const traspasos = new TraspasosService(prisma);

// Ayer en el centro de México: los turnos se registran con la hora de la tablet (cola sin internet).
const hoyLocal = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const ayer = new Date(new Date(`${hoyLocal}T12:00:00-06:00`).getTime() - 86_400_000).toISOString().slice(0, 10);
const aLas = (hora) => new Date(`${ayer}T${hora}:00-06:00`).toISOString();
const conteo = (pares) => pares.map(([saborId, litros]) => ({ saborId, litros }));
const op = (tipo, usuarioId, ocurridoAt, datos, uuid = randomUUID()) => ({ uuid, tipo, usuarioId, ocurridoAt, sinConexion: true, datos });
const saldo = async (sucursalId, saborId) => (await prisma.movimientoInventarioSucursal.aggregate({ where: { sucursalId, saborId }, _sum: { litros: true } }))._sum.litros?.toFixed(3) ?? '0.000';

try {
  const [fresa, nuez] = await Promise.all(['Fresa', 'Nuez'].map((nombre) => prisma.sabor.create({ data: { nombre: `Turnos ${s} ${nombre}` } })));
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Turnos ${s} Colibrí` } });
  const otra = await prisma.sucursal.create({ data: { nombre: `Turnos ${s} Carranza` } });
  for (const { id } of [sucursal, otra]) await prisma.stockObjetivoSucursal.createMany({ data: [fresa, nuez].map((sabor) => ({ sucursalId: id, saborId: sabor.id, litros: 20 })) });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto) => prisma.usuarioInterno.create({ data: {
    nombre: `${nombre} ${s}`, username: `verif-turnos-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] },
  } });
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915');
  const rosa = await usuario('Rosa', 'CAPTURISTA_SUCURSAL', '482916');
  const adminFila = await usuario('Admin', 'ADMIN_GENERAL', 'clave-admin-segura-123');
  const admin = { id: adminFila.id, nombre: adminFila.nombre, username: adminFila.username, repartidorId: null, roles: ['ADMIN_GENERAL'], permissions: [] };
  const autorizacion = { username: adminFila.username, password: 'clave-admin-segura-123' };

  // 1) Sin horario no se abre caja; el administrador lo configura y la tablet lo recibe en su catálogo.
  const alta = await terminales.crear(sucursal.id, 'Caja turnos', admin.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.9.0.1')).token);
  const sesionAna = (await terminales.autenticarSesion(terminal, (await terminales.iniciarSesion(terminal, ana.username, '482915')).sesionToken)).user;
  const sinHorario = await sync.sincronizar(terminal, sesionAna, [op('ABRIR_TURNO', ana.id, aLas('09:00'), { fondoInicial: '0', conteo: conteo([[fresa.id, '20'], [nuez.id, '8']]) })]);
  assert.match(sinHorario.resultados[0].mensaje, /no tiene horario/);
  await assert.rejects(horarios.guardar(sucursal.id, { horarios: [{ turno: 'MATUTINO', inicio: '15:00', fin: '14:00' }, { turno: 'VESPERTINO', inicio: '16:30', fin: '21:00' }] }), /empezar antes de terminar/);
  await horarios.guardar(sucursal.id, { horarios: [{ turno: 'MATUTINO', inicio: '08:00', fin: '14:30' }, { turno: 'VESPERTINO', inicio: '16:30', fin: '21:00' }] });
  const enCatalogo = await catalogo.catalogoTerminal(terminal);
  assert.deepEqual(enCatalogo.horarios, [{ turno: 'MATUTINO', inicio: '08:00', fin: '14:30' }, { turno: 'VESPERTINO', inicio: '16:30', fin: '21:00' }]);

  // 2) Apertura de ayer a las 09:00 sin internet: exige el conteo completo del surtido.
  const turnoAna = randomUUID();
  const incompleta = await sync.sincronizar(terminal, sesionAna, [op('ABRIR_TURNO', ana.id, aLas('09:00'), { fondoInicial: '500', conteo: conteo([[fresa.id, '20']]) }, turnoAna)]);
  assert.match(incompleta.resultados[0].mensaje, /Faltan: .*Nuez/);
  const apertura = await sync.sincronizar(terminal, sesionAna, [op('ABRIR_TURNO', ana.id, aLas('09:00'), { fondoInicial: '500', conteo: conteo([[fresa.id, '20'], [nuez.id, '8']]) }, turnoAna)]);
  assert.equal(apertura.resultados[0].estado, 'OK', JSON.stringify(apertura.resultados[0]));
  const turno = await prisma.turnoCaja.findUniqueOrThrow({ where: { uuid: turnoAna } });
  assert.deepEqual([turno.turnoSucursal, turno.fecha.toISOString().slice(0, 10), turno.cierreProgramadoAt.toISOString()], ['MATUTINO', ayer, aLas('14:30')]);
  const conteoApertura = await prisma.reporteInventarioSucursal.findFirstOrThrow({ where: { turnoCajaId: turno.id, momento: 'APERTURA' }, include: { detalles: true } });
  assert.deepEqual([conteoApertura.estado, conteoApertura.turno, conteoApertura.sinConexion, conteoApertura.confirmadoPorId], ['CONFIRMADO', 'MATUTINO', true, ana.id]);
  assert.equal(await saldo(sucursal.id, fresa.id), '20.000', 'El primer conteo arranca el inventario en vivo');
  // Reenviar la apertura no duplica nada.
  const reenvio = await sync.sincronizar(terminal, sesionAna, [op('ABRIR_TURNO', ana.id, aLas('09:00'), { fondoInicial: '500', conteo: conteo([[fresa.id, '20'], [nuez.id, '8']]) }, turnoAna)]);
  assert.equal(reenvio.resultados[0].estado, 'DUPLICADA');
  assert.equal(await prisma.reporteInventarioSucursal.count({ where: { turnoCajaId: turno.id } }), 1);

  // 3) Venta durante el turno y corte antes de la hora: sin internet se rechaza.
  const vaso = await catalogo.crearProducto({ nombre: `Turnos ${s} Vaso`, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '41', litrosYogurt: '0.5' });
  const version = (await catalogo.catalogoTerminal(terminal)).version;
  const venta = await sync.sincronizar(terminal, sesionAna, [op('VENTA', ana.id, aLas('10:00'), {
    turnoUuid: turnoAna, consecutivo: 1, vendidaAt: aLas('10:00'), versionCatalogo: version,
    renglones: [{ productoId: vaso.id, saborId: fresa.id, cantidad: 2, precioUnitario: '41.00', esRegalo: false }], pagos: [{ metodo: 'EFECTIVO', monto: '82.00' }],
  })]);
  assert.equal(venta.resultados[0].estado, 'OK', JSON.stringify(venta.resultados[0]));
  assert.equal(await saldo(sucursal.id, fresa.id), '19.000');
  const corteTemprano = await sync.sincronizar(terminal, sesionAna, [op('CORTE_Z', ana.id, aLas('12:00'), { turnoUuid: turnoAna, efectivoContado: '582.00', conteo: conteo([[fresa.id, '19'], [nuez.id, '8']]) })]);
  assert.match(corteTemprano.resultados[0].mensaje, /termina a las 14:30.*internet y la autorización/);

  // 4) Después de la hora: conteo de cierre (a ciegas), efectivo y corte Z; el conteo ajusta el inventario.
  const corte = await sync.sincronizar(terminal, sesionAna, [op('CORTE_Z', ana.id, aLas('14:40'), { turnoUuid: turnoAna, efectivoContado: '582.00', conteo: conteo([[fresa.id, '18.5'], [nuez.id, '8']]) })]);
  assert.equal(corte.resultados[0].estado, 'OK', JSON.stringify(corte.resultados[0]));
  const cerrado = await prisma.turnoCaja.findUniqueOrThrow({ where: { uuid: turnoAna } });
  assert.deepEqual([cerrado.estado, cerrado.cierreAnticipado, cerrado.diferencia.toFixed(2)], ['CERRADO', false, '0.00']);
  const conteoCierre = await prisma.reporteInventarioSucursal.findFirstOrThrow({ where: { turnoCajaId: turno.id, momento: 'CIERRE' } });
  const ajusteAna = await prisma.movimientoInventarioSucursal.findFirstOrThrow({ where: { reporteId: conteoCierre.id, saborId: fresa.id } });
  assert.deepEqual([ajusteAna.tipo, ajusteAna.litros.toFixed(3)], ['AJUSTE_CONTEO', '-0.500']);
  assert.equal(await saldo(sucursal.id, fresa.id), '18.500');
  // Reenviar el corte con el mismo efectivo pero otro conteo no se acepta como duplicado.
  const otroConteo = await sync.sincronizar(terminal, sesionAna, [op('CORTE_Z', ana.id, aLas('14:40'), { turnoUuid: turnoAna, efectivoContado: '582.00', conteo: conteo([[fresa.id, '17'], [nuez.id, '8']]) })]);
  assert.match(otroConteo.resultados[0].mensaje, /otro conteo/);

  // 5) Rosa abre el vespertino (a ciegas cuenta 18) y no puede cerrar antes de las 21:00 sin internet.
  const sesionRosa = (await terminales.autenticarSesion(terminal, (await terminales.iniciarSesion(terminal, rosa.username, '482916')).sesionToken)).user;
  const turnoRosa = randomUUID();
  const abreRosa = await sync.sincronizar(terminal, sesionRosa, [op('ABRIR_TURNO', rosa.id, aLas('14:40'), { fondoInicial: '300', conteo: conteo([[fresa.id, '18'], [nuez.id, '8']]) }, turnoRosa)]);
  assert.equal(abreRosa.resultados[0].estado, 'OK', JSON.stringify(abreRosa.resultados[0]));
  const vespertino = await prisma.turnoCaja.findUniqueOrThrow({ where: { uuid: turnoRosa } });
  assert.deepEqual([vespertino.turnoSucursal, vespertino.cierreProgramadoAt.toISOString()], ['VESPERTINO', aLas('21:00')]);
  const cierraRosa = await sync.sincronizar(terminal, sesionRosa, [op('CORTE_Z', rosa.id, aLas('21:05'), { turnoUuid: turnoRosa, efectivoContado: '300.00', conteo: conteo([[fresa.id, '18'], [nuez.id, '7.5']]) })]);
  assert.equal(cierraRosa.resultados[0].estado, 'OK', JSON.stringify(cierraRosa.resultados[0]));

  // 6) Consulta del ERP: inventario del turno = conteo de cierre del último turno de caja; diferencia por persona.
  const matutino = await inventario.consultar(ayer, 'MATUTINO');
  const propio = matutino.sucursales.find((r) => r.sucursalId === sucursal.id);
  assert.deepEqual([propio.id, propio.momento], [conteoCierre.id, 'CIERRE']);
  const conteosAyer = matutino.conteos.filter((c) => c.sucursalId === sucursal.id);
  assert.deepEqual(conteosAyer.map((c) => [c.momento, c.cajera.nombre, c.inicial, c.diferenciaLitros]), [['APERTURA', ana.nombre, true, null], ['CIERRE', ana.nombre, false, '-0.500']]);
  const tarde = (await inventario.consultar(ayer, 'VESPERTINO')).conteos.filter((c) => c.sucursalId === sucursal.id);
  // Rosa contó 18 al abrir donde Ana dejó 18.5: su diferencia de apertura es −0.5; al cerrar faltó medio litro de nuez.
  assert.deepEqual(tarde.map((c) => [c.momento, c.cajera.nombre, c.diferenciaLitros]), [['APERTURA', rosa.nombre, '-0.500'], ['CIERRE', rosa.nombre, '-0.500']]);

  const saldoAntesDeCorregir = await saldo(sucursal.id, fresa.id);
  // 7) Corrección de un conteo de la tablet: conserva su turno de caja y su momento.
  const correccion = await inventario.corregir(conteoCierre.id, { motivo: 'Se contó mal la cubeta', detalles: conteo([[fresa.id, '18.6'], [nuez.id, '8']]) }, admin);
  assert.deepEqual([correccion.turnoCajaId, correccion.momento, correccion.corrigeReporteId], [turno.id, 'CIERRE', conteoCierre.id]);
  // La apertura de Rosa tiene la misma hora que el cierre corregido: la corrección se compensa en ella y el saldo no cambia.
  const aperturaRosa = await prisma.reporteInventarioSucursal.findFirstOrThrow({ where: { turnoCaja: { uuid: turnoRosa }, momento: 'APERTURA' } });
  assert.deepEqual((await prisma.movimientoInventarioSucursal.findMany({ where: { compensaReporteId: correccion.id } })).map((m) => [m.reporteId, m.litros.toFixed(3)]), [[aperturaRosa.id, '-0.100']]);
  assert.equal(await saldo(sucursal.id, fresa.id), saldoAntesDeCorregir);
  assert.equal((await prisma.reporteInventarioSucursal.findUniqueOrThrow({ where: { id: conteoCierre.id } })).estado, 'SUSTITUIDO');
  // Dos correcciones simultáneas de la misma versión: solo una se acepta y queda una sola versión vigente.
  const carrera = await Promise.allSettled([18.7, 18.8].map((litros) => inventario.corregir(correccion.id, { motivo: `Recuento ${litros}`, detalles: conteo([[fresa.id, String(litros)], [nuez.id, '8']]) }, admin)));
  assert.equal(carrera.filter((r) => r.status === 'fulfilled').length, 1, 'Una sola corrección gana la carrera');
  assert.equal(await prisma.reporteInventarioSucursal.count({ where: { turnoCajaId: turno.id, momento: 'CIERRE', estado: { not: 'SUSTITUIDO' } } }), 1);

  // 8) En línea: cerrar antes de la hora exige motivo y la autorización de un administrador.
  await horarios.guardar(otra.id, { horarios: [{ turno: 'MATUTINO', inicio: '00:00', fin: '23:58' }, { turno: 'VESPERTINO', inicio: '23:58', fin: '24:00' }] });
  const alta2 = await terminales.crear(otra.id, 'Caja anticipada', admin.id);
  const terminal2 = await terminales.autenticarTerminal((await terminales.emparejar(alta2.codigo, '10.9.0.2')).token);
  const anaEnOtra = (await terminales.autenticarSesion(terminal2, (await terminales.iniciarSesion(terminal2, ana.username, '482915')).sesionToken)).user;
  await caja.abrir(terminal2, anaEnOtra, { uuid: randomUUID(), fondoInicial: '100', conteo: conteo([[fresa.id, '10'], [nuez.id, '10']]) });
  const cierreOtra = conteo([[fresa.id, '10'], [nuez.id, '10']]);
  await assert.rejects(caja.corteZ(terminal2, anaEnOtra, { efectivoContado: '100.00', conteo: cierreOtra }), /Para cerrar antes escribe el motivo/);
  await assert.rejects(caja.corteZ(terminal2, anaEnOtra, { efectivoContado: '100.00', conteo: cierreOtra, motivoCierreAnticipado: 'Se fue la luz' }), /autorización de un administrador/);
  const anticipado = await caja.corteZ(terminal2, anaEnOtra, { efectivoContado: '100.00', conteo: cierreOtra, motivoCierreAnticipado: 'Se fue la luz', autorizacion });
  assert.equal(anticipado.autorizadoPor, adminFila.nombre);
  const turnoAnticipado = await prisma.turnoCaja.findFirstOrThrow({ where: { terminalId: terminal2.id } });
  assert.deepEqual([turnoAnticipado.cierreAnticipado, turnoAnticipado.motivoCierreAnticipado, turnoAnticipado.cierreAutorizadoPorId], [true, 'Se fue la luz', adminFila.id]);
  await assert.rejects(prisma.turnoCaja.updateMany({ where: { id: turnoAnticipado.id }, data: { cierreAnticipado: false, motivoCierreAnticipado: null } }), /no se modifican|check/i);

  // 9) Traspasos: se reciben solo en la tablet de su sucursal, sin ubicación.
  await produccion.registrarConteo({ detalles: conteo([[fresa.id, '100'], [nuez.id, '100']]) }, admin);
  const traspaso = await traspasos.enviar({ sucursalId: sucursal.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidad: 1 }] }, admin);
  assert.deepEqual((await traspasos.pendientesDeSucursal(sucursal.id)).traspasos.map((t) => t.id), [traspaso.id]);
  await assert.rejects(traspasos.recibir(traspaso.id, { detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidadRecibida: 1 }] }, sesionAna, otra.id), /no encontrado en esta sucursal/);
  await traspasos.recibir(traspaso.id, { detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidadRecibida: 1 }] }, sesionAna, sucursal.id);
  assert.equal((await prisma.traspasoSucursal.findUniqueOrThrow({ where: { id: traspaso.id } })).recibidoPorId, ana.id);

  // 10) Las empleadas no entran al ERP web; los administradores sí.
  const request = { headers: {}, ip: '127.0.0.9', socket: {} };
  const response = { setHeader: () => undefined };
  await assert.rejects(auth.login(ana.username, '482915', request, response), /incorrectos/);
  await auth.login(adminFila.username, 'clave-admin-segura-123', request, response);

  console.log('PASS: horario por sucursal en el catálogo, apertura con conteo completo a ciegas, turno de sucursal y hora de cierre, cola sin internet idempotente, corte bloqueado antes de la hora, conteo de cierre que ajusta el inventario en vivo, diferencia por persona en la consulta, inventario del turno con el último cierre, corrección de conteo con carrera, cierre anticipado con motivo y administrador, traspaso recibido solo en su sucursal y empleadas sin acceso web');
} finally {
  await prisma.$disconnect();
}
