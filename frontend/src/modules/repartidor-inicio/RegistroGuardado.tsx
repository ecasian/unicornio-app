import { Link } from 'react-router';
import type { RegistroExistencias } from '../../shared/api/existencias';
import { diaDe, diaYMes } from './fechas';

const secundario = 'min-h-12 rounded-full border border-fuchsia-800 bg-white px-6 font-bold text-fuchsia-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800 disabled:opacity-50';

export function ContadoEnRegistro({ registro }: { registro: RegistroExistencias }) {
  return (
    <ul className="space-y-1" aria-label="Existencias contadas">
      {registro.detalles.map((detalle) => (
        <li key={`${detalle.saborId}:${detalle.presentacionId}`} className="flex flex-wrap justify-between gap-2">
          <span>{detalle.sabor.nombre} · {detalle.presentacion.nombre}</span>
          <span>Había <strong>{detalle.cantidad}</strong></span>
        </li>
      ))}
    </ul>
  );
}

type Props = {
  registro: RegistroExistencias;
  titulo: string;
  timezone: string;
  /** Día operativo de la visita. */
  fechaVisita: string;
  teniaPedido: boolean;
  corregible: boolean;
  onElegirOtra: () => void;
  onCorregir: () => void;
};

/** Levantamiento y el pedido que generó. Si ya lo corrigieron y no se pudo cargar el vigente, se muestra como versión anterior. */
export function RegistroGuardado({ registro, titulo, timezone, fechaVisita, teniaPedido, corregible, onElegirOtra, onCorregir }: Props) {
  const pedido = registro.pedidoProduccion;
  const anterior = registro.vigente === false;
  return (
    <div role="status" className={`rounded-2xl border p-5 ${anterior ? 'border-slate-300 bg-slate-50 text-slate-800' : 'border-green-200 bg-green-50 text-green-950'}`}>
      <p className="text-lg font-bold">{anterior ? 'Versión anterior: ya no es la que vale' : titulo}</p>
      {registro.corrigeRegistroExistenciasId && <p>Corrige el registro #{registro.corrigeRegistroExistenciasId}</p>}
      <p className="mt-2">Tienda: {registro.cliente.nombre}</p>
      <p>Repartidor: {registro.repartidor.nombre}</p>
      <p>Fecha y hora: {new Date(registro.createdAt).toLocaleString('es-MX', { timeZone: timezone })}</p>
      <p className="mb-3">Combinaciones registradas: {registro.detalles.length}</p>
      <ContadoEnRegistro registro={registro} />
      {anterior ? <p className="mt-4">Su pedido de producción ya no cuenta: vale el del conteo más reciente.</p> : pedido ? (
        <div className="mt-5 border-t border-green-300 pt-4">
          <p className="font-bold">{teniaPedido ? 'Pedido actualizado para producción' : 'Pedido de producción generado'}</p>
          <p className="mt-1 text-sm">Es lo que falta para llegar al objetivo. No confirma que ya se entregó.</p>
          <p className="mt-1">Pedido #{pedido.id}</p>
          <ul className="mt-3 space-y-2" aria-label="Cantidades a producir">
            {pedido.detalles.map((detalle) => (
              <li key={`${detalle.saborId}:${detalle.presentacionId}`} className="flex flex-wrap justify-between gap-2">
                <span>{detalle.sabor.nombre} · {detalle.presentacion.nombre}</span>
                <strong>{detalle.cantidadSolicitada} envases</strong>
              </li>
            ))}
          </ul>
          {diaDe(registro.createdAt, timezone) !== fechaVisita && (
            <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">Este pedido cuenta para el {diaYMes(fechaVisita)}, pero se guardó después de medianoche. <strong>Avisa a producción</strong>: es posible que ya haya revisado los pedidos de ese día.</p>
          )}
        </div>
      ) : <div className="mt-4 font-bold">{teniaPedido && <p>El pedido anterior fue sustituido.</p>}<p>Esta tienda no requiere producción.</p></div>}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button type="button" onClick={onElegirOtra} className={secundario}>Elegir otra tienda</button>
        <Link to="/" className="inline-flex min-h-12 items-center justify-center rounded-full bg-fuchsia-700 px-6 text-center font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-800">Volver al inicio</Link>
        {corregible && <button type="button" onClick={onCorregir} className={secundario}>Corregir existencias</button>}
      </div>
    </div>
  );
}
