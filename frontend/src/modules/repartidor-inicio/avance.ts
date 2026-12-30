import { queryOptions, replaceEqualDeep } from '@tanstack/react-query';
import { entregasApi, type EntregaVisita } from '../../shared/api/entregas';
import type { VisitaHoy, VisitasHoy } from '../../shared/api/visitas';

type Vigentes = Partial<Pick<VisitaHoy, 'registroVigenteId' | 'entregaVigenteId'>>;
type EntregaVigente = { entrega: EntregaVisita | null };

const masReciente = (a: number | null, b: number | null | undefined) => (a !== null && b ? Math.max(a, b) : a ?? b ?? null);

/**
 * Suma a una visita lo que ya se sabe de ella. Un conteo o una entrega nunca se borran y cada corrección lleva un id mayor,
 * así que lo confirmado solo avanza: una respuesta que llega tarde no regresa la visita a un paso ni a una versión anterior.
 */
export function avanzar(visita: VisitaHoy, sabido: Vigentes): VisitaHoy {
  const registroVigenteId = masReciente(visita.registroVigenteId, sabido.registroVigenteId);
  const entregaVigenteId = masReciente(visita.entregaVigenteId, sabido.entregaVigenteId);
  return { ...visita, registroVigenteId, entregaVigenteId, estado: entregaVigenteId ? 'ENTREGADA' : registroVigenteId ? 'LEVANTADA' : 'LLEGADA' };
}

/** Une dos respuestas de las visitas de una tienda sin perder nada confirmado; el día y los plazos son los de la más reciente. */
export function fusionarVisitas(previas: VisitasHoy | undefined, nuevas: VisitasHoy): VisitasHoy {
  if (!previas) return nuevas;
  const [base, otra] = previas.ahora > nuevas.ahora ? [previas, nuevas] : [nuevas, previas];
  const conocidas = new Map([...otra.visitas, ...otra.diaAnterior.visitas].map((visita) => [visita.id, visita]));
  const delDia = (lista: VisitaHoy[], fecha: string) => {
    const faltan = [...conocidas.values()].filter((visita) => visita.fecha === fecha && !lista.some((item) => item.id === visita.id));
    return [...lista.map((visita) => avanzar(visita, conocidas.get(visita.id) ?? {})), ...faltan].sort((a, b) => a.numeroDelDia - b.numeroDelDia);
  };
  return replaceEqualDeep(previas, {
    ...base, visitas: delDia(base.visitas, base.fecha),
    diaAnterior: { ...base.diaAnterior, visitas: delDia(base.diaAnterior.visitas, base.diaAnterior.fecha) },
  });
}

/** De dos respuestas de la entrega de una visita, la más reciente. Si ya se supo que la corrigieron, no vuelve a ser la vigente. */
export function entregaMasReciente(previa: EntregaVigente | undefined, nueva: EntregaVigente): EntregaVigente {
  const antes = previa?.entrega;
  if (previa && antes && (!nueva.entrega || nueva.entrega.id < antes.id || (nueva.entrega.id === antes.id && !antes.vigente))) return previa;
  return replaceEqualDeep(previa, nueva);
}

/** Entrega vigente de una visita. La leen el encabezado y la captura, así que los dos cambian a la vez. */
export const entregaVigenteQuery = (clienteId: number, visitaId: number) => queryOptions({
  queryKey: ['entrega-visita', visitaId], queryFn: () => entregasApi.vigente(clienteId, visitaId),
  structuralSharing: (previa, nueva) => entregaMasReciente(previa as EntregaVigente | undefined, nueva as EntregaVigente),
});
