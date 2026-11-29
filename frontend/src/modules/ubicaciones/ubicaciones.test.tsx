// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubGeolocation, withCsrfMock } from '../../test-utils';
import { UbicacionesPage } from './UbicacionesPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const buttons = (text: string) => [...container.querySelectorAll('button')].filter((item) => item.textContent?.startsWith(text)) as HTMLButtonElement[];
type Config = { precisionMaximaM: number; produccion: { latitud: number | null; longitud: number | null; radioMetros: number } };
let config: Config;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  config = { precisionMaximaM: 50, produccion: { latitud: null, longitud: null, radioMetros: 30 } };
  stubGeolocation({ latitud: 19.43281234, longitud: -99.1332, precision: 9 });
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.endsWith('/ubicaciones/prueba')) return json({ configurada: true, distanciaM: 23, precisionM: 9, radioMetros: 30, dentro: true, motivo: 'DENTRO' });
    if (url.endsWith('/ubicaciones/produccion')) return json({ latitud: 19.432812, longitud: -99.1332, radioMetros: 30 });
    if (url.endsWith('/ubicaciones')) return json(config);
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => root.render(<QueryClientProvider client={client}><UbicacionesPage /></QueryClientProvider>));
  await flush(); await flush();
}

describe('Ubicación de producción', () => {
  it('captures the current position as the production point with the 30 m default radius', async () => {
    await render();
    expect(container.textContent).toContain('Sin ubicación: bloquea las operaciones');
    expect(buttons('Probar ubicación aquí')[0].disabled).toBe(true);
    await act(async () => buttons('Usar mi ubicación actual')[0].click()); await flush();
    expect(container.textContent).toContain('precisión de ± 9 m');
    await act(async () => buttons('Guardar ubicación')[0].click()); await flush();
    const put = calls.find((call) => call.url.endsWith('/ubicaciones/produccion') && call.init?.method === 'PUT');
    expect(JSON.parse(String(put?.init?.body))).toEqual({ latitud: 19.432812, longitud: -99.1332, radioMetros: 30 });
  });

  it('tests the current reading against production without saving it, and no longer lists branches (fase 6)', async () => {
    config.produccion = { latitud: 19.4326, longitud: -99.1332, radioMetros: 30 };
    await render();
    expect(container.textContent).not.toContain('Rincón del Colibrí');
    expect(buttons('Probar ubicación aquí')).toHaveLength(1);
    await act(async () => buttons('Probar ubicación aquí')[0].click()); await flush();
    const post = calls.find((call) => call.url.endsWith('/ubicaciones/prueba'));
    expect(JSON.parse(String(post?.init?.body))).toEqual({ ubicacion: { latitud: 19.43281234, longitud: -99.1332, precision: 9 } });
    expect(container.textContent).toContain('Estás a 23 m del punto (precisión ± 9 m). Con el radio de 30 m, sí podrías operar aquí.');
    expect(calls.some((call) => call.init?.method === 'PUT')).toBe(false);
  });
});
