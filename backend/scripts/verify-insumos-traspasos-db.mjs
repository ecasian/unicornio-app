// Verificador PostgreSQL de insumos, fase B2: traspasos que llevan insumos (solo insumos o junto con yogurt),
// descuento del inventario de insumos de producción sin enviar más del saldo, recepción en la tablet con lo
// recibido acreditado a la sucursal, diferencia con nota obligatoria y resolución, cancelación que regresa las
// piezas e historial de la sucursal. Exige la base local aislada y vacía insumos_traspasos_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { InventarioVivoService } from '../dist/modules/inventario-sucursales/inventario-vivo.service.js';
import { registrarConteoInsumos } from '../dist/modules/insumos/insumos-sucursal.ledger.js';
import { InsumosService, saldosInsumos } from '../dist/modules/insumos/insumos.service.js';
import { TraspasosService } from '../dist/modules/traspasos/traspasos.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/insumos_traspasos_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado insumos_traspasos_test');
}

const prisma = new PrismaClient();
const config = { get: (key) => (key === 'BUSINESS_TIMEZONE' ? 'America/Mexico_City' : undefined) };
const traspasos = new TraspasosService(prisma, config);
const insumos = new InsumosService(prisma);
const vivo = new InventarioVivoService(prisma);
const rechaza = (promesa, patron, etiqueta) => assert.rejects(promesa, patron, etiqueta);

try {
  assert.equal(await prisma.detalleTraspasoInsumo.count(), 0, 'La base debe estar vacía de traspasos con insumos');
  const s = randomUUID().slice(0, 8);
  const persona = await prisma.usuarioInterno.create({ data: { nombre: 'Dueña', username: `traspasos-insumos-${s}`, passwordHash: 'x' } });
  const admin = { id: persona.id, username: persona.username, nombre: persona.nombre, repartidorId: null, roles: ['ADMIN_GENERAL'], permissions: [] };
  const colibri = await prisma.sucursal.create({ data: { nombre: `Colibrí ${s}` } });
  const nuez = await prisma.sabor.create({ data: { nombre: `Nuez ${s}` } });
  const [envase, cuchara, viejo] = [
    await insumos.crear({ nombre: `Envase de litro ${s}`, piezasPorPaquete: 30 }),
    await insumos.crear({ nombre: `Cuchara ${s}` }),
    await insumos.crear({ nombre: `Viejo ${s}` }),
  ];
  await insumos.actualizar(viejo.id, { activo: false });
  const saldoProduccion = async (insumo) => (await saldosInsumos(prisma, [insumo.id])).get(insumo.id) ?? 0;

  // Sin conteo inicial de insumos de producción no se envían insumos.
  await rechaza(traspasos.enviar({ sucursalId: colibri.id, detalles: [], insumos: [{ insumoId: envase.id, piezas: 30 }] }, admin), /conteo inicial de insumos/, 'Antes del conteo inicial');
  await insumos.registrarConteo({ detalles: [{ insumoId: envase.id, piezas: 100 }, { insumoId: cuchara.id, piezas: 500 }] }, admin);

  // Validaciones del envío.
  await rechaza(traspasos.enviar({ sucursalId: colibri.id, detalles: [], insumos: [{ insumoId: envase.id, piezas: 101 }] }, admin), /no tiene suficientes insumos: Envase de litro .* \(hay 100, se envían 101\)/, 'Más del saldo');
  await rechaza(traspasos.enviar({ sucursalId: colibri.id, detalles: [], insumos: [{ insumoId: envase.id, piezas: 1 }, { insumoId: envase.id, piezas: 2 }] }, admin), /No repitas insumos/, 'Insumo repetido');
  await rechaza(traspasos.enviar({ sucursalId: colibri.id, detalles: [], insumos: [{ insumoId: viejo.id, piezas: 1 }] }, admin), /existir y estar activos/, 'Insumo inactivo');
  await rechaza(traspasos.enviar({ sucursalId: colibri.id, detalles: [] }, admin), /al menos un sabor, un insumo o un pedido/, 'Traspaso vacío');

  // Traspaso solo de insumos: no exige el conteo inicial de yogurt y descuenta producción.
  const t1 = await traspasos.enviar({ sucursalId: colibri.id, detalles: [], insumos: [{ insumoId: envase.id, piezas: 60 }, { insumoId: cuchara.id, piezas: 100 }] }, admin);
  assert.deepEqual(t1.insumos.map((i) => [i.piezasEnviadas, i.piezasRecibidas]), [[60, null], [100, null]]);
  assert.equal(t1.litrosEnviados, '0');
  assert.deepEqual([await saldoProduccion(envase), await saldoProduccion(cuchara)], [40, 400]);

  // La sucursal arranca su libro de insumos con un conteo de cierre antes de recibir.
  const turno = await prisma.turnoCaja.create({ data: {
    uuid: randomUUID(), sucursalId: colibri.id, usuarioId: persona.id, fondoInicial: 0,
    terminalId: (await prisma.terminalPos.create({ data: { sucursalId: colibri.id, nombre: 'Caja' } })).id,
  } });
  await prisma.$transaction((tx) => registrarConteoInsumos(tx, { id: turno.id, sucursalId: colibri.id }, [{ insumoId: envase.id, piezas: 5 }, { insumoId: cuchara.id, piezas: 10 }], { at: new Date(Date.now() - 60_000), usuarioId: persona.id, sinConexion: false }));

  // Recepción completa: se acredita a la sucursal.
  await rechaza(traspasos.recibir(t1.id, { detalles: [] }, admin, colibri.id), /piezas recibidas de cada insumo/, 'Sin las líneas de insumos');
  const r1 = await traspasos.recibir(t1.id, { detalles: [], insumos: [{ insumoId: envase.id, piezasRecibidas: 60 }, { insumoId: cuchara.id, piezasRecibidas: 100 }] }, admin, colibri.id);
  assert.equal(r1.estado, 'RECIBIDO');
  let detalle = await vivo.detalle(colibri.id);
  const fila = (i) => detalle.insumos.lista.find((x) => x.insumoId === i.id);
  assert.deepEqual([fila(envase).recibido, fila(envase).saldo, fila(cuchara).saldo], [60, 65, 110], 'A la sucursal se le acredita lo recibido');

  // Traspaso mixto con yogurt; llega con 2 envases menos: nota obligatoria y queda con diferencia.
  await prisma.conteoProduccion.create({ data: { actorUsuarioId: persona.id, detalles: { create: [{ saborId: nuez.id, litrosSistema: 0, litrosContados: 20 }] }, movimientos: { create: [{ saborId: nuez.id, tipo: 'CONTEO', litros: 20, actorUsuarioId: persona.id }] } } });
  const t2 = await traspasos.enviar({ sucursalId: colibri.id, detalles: [{ saborId: nuez.id, formato: 'CUBETA_10', cantidad: 1 }], insumos: [{ insumoId: envase.id, piezas: 30 }] }, admin);
  assert.deepEqual([t2.litrosEnviados, await saldoProduccion(envase)], ['10', 10]);
  const recepcion = { detalles: [{ saborId: nuez.id, formato: 'CUBETA_10', cantidadRecibida: 1 }], insumos: [{ insumoId: envase.id, piezasRecibidas: 28 }] };
  await rechaza(traspasos.recibir(t2.id, recepcion, admin, colibri.id), /explica la diferencia en la nota/, 'Diferencia sin nota');
  const r2 = await traspasos.recibir(t2.id, { ...recepcion, nota: 'Dos envases venían rotos' }, admin, colibri.id);
  assert.equal(r2.estado, 'CON_DIFERENCIA');
  detalle = await vivo.detalle(colibri.id);
  assert.equal(fila(envase).saldo, 93, 'Solo se acreditan los 28 recibidos');
  // Resolver ajustando producción regresa los 2 no recibidos al almacén.
  await traspasos.resolver(t2.id, { resolucion: 'AJUSTAR_PRODUCCION', nota: 'Se quedaron en producción' }, admin);
  assert.equal(await saldoProduccion(envase), 12);

  // Cancelar un traspaso en camino regresa todas las piezas.
  const t3 = await traspasos.enviar({ sucursalId: colibri.id, detalles: [], insumos: [{ insumoId: cuchara.id, piezas: 50 }] }, admin);
  assert.equal(await saldoProduccion(cuchara), 350);
  await traspasos.cancelar(t3.id, { motivo: 'Se envió a la sucursal equivocada' }, admin);
  assert.equal(await saldoProduccion(cuchara), 400);
  const movs = (await insumos.inventario()).movimientos.filter((m) => m.traspasoId === t3.id).map((m) => [m.tipo, m.piezas]);
  assert.deepEqual(movs, [['CANCELACION_TRASPASO', 50], ['TRASPASO_SALIDA', -50]]);

  // Historial y pendientes de la tablet traen los insumos.
  const historial = await traspasos.historialDeSucursal(colibri.id);
  assert.deepEqual(historial.traspasos.find((t) => t.id === t2.id).insumos.map((i) => [i.piezasEnviadas, i.piezasRecibidas]), [[30, 28]]);
  const t4 = await traspasos.enviar({ sucursalId: colibri.id, detalles: [], insumos: [{ insumoId: envase.id, piezas: 2 }] }, admin);
  assert.deepEqual((await traspasos.pendientesDeSucursal(colibri.id)).traspasos.map((t) => [t.id, t.insumos.length]), [[t4.id, 1]]);

  console.log('Insumos fase B2 verificados en PostgreSQL: envío solo de insumos y mixto, saldo de producción, recepción acreditada a la sucursal, diferencia con nota y resolución, cancelación, historial y pendientes de la tablet.');
} finally {
  await prisma.$disconnect();
}
