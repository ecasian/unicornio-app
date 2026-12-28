import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ClaveSolicitud, contenidoDe, type IntencionReparto } from './solicitud-reparto.js';

class CuerpoDto { claveSolicitud?: string }
ClaveSolicitud()(CuerpoDto.prototype, 'claveSolicitud');

const CLAVE = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
const entrega: IntencionReparto = {
  operacion: 'ENTREGA', clienteId: 1, visitaId: 2, repartidorId: 3, versionEsperada: null,
  renglones: [{ saborId: 10, presentacionId: 1, entregado: 8, merma: 0 }, { saborId: 2, presentacionId: 2, entregado: 3, merma: 1 }, { saborId: 2, presentacionId: 1, entregado: 0, merma: 0 }],
};
const [uno, dos, tres] = entrega.renglones;

describe('Identidad de una solicitud del repartidor', () => {
  it('no depende del orden de los renglones ni de otros campos del renglón', () => {
    const conExtra = { presentacionId: 1, merma: 0, entregado: 0, saborId: 2, nombre: 'Fresa' };
    expect(contenidoDe({ ...entrega, renglones: [conExtra, dos, uno] })).toBe(contenidoDe(entrega));
  });

  it.each<[string, Partial<IntencionReparto>]>([
    ['operación', { operacion: 'CORRECCION_ENTREGA' }], ['tienda', { clienteId: 9 }], ['visita', { visitaId: 9 }], ['repartidor', { repartidorId: 9 }],
    ['versión esperada', { versionEsperada: 9 }], ['un renglón de menos', { renglones: [uno, dos] }],
    ['cantidad', { renglones: [{ ...uno, entregado: 7 } as typeof uno, dos, tres] }], ['merma', { renglones: [{ ...uno, merma: 1 } as typeof uno, dos, tres] }],
    ['sabor', { renglones: [{ ...uno, saborId: 11 }, dos, tres] }], ['presentación', { renglones: [{ ...uno, presentacionId: 2 }, dos, tres] }],
  ])('cambia con otra %s', (_nombre, cambio) => {
    expect(contenidoDe({ ...entrega, ...cambio })).not.toBe(contenidoDe(entrega));
  });

  it('la misma clave en mayúsculas o con espacios es una sola; sin clave se acepta y una mal formada no', async () => {
    const leer = async (claveSolicitud?: unknown) => { const dto = plainToInstance(CuerpoDto, { claveSolicitud }); return [(await validate(dto)).length, dto.claveSolicitud]; };
    expect(await leer(CLAVE.toUpperCase())).toEqual([0, CLAVE]);
    expect(await leer(` ${CLAVE} `)).toEqual([0, CLAVE]);
    expect((await leer())[0]).toBe(0);
    for (const mala of ['', 'abc', 5, CLAVE.replace('-4', '-1'), `{${CLAVE}}`]) expect((await leer(mala))[0]).toBe(1);
  });
});
