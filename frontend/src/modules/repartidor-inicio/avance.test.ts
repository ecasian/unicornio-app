import { describe, expect, it } from 'vitest';
import type { EntregaVisita } from '../../shared/api/entregas';
import type { VisitaHoy, VisitasHoy } from '../../shared/api/visitas';
import { avanzar, entregaMasReciente, fusionarVisitas } from './avance';

const visita = (id: number, registroVigenteId: number | null, entregaVigenteId: number | null, fecha = '2026-12-24', numeroDelDia = 1): VisitaHoy => ({
  id, clienteId: 3, repartidorId: 1, llegadaAt: `${fecha}T16:00:00.000Z`, fecha, numeroDelDia, registroVigenteId, entregaVigenteId,
  estado: entregaVigenteId ? 'ENTREGADA' : registroVigenteId ? 'LEVANTADA' : 'LLEGADA',
});
const respuesta = (ahora: string, visitas: VisitaHoy[], ayer: VisitaHoy[] = [], fecha = '2026-12-24', anterior = '2026-12-23'): VisitasHoy => ({
  fecha, timezone: 'America/Mexico_City', ahora, terminaAt: '2026-12-25T06:00:00.000Z', visitas, diaAnterior: { fecha: anterior, limite: '2026-12-24T12:00:00.000Z', visitas: ayer }, desfaseMs: 0,
});
const entrega = (id: number, vigente = true) => ({ entrega: { id, visitaClienteId: 1, corrigeEntregaId: null, createdAt: '', vigente, detalles: [] } as EntregaVisita });

describe('lo confirmado de una visita solo avanza', () => {
  it('suma lo que se sabe y deriva el estado, sin regresar a una versión anterior', () => {
    expect(avanzar(visita(1, 5, null), { entregaVigenteId: 9 })).toEqual(visita(1, 5, 9));
    expect(avanzar(visita(1, 5, 9), { registroVigenteId: 4, entregaVigenteId: null })).toEqual(visita(1, 5, 9));
    expect(avanzar(visita(1, null, null), {})).toEqual(visita(1, null, null));
  });

  it('una respuesta que llega tarde no quita la entrega, el conteo ni una visita ya registrada', () => {
    const vigente = respuesta('2026-12-24T17:00:00.000Z', [visita(1, 7, 9), visita(2, null, null, '2026-12-24', 2)]);
    const tardia = respuesta('2026-12-24T16:59:00.000Z', [visita(1, 5, null)]);
    expect(fusionarVisitas(vigente, tardia)).toBe(vigente);
  });

  it('una respuesta más nueva actualiza y conserva lo que todavía no incluía', () => {
    const previa = respuesta('2026-12-24T17:00:00.000Z', [visita(1, 7, 9)]);
    const nueva = respuesta('2026-12-24T17:01:00.000Z', [visita(1, 8, null), visita(2, null, null, '2026-12-24', 2)]);
    const unida = fusionarVisitas(previa, nueva);
    expect(unida.ahora).toBe(nueva.ahora);
    expect(unida.visitas).toEqual([visita(1, 8, 9), visita(2, null, null, '2026-12-24', 2)]);
  });

  it('al cambiar el día, la visita pasa a las de ayer con lo que ya se sabía; las de días anteriores salen', () => {
    const antes = respuesta('2026-12-25T05:59:00.000Z', [visita(1, 7, 9)], [visita(3, 1, null, '2026-12-23')]);
    const despues = respuesta('2026-12-25T06:01:00.000Z', [], [visita(1, 7, null)], '2026-12-25', '2026-12-24');
    const unida = fusionarVisitas(antes, despues);
    expect([unida.fecha, unida.visitas, unida.diaAnterior.visitas]).toEqual(['2026-12-25', [], [visita(1, 7, 9)]]);
    expect(fusionarVisitas(unida, antes).fecha).toBe('2026-12-25');
  });

  it('de dos entregas vale la más reciente, y una corregida no vuelve a ser la vigente', () => {
    expect(entregaMasReciente(undefined, { entrega: null })).toEqual({ entrega: null });
    expect(entregaMasReciente(entrega(9), { entrega: null })).toEqual(entrega(9));
    expect(entregaMasReciente(entrega(9), entrega(8))).toEqual(entrega(9));
    expect(entregaMasReciente(entrega(9), entrega(10))).toEqual(entrega(10));
    expect(entregaMasReciente(entrega(9), entrega(9, false))).toEqual(entrega(9, false));
    expect(entregaMasReciente(entrega(9, false), entrega(9))).toEqual(entrega(9, false));
  });
});
