// Verificador PostgreSQL del POS (fase 4): sincronización de la cola de la tablet.
// Turno, ventas, movimientos y corte Z hechos sin internet, idempotencia al reenviar,
// ventas con diferencias de catálogo registradas y marcadas, folio repetido, regla de
// "solo quien ya entró en esta caja" y errores por operación sin cortar el lote.
// Exige la base local aislada pos_terminales_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosSincronizacionService } from '../dist/modules/pos/pos-sincronizacion.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { CATEGORIA } from './categorias-pos.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/pos_terminales_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado pos_terminales_test');
}

const prisma = new PrismaClient();
const s = randomUUID().slice(0, 8);
const created = { sabores: [], sucursales: [], usuarios: [], productos: [], terminales: [] };
const config = { get: (key) => (key === 'PUBLIC_ORIGIN' ? 'http://localhost:5173' : undefined) };
const auth = new AuthService(prisma, config);
const terminales = new PosTerminalesService(prisma, auth);
const catalogo = new PosCatalogoService(prisma);
const caja = new PosCajaService(prisma, auth, config);
const ventas = new PosVentasService(prisma, caja);
const sync = new PosSincronizacionService(prisma, auth, caja, ventas);
// Fase 6: los turnos están ligados al horario de la sucursal. Las operaciones sin internet se ubican ayer
// alrededor de las 15:00 (la cola acepta hasta 7 días atrás) para que el corte quede después de la hora de fin.
const hoyLocal = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const ayer = new Date(new Date(`${hoyLocal}T12:00:00-06:00`).getTime() - 86_400_000).toISOString().slice(0, 10);
const ANCLA = new Date(`${ayer}T15:00:00-06:00`).getTime();
const hace = (minutos) => new Date(ANCLA - minutos * 60_000).toISOString();

try {
  const [fresa, apagado] = await Promise.all(['Fresa', 'Apagado'].map((nombre) => prisma.sabor.create({ data: { nombre: `Offline ${s} ${nombre}` } })));
  created.sabores.push(fresa.id, apagado.id);
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Offline ${s} Colibrí` } });
  created.sucursales.push(sucursal.id);
  await prisma.stockObjetivoSucursal.createMany({ data: [fresa, apagado].map(({ id }) => ({ sucursalId: sucursal.id, saborId: id, litros: 10 })) });
  await prisma.horarioTurnoSucursal.createMany({ data: [{ sucursalId: sucursal.id, turno: 'MATUTINO', inicioMinutos: 480, finMinutos: 890 }, { sucursalId: sucursal.id, turno: 'VESPERTINO', inicioMinutos: 990, finMinutos: 1260 }] });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto) => {
    const u = await prisma.usuarioInterno.create({ data: { nombre: `${nombre} ${s}`, username: `verif-offline-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] } } });
    created.usuarios.push(u.id);
    return u;
  };
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915');
  const rosa = await usuario('Rosa', 'CAPTURISTA_SUCURSAL', '482916');
  const admin = await usuario('Admin', 'ADMIN_GENERAL', 'clave-admin-segura-123');

  const vaso = await catalogo.crearProducto({ nombre: `Offline ${s} Vaso`, categoriaId: CATEGORIA.VASO, requiereSabor: true, precioBase: '50', toppingsIncluidos: 0, orden: 0 });
  created.productos.push(vaso.id);
  const alta = await terminales.crear(sucursal.id, 'Caja offline', admin.id);
  created.terminales.push(alta.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.7.0.1')).token);
  const version = (await catalogo.catalogoTerminal(terminal)).version;

  // Ana ya entró a esta caja (con internet); Rosa nunca.
  const sesionAna = await terminales.iniciarSesion(terminal, ana.username, '482915');
  const usuarioAna = (await terminales.autenticarSesion(terminal, sesionAna.sesionToken)).user;

  // La tablet pierde internet: cambia el precio y se desactiva un sabor en el ERP mientras tanto.
  await catalogo.actualizarProducto(vaso.id, { precioBase: '55' });
  await prisma.sabor.update({ where: { id: apagado.id }, data: { activo: false } });

  const turnoUuid = randomUUID();
  const op = (tipo, datos, extra = {}) => ({ uuid: randomUUID(), tipo, usuarioId: ana.id, ocurridoAt: hace(30), sinConexion: true, datos, ...extra });
  const venta = (consecutivo, renglones, pagos, extra = {}) => op('VENTA', { turnoUuid, consecutivo, vendidaAt: hace(25), versionCatalogo: version, renglones, pagos }, extra);
  const R = (saborId = fresa.id, precio = '50.00', cantidad = 1) => ({ productoId: vaso.id, saborId, cantidad, precioUnitario: precio, esRegalo: false });
  const lote = [
    { ...op('ABRIR_TURNO', { fondoInicial: '300', conteo: [{ saborId: fresa.id, litros: '10' }] }), uuid: turnoUuid, ocurridoAt: hace(60) },
    venta(1, [R()], [{ metodo: 'EFECTIVO', monto: '50.00' }]),
    venta(2, [R(apagado.id)], [{ metodo: 'EFECTIVO', monto: '50.00', recibido: '100.00' }]),
    op('MOVIMIENTO', { turnoUuid, tipo: 'RETIRO', monto: '20.00', motivo: 'Cambio para la vecina' }),
    venta(3, [R()], [{ metodo: 'EFECTIVO', monto: '10.00' }]), // pagos no suman: error de estructura
    venta(3, [R(fresa.id, '50.00', 2)], [{ metodo: 'TARJETA_DEBITO', monto: '100.00' }]),
    op('CORTE_Z', { turnoUuid, efectivoContado: '375.00', nota: 'Sin internet toda la tarde', conteo: [{ saborId: fresa.id, litros: '9' }] }, { ocurridoAt: hace(5) }),
  ];

  // Sin sesión: se acepta porque Ana ya había entrado a esta caja y fue sin internet.
  const primera = await sync.sincronizar(terminal, null, lote);
  assert.deepEqual(primera.resultados.map((r) => r.estado), ['OK', 'OK', 'OK', 'OK', 'ERROR', 'OK', 'OK']);
  assert.match(primera.resultados[4].mensaje, /no suman el total/);

  const turno = await prisma.turnoCaja.findUniqueOrThrow({ where: { uuid: turnoUuid } });
  assert.deepEqual([turno.estado, turno.abiertoSinConexion, turno.cerradoSinConexion], ['CERRADO', true, true]);
  assert.ok(Math.abs(turno.abiertoAt.getTime() - new Date(lote[0].ocurridoAt).getTime()) < 1000, 'La apertura conserva la hora de la tablet');
  // Esperado: 300 de fondo + 100 de efectivo en ventas − 20 de retiro = 380; contó 375.
  assert.deepEqual([turno.efectivoEsperado.toFixed(2), turno.diferencia.toFixed(2)], ['380.00', '-5.00']);

  const guardadas = await prisma.ventaPos.findMany({ where: { turnoId: turno.id }, orderBy: { consecutivo: 'asc' } });
  assert.equal(guardadas.length, 3);
  assert.ok(guardadas.every((v) => v.sinConexion));
  assert.deepEqual(guardadas.map((v) => (v.diferencias ?? []).map((d) => d.tipo)), [['PRECIO'], ['PRECIO', 'SABOR'], ['PRECIO']]);
  assert.equal(guardadas[0].total.toFixed(2), '50.00', 'Se registra lo que se cobró, no el precio nuevo');
  const movimiento = await prisma.movimientoCaja.findFirstOrThrow({ where: { turnoId: turno.id } });
  assert.equal(movimiento.sinConexion, true);

  // Reenviar el lote completo no duplica nada.
  const segunda = await sync.sincronizar(terminal, null, lote);
  assert.deepEqual(segunda.resultados.map((r) => r.estado), ['DUPLICADA', 'DUPLICADA', 'DUPLICADA', 'DUPLICADA', 'ERROR', 'DUPLICADA', 'DUPLICADA']);
  assert.equal(await prisma.ventaPos.count({ where: { turnoId: turno.id } }), 3);
  assert.equal(await prisma.movimientoCaja.count({ where: { turnoId: turno.id } }), 1);

  // Corte reenviado con otro conteo: se rechaza.
  const otroCorte = await sync.sincronizar(terminal, null, [{ ...lote[6], uuid: randomUUID(), datos: { turnoUuid, efectivoContado: '999.00', conteo: [{ saborId: fresa.id, litros: '9' }] } }]);
  assert.match(otroCorte.resultados[0].mensaje, /otro conteo/);

  // Rosa nunca entró a esta caja: su operación sin internet no se acepta.
  const deRosa = await sync.sincronizar(terminal, null, [{ ...op('ABRIR_TURNO', { fondoInicial: '0', conteo: [{ saborId: fresa.id, litros: '9' }] }), usuarioId: rosa.id }]);
  assert.match(deRosa.resultados[0].mensaje, /no había entrado a esta caja/);

  // Sin marca de "sin conexión" y sin sesión: se exige la sesión.
  const sinSesion = await sync.sincronizar(terminal, null, [{ ...op('ABRIR_TURNO', { fondoInicial: '0', conteo: [{ saborId: fresa.id, litros: '9' }] }), sinConexion: false }]);
  assert.match(sinSesion.resultados[0].mensaje, /requiere la sesión/);

  // Con la sesión de Ana (con internet), un turno nuevo y una venta con folio repetido.
  const turno2 = randomUUID();
  const online = await sync.sincronizar(terminal, usuarioAna, [
    { ...op('ABRIR_TURNO', { fondoInicial: '0', conteo: [{ saborId: fresa.id, litros: '9' }] }, { sinConexion: false }), uuid: turno2 },
    op('VENTA', { turnoUuid: turno2, consecutivo: 2, vendidaAt: hace(1), versionCatalogo: version, renglones: [R(fresa.id, '55.00')], pagos: [{ metodo: 'EFECTIVO', monto: '55.00' }] }, { sinConexion: false }),
    op('VENTA', { turnoUuid: turno2, consecutivo: 9, vendidaAt: new Date(Date.now() - 10 * 24 * 3_600_000).toISOString(), versionCatalogo: version, renglones: [R(fresa.id, '55.00')], pagos: [{ metodo: 'EFECTIVO', monto: '55.00' }] }, { sinConexion: false }),
  ]);
  assert.deepEqual(online.resultados.map((r) => r.estado), ['OK', 'OK', 'ERROR']);
  assert.match(online.resultados[2].mensaje, /hora/);
  const conFolioNuevo = await prisma.ventaPos.findFirstOrThrow({ where: { turno: { uuid: turno2 } } });
  assert.equal(conFolioNuevo.consecutivo, 4, 'Toma el siguiente folio libre');
  assert.deepEqual(conFolioNuevo.diferencias.map((d) => d.tipo), ['FOLIO']);
  assert.equal(conFolioNuevo.sinConexion, false);

  // La consulta de cortes del ERP muestra lo hecho sin internet y las diferencias.
  const cortes = await caja.cortes(ayer, sucursal.id);
  const primerTurno = cortes.turnos.find((t) => t.id === turno.id);
  assert.deepEqual([primerTurno.abiertoSinConexion, primerTurno.cerradoSinConexion, primerTurno.ventasSinConexion, primerTurno.ventasConDiferencias.length], [true, true, 3, 3]);

  console.log('PASS: turno, ventas, retiro y corte Z sin internet con la hora de la tablet, reenvío sin duplicados, diferencias de precio y sabor registradas, error por operación sin cortar el lote, solo personal que ya entró a la caja, sesión exigida con internet, folio repetido reasignado, límite de antigüedad y cortes con marcas');
} finally {
  // Fase 6: los conteos de apertura y cierre quedan en el libro append-only del inventario en vivo, así que
  // los turnos, ventas y sucursales de la corrida se conservan (nombres únicos); se desactiva lo creado.
  await prisma.sucursal.updateMany({ where: { id: { in: created.sucursales } }, data: { activo: false } });
  await prisma.productoPos.updateMany({ where: { id: { in: created.productos } }, data: { activo: false } });
  await prisma.usuarioInterno.updateMany({ where: { id: { in: created.usuarios } }, data: { activo: false } });
  await prisma.$disconnect();
}
