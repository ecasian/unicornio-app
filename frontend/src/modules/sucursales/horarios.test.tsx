// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCsrfMock } from '../../test-utils';
import { HorariosPage } from './HorariosPage';

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; init?: RequestInit }>;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const flush = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const campo = (label: string) => container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
function setValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', withCsrfMock(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.endsWith('/sucursales/horarios')) return json({ sucursales: [
      { id: 1, nombre: 'Colibrí', activo: true, horarios: [{ turno: 'MATUTINO', inicio: '08:00', fin: '14:30' }, { turno: 'VESPERTINO', inicio: '16:30', fin: '21:00' }] },
      { id: 2, nombre: 'Nueva', activo: true, horarios: [] },
      { id: 3, nombre: 'Cerrada', activo: false, horarios: [] },
    ] });
    if (url.endsWith('/sucursales/1/horarios')) return json({ id: 1, nombre: 'Colibrí', activo: true, horarios: JSON.parse(String(init?.body)).horarios });
    return json({});
  })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('horarios de turno', () => {
  it('muestra las sucursales activas y avisa cuál no tiene horario', async () => {
    await act(async () => root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><HorariosPage /></QueryClientProvider>));
    await flush();
    expect(campo('Fin Matutino Colibrí').value).toBe('14:30');
    expect(container.textContent).toContain('Sin horario: su caja no se puede abrir');
    expect(container.textContent).not.toContain('Cerrada');
  });

  it('valida que los turnos no se encimen y guarda el horario', async () => {
    await act(async () => root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><HorariosPage /></QueryClientProvider>));
    await flush();
    const form = container.querySelector('form[aria-label="Horario de Colibrí"]')!;
    const guardar = [...form.querySelectorAll('button')].find((b) => b.textContent === 'Guardar horario') as HTMLButtonElement;
    await act(async () => setValue(campo('Fin Matutino Colibrí'), '17:00'));
    expect(guardar.disabled).toBe(true);
    await act(async () => setValue(campo('Fin Matutino Colibrí'), '15:00'));
    expect(guardar.disabled).toBe(false);
    await act(async () => guardar.click()); await flush();
    const put = calls.find((call) => call.url.endsWith('/sucursales/1/horarios'));
    expect(JSON.parse(String(put?.init?.body))).toEqual({ horarios: [{ turno: 'MATUTINO', inicio: '08:00', fin: '15:00' }, { turno: 'VESPERTINO', inicio: '16:30', fin: '21:00' }] });
    expect(container.textContent).toContain('Horario guardado');
  });
});
