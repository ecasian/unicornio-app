import { request } from './request';

export type DetalleEntrega = { saborId: number; presentacionId: number; entregado: number; merma: number };

export type EntregaVisita = {
  id: number;
  visitaClienteId: number;
  corrigeEntregaId: number | null;
  createdAt: string;
  vigente: boolean;
  detalles: (DetalleEntrega & { sabor: string; presentacion: string })[];
};

export const entregasApi = {
  vigente: (clienteId: number, visitaId: number) =>
    request<{ entrega: EntregaVisita | null }>(`/clientes/${clienteId}/visitas/${visitaId}/entrega`),
  registrar: (clienteId: number, visitaId: number, repartidorId: number, detalles: DetalleEntrega[]) =>
    request<EntregaVisita>(`/clientes/${clienteId}/visitas/${visitaId}/entrega`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repartidorId, detalles }),
    }),
};
