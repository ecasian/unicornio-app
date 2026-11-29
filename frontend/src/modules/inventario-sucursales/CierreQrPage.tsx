import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { inventarioSucursalesApi, type TurnoInventario } from '../../shared/api/inventario-sucursales';
import { CapturaInventarioPage } from './CapturaInventarioPage';

export type Closure = { sucursalId: number; sucursal: string; fecha: string; turno: TurnoInventario; timezone: string };

export function CierreQrPage() {
  const { sucursalId, turno } = useParams();
  if (!/^\d+$/.test(sucursalId ?? '') || !['MATUTINO', 'VESPERTINO'].includes(turno ?? '')) return <p role="alert">El QR no identifica un cierre válido</p>;
  return <CierreQrContent key={`${sucursalId}/${turno}`} sucursalId={Number(sucursalId)} turno={turno as TurnoInventario} />;
}

function CierreQrContent({ sucursalId, turno }: { sucursalId: number; turno: TurnoInventario }) {
  const [closure, setClosure] = useState<Closure | null>(null);
  const [error, setError] = useState('');
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void inventarioSucursalesApi.openClosure(sucursalId, turno).then(setClosure).catch((reason: Error) => setError(reason.message));
  }, [sucursalId, turno]);
  if (error) return <section role="alert" className="rounded border border-red-300 bg-red-50 p-5"><h1 className="text-xl font-semibold">No se pudo abrir el cierre</h1><p>{error}</p><Link to="/" className="mt-3 block text-fuchsia-800 underline">Volver al inicio</Link></section>;
  if (!closure) return <p role="status">Abriendo el cierre del QR…</p>;
  return <CapturaInventarioPage closure={closure} />;
}

export function CierreComprobantePage() {
  const location = useLocation();
  const receipt = location.state as { sucursal?: string; turno?: string; confirmadoAt?: string } | null;
  if (!receipt?.sucursal || !receipt.turno || !receipt.confirmadoAt) return <main className="p-6"><h1>Comprobante no disponible</h1><Link to="/login">Iniciar sesión</Link></main>;
  return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><section role="status" className="w-full max-w-md rounded-xl border border-emerald-200 bg-white p-6 shadow-sm"><h1 className="text-2xl font-bold text-emerald-900">Turno confirmado</h1><p className="mt-3">Sucursal: {receipt.sucursal}</p><p>Turno: {receipt.turno}</p><p>Hora: {new Date(receipt.confirmadoAt).toLocaleString('es-MX')}</p><p className="mt-3 text-sm">La sesión se cerró. Este navegador sigue autorizado para el siguiente turno.</p><Link to="/login" className="mt-4 inline-flex min-h-11 items-center rounded bg-fuchsia-800 px-4 text-white">Terminar</Link></section></main>;
}
