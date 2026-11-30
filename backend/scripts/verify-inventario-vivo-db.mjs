// Verificador PostgreSQL del POS (fase 5): inventario de yogurt de la sucursal en tiempo real.
// Arranque con el primer cierre, traspaso recibido (solo lo recibido), ventas y cancelaciones,
// ajuste contra el conteo, venta sin internet que llega después del cierre (compensación),
// corrección versionada de cierre, saldo negativo sin bloquear la venta, idempotencia,
// restricciones por tipo, inmutabilidad y consulta del ERP.
// Exige la base local aislada inventario_vivo_test. Los movimientos son append-only, así que
// el verificador no borra lo que crea: usa nombres únicos por corrida y es repetible.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { setTimeout as esperar } from 'node:timers/promises';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AuthService } from '../dist/modules/autenticacion/auth.service.js';
import { hashPassword } from '../dist/modules/autenticacion/password-hasher.js';
import { InventarioProduccionService } from '../dist/modules/inventario-produccion/inventario-produccion.service.js';
import { InventarioSucursalesService } from '../dist/modules/inventario-sucursales/inventario-sucursales.service.js';
import { InventarioVivoService } from '../dist/modules/inventario-sucursales/inventario-vivo.service.js';
import { PosCajaService } from '../dist/modules/pos/pos-caja.service.js';
import { PosCatalogoService } from '../dist/modules/pos/pos-catalogo.service.js';
import { PosSincronizacionService } from '../dist/modules/pos/pos-sincronizacion.service.js';
import { PosTerminalesService } from '../dist/modules/pos/pos-terminales.service.js';
import { PosVentasService } from '../dist/modules/pos/pos-ventas.service.js';
import { TraspasosService } from '../dist/modules/traspasos/traspasos.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/inventario_vivo_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado inventario_vivo_test');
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
const inventario = new InventarioSucursalesService(prisma, config);
const produccion = new InventarioProduccionService(prisma);
const traspasos = new TraspasosService(prisma);
const vivo = new InventarioVivoService(prisma);

const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const movs = (where) => prisma.movimientoInventarioSucursal.findMany({ where, orderBy: { id: 'asc' } });
const saldo = async (sucursalId, saborId) => (await prisma.movimientoInventarioSucursal.aggregate({ where: { sucursalId, saborId }, _sum: { litros: true } }))._sum.litros?.toFixed(3) ?? '0.000';

try {
  const [fresa, nuez] = await Promise.all(['Fresa', 'Nuez'].map((nombre) => prisma.sabor.create({ data: { nombre: `Vivo ${s} ${nombre}` } })));
  const sucursal = await prisma.sucursal.create({ data: { nombre: `Vivo ${s} Colibrí` } });
  await prisma.stockObjetivoSucursal.createMany({ data: [fresa, nuez].map(({ id }) => ({ sucursalId: sucursal.id, saborId: id, litros: 20 })) });
  const rol = async (codigo) => (await prisma.rol.findUniqueOrThrow({ where: { codigo } })).id;
  const usuario = async (nombre, codigo, secreto) => prisma.usuarioInterno.create({ data: {
    nombre: `${nombre} ${s}`, username: `verif-vivo-${nombre.toLowerCase()}-${s}`, passwordHash: await hashPassword(secreto), roles: { create: [{ rolId: await rol(codigo) }] },
  } });
  const ana = await usuario('Ana', 'CAPTURISTA_SUCURSAL', '482915');
  const adminFila = await usuario('Admin', 'ADMIN_GENERAL', 'clave-admin-segura-123');
  const admin = { id: adminFila.id, nombre: adminFila.nombre, username: adminFila.username, repartidorId: null, roles: ['ADMIN_GENERAL'], permissions: [] };

  // Litros por producto: configurables y validados.
  const vaso = await catalogo.crearProducto({ nombre: `Vivo ${s} Vaso chico`, categoria: 'VASO', requiereSabor: true, precioBase: '41', litrosYogurt: '0.290' });
  const litro = await catalogo.crearProducto({ nombre: `Vivo ${s} Litro`, categoria: 'LITRO', requiereSabor: true, precioBase: '65', litrosYogurt: '1' });
  const cereal = await catalogo.crearProducto({ nombre: `Vivo ${s} Cereal`, categoria: 'CEREAL', requiereSabor: false, precioBase: '10' });
  assert.equal(vaso.litrosYogurt, '0.290');
  assert.equal(cereal.litrosYogurt, null);
  await assert.rejects(catalogo.actualizarProducto(vaso.id, { litrosYogurt: '0' }), /mayores que 0/);
  await assert.rejects(catalogo.actualizarProducto(vaso.id, { litrosYogurt: '5.5' }), /mayores que 0/);
  assert.equal((await catalogo.actualizarProducto(cereal.id, { litrosYogurt: '0.100' })).litrosYogurt, '0.100');
  assert.equal((await catalogo.actualizarProducto(cereal.id, { litrosYogurt: null })).litrosYogurt, null);

  // Caja de la sucursal con un turno abierto.
  const alta = await terminales.crear(sucursal.id, 'Caja vivo', admin.id);
  const terminal = await terminales.autenticarTerminal((await terminales.emparejar(alta.codigo, '10.8.0.1')).token);
  const cajera = (await terminales.autenticarSesion(terminal, (await terminales.iniciarSesion(terminal, ana.username, '482915')).sesionToken)).user;
  await caja.abrir(terminal, cajera, { uuid: randomUUID(), fondoInicial: '0' });
  const version = (await catalogo.catalogoTerminal(terminal)).version;
  let consecutivo = 0;
  const vender = (renglones, vendidaAt = new Date()) => {
    const total = renglones.reduce((suma, r) => suma + Number(r.precioUnitario) * r.cantidad, 0).toFixed(2);
    return ventas.registrar(terminal, cajera, {
      uuid: randomUUID(), consecutivo: ++consecutivo, vendidaAt: vendidaAt.toISOString(), versionCatalogo: version,
      renglones: renglones.map((r) => ({ esRegalo: false, ...r })), pagos: [{ metodo: 'TARJETA_DEBITO', monto: total }],
    });
  };
  const R = (producto, saborId, cantidad = 1) => ({ productoId: producto.id, saborId, cantidad, precioUnitario: producto.precioBase });

  // 1) Antes del primer cierre no hay libro: la venta no descuenta.
  const antes = await vender([R(vaso, fresa.id)]);
  const antesAt = new Date();
  assert.equal((await movs({ sucursalId: sucursal.id })).length, 0);
  assert.equal((await vivo.detalle(sucursal.id)).iniciado, false);

  // 2) El primer cierre fija el saldo inicial.
  await esperar(20);
  const cierre1 = await inventario.guardar({ sucursalId: sucursal.id, fecha: hoy, turno: 'MATUTINO', detalles: [{ saborId: fresa.id, litros: '20' }, { saborId: nuez.id, litros: '8' }] }, undefined, admin);
  await inventario.confirmar(cierre1.id, admin);
  const iniciales = await movs({ sucursalId: sucursal.id });
  assert.deepEqual(iniciales.map((m) => [m.tipo, m.litros.toFixed(3)]), [['CONTEO_INICIAL', '20.000'], ['CONTEO_INICIAL', '8.000']]);
  await esperar(20);
  const entreCierres = new Date();

  // 3) Traspaso: a la sucursal solo se le acredita lo recibido.
  await produccion.registrarConteo({ detalles: [{ saborId: fresa.id, litros: '100' }, { saborId: nuez.id, litros: '100' }] }, admin);
  const traspaso = await traspasos.enviar({ sucursalId: sucursal.id, detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidad: 1 }, { saborId: nuez.id, formato: 'LITRO', cantidad: 3 }] }, admin);
  await traspasos.recibir(traspaso.id, { detalles: [{ saborId: fresa.id, formato: 'CUBETA_10', cantidadRecibida: 1 }, { saborId: nuez.id, formato: 'LITRO', cantidadRecibida: 2 }] }, admin);
  assert.deepEqual((await movs({ traspasoId: traspaso.id })).map((m) => [m.saborId, m.litros.toFixed(3)]), [[fresa.id, '10.000'], [nuez.id, '2.000']]);

  // 4) Ventas con internet: descuentan en la misma transacción; el cereal no descuenta yogurt.
  const v1 = await vender([R(vaso, fresa.id, 2), R(cereal, undefined)]);
  const v2 = await vender([R(litro, nuez.id)]);
  assert.deepEqual((await movs({ ventaId: v1.id })).map((m) => [m.tipo, m.saborId, m.litros.toFixed(3)]), [['VENTA', fresa.id, '-0.580']]);
  assert.equal(await saldo(sucursal.id, nuez.id), '9.000');

  // 5) La cancelación regresa los litros de la venta.
  await caja.cancelarVenta(terminal, cajera, v2.id, { motivo: 'Sabor equivocado', autorizacion: { username: admin.username, password: 'clave-admin-segura-123' } });
  assert.equal(await saldo(sucursal.id, nuez.id), '10.000');
  assert.equal(await saldo(sucursal.id, fresa.id), '29.420');

  // 6) Reenviar una venta (idempotencia) no descuenta dos veces.
  const repetida = await ventas.registrar(terminal, cajera, { uuid: (await prisma.ventaPos.findUniqueOrThrow({ where: { id: v1.id } })).uuid, consecutivo: 99, vendidaAt: new Date().toISOString(), versionCatalogo: version, renglones: [{ ...R(vaso, fresa.id, 2), esRegalo: false }, { ...R(cereal, undefined), esRegalo: false }], pagos: [{ metodo: 'TARJETA_DEBITO', monto: '92.00' }] });
  assert.equal(repetida.duplicada, true);
  assert.equal((await movs({ ventaId: v1.id })).length, 1);

  // 7) Segundo cierre: ajuste contra el saldo teórico (también en cero para los sabores sin diferencia).
  const cierre2 = await inventario.guardar({ sucursalId: sucursal.id, fecha: hoy, turno: 'VESPERTINO', detalles: [{ saborId: fresa.id, litros: '29' }, { saborId: nuez.id, litros: '10' }] }, undefined, admin);
  await inventario.confirmar(cierre2.id, admin);
  assert.deepEqual((await movs({ reporteId: cierre2.id })).map((m) => [m.tipo, m.saborId, m.litros.toFixed(3)]), [['AJUSTE_CONTEO', fresa.id, '-0.420'], ['AJUSTE_CONTEO', nuez.id, '0.000']]);
  assert.equal(await saldo(sucursal.id, fresa.id), '29.000');

  // 8) Una venta sin internet cobrada entre los cierres llega después del segundo: descuenta y se compensa
  //    en ese cierre (el conteo ya la reflejaba); el saldo sigue igual a lo contado.
  const tarde = await sync.sincronizar(terminal, null, [{
    uuid: randomUUID(), tipo: 'VENTA', usuarioId: ana.id, ocurridoAt: entreCierres.toISOString(), sinConexion: true,
    datos: { turnoUuid: (await prisma.turnoCaja.findFirstOrThrow({ where: { terminalId: terminal.id, estado: 'ABIERTO' } })).uuid, consecutivo: ++consecutivo, vendidaAt: entreCierres.toISOString(), versionCatalogo: version, renglones: [{ ...R(vaso, fresa.id), esRegalo: false }], pagos: [{ metodo: 'EFECTIVO', monto: '41.00' }] },
  }]);
  assert.equal(tarde.resultados[0].estado, 'OK', JSON.stringify(tarde.resultados[0]));
  const ventaTarde = await prisma.ventaPos.findFirstOrThrow({ where: { terminalId: terminal.id, consecutivo } });
  assert.deepEqual((await movs({ ventaId: ventaTarde.id })).map((m) => [m.tipo, m.litros.toFixed(3), m.reporteId]), [['VENTA', '-0.290', null], ['AJUSTE_CONTEO', '0.290', cierre2.id]]);
  assert.equal(await saldo(sucursal.id, fresa.id), '29.000');

  // 9) Una venta sin internet cobrada antes del primer cierre ya estaba en ese conteo: no se registra.
  const vieja = await sync.sincronizar(terminal, null, [{
    uuid: randomUUID(), tipo: 'VENTA', usuarioId: ana.id, ocurridoAt: antesAt.toISOString(), sinConexion: true,
    datos: { turnoUuid: (await prisma.turnoCaja.findFirstOrThrow({ where: { terminalId: terminal.id, estado: 'ABIERTO' } })).uuid, consecutivo: ++consecutivo, vendidaAt: new Date(antesAt.getTime() - 1).toISOString(), versionCatalogo: version, renglones: [{ ...R(vaso, fresa.id), esRegalo: false }], pagos: [{ metodo: 'EFECTIVO', monto: '41.00' }] },
  }]);
  assert.equal(vieja.resultados[0].estado, 'OK');
  assert.equal((await movs({ venta: { consecutivo, terminalId: terminal.id } })).length, 0);
  assert.equal((await movs({ ventaId: antes.id })).length, 0);

  // 10) Corrección del segundo cierre: registra la diferencia con la hora del conteo original.
  const correccion = await inventario.corregir(cierre2.id, { motivo: 'Se contó mal la cubeta', detalles: [{ saborId: fresa.id, litros: '28.5' }, { saborId: nuez.id, litros: '10' }] }, admin);
  const deCorreccion = await movs({ reporteId: correccion.id });
  assert.deepEqual(deCorreccion.map((m) => [m.saborId, m.litros.toFixed(3)]), [[fresa.id, '-0.500'], [nuez.id, '0.000']]);
  const original = (await movs({ reporteId: cierre2.id, ventaId: null }))[0];
  assert.equal(deCorreccion[0].ocurridoAt.getTime(), original.ocurridoAt.getTime());
  assert.equal(await saldo(sucursal.id, fresa.id), '28.500');

  // 11) Saldo negativo: la venta no se bloquea y la consulta lo marca.
  await vender([R(litro, nuez.id, 11)]);
  assert.equal(await saldo(sucursal.id, nuez.id), '-1.000');
  const resumen = (await vivo.resumen()).sucursales.find((x) => x.id === sucursal.id);
  assert.equal(resumen.iniciado, true);
  assert.equal(resumen.negativos, 1);
  assert.deepEqual(resumen.sabores.map((x) => [x.saborId, x.saldo, x.negativo]), [[fresa.id, '28.500', false], [nuez.id, '-1.000', true]]);

  // 12) Detalle del ERP: lo contado en el último cierre y lo ocurrido después.
  const detalle = await vivo.detalle(sucursal.id);
  const dFresa = detalle.sabores.find((x) => x.saborId === fresa.id);
  const dNuez = detalle.sabores.find((x) => x.saborId === nuez.id);
  assert.deepEqual([dFresa.contado, dFresa.ajusteUltimoConteo, dFresa.vendido, dFresa.saldo], ['28.500', '-0.630', '0.000', '28.500']);
  assert.deepEqual([dNuez.contado, dNuez.vendido, dNuez.saldo, dNuez.negativo], ['10.000', '11.000', '-1.000', true]);
  assert.ok(detalle.movimientos.some((m) => m.venta?.sinConexion && m.tipo === 'VENTA'));
  assert.ok(detalle.movimientos.some((m) => m.traspasoId === traspaso.id));

  // 13) Restricciones por tipo, idempotencia e inmutabilidad en PostgreSQL.
  const base = { sucursalId: sucursal.id, saborId: fresa.id, ocurridoAt: new Date() };
  await assert.rejects(prisma.movimientoInventarioSucursal.create({ data: { ...base, tipo: 'VENTA', litros: 1, ventaId: v1.id } }), /referencia_check|check/i);
  await assert.rejects(prisma.movimientoInventarioSucursal.create({ data: { ...base, tipo: 'TRASPASO_RECIBIDO', litros: 1 } }), /referencia_check|check/i);
  await assert.rejects(prisma.movimientoInventarioSucursal.create({ data: { ...base, tipo: 'VENTA', litros: -1, ventaId: v1.id } }), /Unique|unique/);
  await assert.rejects(prisma.movimientoInventarioSucursal.create({ data: { ...base, tipo: 'CONTEO_INICIAL', litros: 1, reporteId: cierre2.id } }), /Unique|unique/);
  const cualquiera = iniciales[0];
  await assert.rejects(prisma.movimientoInventarioSucursal.update({ where: { id: cualquiera.id }, data: { litros: 999 } }), /no se modifican/);
  await assert.rejects(prisma.movimientoInventarioSucursal.delete({ where: { id: cualquiera.id } }), /no se modifican/);
  await assert.rejects(prisma.$executeRawUnsafe('TRUNCATE TABLE "MovimientoInventarioSucursal" CASCADE'), /no se modifican/);

  // 14) Concurrencia: ventas simultáneas en la misma sucursal se serializan sin perder descuentos.
  await Promise.all(Array.from({ length: 6 }, () => vender([R(vaso, fresa.id)])));
  assert.equal(await saldo(sucursal.id, fresa.id), '26.760');

  console.log('PASS: arranque con el primer cierre, traspaso con solo lo recibido, venta y cancelación en tiempo real, idempotencia, ajuste contra el conteo, venta sin internet tardía compensada, venta anterior al arranque ignorada, corrección versionada, saldo negativo sin bloquear, consulta del ERP, restricciones por tipo, inmutabilidad y ventas concurrentes');
} finally {
  await prisma.$disconnect();
}
