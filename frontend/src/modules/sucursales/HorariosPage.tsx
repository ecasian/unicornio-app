import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { sucursalesApi, type HorarioTurno, type HorariosSucursal } from '../../shared/api/sucursales';

const HORA = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const ETIQUETA = { MATUTINO: 'Matutino', VESPERTINO: 'Vespertino' } as const;
const TURNOS = ['MATUTINO', 'VESPERTINO'] as const;

function vacio(): HorarioTurno[] {
  return [{ turno: 'MATUTINO', inicio: '', fin: '' }, { turno: 'VESPERTINO', inicio: '', fin: '' }];
}

/** Horario matutino y vespertino de cada sucursal: la caja se abre en un turno y el corte se habilita a su hora de fin. */
export function HorariosPage() {
  const horarios = useQuery({ queryKey: ['sucursales', 'horarios'], queryFn: sucursalesApi.horarios });
  return <section className="mx-auto max-w-4xl space-y-5 px-4 py-6">
    <header className="rounded-xl bg-white p-5 shadow-sm">
      <h1 className="text-2xl font-bold">Horarios de turno</h1>
      <p className="mt-1 text-slate-600">Cada turno de caja pertenece al turno matutino o vespertino de la sucursal. La cajera vende hasta la hora de fin; a partir de ahí hace el conteo de inventario, el conteo de efectivo y el corte Z. Cerrar antes requiere la autorización de un administrador.</p>
    </header>
    {horarios.isPending && <p role="status" className="rounded bg-white p-4">Cargando horarios…</p>}
    {horarios.error && <p role="alert" className="rounded bg-red-100 p-4 text-red-900">{horarios.error.message}</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {horarios.data?.sucursales.filter((s) => s.activo).map((sucursal) => <HorarioSucursal key={sucursal.id} sucursal={sucursal} />)}
    </div>
  </section>;
}

function HorarioSucursal({ sucursal }: { sucursal: HorariosSucursal }) {
  const client = useQueryClient();
  const inicial = TURNOS.map((turno) => sucursal.horarios.find((h) => h.turno === turno) ?? vacio().find((h) => h.turno === turno)!);
  const [datos, setDatos] = useState<HorarioTurno[]>(inicial);
  const [guardado, setGuardado] = useState(false);
  const guardar = useMutation({
    mutationFn: () => sucursalesApi.guardarHorarios(sucursal.id, datos),
    onSuccess: () => { setGuardado(true); void client.invalidateQueries({ queryKey: ['sucursales', 'horarios'] }); },
  });
  const cambiar = (turno: HorarioTurno['turno'], campo: 'inicio' | 'fin', valor: string) => {
    setGuardado(false);
    setDatos((previo) => previo.map((h) => (h.turno === turno ? { ...h, [campo]: valor } : h)));
  };
  const valido = datos.every((h) => HORA.test(h.inicio) && HORA.test(h.fin) && h.inicio < h.fin) && datos[0].fin <= datos[1].inicio;
  return <form aria-label={`Horario de ${sucursal.nombre}`} className="space-y-3 rounded-xl bg-white p-4 shadow-sm" onSubmit={(event) => { event.preventDefault(); guardar.mutate(); }}>
    <h2 className="font-bold">{sucursal.nombre}</h2>
    {!sucursal.horarios.length && <p className="rounded bg-amber-50 p-2 text-sm text-amber-950">Sin horario: su caja no se puede abrir hasta configurarlo.</p>}
    {datos.map((h) => <fieldset key={h.turno} className="grid grid-cols-[6rem_1fr_1fr] items-end gap-2">
      <legend className="sr-only">{ETIQUETA[h.turno]}</legend>
      <span className="pb-3 text-sm font-semibold">{ETIQUETA[h.turno]}</span>
      <label className="grid gap-1 text-sm">Inicio<input type="time" aria-label={`Inicio ${ETIQUETA[h.turno]} ${sucursal.nombre}`} value={h.inicio} onChange={(event) => cambiar(h.turno, 'inicio', event.currentTarget.value)} className="min-h-11 rounded border px-3" /></label>
      <label className="grid gap-1 text-sm">Fin<input type="time" aria-label={`Fin ${ETIQUETA[h.turno]} ${sucursal.nombre}`} value={h.fin} onChange={(event) => cambiar(h.turno, 'fin', event.currentTarget.value)} className="min-h-11 rounded border px-3" /></label>
    </fieldset>)}
    {!valido && <p className="text-sm text-slate-600">Cada turno debe empezar antes de terminar y el matutino debe terminar antes o justo cuando empieza el vespertino.</p>}
    {guardar.error && <p role="alert" className="text-sm text-red-800">{guardar.error.message}</p>}
    {guardado && <p role="status" className="text-sm text-emerald-800">Horario guardado. La tablet lo recibe al actualizar su catálogo.</p>}
    <button type="submit" disabled={!valido || guardar.isPending} className="min-h-11 rounded bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{guardar.isPending ? 'Guardando…' : 'Guardar horario'}</button>
  </form>;
}
