import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ReporteVentasService, diasEntre, periodosDelRango } from './reporte-ventas.service.js';

const servicio = new ReporteVentasService({} as never, { get: () => 'America/Mexico_City' } as never);

describe('reporte de ventas: rango', () => {
  it('cuenta los días del rango incluyendo ambos extremos', () => {
    expect(diasEntre('2026-12-01', '2026-12-01')).toBe(1);
    expect(diasEntre('2026-12-01', '2026-12-15')).toBe(15);
    expect(diasEntre('2024-01-01', '2024-12-31')).toBe(366);
  });

  it('agrupa por día hasta 62 días y por mes después, en la hora del negocio', () => {
    const corto = servicio.rango({ desde: '2026-12-01', hasta: '2026-12-07' });
    expect([corto.agrupacion, corto.dias, corto.inicio.toISOString(), corto.fin.toISOString()]).toEqual(['DIA', 7, '2026-12-01T06:00:00.000Z', '2026-12-08T06:00:00.000Z']);
    expect(servicio.rango({ desde: '2026-01-01', hasta: '2026-06-30' }).agrupacion).toBe('MES');
  });

  it('rechaza fechas inexistentes, rangos invertidos y más de un año', () => {
    expect(() => servicio.rango({ desde: '2026-02-30', hasta: '2026-03-01' })).toThrow(BadRequestException);
    expect(() => servicio.rango({ desde: '2026-12-08', hasta: '2026-12-01' })).toThrow(/anterior o igual/);
    expect(() => servicio.rango({ desde: '2025-01-01', hasta: '2026-01-02' })).toThrow(/máximo un año/);
    expect(servicio.rango({ desde: '2024-01-01', hasta: '2024-12-31' }).dias).toBe(366);
  });

  it('lista los periodos sin huecos para mostrar también los ceros', () => {
    expect(periodosDelRango('2026-11-29', '2026-12-02', 'DIA')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(periodosDelRango('2026-10-15', '2027-01-03', 'MES')).toEqual(['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01']);
  });
});
