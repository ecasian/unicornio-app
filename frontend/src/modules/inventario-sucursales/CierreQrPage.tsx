import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useOutletContext, useParams } from 'react-router';
import type { AuthUser } from '../../shared/api/auth';
import { ubicacionSiRequiere } from '../../shared/ubicacion';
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
  const user = useOutletContext<AuthUser | undefined>();
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void ubicacionSiRequiere(user).then((ubicacion) => inventarioSucursalesApi.openClosure(sucursalId, turno, ubicacion)).then(setClosure).catch((reason: Error) => setError(reason.message));
  }, [sucursalId, turno, user]);
  if (error) return <section role="alert" className="rounded border border-red-300 bg-red-50 p-5"><h1 className="text-xl font-semibold">No se pudo abrir el cierre</h1><p>{error}</p><Link to="/" className="mt-3 block text-fuchsia-800 underline">Volver al inicio</Link></section>;
  if (!closure) return <p role="status">Comprobando que estás en la sucursal y abriendo el cierre…</p>;
  return <CapturaInventarioPage closure={closure} />;
}

export type CierreRecibo = { sucursal: string; turno: string; fecha?: string; confirmadoAt: string; detalles?: { sabor: string; litros: string }[] };
const RECIBO_KEY = 'unicornio:ultimo-cierre';

function leerRecibo(state: unknown): CierreRecibo | null {
  const candidate = state as Partial<CierreRecibo> | null;
  if (candidate?.sucursal && candidate.turno && candidate.confirmadoAt) {
    try { sessionStorage.setItem(RECIBO_KEY, JSON.stringify(candidate)); } catch { /* el recibo sigue visible sin almacenamiento */ }
    return candidate as CierreRecibo;
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(RECIBO_KEY) ?? 'null') as Partial<CierreRecibo> | null;
    return saved?.sucursal && saved.turno && saved.confirmadoAt ? saved as CierreRecibo : null;
  } catch { return null; }
}

export function CierreComprobantePage() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const [receipt] = useState(() => leerRecibo(location.state));
  // La confirmación revoca la sesión; se limpia la caché aquí, fuera del layout autenticado, para que
  // ninguna consulta de sesión responda 401 y redirija al login antes de mostrar el comprobante.
  useEffect(() => { queryClient.clear(); }, [queryClient]);
  if (!receipt) return <main className="p-6"><h1>Comprobante no disponible</h1><Link to="/login">Iniciar sesión</Link></main>;
  return <main className="grid min-h-screen place-items-center bg-slate-50 p-4">
    <section role="status" className="w-full max-w-md rounded-xl border border-emerald-200 bg-white p-6 shadow-sm">
      <h1 className="text-2xl font-bold text-emerald-900">Turno confirmado</h1>
      <p className="mt-3">Sucursal: {receipt.sucursal}</p>
      <p>Turno: {receipt.turno}{receipt.fecha ? ` · ${receipt.fecha}` : ''}</p>
      <p>Hora: {new Date(receipt.confirmadoAt).toLocaleString('es-MX')}</p>
      {receipt.detalles?.length ? <ul className="mt-3 divide-y rounded border text-sm">
        {receipt.detalles.map(({ sabor, litros }) => <li key={sabor} className="flex justify-between gap-3 px-3 py-2"><span>{sabor}</span><span className="font-semibold">{litros} L</span></li>)}
      </ul> : null}
      <p className="mt-3 text-sm">La sesión se cerró. Este navegador sigue autorizado para el siguiente turno.</p>
      <Link to="/login" className="mt-4 inline-flex min-h-11 items-center rounded bg-fuchsia-800 px-4 text-white">Terminar</Link>
    </section>
  </main>;
}
