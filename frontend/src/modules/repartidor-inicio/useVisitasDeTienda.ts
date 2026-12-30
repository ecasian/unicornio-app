import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { visitasApi, type VisitasHoy } from '../../shared/api/visitas';
import { fusionarVisitas } from './avance';

/**
 * Visitas de hoy y de ayer con el plazo de las 06:00 (DN-4). Los plazos se miden con la hora del servidor, no con la del
 * dispositivo, y se vuelve a consultar al cambiar el día y al vencer el límite. El servidor decide siempre al guardar.
 */
export function useVisitasDeTienda(clienteId: number, repartidorId: number) {
  const queryKey = ['visitas-hoy', repartidorId, clienteId];
  const consulta = useQuery({
    queryKey, queryFn: () => visitasApi.hoy(clienteId, repartidorId), refetchOnMount: 'always',
    // También al anotar algo recién confirmado: una consulta que ya venía en camino se une y no lo borra.
    structuralSharing: (previas, nuevas) => fusionarVisitas(previas as VisitasHoy | undefined, nuevas as VisitasHoy),
  });
  const datos = consulta.data;
  /** Límite que ya pasó según el reloj de esta pantalla, aunque no haya señal para confirmarlo. */
  const [limitePasado, setLimitePasado] = useState<string | null>(null);

  const alCambiar = useEffectEvent(async (limite: string | null) => {
    setLimitePasado(limite);
    const { data, isSuccess } = await consulta.refetch();
    if (isSuccess && data.ahora < data.diaAnterior.limite) setLimitePasado(null);
  });
  useEffect(() => {
    if (!datos) return;
    const limite = datos.ahora < datos.diaAnterior.limite ? datos.diaAnterior.limite : null;
    const falta = Date.parse(limite ?? datos.terminaAt) - (Date.now() + datos.desfaseMs);
    const reloj = setTimeout(() => { void alCambiar(limite); }, Math.max(falta, 0) + 50);
    return () => clearTimeout(reloj);
  }, [datos]);

  return {
    queryKey, consulta, datos,
    /** Todavía se pueden terminar las visitas de ayer. */
    enPlazo: Boolean(datos && datos.ahora < datos.diaAnterior.limite && limitePasado !== datos.diaAnterior.limite),
  };
}
