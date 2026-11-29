import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { inventarioSucursalesApi } from '../../shared/api/inventario-sucursales';

export function QrSheetsPage() {
  const catalog = useQuery({ queryKey: ['inventario-sucursales', 'qr-catalog'], queryFn: inventarioSucursalesApi.captureCatalogs });
  async function download(branch: { id: number; nombre: string }) {
    const cards = await Promise.all((['MATUTINO', 'VESPERTINO'] as const).map(async (turno) => {
      const url = `${window.location.origin}/cierre/${branch.id}/${turno}`;
      const image = await QRCode.toDataURL(url, { width: 360, margin: 2, errorCorrectionLevel: 'M' });
      return `<article><h2>Cierre ${turno === 'MATUTINO' ? 'matutino' : 'vespertino'}</h2><img src="${image}" alt="QR ${turno}" /><p>${url}</p></article>`;
    }));
    const receptionUrl = `${window.location.origin}/recepcion/${branch.id}`;
    const receptionImage = await QRCode.toDataURL(receptionUrl, { width: 360, margin: 2, errorCorrectionLevel: 'M' });
    cards.push(`<article><h2>Recibir traspaso</h2><img src="${receptionImage}" alt="QR recepción" /><p>${receptionUrl}</p></article>`);
    const safeName = branch.nombre.replace(/[<>&"']/g, '').replace(/[^\p{L}\p{N} -]/gu, '');
    const html = `<!doctype html><html lang="es"><meta charset="utf-8"><title>QR de sucursal · ${safeName}</title><style>body{font-family:Arial,sans-serif;text-align:center;color:#172033}main{display:flex;flex-wrap:wrap;gap:1.5rem;justify-content:center}article{width:30%;min-width:14rem;border:2px solid #333;padding:1rem}img{max-width:100%}p{overflow-wrap:anywhere;font-size:12px}@media print{article{break-inside:avoid}}</style><h1>${safeName}</h1><p>Escanea el turno que vas a cerrar. La fecha se asigna al abrir el enlace.</p><main>${cards.join('')}</main></html>`;
    const objectUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = objectUrl; link.download = `cierre-${branch.id}.html`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  }
  return <section className="space-y-4"><h1 className="text-2xl font-bold">QR de sucursal: cierres y recepción</h1>
    <p>Descarga la hoja de la sucursal y ábrela para imprimir. La hoja trae un QR por turno para el cierre y uno para recibir traspasos. Los QR no contienen claves ni datos personales.</p>
    {catalog.isPending && <p role="status">Cargando sucursales…</p>}
    {catalog.error && <p role="alert">{catalog.error.message}</p>}
    <div className="grid gap-3 sm:grid-cols-2">{catalog.data?.sucursales.map((branch) => <article key={branch.id} className="rounded border bg-white p-4"><h2 className="font-semibold">{branch.nombre}</h2><button type="button" onClick={() => void download(branch)} className="mt-3 min-h-11 rounded bg-fuchsia-800 px-4 text-white">Descargar hoja con dos QR</button></article>)}</div>
  </section>;
}
