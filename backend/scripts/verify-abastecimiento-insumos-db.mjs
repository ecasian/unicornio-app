// Verificador PostgreSQL de la fase B3 de insumos: propuesta de abastecimiento con mínimo y máximo para yogurt e insumos
// (lo que está en el mínimo o debajo se precarga hasta el máximo; lo demás es opcional en cero; insumos en paquetes
// completos), confirmación, lo aprobado para el traspaso, consolidado y obsolescencia. Exige la base local aislada
// abastecimiento_insumos_test.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { AbastecimientoSucursalesService } from '../dist/modules/abastecimiento-sucursales/abastecimiento-sucursales.service.js';
import { PropuestaAbastecimientoService } from '../dist/modules/propuesta-abastecimiento/propuesta-abastecimiento.service.js';

const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.pathname !== '/abastecimiento_insumos_test') {
  throw new Error('Verificación bloqueada: requiere PostgreSQL local aislado abastecimiento_insumos_test');
}

const prisma = new PrismaClient();
const config = { get: () => 'America/Mexico_City' };
const propuestas = new PropuestaAbastecimientoService(prisma, config);
const resumen = new AbastecimientoSucursalesService(prisma, config);
const s = randomUUID().slice(0, 6);
const FECHA = '2099-03-02';

try {
  const sucursal = await prisma.sucursal.create({ data: { nombre: `B3 ${s}` } });
  const persona = await prisma.usuarioInterno.create({ data: { nombre: 'Cajera B3', username: `b3-${s}`, passwordHash: '!sin-acceso' } });
  const [fresa, nuez, mango, coco] = await Promise.all(['Fresa', 'Nuez', 'Mango', 'Coco'].map((n) => prisma.sabor.create({ data: { nombre: `${n} ${s}` } })));
  await prisma.stockObjetivoSucursal.createMany({ data: [
    { sucursalId: sucursal.id, saborId: fresa.id, litros: 10, minimoLitros: 4 }, // existencia 3: en el mínimo o debajo → 7
    { sucursalId: sucursal.id, saborId: nuez.id, litros: 10, minimoLitros: 4 }, // existencia 6: opcional 4, en cero
    { sucursalId: sucursal.id, saborId: mango.id, litros: 8 }, // sin mínimo: 3 precargados
    { sucursalId: sucursal.id, saborId: coco.id, litros: 5, minimoLitros: 2 }, // lleno: 0
  ] });
  const [envase, vaso, cuchara] = await Promise.all([
    prisma.insumo.create({ data: { nombre: `Envase ${s}`, piezasPorPaquete: 30 } }),
    prisma.insumo.create({ data: { nombre: `Vaso ${s}`, piezasPorPaquete: 50 } }),
    prisma.insumo.create({ data: { nombre: `Cuchara ${s}` } }),
  ]);
  await prisma.stockObjetivoInsumoSucursal.createMany({ data: [
    { sucursalId: sucursal.id, insumoId: envase.id, minimo: 50, maximo: 150 }, // 40 contadas: faltan 110 → 4 paquetes = 120
    { sucursalId: sucursal.id, insumoId: vaso.id, minimo: 20, maximo: 100 }, // 60: faltan 40 → 50, opcional
    { sucursalId: sucursal.id, insumoId: cuchara.id, minimo: 10, maximo: 30 }, // no se contó: sin datos
  ] });

  // Fuente: el cierre vespertino del día anterior con su conteo de insumos del mismo turno de caja.
  const terminal = await prisma.terminalPos.create({ data: { sucursalId: sucursal.id, nombre: 'Caja' } });
  const turno = await prisma.turnoCaja.create({ data: { uuid: randomUUID(), terminalId: terminal.id, sucursalId: sucursal.id, usuarioId: persona.id, fondoInicial: 0 } });
  await prisma.reporteInventarioSucursal.create({ data: {
    sucursalId: sucursal.id, fecha: new Date('2099-03-01T00:00:00Z'), turno: 'VESPERTINO', estado: 'CONFIRMADO', confirmadoAt: new Date('2099-03-01T23:00:00Z'),
    turnoCajaId: turno.id, momento: 'CIERRE',
    detalles: { create: [{ saborId: fresa.id, litros: 3 }, { saborId: nuez.id, litros: 6 }, { saborId: mango.id, litros: 5 }, { saborId: coco.id, litros: 5 }] },
  } });
  await prisma.conteoInsumoSucursal.create({ data: {
    sucursalId: sucursal.id, turnoCajaId: turno.id, usuarioId: persona.id, contadoAt: new Date('2099-03-01T23:05:00Z'),
    detalles: { create: [{ insumoId: envase.id, piezas: 40 }, { insumoId: vaso.id, piezas: 60 }] },
  } });

  let propuesta = await propuestas.crear(sucursal.id, FECHA);
  const sabor = (id) => propuesta.detalles.find((d) => d.saborId === id);
  const insumo = (id) => propuesta.insumos.find((i) => i.insumoId === id);
  assert.deepEqual([sabor(fresa.id).sugerenciaLitros, sabor(fresa.id).opcional, sabor(fresa.id).decisionLitros, sabor(fresa.id).minimoLitros], ['7', false, '7', '4'], 'En el mínimo o debajo se precarga hasta el máximo');
  assert.deepEqual([sabor(nuez.id).sugerenciaLitros, sabor(nuez.id).opcional, sabor(nuez.id).decisionLitros], ['4', true, '0'], 'Arriba del mínimo es opcional en cero');
  assert.deepEqual([sabor(mango.id).sugerenciaLitros, sabor(mango.id).opcional, sabor(mango.id).decisionLitros], ['3', false, '3'], 'Sin mínimo se precarga');
  assert.deepEqual([sabor(coco.id).sugerenciaLitros, sabor(coco.id).opcional, sabor(coco.id).decisionLitros], ['0', false, '0'], 'Lleno: nada');
  assert.deepEqual([insumo(envase.id).existenciaPiezas, insumo(envase.id).sugerenciaPiezas, insumo(envase.id).opcional, insumo(envase.id).decisionPiezas], [40, 120, false, 120], 'Insumo en paquetes completos');
  assert.deepEqual([insumo(vaso.id).sugerenciaPiezas, insumo(vaso.id).opcional, insumo(vaso.id).decisionPiezas], [50, true, 0], 'Insumo opcional en cero');
  assert.deepEqual([insumo(cuchara.id).estadoReferencia, insumo(cuchara.id).sugerenciaPiezas, insumo(cuchara.id).decisionPiezas], ['SIN_DATOS', null, null], 'Sin conteo: sin datos');

  // Confirmar exige una decisión explícita para cada insumo activo.
  await assert.rejects(propuestas.confirmar(propuesta.id), /piezas de cada insumo/);
  await assert.rejects(propuestas.decidir(propuesta.id, [], [{ insumoId: 999_999, decisionPiezas: 1 }]), /no incluido/);
  propuesta = await propuestas.decidir(propuesta.id, [{ saborId: nuez.id, decisionLitros: '2.5' }], [{ insumoId: vaso.id, decisionPiezas: 50 }, { insumoId: cuchara.id, decisionPiezas: 0 }]);
  assert.deepEqual([sabor(nuez.id).decisionLitros, insumo(vaso.id).decisionPiezas, insumo(cuchara.id).decisionPiezas], ['2.5', 50, 0]);
  assert.equal(await propuestas.aprobada(sucursal.id, FECHA), null, 'Un borrador no se precarga en el traspaso');
  propuesta = await propuestas.confirmar(propuesta.id);
  assert.equal(propuesta.estado, 'CONFIRMADA');

  // Lo aprobado para el traspaso: solo cantidades mayores a cero.
  const aprobada = await propuestas.aprobada(sucursal.id, FECHA);
  const porId = (a, b) => a[0] - b[0];
  assert.deepEqual(aprobada.sabores.map((x) => [x.saborId, x.litros]).sort(porId), [[fresa.id, '7'], [nuez.id, '2.5'], [mango.id, '3']].sort(porId));
  assert.deepEqual(aprobada.insumos.map((x) => [x.insumoId, x.piezas]).sort(porId), [[envase.id, 120], [vaso.id, 50]].sort(porId));

  // El resumen de abastecimiento suma los insumos aprobados.
  const consolidado = await resumen.get(FECHA);
  assert.deepEqual(consolidado.consolidadoInsumos.map((x) => [x.insumoId, x.piezasDecididas]).sort(porId), [[envase.id, 120], [vaso.id, 50]].sort(porId));
  assert.deepEqual(consolidado.sucursales.find((x) => x.sucursalId === sucursal.id).insumos.map((x) => [x.insumoId, x.piezasDecididas]).sort(porId), [[envase.id, 120], [vaso.id, 50], [cuchara.id, 0]].sort(porId));

  // Cambiar el máximo de un insumo vuelve obsoleta la propuesta: ya no se precarga y requiere revisión.
  await prisma.stockObjetivoInsumoSucursal.update({ where: { sucursalId_insumoId: { sucursalId: sucursal.id, insumoId: envase.id } }, data: { maximo: 180 } });
  assert.equal(await propuestas.aprobada(sucursal.id, FECHA), null, 'Obsoleta: no se precarga');
  assert.equal((await resumen.get(FECHA)).sucursales.find((x) => x.sucursalId === sucursal.id).estado, 'REQUIERE_REVISION');
  const nueva = await propuestas.crear(sucursal.id, FECHA);
  assert.deepEqual([nueva.version, nueva.insumos.find((i) => i.insumoId === envase.id).sugerenciaPiezas], [2, 150], 'La nueva versión usa el máximo vigente (140 → 150)');

  // Reglas de la base.
  await assert.rejects(prisma.detallePropuestaInsumo.update({ where: { propuestaId_insumoId: { propuestaId: nueva.id, insumoId: envase.id } }, data: { decisionPiezas: -1 } }), /DetallePropuestaInsumo_nonnegative_check/);
  await assert.rejects(prisma.detallePropuestaInsumo.update({ where: { propuestaId_insumoId: { propuestaId: nueva.id, insumoId: cuchara.id } }, data: { sugerenciaPiezas: 5 } }), /DetallePropuestaInsumo_reference_state_check/);

  console.log('Abastecimiento B3 verificado en PostgreSQL: mínimo y máximo de yogurt e insumos, opcionales en cero, paquetes completos, decisión explícita de insumos, lo aprobado para el traspaso, consolidado, obsolescencia y restricciones.');
} finally {
  await prisma.$disconnect();
}
