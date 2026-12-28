import { request } from './request';

export type DetalleEntrega = { saborId: number; presentacionId: number; entregado: number; merma: number };

export type EntregaVisita = {
  id: number;
  visitaClienteId: number;
  corrigeEntregaId: number | null;
  createdAt: string;
  vigente: boolean;
  /** Lo entregado salió del inventario de producción: una corrección ajusta la diferencia. */
  descuentaProduccion?: boolean;
  detalles: (DetalleEntrega & { sabor: string; presentacion: string })[];
};

/** Respuesta al guardar. `repetida`: el sistema ya la tenía con esta misma clave. */
export type EntregaRecibida = EntregaVisita & { repetida?: boolean; registroVigenteId?: number | null };

type Envio = { repartidorId: number; detalles: DetalleEntrega[]; claveSolicitud: string };
const publicar = (ruta: string, envio: Envio) => request<EntregaRecibida>(ruta, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envio),
});

export const entregasApi = {
  vigente: (clienteId: number, visitaId: number) =>
    request<{ entrega: EntregaVisita | null }>(`/clientes/${clienteId}/visitas/${visitaId}/entrega`),
  /** Solo crea: si la visita ya tiene entrega, el servidor responde con la vigente y no la cambia. */
  registrar: (clienteId: number, visitaId: number, envio: Envio) => publicar(`/clientes/${clienteId}/visitas/${visitaId}/entrega`, envio),
  /** Corrige la versión que la persona vio. */
  corregir: (clienteId: number, visitaId: number, entregaId: number, envio: Envio) =>
    publicar(`/clientes/${clienteId}/visitas/${visitaId}/entrega/${entregaId}/correcciones`, envio),
};
