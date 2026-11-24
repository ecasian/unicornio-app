import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ubicacionesApi, type PruebaUbicacion, type PuntoConfigurado } from '../../shared/api/ubicaciones';
import { leerUbicacion } from '../../shared/ubicacion';

type Lugar = { key: string; sucursalId: number | null; nombre: string; punto: PuntoConfigurado };
const COORDENADA = /^-?\d{1,3}(?:\.\d{1,6})?$/;

/** El administrador fija y calibra el punto y el radio de cada sucursal y de producción. */
export function UbicacionesPage() {
  const config = useQuery({ queryKey: ['ubicaciones'], queryFn: ubicacionesApi.get });
  const lugares: Lugar[] = config.data ? [
    { key: 'produccion', sucursalId: null, nombre: 'Producción', punto: config.data.produccion },
    ...config.data.sucursales.map((item) => ({ key: `sucursal-${item.id}`, sucursalId: item.id, nombre: item.nombre, punto: item })),
  ] : [];
  return <section className="mx-auto max-w-4xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Ubicaciones de sucursales y producción</h1>
      <p className="mt-1 text-slate-600">Para cerrar turno o recibir un traspaso en sucursal, y para enviar traspasos o contar en producción, el celular debe estar dentro del radio. Los administradores generales operan desde cualquier lugar.</p>
      <p className="mt-2 text-sm text-slate-600">Para fijar un punto, párate dentro del lugar y usa «Usar mi ubicación actual». Después usa «Probar ubicación aquí» unos días, desde el mostrador y la entrada, y ajusta el radio con esas distancias. Se rechaza cualquier lectura con precisión peor que ± {config.data?.precisionMaximaM ?? 50} m.</p>
    </header>
    {config.isPending && <p role="status" className="rounded bg-white p-4">Cargando ubicaciones…</p>}
    {config.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{config.error.message}</p>}
    {lugares.map((lugar) => <LugarCard key={lugar.key} lugar={lugar} />)}
  </section>;
}

function LugarCard({ lugar }: { lugar: Lugar }) {
  const client = useQueryClient();
  const [latitud, setLatitud] = useState(lugar.punto.latitud?.toString() ?? '');
  const [longitud, setLongitud] = useState(lugar.punto.longitud?.toString() ?? '');
  const [radio, setRadio] = useState(String(lugar.punto.radioMetros));
  const [lectura, setLectura] = useState('');
  const [prueba, setPrueba] = useState<PruebaUbicacion | null>(null);
  const [error, setError] = useState('');
  const [leyendo, setLeyendo] = useState(false);
  const configurada = lugar.punto.latitud !== null;
  const valido = COORDENADA.test(latitud) && COORDENADA.test(longitud) && Math.abs(Number(latitud)) <= 90 && Math.abs(Number(longitud)) <= 180
    && /^\d+$/.test(radio) && Number(radio) >= 5 && Number(radio) <= 500;
  const cambios = latitud !== (lugar.punto.latitud?.toString() ?? '') || longitud !== (lugar.punto.longitud?.toString() ?? '') || radio !== String(lugar.punto.radioMetros);

  const guardar = useMutation({
    mutationFn: () => {
      const data = { latitud: Number(latitud), longitud: Number(longitud), radioMetros: Number(radio) };
      return lugar.sucursalId ? ubicacionesApi.configurarSucursal(lugar.sucursalId, data) : ubicacionesApi.configurarProduccion(data);
    },
    onSuccess: () => { setLectura(''); setPrueba(null); void client.invalidateQueries({ queryKey: ['ubicaciones'] }); },
  });

  async function usarActual() {
    setError(''); setPrueba(null); setLeyendo(true);
    try {
      const ubicacion = await leerUbicacion();
      setLatitud(ubicacion.latitud.toFixed(6)); setLongitud(ubicacion.longitud.toFixed(6));
      setLectura(`Lectura con precisión de ± ${Math.round(ubicacion.precision)} m.${ubicacion.precision > 20 ? ' Es poco precisa: si puedes, repítela cerca de una ventana o en la entrada antes de guardar.' : ''}`);
    } catch (reason) { setError((reason as Error).message); } finally { setLeyendo(false); }
  }

  async function probar() {
    setError(''); setPrueba(null); setLeyendo(true);
    try { setPrueba(await ubicacionesApi.probar(lugar.sucursalId, await leerUbicacion())); }
    catch (reason) { setError((reason as Error).message); } finally { setLeyendo(false); }
  }

  return <article className="space-y-3 rounded-xl bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">{lugar.nombre}</h2>
      <span className={`rounded-full px-3 py-1 text-sm font-semibold ${configurada ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-950'}`}>{configurada ? `Radio de ${lugar.punto.radioMetros} m` : 'Sin ubicación: bloquea las operaciones'}</span>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1 text-sm">Latitud
        <input aria-label={`Latitud de ${lugar.nombre}`} inputMode="decimal" value={latitud} onChange={(event) => setLatitud(event.currentTarget.value.trim())} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Longitud
        <input aria-label={`Longitud de ${lugar.nombre}`} inputMode="decimal" value={longitud} onChange={(event) => setLongitud(event.currentTarget.value.trim())} className="min-h-11 rounded border px-3" />
      </label>
      <label className="grid gap-1 text-sm">Radio (metros)
        <input aria-label={`Radio de ${lugar.nombre}`} inputMode="numeric" value={radio} onChange={(event) => setRadio(event.currentTarget.value.trim())} className="min-h-11 rounded border px-3" />
      </label>
    </div>
    {lectura && <p className="rounded bg-slate-50 p-3 text-sm">{lectura}</p>}
    {prueba && <p role="status" className={`rounded p-3 text-sm ${prueba.configurada && prueba.dentro ? 'bg-emerald-50 text-emerald-950' : 'bg-amber-50 text-amber-950'}`}>
      {!prueba.configurada ? `Este lugar todavía no tiene ubicación guardada. Tu lectura tiene precisión de ± ${prueba.precisionM} m.`
        : `Estás a ${prueba.distanciaM} m del punto (precisión ± ${prueba.precisionM} m). Con el radio de ${prueba.radioMetros} m, ${prueba.dentro ? 'sí podrías operar aquí.' : prueba.motivo === 'IMPRECISA' ? 'se rechazaría por señal imprecisa.' : 'se rechazaría por estar fuera del radio.'}`}
    </p>}
    {(error || guardar.error) && <p role="alert" className="text-sm text-red-800">{error || guardar.error?.message}</p>}
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={leyendo} onClick={() => void usarActual()} className="min-h-11 rounded border border-fuchsia-800 px-4 font-semibold text-fuchsia-900 disabled:opacity-50">Usar mi ubicación actual</button>
      <button type="button" disabled={!valido || !cambios || guardar.isPending} onClick={() => guardar.mutate()} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar ubicación'}</button>
      <button type="button" disabled={leyendo || !configurada} onClick={() => void probar()} className="min-h-11 rounded border px-4 font-semibold disabled:opacity-50">{leyendo ? 'Leyendo ubicación…' : 'Probar ubicación aquí'}</button>
    </div>
  </article>;
}
