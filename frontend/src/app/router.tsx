import { Route, Routes } from 'react-router';
import { ClientesPage } from '../modules/clientes/ClientesPage';
import { RepartidoresPage } from '../modules/repartidores/RepartidoresPage';
import { SaboresPage } from '../modules/catalogo/SaboresPage';
import { StockObjetivoPage } from '../modules/stock-objetivo/StockObjetivoPage';
import { RepartidorInicioPage } from '../modules/repartidor-inicio/RepartidorInicioPage';
import { ProduccionPage } from '../modules/produccion/ProduccionPage';
import { VisitasPage } from '../modules/admin-visitas/VisitasPage';
import { ConcentradoSucursalesPage } from '../modules/sucursales/ConcentradoSucursalesPage';
import { CapturaInventarioPage } from '../modules/inventario-sucursales/CapturaInventarioPage';
import { ConsultaInventarioPage } from '../modules/inventario-sucursales/ConsultaInventarioPage';
import { InventarioVivoPage } from '../modules/inventario-sucursales/InventarioVivoPage';
import { YogurtBasePage } from '../modules/yogurt-base/YogurtBasePage';
import { StockObjetivoSucursalPage } from '../modules/sucursales/StockObjetivoSucursalPage';
import { PropuestaAbastecimientoPage } from '../modules/propuesta-abastecimiento/PropuestaAbastecimientoPage';
import { AbastecimientoSucursalesPage } from '../modules/abastecimiento-sucursales/AbastecimientoSucursalesPage';
import { AdminUsersPage } from '../modules/autenticacion/AdminUsersPage';
import { AuditPage } from '../modules/autenticacion/AuditPage';
import { AuthenticatedLayout, HomePage, LoginPage, RouteNotFound } from './AuthPages';
import { ActivatePage } from '../modules/autenticacion/ActivatePage';
import { CierreComprobantePage, CierreQrPage } from '../modules/inventario-sucursales/CierreQrPage';
import { QrSheetsPage } from '../modules/inventario-sucursales/QrSheetsPage';
import { InventarioProduccionPage } from '../modules/traspasos/InventarioProduccionPage';
import { RecepcionTraspasosPage } from '../modules/traspasos/RecepcionTraspasosPage';
import { TraspasosPage } from '../modules/traspasos/TraspasosPage';
import { UbicacionesPage } from '../modules/ubicaciones/UbicacionesPage';
import { CortesPosPage } from '../modules/pos/CortesPosPage';
import { ProductosPosPage } from '../modules/pos/ProductosPosPage';
import { TerminalesPosPage } from '../modules/pos/TerminalesPosPage';

export function AppRouter() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/activar" element={<ActivatePage />} />
      <Route path="/cierre/comprobante" element={<CierreComprobantePage />} />
      <Route element={<AuthenticatedLayout />}>
      <Route path="/" element={<HomePage />} />
      <Route path="/repartidor" element={<RepartidorInicioPage />} />
      <Route path="/produccion" element={<ProduccionPage />} />
      <Route path="/produccion/abastecimiento-sucursales" element={<AbastecimientoSucursalesPage />} />
      <Route path="/produccion/base" element={<YogurtBasePage />} />
      <Route path="/produccion/inventario" element={<InventarioProduccionPage />} />
      <Route path="/produccion/traspasos" element={<TraspasosPage />} />
      <Route path="/recepcion/:sucursalId" element={<RecepcionTraspasosPage />} />
      <Route path="/admin/visitas" element={<VisitasPage />} />
      <Route path="/admin/ubicaciones" element={<UbicacionesPage />} />
      <Route path="/admin/pos/terminales" element={<TerminalesPosPage />} />
      <Route path="/admin/pos/productos" element={<ProductosPosPage />} />
      <Route path="/admin/pos/cortes" element={<CortesPosPage />} />
      <Route path="/sucursales" element={<ConcentradoSucursalesPage />} />
      <Route path="/sucursales/stock-objetivo" element={<StockObjetivoSucursalPage />} />
      <Route path="/sucursales/propuesta-abastecimiento" element={<PropuestaAbastecimientoPage />} />
      <Route path="/inventario-sucursales" element={<CapturaInventarioPage />} />
      <Route path="/cierre/:sucursalId/:turno" element={<CierreQrPage />} />
      <Route path="/inventario-sucursales/consulta" element={<ConsultaInventarioPage />} />
      <Route path="/inventario-sucursales/vivo" element={<InventarioVivoPage />} />
      <Route path="/admin/qr-sucursales" element={<QrSheetsPage />} />
      <Route path="/admin/clientes" element={<ClientesPage />} />
      <Route path="/admin/clientes/:clienteId/stock-objetivo" element={<StockObjetivoPage />} />
      <Route path="/admin/repartidores" element={<RepartidoresPage />} />
      <Route path="/admin/sabores" element={<SaboresPage />} />
      <Route path="/admin/usuarios" element={<AdminUsersPage />} />
      <Route path="/admin/auditoria" element={<AuditPage />} />
      <Route path="*" element={<RouteNotFound />} />
      </Route>
    </Routes>
  );
}
