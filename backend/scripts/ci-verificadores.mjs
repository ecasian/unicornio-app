// Corre los verificadores PostgreSQL, cada uno en su base aislada recién creada (CI y local).
// Migra una sola vez una base plantilla y la copia para cada verificador (CREATE DATABASE … TEMPLATE).
// Uso: DATABASE_URL=postgresql://usuario:clave@localhost:5432/cualquiera node scripts/ci-verificadores.mjs [filtro]
// Solo acepta PostgreSQL local; el nombre de la base de DATABASE_URL se ignora.
import console from 'node:console';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';

/**
 * Base que exige cada verificador y su script. Fuera de la lista: verify-auth-rbac-db (necesita el administrador DEMO
 * que crea el comando interactivo auth:reset-demo-admin) y los verificadores de sucursales y de YogurtBase sin base
 * aislada fija.
 */
const VERIFICADORES = [
  ['superadmin_test', 'verify-superadmin-db.mjs'],
  ['consolidado_abastecimiento_test', 'verify-abastecimiento-sucursales-db.mjs'],
  ['propuesta_abastecimiento_sucursales_test', 'verify-propuesta-abastecimiento-db.mjs'],
  ['abastecimiento_insumos_test', 'verify-abastecimiento-insumos-db.mjs'],
  ['traspasos_produccion_test', 'verify-traspasos-db.mjs'],
  ['que_producir_test', 'verify-que-producir-db.mjs'],
  ['catalogo_test', 'verify-catalogo-db.mjs'],
  ['stock_objetivo_test', 'verify-stock-db.mjs'],
  ['existencias_test', 'verify-existencias-db.mjs'],
  ['correcciones_test', 'verify-correcciones-db.mjs'],
  ['produccion_test', 'verify-produccion-db.mjs'],
  ['admin_visitas_test', 'verify-admin-visitas-db.mjs'],
  ['visitas_retomables_test', 'verify-visitas-retomables-db.mjs'],
  ['continuidad_visitas_test', 'verify-continuidad-visitas-db.mjs'],
  ['capturas_idempotentes_test', 'verify-capturas-idempotentes-db.mjs'],
  ['entregas_tiendas_test', 'verify-entregas-tiendas-db.mjs'],
  ['stock_objetivo_oculto_test', 'verify-stock-objetivo-oculto-db.mjs'],
  ['insumos_test', 'verify-insumos-db.mjs'],
  ['insumos_sucursal_test', 'verify-insumos-sucursal-db.mjs'],
  ['insumos_traspasos_test', 'verify-insumos-traspasos-db.mjs'],
  ['articulos_sucursal_test', 'verify-articulos-sucursal-db.mjs'],
  ['requisiciones_test', 'verify-requisiciones-db.mjs'],
  ['compras_test', 'verify-compras-db.mjs'],
  ['inventario_vivo_test', 'verify-inventario-vivo-db.mjs'],
  ['turnos_tablet_test', 'verify-turnos-tablet-db.mjs'],
  ['pedidos_anticipados_test', 'verify-pedidos-anticipados-db.mjs'],
  ['pos_terminales_test', 'verify-pos-db.mjs'],
  ['pos_terminales_test', 'verify-pos-ventas-db.mjs'],
  ['pos_terminales_test', 'verify-pos-caja-db.mjs'],
  ['pos_terminales_test', 'verify-pos-sin-conexion-db.mjs'],
  ['cancelaciones_remotas_test', 'verify-cancelaciones-remotas-db.mjs'],
  ['reporte_ventas_test', 'verify-reporte-ventas-db.mjs'],
  ['tablero_indicadores_test', 'verify-tablero-db.mjs'],
  ['vista_remota_test', 'verify-vista-remota-db.mjs'],
  ['errores_servidor_test', 'verify-errores-servidor-db.mjs'],
  ['categorias_pos_test', 'verify-categorias-pos-db.mjs'],
  ['promociones_pos_test', 'verify-promociones-pos-db.mjs'],
  ['descuentos_pos_test', 'verify-descuentos-pos-db.mjs'],
];
const PLANTILLA = 'ci_verificadores_plantilla';

const base = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Solo se corre contra PostgreSQL local (localhost)');
// Sin parámetros: algunos verificadores rechazan la URL si trae alguno.
const urlDe = (nombre) => { const url = new URL(base); url.pathname = `/${nombre}`; url.search = ''; return url.toString(); };
const admin = new PrismaClient({ datasourceUrl: urlDe('postgres') });

async function recrear(nombre, plantilla) {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${nombre}" WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE "${nombre}"${plantilla ? ` TEMPLATE "${plantilla}"` : ''}`);
}

const filtro = process.argv[2];
const elegidos = VERIFICADORES.filter(([, script]) => !filtro || script.includes(filtro));
const fallas = [];
try {
  await recrear(PLANTILLA);
  const migrar = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: urlDe(PLANTILLA) }, encoding: 'utf8' });
  if (migrar.status !== 0) throw new Error(`No se pudo migrar la base plantilla\n${migrar.stdout}${migrar.stderr}`);
  console.log('Base plantilla migrada.');
  for (const [nombre, script] of elegidos) {
    await recrear(nombre, PLANTILLA);
    const inicio = Date.now();
    const corrida = spawnSync(process.execPath, [`scripts/${script}`], { env: { ...process.env, DATABASE_URL: urlDe(nombre) }, encoding: 'utf8' });
    const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
    if (corrida.status === 0) {
      console.log(`✓ ${script} (${segundos} s)`);
    } else {
      fallas.push(script);
      console.log(`✗ ${script} (${segundos} s)\n${corrida.stdout}${corrida.stderr}`);
    }
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${nombre}" WITH (FORCE)`);
  }
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${PLANTILLA}" WITH (FORCE)`);
} finally {
  await admin.$disconnect();
}
console.log(`\n${elegidos.length - fallas.length} de ${elegidos.length} verificadores pasaron.`);
if (fallas.length) {
  console.log(`Fallaron: ${fallas.join(', ')}`);
  process.exitCode = 1;
}
