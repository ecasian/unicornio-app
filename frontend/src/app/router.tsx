import { Navigate, Route, Routes } from 'react-router';
import { ClientesPage } from '../modules/clientes/ClientesPage';
import { RepartidoresPage } from '../modules/repartidores/RepartidoresPage';
import { SaboresPage } from '../modules/catalogo/SaboresPage';
import { StockObjetivoPage } from '../modules/stock-objetivo/StockObjetivoPage';
import { RepartidorInicioPage } from '../modules/repartidor-inicio/RepartidorInicioPage';
import { ProduccionPage } from '../modules/produccion/ProduccionPage';
import { VisitasPage } from '../modules/admin-visitas/VisitasPage';
import { SucursalesCatalogoPage } from '../modules/sucursales/SucursalesCatalogoPage';
import { ConsultaInventarioPage } from '../modules/inventario-sucursales/ConsultaInventarioPage';
import { InventarioVivoPage } from '../modules/inventario-sucursales/InventarioVivoPage';
import { HorariosPage } from '../modules/sucursales/HorariosPage';
import { YogurtBasePage } from '../modules/yogurt-base/YogurtBasePage';
import { StockObjetivoSucursalPage } from '../modules/sucursales/StockObjetivoSucursalPage';
import { PropuestaAbastecimientoPage } from '../modules/propuesta-abastecimiento/PropuestaAbastecimientoPage';
import { AbastecimientoSucursalesPage } from '../modules/abastecimiento-sucursales/AbastecimientoSucursalesPage';
import { AdminUsersPage } from '../modules/autenticacion/AdminUsersPage';
import { AuditPage } from '../modules/autenticacion/AuditPage';
import { ErroresServidorPage } from '../modules/errores-servidor/ErroresServidorPage';
import { AuthenticatedLayout, HomePage, LoginPage, RouteNotFound } from './AuthPages';
import { ConfiguracionPage } from './ConfiguracionPage';
import { InventarioProduccionPage } from '../modules/traspasos/InventarioProduccionPage';
import { TraspasosPage } from '../modules/traspasos/TraspasosPage';
import { PedidosAnticipadosPage } from '../modules/pedidos-anticipados/PedidosAnticipadosPage';
import { UbicacionesPage } from '../modules/ubicaciones/UbicacionesPage';
import { QueProducirPage } from '../modules/que-producir/QueProducirPage';
import { CortesPosPage } from '../modules/pos/CortesPosPage';
import { CancelacionesRemotasPage } from '../modules/pos/CancelacionesRemotasPage';
import { DescuentosPosPage } from '../modules/pos/DescuentosPosPage';
import { EnVivoPage } from '../modules/pos/EnVivoPage';
import { ReporteVentasPage } from '../modules/reportes/ReporteVentasPage';
import { InsumosCatalogoPage } from '../modules/insumos/InsumosCatalogoPage';
import { InventarioInsumosPage } from '../modules/insumos/InventarioInsumosPage';
import { ComprasPage } from '../modules/compras/ComprasPage';
import { MateriasPrimasPage } from '../modules/compras/MateriasPrimasPage';
import { InventarioMateriasPrimasPage } from '../modules/compras/InventarioMateriasPrimasPage';
import { RecetasSaborizadoPage } from '../modules/compras/RecetasSaborizadoPage';
import { ProductosPosPage } from '../modules/pos/ProductosPosPage';
import { CategoriasPosPage } from '../modules/pos/CategoriasPosPage';
import { PromocionesPosPage } from '../modules/pos/PromocionesPosPage';
import { TerminalesPosPage } from '../modules/pos/TerminalesPosPage';

export function AppRouter() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AuthenticatedLayout />}>
      <Route path="/" element={<HomePage />} />
      <Route path="/repartidor" element={<RepartidorInicioPage />} />
      <Route path="/produccion" element={<ProduccionPage />} />
      <Route path="/produccion/que-producir" element={<QueProducirPage />} />
      <Route path="/produccion/abastecimiento-sucursales" element={<AbastecimientoSucursalesPage />} />
      <Route path="/produccion/base" element={<YogurtBasePage />} />
      <Route path="/produccion/inventario" element={<InventarioProduccionPage />} />
      <Route path="/produccion/traspasos" element={<TraspasosPage />} />
      <Route path="/produccion/pedidos-anticipados" element={<PedidosAnticipadosPage />} />
      <Route path="/admin/visitas" element={<VisitasPage />} />
      <Route path="/admin/ubicaciones" element={<UbicacionesPage />} />
      <Route path="/admin/pos/terminales" element={<TerminalesPosPage />} />
      <Route path="/admin/pos/productos" element={<ProductosPosPage />} />
      <Route path="/admin/pos/categorias" element={<CategoriasPosPage />} />
      <Route path="/admin/pos/promociones" element={<PromocionesPosPage />} />
      <Route path="/admin/pos/cortes" element={<CortesPosPage />} />
      <Route path="/sucursales/cancelaciones" element={<CancelacionesRemotasPage />} />
      <Route path="/sucursales/descuentos" element={<DescuentosPosPage />} />
      <Route path="/sucursales/en-vivo" element={<EnVivoPage />} />
      <Route path="/sucursales/reporte-ventas" element={<ReporteVentasPage />} />
      <Route path="/produccion/insumos" element={<InventarioInsumosPage />} />
      <Route path="/configuracion/insumos" element={<InsumosCatalogoPage />} />
      <Route path="/produccion/compras" element={<ComprasPage />} />
      <Route path="/configuracion/materias-primas" element={<MateriasPrimasPage />} />
      <Route path="/produccion/materias-primas" element={<InventarioMateriasPrimasPage />} />
      <Route path="/configuracion/recetas-saborizado" element={<RecetasSaborizadoPage />} />
      <Route path="/configuracion" element={<ConfiguracionPage />} />
      <Route path="/configuracion/sucursales" element={<SucursalesCatalogoPage />} />
      {/* El Concentrado de necesidades se retiró; su catálogo de sucursales vive en Configuración. */}
      <Route path="/sucursales" element={<Navigate to="/configuracion/sucursales" replace />} />
      <Route path="/sucursales/stock-objetivo" element={<StockObjetivoSucursalPage />} />
      <Route path="/sucursales/horarios" element={<HorariosPage />} />
      <Route path="/sucursales/propuesta-abastecimiento" element={<PropuestaAbastecimientoPage />} />
      <Route path="/inventario-sucursales/consulta" element={<ConsultaInventarioPage />} />
      <Route path="/inventario-sucursales/vivo" element={<InventarioVivoPage />} />
      <Route path="/admin/clientes" element={<ClientesPage />} />
      <Route path="/admin/clientes/:clienteId/stock-objetivo" element={<StockObjetivoPage />} />
      <Route path="/admin/repartidores" element={<RepartidoresPage />} />
      <Route path="/admin/sabores" element={<SaboresPage />} />
      <Route path="/admin/usuarios" element={<AdminUsersPage />} />
      <Route path="/admin/auditoria" element={<AuditPage />} />
      <Route path="/admin/errores-servidor" element={<ErroresServidorPage />} />
      <Route path="*" element={<RouteNotFound />} />
      </Route>
    </Routes>
  );
}
