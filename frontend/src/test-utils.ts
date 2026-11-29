import { clearCsrfToken } from './shared/api/request';

export function withCsrfMock(apiFetch: unknown, session?: Record<string, unknown>): typeof fetch {
  clearCsrfToken();
  const fetchMock = apiFetch as typeof fetch;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/api/auth/session') {
      return new Response(JSON.stringify(session ?? {
        id: 1,
        username: 'test',
        nombre: 'Usuario de prueba',
        repartidorId: 1,
        roles: ['REPARTIDOR'],
        permissions: ['auth:session', 'reparto:operate'],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(input) === '/api/auth/csrf') {
      return new Response(JSON.stringify({ csrfToken: 'test-only-csrf-token' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return fetchMock(input, init);
  }) as typeof fetch;
}

/** Simula el GPS del celular con una lectura fija (dentro del radio en las pruebas). */
export const UBICACION_PRUEBA = { latitud: 19.4326, longitud: -99.1332, precision: 8 };
export function stubGeolocation(ubicacion = UBICACION_PRUEBA) {
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
    getCurrentPosition: (success: PositionCallback) => success({ coords: { latitude: ubicacion.latitud, longitude: ubicacion.longitud, accuracy: ubicacion.precision } } as GeolocationPosition),
  } });
}
