// Verificador PostgreSQL del catálogo de sucursales por HTTP. El concentrado de necesidades se retiró
// (lo sustituye la propuesta de abastecimiento): sus rutas se niegan y sus tablas e historial se conservan.
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/db/prisma.service.js';
import { createVerifierSession } from './verifier-session.mjs';

const database = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '::1'].includes(database.hostname), 'El verificador solo permite PostgreSQL local');
assert.match(decodeURIComponent(database.pathname), /^\/unicornio_sucursales_verify_[A-Za-z0-9_-]+$/, 'Usa una base aislada unicornio_sucursales_verify_*');

const app = await NestFactory.create(AppModule, { logger: false });
const prisma = app.get(PrismaService);
const suffix = randomUUID().replaceAll('-', '').slice(0, 10);
const sucursalIds = [];
let verifier;

const api = async (url, init) => {
  const response = await verifier.fetch(url, init);
  const text = await response.text();
  let body = null;
  if (text) {
    try { body = JSON.parse(text); } catch { body = text; }
  }
  return { status: response.status, body };
};
const jsonInit = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

try {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  verifier = await createVerifierSession(prisma, 'sucursales');
  const base = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  const historialNecesidades = await Promise.all([prisma.concentradoSucursales.count(), prisma.necesidadSucursal.count(), prisma.detalleNecesidadSucursal.count()]);

  const creada = await api(`${base}/sucursales`, jsonInit('POST', { nombre: `  Verifier ${suffix}  ` }));
  assert.equal(creada.status, 201, 'Crear sucursal');
  sucursalIds.push(creada.body.id);
  assert.equal(creada.body.nombre, `Verifier ${suffix}`, 'El nombre se guarda recortado');
  assert.equal(creada.body.activo, true);
  assert.equal((await api(`${base}/sucursales`, jsonInit('POST', { nombre: '   ' }))).status, 400, 'Nombre vacío rechazado');

  const desactivada = await api(`${base}/sucursales/${creada.body.id}`, jsonInit('PATCH', { activo: false }));
  assert.equal(desactivada.status, 200, 'Desactivar sucursal');
  assert.equal(desactivada.body.activo, false);
  assert.equal((await api(`${base}/sucursales/2147483647`, jsonInit('PATCH', { activo: false }))).status, 404, 'Sucursal inexistente');
  const listado = await api(`${base}/sucursales`);
  assert.equal(listado.status, 200);
  assert.ok(listado.body.some((item) => item.id === creada.body.id && item.activo === false), 'Las sucursales no se eliminan: quedan inactivas');

  // Rutas retiradas del concentrado de necesidades: ya no existen.
  const fecha = '2100-01-01';
  for (const [url, init] of [
    [`${base}/concentrado-sucursales?fecha=${fecha}`, undefined],
    [`${base}/sucursales/${creada.body.id}/necesidades`, jsonInit('PUT', { fecha, detalles: [] })],
    [`${base}/sucursales/${creada.body.id}/necesidades/confirmacion?fecha=${fecha}`, { method: 'POST' }],
  ]) {
    const { status } = await api(url, init);
    // La ruta ya no existe: el backend responde 404 (sin controlador) o 403 (sin regla en la matriz).
    assert.ok([403, 404].includes(status), `Ruta retirada: ${init?.method ?? 'GET'} ${url} respondió ${status}`);
  }
  assert.deepEqual(await Promise.all([prisma.concentradoSucursales.count(), prisma.necesidadSucursal.count(), prisma.detalleNecesidadSucursal.count()]), historialNecesidades,
    'El historial de necesidades se conserva intacto');
  console.log('Sucursales verificado en PostgreSQL local aislado: catálogo (alta, desactivar sin eliminar) y rutas de necesidades retiradas con su historial intacto.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try {
    if (sucursalIds.length) await prisma.sucursal.deleteMany({ where: { id: { in: sucursalIds } } });
  } catch (error) {
    console.error('Fixture cleanup failed:', error);
    process.exitCode = 1;
  } finally {
    if (verifier) await verifier.close();
    await app.close();
  }
}
