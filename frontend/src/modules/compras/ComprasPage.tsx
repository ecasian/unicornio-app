import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { PERIODOS, rangoDePeriodo, type Periodo } from '../reportes/periodos';
import { vistaPrevia } from './montos';
import { comprasApi, UNIDADES, unidadCorta, unidadesCompatibles, type Compra, type FiltrosCompras, type OpcionesCompras, type ProductoCompra, type TipoDescuento, type UnidadCompra } from '../../shared/api/compras';

const pesos = (valor: string | number) => Number(valor).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const cantidad = (valor: string) => Number(valor).toLocaleString('es-MX', { maximumFractionDigits: 3 });
const diasDelRango = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1;
const DECIMAL = (decimales: number) => new RegExp(`^\\d{1,8}(\\.\\d{0,${decimales}})?$`);
const campo = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3';

function etiquetaPeriodo(periodo: string, agrupacion: 'DIA' | 'MES') {
  const fecha = new Date(`${periodo}T12:00:00Z`);
  return agrupacion === 'DIA'
    ? new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(fecha)
    : new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(fecha);
}

function Tarjeta({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <section aria-label={titulo} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
    <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{titulo}</h2>
    {children}
  </section>;
}

function Tabla({ columnas, filas, vacio = 'Sin compras en el periodo.' }: { columnas: { titulo: string; derecha?: boolean }[]; filas: ReactNode[][]; vacio?: string }) {
  if (!filas.length) return <p className="px-4 py-3 text-sm text-slate-600">{vacio}</p>;
  return <div className="overflow-x-auto"><table className="w-full text-sm">
    <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>{columnas.map((c) => <th key={c.titulo} className={`px-4 py-2 font-medium ${c.derecha ? 'text-right' : ''}`}>{c.titulo}</th>)}</tr></thead>
    <tbody className="divide-y divide-slate-100">{filas.map((fila, i) => <tr key={i}>{fila.map((celda, j) => <td key={j} className={`px-4 py-2 ${columnas[j].derecha ? 'text-right tabular-nums' : ''}`}>{celda}</td>)}</tr>)}</tbody>
  </table></div>;
}

function RegistrarCompra({ opciones }: { opciones: OpcionesCompras }) {
  const client = useQueryClient();
  const activos = opciones.productos.filter((p) => p.activo);
  const [fecha, setFecha] = useState(opciones.hoy);
  const [proveedor, setProveedor] = useState('');
  const [clave, setClave] = useState('');
  const [cant, setCant] = useState('');
  const [unidad, setUnidad] = useState<UnidadCompra>('KILO');
  const [precio, setPrecio] = useState('');
  const [conDescuento, setConDescuento] = useState(false);
  const [tipoDescuento, setTipoDescuento] = useState<TipoDescuento>('PORCENTAJE');
  const [valorDescuento, setValorDescuento] = useState('');
  const [nota, setNota] = useState('');
  const [aviso, setAviso] = useState('');
  const producto = activos.find((p) => p.clave === clave);
  const esInsumo = producto?.tipo === 'INSUMO';

  const elegirProducto = (nueva: string) => {
    setClave(nueva);
    const p = activos.find((x) => x.clave === nueva);
    if (p) setUnidad(p.unidad);
  };
  const cantidadOk = esInsumo ? /^\d{1,8}$/.test(cant) && Number(cant) > 0 : DECIMAL(3).test(cant) && Number(cant) > 0;
  const precioOk = DECIMAL(4).test(precio);
  const descuentoOk = !conDescuento || (DECIMAL(2).test(valorDescuento) && Number(valorDescuento) > 0 && (tipoDescuento === 'MONTO' || Number(valorDescuento) <= 100));
  const montos = cantidadOk && precioOk ? vistaPrevia(Number(cant), Number(precio), conDescuento && descuentoOk ? tipoDescuento : null, Number(valorDescuento) || 0) : null;
  const errorDescuento = montos && montos.total < 0 ? 'El descuento no puede ser mayor al importe.' : null;
  const listo = Boolean(fecha && fecha <= opciones.hoy && proveedor.trim() && producto && cantidadOk && precioOk && descuentoOk && !errorDescuento);

  const registrar = useMutation({
    mutationFn: () => comprasApi.registrar({
      fecha, proveedor: proveedor.trim(), nota: nota.trim() || null, cantidad: Number(cant), unidad, precioUnitario: Number(precio),
      ...(producto!.tipo === 'INSUMO' ? { insumoId: producto!.id } : { materiaPrimaId: producto!.id }),
      ...(conDescuento ? { descuentoTipo: tipoDescuento, descuentoValor: Number(valorDescuento) } : {}),
    }),
    onSuccess: (compra) => {
      setAviso(`Compra registrada: ${cantidad(compra.cantidad)} ${unidadCorta(compra.unidad)} de ${compra.producto} por ${pesos(compra.total)}${compra.tipo === 'INSUMO' ? '; se sumó al inventario de insumos' : '; se sumó al inventario de materias primas'}.`);
      setClave(''); setCant(''); setPrecio(''); setConDescuento(false); setValorDescuento(''); setNota('');
      void client.invalidateQueries({ queryKey: ['compras'] });
      void client.invalidateQueries({ queryKey: ['inventario-insumos'] });
    },
  });
  const enviar = (e: FormEvent) => { e.preventDefault(); setAviso(''); if (listo) registrar.mutate(); };

  return <form aria-label="Registrar compra" onSubmit={enviar} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
    <h2 className="text-lg font-semibold">Registrar compra</h2>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className="grid min-w-0 gap-1 text-sm font-medium">Fecha<input aria-label="Fecha de la compra" type="date" value={fecha} max={opciones.hoy} onChange={(e) => setFecha(e.currentTarget.value)} className={campo} /></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Proveedor<input aria-label="Proveedor" list="proveedores-compra" value={proveedor} onChange={(e) => setProveedor(e.currentTarget.value)} placeholder="Lala, Central de Abastos…" maxLength={120} className={campo} /></label>
      <datalist id="proveedores-compra">{opciones.proveedores.map((p) => <option key={p} value={p} />)}</datalist>
      <label className="grid min-w-0 gap-1 text-sm font-medium sm:col-span-2">Producto
        <select aria-label="Producto" value={clave} onChange={(e) => elegirProducto(e.currentTarget.value)} className={campo}>
          <option value="">Elige un producto</option>
          <optgroup label="Materias primas">{activos.filter((p) => p.tipo === 'MATERIA_PRIMA').map((p) => <option key={p.clave} value={p.clave}>{p.nombre}</option>)}</optgroup>
          <optgroup label="Insumos (suman al inventario)">{activos.filter((p) => p.tipo === 'INSUMO').map((p) => <option key={p.clave} value={p.clave}>{p.nombre}</option>)}</optgroup>
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Cantidad<input aria-label="Cantidad" inputMode="decimal" value={cant} aria-invalid={cant !== '' && !cantidadOk} onChange={(e) => setCant(e.currentTarget.value.replace(',', '.'))} placeholder={esInsumo ? 'Piezas' : '0'} className={`${campo} aria-[invalid=true]:border-red-700`} /></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Unidad
        <select aria-label="Unidad" value={unidad} disabled={esInsumo} onChange={(e) => setUnidad(e.currentTarget.value as UnidadCompra)} className={`${campo} disabled:bg-slate-100`}>
          {UNIDADES.filter((u) => !producto || unidadesCompatibles(producto.unidad).includes(u.valor)).map((u) => <option key={u.valor} value={u.valor}>{u.nombre}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Precio por unidad<input aria-label="Precio por unidad" inputMode="decimal" value={precio} aria-invalid={precio !== '' && !precioOk} onChange={(e) => setPrecio(e.currentTarget.value.replace(',', '.'))} placeholder="$ por unidad" className={`${campo} aria-[invalid=true]:border-red-700`} /></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Nota (opcional)<input aria-label="Nota" value={nota} maxLength={500} onChange={(e) => setNota(e.currentTarget.value)} placeholder="Factura, observaciones…" className={campo} /></label>
    </div>
    {esInsumo && <p className="text-sm text-slate-600">Los insumos se compran en piezas y se suman al inventario de insumos de producción.</p>}
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={conDescuento} onChange={(e) => setConDescuento(e.currentTarget.checked)} className="size-4" />Tuvo descuento</label>
      {conDescuento && <>
        <fieldset className="flex gap-2" aria-label="Tipo de descuento">
          {([['PORCENTAJE', 'Porcentaje'], ['MONTO', 'Monto en pesos']] as const).map(([valor, texto]) => <label key={valor} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
            <input type="radio" name="tipo-descuento" checked={tipoDescuento === valor} onChange={() => setTipoDescuento(valor)} />{texto}
          </label>)}
        </fieldset>
        <label className="grid w-40 gap-1 text-sm font-medium">{tipoDescuento === 'PORCENTAJE' ? 'Descuento (%)' : 'Descuento ($)'}
          <input aria-label="Valor del descuento" inputMode="decimal" value={valorDescuento} aria-invalid={valorDescuento !== '' && !descuentoOk} onChange={(e) => setValorDescuento(e.currentTarget.value.replace(',', '.'))} className={`${campo} aria-[invalid=true]:border-red-700`} />
        </label>
      </>}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
      <p aria-label="Total de la compra" className="text-sm text-slate-700">
        {montos ? <>Importe {pesos(montos.subtotal)}{montos.descuento > 0 && <> · descuento −{pesos(montos.descuento)}</>} · <strong className="text-base text-slate-900">Total {pesos(montos.total)}</strong></> : 'Captura cantidad y precio para ver el total.'}
      </p>
      <button type="submit" disabled={!listo || registrar.isPending} className="min-h-11 rounded-lg bg-fuchsia-800 px-5 font-semibold text-white disabled:opacity-50">{registrar.isPending ? 'Guardando…' : 'Registrar compra'}</button>
    </div>
    {errorDescuento && <p role="alert" className="text-sm text-red-800">{errorDescuento}</p>}
    {registrar.error && <p role="alert" className="text-sm text-red-800">{registrar.error.message}</p>}
    {aviso && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{aviso}</p>}
  </form>;
}

function FilaCompra({ compra }: { compra: Compra }) {
  const client = useQueryClient();
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const cancelar = useMutation({
    mutationFn: () => comprasApi.cancelar(compra.id, motivo.trim()),
    onSuccess: () => { setCancelando(false); void client.invalidateQueries({ queryKey: ['compras'] }); void client.invalidateQueries({ queryKey: ['inventario-insumos'] }); },
  });
  const descuento = Number(compra.descuento) > 0 ? ` · descuento −${pesos(compra.descuento)}${compra.descuentoTipo === 'PORCENTAJE' ? ` (${Number(compra.descuentoValor)} %)` : ''}` : '';
  return <li className={`px-4 py-3 text-sm ${compra.cancelacion ? 'bg-slate-50 text-slate-500' : ''}`}>
    <div className="grid gap-1 sm:grid-cols-[6rem_minmax(0,1fr)_8rem_auto] sm:items-center sm:gap-3">
      <span className="text-slate-600">{compra.fecha}</span>
      <span className="min-w-0">
        <span className="font-medium text-slate-900">{cantidad(compra.cantidad)} {unidadCorta(compra.unidad)} de {compra.producto}</span>
        {compra.tipo === 'INSUMO' && <span className="ml-2 rounded bg-sky-100 px-2 text-xs font-semibold text-sky-900">Insumo</span>}
        <span className="block text-slate-600">{compra.proveedor} · {pesos(compra.precioUnitario)}/{unidadCorta(compra.unidad)}{descuento} · registró {compra.registro}</span>
        {compra.nota && <span className="block text-slate-500">{compra.nota}</span>}
      </span>
      <span className={`font-semibold tabular-nums sm:text-right ${compra.cancelacion ? 'line-through' : 'text-slate-900'}`}>{pesos(compra.total)}</span>
      <span>{!compra.cancelacion && !cancelando && <button type="button" onClick={() => setCancelando(true)} className="min-h-10 rounded-lg border border-slate-300 px-3 font-semibold">Cancelar</button>}</span>
    </div>
    {compra.cancelacion && <p className="mt-1 text-red-800">Cancelada por {compra.cancelacion.actor}: «{compra.cancelacion.motivo}»</p>}
    {cancelando && <div className="mt-2 flex flex-wrap items-end gap-2">
      <label className="grid min-w-64 flex-1 gap-1 font-medium">Motivo de la cancelación
        <input aria-label={`Motivo para cancelar la compra ${compra.id}`} value={motivo} maxLength={500} onChange={(e) => setMotivo(e.currentTarget.value)} placeholder="Se capturó dos veces…" className={campo} />
      </label>
      <button type="button" disabled={motivo.trim().length < 3 || cancelar.isPending} onClick={() => cancelar.mutate()} className="min-h-11 rounded-lg bg-red-700 px-4 font-semibold text-white disabled:opacity-50">Cancelar compra</button>
      <button type="button" onClick={() => setCancelando(false)} className="min-h-11 rounded-lg border border-slate-300 px-3 font-semibold">No cancelar</button>
      {cancelar.error && <p role="alert" className="w-full text-red-800">{cancelar.error.message}</p>}
    </div>}
  </li>;
}

const nombreProducto = (p: ProductoCompra) => `${p.nombre}${p.tipo === 'INSUMO' ? ' (insumo)' : ''}${p.activo ? '' : ' (inactivo)'}`;

/**
 * Compras de materias primas e insumos (solo administradores): registro con precio por unidad y
 * descuento opcional, historial con cancelación por motivo y reporte por periodo, producto,
 * proveedor y quién registró, con descarga en Excel y PDF.
 */
export function ComprasPage() {
  const opciones = useQuery({ queryKey: ['compras', 'opciones'], queryFn: comprasApi.opciones });
  const [periodo, setPeriodo] = useState<Periodo>('MES');
  const [rango, setRango] = useState<{ desde: string; hasta: string } | null>(null);
  const [producto, setProducto] = useState('');
  const [proveedor, setProveedor] = useState('');
  const [registroId, setRegistroId] = useState('');
  const datosOpciones = opciones.data;
  const hoy = datosOpciones?.hoy;
  const porDefecto = hoy ? rangoDePeriodo('MES', hoy) : null;
  const desde = rango?.desde ?? porDefecto?.desde ?? '';
  const hasta = rango?.hasta ?? porDefecto?.hasta ?? '';
  const dias = desde && hasta ? diasDelRango(desde, hasta) : 0;
  const errorRango = !desde || !hasta ? 'Elige las fechas.' : dias < 1 ? 'La fecha inicial debe ser anterior o igual a la final.' : dias > 366 ? 'El reporte abarca máximo un año.' : null;
  const filtros: FiltrosCompras = { desde, hasta, ...(producto ? { producto } : {}), ...(proveedor ? { proveedor } : {}), ...(registroId ? { registroId: Number(registroId) } : {}) };
  const reporte = useQuery({ queryKey: ['compras', 'reporte', JSON.stringify(filtros)], queryFn: () => comprasApi.reporte(filtros), enabled: Boolean(hoy) && !errorRango, placeholderData: keepPreviousData });

  const elegirPeriodo = (valor: Periodo) => {
    setPeriodo(valor);
    if (valor !== 'PERSONALIZADO' && hoy) setRango(rangoDePeriodo(valor, hoy));
  };
  const cambiarFecha = (campoFecha: 'desde' | 'hasta', valor: string) => { setPeriodo('PERSONALIZADO'); setRango({ desde, hasta, [campoFecha]: valor }); };
  const datos = reporte.data;

  return <section className="mx-auto max-w-7xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Compras</h1>
        <p className="mt-1 text-slate-600">Lo que se compra cada día: materias primas e insumos. Las compras no se borran; si hubo un error, se cancelan con un motivo.</p>
      </div>
      <div className="flex gap-2">
        {(['excel', 'pdf'] as const).map((formato) => errorRango || !hoy
          ? <span key={formato} aria-disabled="true" className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-4 font-semibold text-slate-400">{formato === 'excel' ? 'Descargar Excel' : 'Descargar PDF'}</span>
          : <a key={formato} href={comprasApi.descarga(filtros, formato)} download className="inline-flex min-h-11 items-center rounded-lg border border-fuchsia-200 bg-white px-4 font-semibold text-fuchsia-800 hover:bg-fuchsia-50">{formato === 'excel' ? 'Descargar Excel' : 'Descargar PDF'}</a>)}
      </div>
    </header>

    {opciones.isPending && <p role="status" className="text-slate-600">Cargando…</p>}
    {opciones.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">No se pudieron cargar las opciones. {opciones.error.message}</p>}
    {datosOpciones && <RegistrarCompra opciones={datosOpciones} />}

    {datosOpciones && <form aria-label="Filtros del reporte" onSubmit={(e) => e.preventDefault()} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-6">
      <label className="grid min-w-0 gap-1 text-sm font-medium lg:col-span-2">Periodo
        <select aria-label="Periodo" value={periodo} onChange={(e) => elegirPeriodo(e.currentTarget.value as Periodo)} className={campo}>
          {PERIODOS.map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Desde<input aria-label="Desde" type="date" value={desde} max={hoy} onChange={(e) => cambiarFecha('desde', e.currentTarget.value)} className={campo} /></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">Hasta<input aria-label="Hasta" type="date" value={hasta} max={hoy} onChange={(e) => cambiarFecha('hasta', e.currentTarget.value)} className={campo} /></label>
      <label className="grid min-w-0 gap-1 text-sm font-medium lg:col-span-2">Producto
        <select aria-label="Filtrar por producto" value={producto} onChange={(e) => setProducto(e.currentTarget.value)} className={campo}>
          <option value="">Todos</option>
          {datosOpciones.productos.map((p) => <option key={p.clave} value={p.clave}>{nombreProducto(p)}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium lg:col-span-3">Proveedor
        <select aria-label="Filtrar por proveedor" value={proveedor} onChange={(e) => setProveedor(e.currentTarget.value)} className={campo}>
          <option value="">Todos</option>
          {datosOpciones.proveedores.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium lg:col-span-3">Registró
        <select aria-label="Filtrar por quien registró" value={registroId} onChange={(e) => setRegistroId(e.currentTarget.value)} className={campo}>
          <option value="">Todos</option>
          {datosOpciones.registros.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
        </select>
      </label>
    </form>}

    {errorRango && datosOpciones && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{errorRango}</p>}
    {!errorRango && reporte.isPending && datosOpciones && <p role="status" className="text-slate-600">Calculando el reporte…</p>}
    {reporte.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
      <span>No se pudo generar el reporte. {reporte.error.message}</span>
      <button type="button" onClick={() => void reporte.refetch()} className="min-h-10 rounded-lg border border-red-200 px-3 text-sm font-semibold">Reintentar</button>
    </div>}

    {datos && !errorRango && <div className={`space-y-5 ${reporte.isFetching ? 'opacity-60' : ''}`}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {([['Total gastado', pesos(datos.resumen.total)], ['Compras', String(datos.resumen.compras)], ['Descuentos', pesos(datos.resumen.descuentos)], ['Canceladas', String(datos.resumen.canceladas.compras), pesos(datos.resumen.canceladas.total)]] as [string, string, string?][])
          .map(([titulo, valor, detalle]) => <div key={titulo} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">{titulo}</p>
            <p className="mt-1 text-xl font-semibold text-slate-900" aria-label={titulo}>{valor}</p>
            {detalle && <p className="text-xs text-slate-500">{detalle}</p>}
          </div>)}
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Tarjeta titulo="Por producto">
          <Tabla columnas={[{ titulo: 'Producto' }, { titulo: 'Cantidad', derecha: true }, { titulo: 'Precio promedio', derecha: true }, { titulo: 'Total', derecha: true }]}
            filas={datos.porProducto.map((p) => [`${p.nombre}${p.tipo === 'INSUMO' ? ' (insumo)' : ''}`, `${cantidad(p.cantidad)} ${unidadCorta(p.unidad)}`, `${pesos(p.precioPromedio)}/${unidadCorta(p.unidad)}`, pesos(p.total)])} />
        </Tarjeta>
        <Tarjeta titulo="Por proveedor">
          <Tabla columnas={[{ titulo: 'Proveedor' }, { titulo: 'Compras', derecha: true }, { titulo: 'Total', derecha: true }]} filas={datos.porProveedor.map((p) => [p.proveedor, p.compras, pesos(p.total)])} />
        </Tarjeta>
        <Tarjeta titulo={datos.filtros.agrupacion === 'DIA' ? 'Por día' : 'Por mes'}>
          <div className="max-h-96 overflow-y-auto">
            <Tabla columnas={[{ titulo: datos.filtros.agrupacion === 'DIA' ? 'Día' : 'Mes' }, { titulo: 'Compras', derecha: true }, { titulo: 'Total', derecha: true }]}
              filas={datos.porPeriodo.map((p) => [<span key={p.periodo} className="first-letter:uppercase">{etiquetaPeriodo(p.periodo, datos.filtros.agrupacion)}</span>, p.compras, pesos(p.total)])} />
          </div>
        </Tarjeta>
      </div>
      <Tarjeta titulo={`Compras del periodo (${datos.compras.total})`}>
        {!datos.compras.lista.length ? <p className="px-4 py-3 text-sm text-slate-600">Sin compras en el periodo.</p>
          : <ul aria-label="Compras del periodo" className="divide-y divide-slate-100">{datos.compras.lista.map((c) => <FilaCompra key={c.id} compra={c} />)}</ul>}
        {datos.compras.truncado && <p className="px-4 pb-3 text-xs text-slate-500">Se muestran las {datos.compras.lista.length} más recientes; el Excel las incluye todas.</p>}
      </Tarjeta>
    </div>}
  </section>;
}
