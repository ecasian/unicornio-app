# Proyecto Unicornio

## Objetivo

Construir un sistema modular para controlar clientes externos,
existencias y pedidos de producción de Yogurt Unicornio.

El desarrollo debe realizarse incrementalmente.
No construir características fuera del alcance solicitado.

## Principios

- Arquitectura modular.
- Aplicación web con frontend y backend separados, API REST y PostgreSQL.
- No implementar un ERP.
- No implementar un POS.
- No agregar funcionalidades futuras sin autorización.
- Mantener código sencillo, mantenible y tipado.
- Validar cada módulo antes de continuar con el siguiente.
- No duplicar lógica entre vistas.

## Roles del MVP

### Administrador

Puede:

- crear clientes
- editar clientes
- activar y desactivar clientes
- definir stock objetivo
- configurar `manejaMedioLitro` por cliente
- crear, editar, activar y desactivar sabores
- gestionar el catálogo simple de repartidores activos e inactivos
- consultar las presentaciones iniciales de 1 litro y 1/2 litro
- consultar existencias
- consultar pedidos a producción
- consultar bitácora de movimientos
- consultar el historial de llegadas por fecha, cliente y repartidor
- registrar compras de materias primas e insumos y consultar sus reportes (ver «Compras»)

### Repartidor

Puede:

- seleccionar manualmente un repartidor activo al entrar a la vista
- seleccionar cliente
- registrar existencias
- consultar stock objetivo
- registrar su llegada antes del levantamiento

En slices posteriores podrá corregir existencias mediante un nuevo registro
versionado si hubo un error. El pedido de producción se generará
automáticamente a partir del levantamiento vigente.

Las vistas representan flujos de trabajo, no permisos de seguridad.
El MVP original no autenticaba; el slice `feat/auth-rbac-audit` agrega usuarios
internos, sesiones y autorización en backend. La selección manual del repartidor
se conserva en la vista, pero una cuenta con rol `REPARTIDOR` solo puede operar
con el `Repartidor` ligado a su usuario.

## Repartidores

Existe un catálogo simple `Repartidor` con únicamente `id`, `nombre`,
`activo`, `createdAt` y `updatedAt`.
La vista Repartidor requiere seleccionar un repartidor activo antes de registrar
la llegada o existencias. Su ID se conserva en visitas, registros y movimientos.
No eliminar repartidores físicamente.

## Visitas a tiendas externas

Una visita se identifica por tienda, repartidor, día local (`BUSINESS_TIMEZONE`) y número dentro del día
(`VisitaCliente.fechaLocal` y `numeroDelDia`, con índice único). Repetir una llegada por recarga, reconexión, doble toque o
respuesta perdida devuelve la visita ya registrada; nunca crea otra. Una segunda visita legítima el mismo día se registra
pidiendo de forma explícita el número siguiente y solo si la anterior ya tiene levantamiento. Todas se conservan. El
avance (llegada, levantada, entregada) se deriva del levantamiento y la entrega vigentes; no se guarda. El repartidor
recupera el avance de hoy con `GET /api/clientes/:id/visitas/hoy` (permiso `reparto:operate`; una cuenta `REPARTIDOR`
solo consulta sus propias visitas). Una visita sin terminar se continúa de madrugada (DN-4, abajo). La pantalla no usa el
almacenamiento del navegador para el avance: lleva la tienda en la dirección, retoma sola la última visita en su paso
pendiente y distingue «Retomar visita» de «Registrar otra visita», que pide confirmación. Ninguna actualización cierra ni
reemplaza una captura con cantidades, y salir de ella pide confirmar. Sin respuesta, un guardado queda «por verificar»: se
consulta al servidor por su clave, solo se confirma si está guardado y nunca se reenvía solo. Si ya hay otra versión, la
pantalla compara lo escrito con lo guardado y no cambia nada: corregir exige elegirlo y después guardarlo; con cantidades iguales
explica que ya estaban registradas, sin atribuirlas a nadie. Si el conteo cambia durante la entrega se avisa y se puede registrar
lo entregado. El encabezado y la captura muestran siempre el mismo avance: lo
confirmado de una visita solo avanza y una respuesta que llega tarde no lo regresa (`repartidor-inicio/avance.ts`); si no se puede
cargar la versión vigente, la anterior se presenta como tal. Lo enfocado nunca queda detrás de la cabecera ni de la barra inferior, y
al cerrar un aviso o cambiar de paso el foco no regresa al inicio de la página (`shared/foco.ts`). Las visitas anteriores a
estas columnas las conservan en nulo y se numeran por su hora de llegada, sin modificarlas.

Capturas idempotentes: el levantamiento, la entrega y sus correcciones aceptan `claveSolicitud` (UUID v4 que genera la pantalla por
cada intención de guardar, único en `RegistroExistencias` y `EntregaVisita`). Repetirla con el mismo contenido (operación, tienda,
visita, repartidor, versión y cantidades, sin importar el orden) devuelve 200 con lo ya guardado, aunque se haya corregido después o
venciera el plazo; con otro contenido responde 409 sin datos. La clave reconoce reintentos y la versión esperada impide sustituir lo
que la persona no vio: son independientes. `GET /api/clientes/:id/visitas/:visitaId/solicitudes/:clave` responde `GUARDADA` o
`SIN_CONFIRMAR`; esto último no prueba que falló (la escritura puede seguir en proceso) y solo es seguro reintentar con la misma
clave. Los conflictos llevan `codigo` y la versión vigente. Sin clave (pantallas anteriores) se acepta por ahora solo crear lo que
no existe y corregir existencias; cómo retirarlo está en `docs/ARCHITECTURE.md`. Una corrección pertenece a la misma visita que lo
que corrige (trigger). La auditoría guarda por cada versión quién la registró (`actorUsuarioId`) y el repartidor de la visita.

Continuidad de madrugada (DN-4): el levantamiento o la entrega que le falten a una visita iniciada antes de medianoche se
registran hasta las 06:00 del día siguiente en `BUSINESS_TIMEZONE`, siempre con la hora del servidor al guardar: las
05:59:59.999 cuentan y las 06:00:00.000 ya no (`backend/src/modules/visitas/plazo-visita.ts`). La visita conserva su
`fechaLocal`, su número y el día de su pedido; el levantamiento, la entrega y sus movimientos guardan su instante real. Solo
alcanza a lo pendiente: una entrega ya registrada se corrige únicamente el día de la visita y el levantamiento conserva su
regla de corrección. `visitas/hoy` devuelve aparte las visitas del día anterior (`diaAnterior`, con su `limite`), también
vencidas, para explicar qué quedó sin terminar; nunca se borran. `numeroDelDia` viaja con su `fecha`: repetir después de
medianoche una llegada de anoche devuelve la misma visita, y si nunca se guardó responde 409; no se crea otra. Durante la
madrugada se puede registrar una visita nueva de hoy de forma explícita. Un pedido de madrugada se agrega al día original sin
modificar los que ya existían; avisar a producción o separarlo cuando ese día ya se planificó depende de DN-2 (PR 6).

## Clientes

Cada cliente representa una tienda externa.

Campos iniciales:

- nombre
- celular (opcional; solo nombre y dirección son obligatorios)
- dirección
- manejaMedioLitro
- activo

En el ERP el catálogo se llama «Tiendas Externas».

No existe relación cliente -> sucursal.
No eliminar clientes físicamente. Usar `activo` para desactivarlos.
No implementar la acción "Eliminar cliente" de los mockups.

## Sucursales

Unicornio tiene cinco sucursales propias.

Los dueños autorizaron el módulo de sucursales: catálogo, stock objetivo,
horarios de turno, conteos de inventario de apertura y cierre en la tablet de la
sucursal (fase 6 del POS), propuestas de abastecimiento, traspasos de producción a
sucursal recibidos en la tablet, historial de traspasos de la sucursal en la tablet (sin saldos de
inventario), inventario de yogurt en tiempo real (fase 5 del
POS), pedidos anticipados (fase 7 del POS), mínimo y máximo de yogurt e insumos por sucursal
e inventario de hielitos, cereales y extras (ver «Insumos»). Cualquier funcionalidad nueva de sucursal fuera de esa lista requiere
autorización explícita.

El cierre por QR, las invitaciones y los equipos personales de las empleadas se
retiraron antes de operar (fase 6): cada sucursal tendrá su tablet. Sus tablas e
historial se conservan; no tienen pantallas ni rutas.

## Inventario de producción y traspasos

Producción lleva su propio inventario de producto terminado en litros por
sabor. Arranca con un conteo físico inicial por sabor; cada conteo posterior
registra la diferencia contra el saldo del sistema. El saborizado
(acondicionamiento de YogurtBase) suma automáticamente los litros obtenidos.

Un traspaso de producción a sucursal se arma por sabor en cubetas de 10, 6 o
4 L, o en litros sueltos para sabores que una sucursal vende poco; también puede
llevar insumos en piezas (ver «Insumos»). Al enviarlo
se descuenta de producción; no se envía más de lo que hay. La empleada de turno
lo recibe en la tablet de la sucursal con su PIN y registra la cantidad realmente
recibida (requiere internet), cuando quiera; mientras haya traspasos en camino la
tablet muestra "Tienes un traspaso por aceptar" (sin bloquear la caja); a la
sucursal solo se le acredita lo recibido. La nota es opcional (en el ERP y en la
tablet aparece al marcar «Agregar nota»), salvo que lo recibido difiera de lo enviado:
entonces el servidor exige una nota de 3 a 500 caracteres. La tablet consulta el
historial de traspasos de su sucursal (`GET /api/pos/terminal/traspasos/historial`,
máximo 31 días, 7 por defecto) en todos sus estados, con quién envió y recibió, la
fecha y el turno de recepción (según el horario vigente de la sucursal) y un filtro
«solo los míos»; nunca muestra saldos ni conteos esperados, para no romper el conteo a
ciegas. Si difiere de lo enviado, el traspaso
queda con diferencia pendiente y solo `ADMIN_GENERAL` lo resuelve con una nota:
ajustando producción a lo recibido o registrando la diferencia como pérdida.
Un traspaso solo se cancela mientras está en camino (no recibido), con motivo
obligatorio, por `ADMIN_GENERAL` o por quien lo envió; sus litros regresan a
producción. No se envían traspasos hasta que producción registre su conteo
inicial; los saborizados previos no se acreditan por separado.
Las entregas a tiendas externas descuentan del inventario de producción (ver «Predicción de ventas»).

## Insumos

Los dueños autorizaron el control de insumos por fases. Fase A (autorizada): catálogo de
insumos (`Insumo`: envases, vasos, tapas, cucharas, servilletas, etiquetas, cintas, bolsas…)
que dan de alta los administradores; todo se cuenta en piezas y `piezasPorPaquete` es solo la
presentación de entrega. No se borran: se desactivan. Producción lleva su inventario de
insumos en piezas: libro append-only `MovimientoInsumoProduccion` (trigger; el saldo es la
suma) que arranca con un conteo físico inicial; después, compras de insumos (ver «Compras»;
requieren el conteo inicial) y conteos físicos que registran la diferencia contra el
sistema. Los conteos exigen estar en producción, con la misma regla de presencia del yogurt
(`ADMIN_GENERAL` opera desde cualquier lugar). La «entrada del proveedor» se retiró: sus
movimientos `ENTRADA` se conservan en el historial. Si el saldo
de un insumo activo baja de `Insumo.minimoProduccion`, el inicio muestra el pendiente
«insumos bajo el mínimo» a quien tiene `insumos:manage`. Cada sucursal tiene mínimo y máximo
de piezas por insumo (`StockObjetivoInsumoSucursal`) y el stock objetivo de yogurt suma un
mínimo en litros (`StockObjetivoSucursal.minimoLitros`, nulo = sin mínimo; el máximo es
`litros`); los configura cualquier administrador. Permisos `insumos:read` e `insumos:manage`
(solo `ADMIN_GENERAL`).

Fase B1 (autorizada): receta de insumos por producto del POS (`RecetaInsumoProducto`, piezas por
unidad vendida, `pos:manage` la edita en Productos; los insumos libres como servilletas, cintas y
bolsas de camiseta no van en receta). Cada sucursal lleva los insumos activos con mínimo y máximo
configurados; la tablet los recibe en su catálogo y en cada cierre de turno, después del conteo de
yogurt, los cuenta a ciegas en piezas (`ConteoInsumoSucursal`, uno por turno). En línea el corte
exige todos; desde la cola sin internet se acepta lo que la tablet contó (sin inactivos ni
faltantes). Libro append-only `MovimientoInsumoSucursal` (trigger), con las reglas del libro de
yogurt: arranca con el primer conteo de insumos (`CONTEO_INICIAL`); `VENTA` descuenta la receta de
cada renglón (regalos incluidos) con la hora de la tablet, `CANCELACION_VENTA` regresa lo
descontado y cada cierre registra `AJUSTE_CONTEO` = contado − saldo teórico (también cero). Se
permite saldo negativo; nunca se bloquea una venta. Los pedidos anticipados no descuentan insumos.
El ERP muestra los insumos de cada sucursal en el inventario en vivo (contado, vendido, cancelado,
ajuste, saldo y si está en el mínimo).

Fase B2 (autorizada): un traspaso de producción a sucursal puede llevar insumos en piezas
(`DetalleTraspasoInsumo`), solos o junto con yogurt y pedidos. Al enviarlo se descuentan del inventario
de insumos de producción (`TRASPASO_SALIDA`; requiere el conteo inicial de insumos y no se envía más
del saldo; un traspaso solo de insumos no exige el conteo inicial de yogurt). La tablet registra las
piezas recibidas de cada insumo con las mismas reglas del yogurt: si difiere, nota obligatoria y queda
con diferencia; a la sucursal solo se le acredita lo recibido (`TRASPASO_RECIBIDO` en su libro de
insumos). Resolver ajustando producción regresa lo no recibido (`AJUSTE_TRASPASO`) y cancelar un
traspaso en camino regresa todas las piezas (`CANCELACION_TRASPASO`). El historial de la tablet
muestra los insumos sin saldos.

Fase B3 (autorizada): la propuesta de abastecimiento compara el conteo de cierre del turno vespertino del día
anterior (yogurt y, del mismo turno de caja, insumos) contra el mínimo y el máximo de la sucursal. Lo que está en el
mínimo o debajo (o sin mínimo configurado) se propone hasta el máximo; lo que solo está debajo del máximo aparece como
opcional, precargado en cero. Los insumos se proponen en paquetes completos hacia arriba (`piezasPorPaquete`) y quedan
en `DetallePropuestaInsumo`; sin conteo de insumos el renglón queda SIN DATOS y confirmar exige capturar las piezas (o
0) de cada insumo activo. Cambiar el mínimo, el máximo, la presentación o el conteo vuelve obsoleta la propuesta. Al armar un
traspaso, producción ve lo aprobado de hoy para la sucursal (`GET /api/propuestas-abastecimiento/aprobada`, permiso
`traspasos:manage`; última versión confirmada y vigente) y con «Cargar lo aprobado» lo precarga en cubetas de 10, 6 y
4 L, el resto en litros sueltos hacia arriba, y los insumos en paquetes y piezas; se ajusta antes de enviar. El
abastecimiento aprobado suma también los insumos.

Fase C (autorizada): requisiciones extraordinarias. La empleada las levanta en la tablet con su PIN (requiere
internet; idempotente por `uuid`): yogurt en litros por sabor de su surtido e insumos activos que lleva la sucursal, en
piezas, con nota opcional (`RequisicionSucursal`; sus renglones no se modifican, trigger). Puede haber varias abiertas.
La cancela, mientras está abierta, quien la hizo en la tablet o un administrador en el ERP con motivo
(`requisiciones:cancel`). Producción las ve en Traspasos (`requisiciones:read`: `ADMIN_GENERAL` y
`OPERADOR_PRODUCCION`) y las atiende marcándolas en el traspaso a esa sucursal («Cargar lo pedido» precarga cubetas y
paquetes); un traspaso puede surtir varias. Si surte menos de lo pedido (sumando las requisiciones, por sabor e insumo),
quedan atendidas parcialmente y la nota del traspaso es obligatoria; si no, atendidas. Cancelar el traspaso en camino
las regresa a abiertas. La tablet consulta las de su sucursal (abiertas y de los últimos 31 días) sin saldos. Avisos
por mínimo: el inicio del ERP muestra, a quien envía traspasos (`traspasos:manage`), las requisiciones abiertas y las
sucursales con algún sabor (con mínimo configurado) o insumo en su mínimo o debajo según el inventario en vivo (solo
libros ya iniciados); el inventario en vivo lo marca por sucursal y por sabor. La tablet no muestra estos avisos (conteo
a ciegas).

Hielitos, cereales y extras (autorizado): el catálogo de insumos lleva una clase (`Insumo.clase`: `INSUMO`, `HIELITO`,
`CEREAL`, `EXTRA`; en el ERP, «Insumos y artículos»). Los hielitos se llevan por sabor (`Insumo.saborId`, uno por sabor);
la clase y el sabor no cambian después de crearse. Usan todo lo de las fases B1 a C (mínimo y máximo por sucursal, conteo a
ciegas en el cierre agrupado por clase, libro de la sucursal, traspasos, propuesta y requisiciones), pero producción no lleva
su inventario: no se cuentan ni se compran en producción, no llevan mínimo de producción y un traspaso los envía y los
resuelve o cancela sin movimientos de producción ni conteo inicial de insumos (no hay tope de saldo). La venta de un producto
marcado como hielito (`ProductoPos.esHielito`) descuenta una pieza del hielito de su sabor (en mitad y mitad, el primero); los hielitos no van en
receta. Cereales y extras se descuentan por la receta del producto (1 pieza del artículo). El cereal que empaca una sucursal
llega a las demás pasando por producción.

## Compras

Los dueños autorizaron el registro de compras. Solo los administradores (`ADMIN_GENERAL`, permisos
`compras:read` y `compras:manage`) registran compras y ven sus reportes
(`/produccion/compras`, `/api/compras`). Catálogo `MateriaPrima` (leche, azúcar y cada fruta por
tipo) con la unidad en que se lleva su inventario (no cambia cuando ya tiene movimientos); no se borra: se
desactiva (`/configuracion/materias-primas`). Unidades: kilo, gramo, pieza y litro.

Cada `Compra` lleva fecha (hoy o hasta un año atrás), proveedor (texto libre con sugerencias de los ya
usados), nota opcional, un producto (una materia prima o un insumo activo), cantidad, unidad y precio por
unidad; opcionalmente un descuento por porcentaje (hasta 100 %) o por monto (no mayor al importe). El
servidor calcula subtotal = cantidad × precio, descuento y total, en centavos. Las compras no se modifican
ni se borran (trigger): se cancelan con motivo (`CancelacionCompra`).

Todo lo que se compra se registra aquí y suma a su inventario. Un insumo se compra en piezas enteras y suma
al inventario de insumos de producción (`COMPRA`); su cancelación las resta (`CANCELACION_COMPRA`) y se
rechaza si dejaría el saldo negativo. Una materia prima se compra en su unidad (kilos y gramos se convierten
entre sí; litros y piezas no se mezclan) y suma al inventario de materias primas.

Inventario de materias primas de producción (`/produccion/materias-primas`, `GET /api/materias-primas/inventario`):
libro append-only `MovimientoMateriaPrima` (trigger; el saldo es la suma) que arranca en cero, sin conteo inicial
obligatorio. Suma con cada compra (`COMPRA`; su cancelación la resta, `CANCELACION_COMPRA`), descuenta la leche de
cada lote de YogurtBase (`LOTE_YOGURT_BASE`) y la receta de cada saborizado (`SABORIZADO`), y se ajusta con conteos
físicos (`ConteoMateriaPrima`, `CONTEO` = contado − sistema). Se permite saldo negativo: el consumo nunca bloquea la
producción. Cada lote de YogurtBase registra la leche usada (una materia prima en litros), los litros de YogurtBase y los
kilos de natas obtenidos; `GET /api/yogurt-base/rendimiento` (permiso `produccion:read`) los suma por día de elaboración
con el rendimiento (YogurtBase ÷ leche). El cucharón de yogurt de la producción anterior no se registra. Receta fija de
saborizado por sabor (`RecetaSaborizado`, cantidad de cada materia prima por litro saborizado obtenido;
`/configuracion/recetas-saborizado`). Ver el inventario requiere `compras:read`; conteos y recetas, `compras:manage`.
Datos del proceso por lote (tiempos, temperaturas) quedan para más adelante.

El reporte (periodo de hasta un año con los atajos del reporte de ventas, filtros por producto, proveedor
y quién registró) muestra total gastado, descuentos, canceladas aparte, desglose por producto y unidad
(cantidad, precio promedio y total), por proveedor (sin distinguir mayúsculas), por día (por mes con más
de 62 días) y la lista de compras. Se descarga en Excel (una hoja por sección, montos como números) y en
PDF (detalle hasta 300 compras; con más, remite al Excel).

## Presencia física por ubicación

Producción no tiene equipo fijo: enviar traspasos y registrar conteos exigen
que el celular esté dentro del radio de producción. En las sucursales la presencia
la da la tablet emparejada a esa sucursal, así que ahí ya no se pide ubicación.
El administrador fija el punto y el radio de producción (30 m por defecto, entre
5 y 500 m, calibrable). Sin
ubicación configurada, sin permiso de ubicación, con lectura imprecisa (peor
que ± 50 m) o fuera del radio, la operación se bloquea. `ADMIN_GENERAL` opera
desde cualquier lugar. La decisión se toma en el backend; solo se guardan la
distancia y la precisión, nunca las coordenadas de la persona.

## Punto de venta (POS)

Los dueños autorizaron el POS para las sucursales propias. La app de tablet vive
en el repo privado `unicornio-pos` (React + Capacitor, Android); su API es el
módulo `pos` de este backend. Una sola terminal de caja vigente por sucursal.

Fase 1 (autorizada): terminales de caja emparejadas con un código de un solo uso
(8 caracteres, 15 minutos), sesión de cajera con usuario y PIN, catálogo de
productos (`ProductoPos`) con precio base y precio específico por sucursal
(`PrecioProductoPosSucursal`). Los sabores que vende cada sucursal son los que
tienen `StockObjetivoSucursal` y están activos; no hay otra configuración de
surtido. Los productos no se eliminan: se desactivan. Solo `ADMIN_GENERAL`
(permiso `pos:manage`) administra terminales, productos, categorías y precios. Las empleadas
(`CAPTURISTA_SUCURSAL`) entran con su PIN de seis dígitos y los administradores
con su contraseña (permiso `pos:vender`). En la tablet la persona se elige de una lista
(empleadas con PIN activado y administradores) y solo captura su PIN o contraseña;
la lista no incluye hashes ni datos de contacto. La app no tiene bloqueo por
inactividad: la sesión termina al cerrarla, al entrar otra persona o a las 12 horas.

Categorías configurables (autorizado por el desarrollador): las categorías de producto son un catálogo
(`CategoriaPos`: nombre único sin distinguir mayúsculas, ícono de un juego fijo que dibuja la tablet, orden y activo) que
`pos:manage` administra en `/admin/pos/categorias` (`/api/pos/categorias`). La migración convirtió las siete categorías
fijas anteriores. No se borran: se desactivan, y solo sin productos activos; un producto activo solo vive en una categoría
activa. La tablet arma sus pestañas con las categorías activas que tienen productos de mostrador, en su orden. Ningún
comportamiento depende de la categoría salvo las promociones que la marquen (abajo); el descuento de la pieza de hielito usa
`ProductoPos.esHielito`.

Catálogo de promociones (autorizado por el desarrollador): `PromocionPos` con nombre único sin distinguir mayúsculas y uno de
tres tipos: lleva N paga M (`NXM`, N de 2 a 10, M menor), porcentaje de descuento (1 a 100) o precio especial por unidad.
Aplica a los productos y categorías que se marquen, en los días de la semana marcados, opcionalmente entre dos fechas, y en las
sucursales marcadas (ninguna = todas). Solo `pos:manage` la administra en `/admin/pos/promociones` (`/api/pos/promociones`);
no se borra: se desactiva, y editarla no cambia las ventas registradas. Cada unidad lleva a lo más una promoción: entre las que
le aplican gana la de menor descuento (la de mayor ganancia para el negocio; en empate, la más antigua). Un ticket puede llevar
promociones distintas en productos distintos. En lleva N paga M se cuentan juntas todas las unidades de esa promoción del
ticket, de cualquier sabor, y salen gratis las más baratas; porcentaje y precio especial descuentan unidad por unidad. Los regalos
no cuentan y el regalo de trigo va aparte. Sin horarios dentro del día. Se cobra como descuento sobre el ticket
(`VentaPos.descuento`, total = importes − descuento) y los renglones conservan su precio. La tablet recibe en su catálogo las
promociones activas de su sucursal, las aplica según su fecha local y envía el descuento con su desglose por promoción; el servidor
repite el cálculo para el día local de la venta y, si no coincide, responde conflicto (en la cola sin internet la registra tal
como se cobró con la diferencia `PROMOCION`). El desglose (`DescuentoPromocionVentaPos`: promoción, nombre congelado, unidades y
descuento) no se modifica (trigger). Una venta de la app anterior sin desglose se acepta si su descuento coincide con el vigente.
La migración convirtió el 2x1 en hielitos en la primera promoción (categoría Hielitos, todos los días, todas las sucursales) y
le atribuyó el descuento de las ventas anteriores. El ticket impreso muestra un renglón por promoción.

Descuento manual (autorizado por el desarrollador): la cajera lo pide en la tablet para el ticket armado, por porcentaje
entero (1 a 99) o por monto (menor al ticket), con motivo (requiere internet; idempotente por `uuid`). El servidor calcula el
descuento sobre la suma de importes y guarda los renglones con su huella (`SolicitudDescuentoPos`; solo cambia de pendiente a
su estado final, trigger). Una sola pendiente por turno: una nueva, o cambiar el ticket en la tablet, retira la anterior. Solo
`ADMIN_GENERAL` (permiso `pos:descuentos`) lo aprueba o lo rechaza con motivo en el ERP (`/sucursales/descuentos`, se actualiza
sola; aparece en los pendientes del inicio). El aprobado reemplaza las promociones del ticket (sin desglose, trigger) y lo usa una
sola venta (`VentaPos.solicitudDescuentoId`) del mismo turno y cajera con exactamente los mismos renglones y el mismo descuento;
en la cola sin internet, si ya no coincide, la venta se registra tal como se cobró con la diferencia `DESCUENTO`. Lo pendiente
vence con el corte Z. El corte, el reporte de ventas y su Excel y PDF muestran los descuentos autorizados aparte de los de
promociones; el ticket impreso lo muestra como «Descuento autorizado».

Fase 2 (autorizada): venta y ticket. La tablet arma el ticket, genera el `uuid` de
la venta (idempotencia: reenviarlo devuelve la misma venta) y el consecutivo de su
folio (`<terminal>-<consecutivo>`, único por terminal; el ERP informa el último al
abrir la caja). El servidor valida contra el catálogo vigente de la sucursal: precio
efectivo, sabor del surtido cuando el producto lo requiere, promoción y pagos; si algo
cambió responde conflicto y la tablet actualiza su catálogo. `VentaPos`,
`DetalleVentaPos` (nombre, sabor y precio congelados) y `PagoVentaPos` no se
modifican (trigger). Métodos de pago: efectivo (con recibido y cambio), tarjeta de
crédito, tarjeta de débito y transferencia; se permite pago mixto, un pago por método,
y solo se registra el método y el monto. No se registran toppings. Promoción
autorizada: por cada 2 unidades de productos con `cuentaParaRegalo` (litro en envase)
se regala 1 `regaloPredeterminado` (bolsita de trigo) en $0; puede cambiarse por un
producto `canjeableComoRegalo` pagando $2 (nunca coco tostado); la tablet la aplica
sola y el servidor rechaza regalos de más. Promoción 2x1 en hielitos (autorizada): de cada dos
hielitos del ticket, de cualquier sabor, uno sale gratis; hoy es la primera promoción del catálogo de promociones (arriba). Ticket ESC/POS de 80 mm impreso por red
(IP y puerto por terminal) con dirección y teléfono por sucursal y un mensaje común;
el cajón se abre con el pulso de la impresora al cobrar con efectivo. La lista de
cajeras se ordena por uso de esa caja en los últimos 30 días, sin configuración.
En esta fase la venta requiere internet; la cola sin conexión es de la fase 4.

Fase 3 (autorizada): caja. Cada cajera abre su `TurnoCaja` con fondo inicial y lo
cierra con su corte Z a ciegas: captura el efectivo contado sin ver el esperado y
el sistema guarda esperado, contado y diferencia. Una sola caja abierta por terminal;
solo la dueña del turno vende y registra movimientos; cortar el turno de otra persona
requiere autorización de administrador. Efectivo esperado = fondo + pagos en
efectivo de ventas no canceladas + entradas − retiros. `MovimientoCaja`: entradas y
retiros con motivo (solo motivo, sin clave; un retiro no puede exceder lo esperado)
y apertura del cajón sin venta con motivo. El corte X (resumen sin cerrar) requiere
administrador para no romper el conteo a ciegas. Las cancelaciones solo aplican a
ventas del turno abierto, con motivo y usuario/contraseña de un administrador
(permiso `pos:autorizar`) capturados en la tablet; se guardan en
`CancelacionVentaPos` sin modificar la venta y el corte las descuenta. Turnos
cerrados, movimientos y cancelaciones no se modifican (triggers). La contraseña del
administrador nunca se guarda ni se audita. El ERP consulta los cortes por día
(`/admin/pos/cortes`, permiso `pos:manage`).

Cancelaciones a distancia (autorizado): además de la contraseña en la tablet, la cajera
puede pedir con motivo que un administrador apruebe la cancelación de una venta de su turno
abierto (requiere internet; idempotente por `uuid`; una sola pendiente por venta;
`SolicitudCancelacionVentaPos`, solo cambia de pendiente a su estado final, trigger). Solo
`ADMIN_GENERAL` (permiso `pos:cancelaciones-remotas`) la aprueba o la rechaza con motivo en
el ERP (`/sucursales/cancelaciones`, se actualiza sola; aparece en los pendientes del
inicio). Aprobar tiene el mismo efecto que la contraseña (`CancelacionVentaPos` con quien
aprobó). La solicitud vence si el turno se corta sin respuesta (la venta no se cancela; la
tablet lo advierte antes del corte) o si la venta se cancela antes con contraseña. La tablet
revisa la respuesta, imprime el comprobante y abre el cajón si hay efectivo que devolver.
Sin notificaciones push.

Fase 4 (autorizada): operación sin internet. La tablet guarda en una cola local
(SQLite) toda apertura de turno, venta, movimiento de caja y corte Z, y la sube en
orden a `POST /api/pos/terminal/sincronizacion` (máx. 50 por lote, idempotente por
uuid; los errores de negocio se informan por operación sin cortar el lote). Las
operaciones conservan la hora de la tablet (hasta 7 días atrás) y se marcan
`sinConexion`. Las ventas de la cola se registran en modo tolerante: si ya no
coinciden con el catálogo (precio, sabor, producto inactivo, regalo, folio repetido)
se guardan tal como se cobraron con `diferencias` para revisión en el ERP; solo se
rechazan errores de estructura. Sin la sesión de quien hizo la operación, el servidor
la acepta solo si se hizo sin internet y esa persona entró a esa caja en los últimos
30 días; la tablet aplica la misma regla para el PIN sin red con un verificador
derivado en la propia tablet (no la contraseña del ERP). El corte Z sin red se
identifica por el uuid del turno y es idempotente. Cancelaciones, corte X y cortes
de turnos ajenos siguen requiriendo internet.

Fase 5 (autorizada): inventario de yogurt de cada sucursal en tiempo real, solo en
litros por sabor (insumos, hielitos, cereales y extras tienen su propia sección en «Insumos»). Libro
append-only `MovimientoInventarioSucursal` (trigger); el saldo es la suma. Arranca con el
primer cierre por turno confirmado de la sucursal (`CONTEO_INICIAL`); lo ocurrido hasta
ese momento no se registra. Después: `TRASPASO_RECIBIDO` (solo lo recibido), `VENTA`
(en la misma transacción de la venta, con la hora de la tablet), `CANCELACION_VENTA`
(regresa lo que la venta descontó) y `AJUSTE_CONTEO` en cada cierre = contado − saldo
teórico, también en cero. Una venta sin internet que llega después de un cierre con hora
anterior se descuenta y se compensa en ese cierre. Una corrección de cierre registra la
diferencia entre versiones con la hora del conteo original. Nunca se bloquea una venta por
saldo: se permite negativo y se marca. Los litros por unidad son `ProductoPos.litrosYogurt`
(editable con `pos:manage`; inicial: vaso chico 0.290, mediano 0.350, grande 0.470,
½ L 0.5, litro 1). Consulta de solo lectura en el ERP (`/inventario-sucursales/vivo`,
permiso `inventario-sucursales:read`); la tablet no muestra saldos.

Fase 6 (autorizada): turnos de caja ligados al horario y conteos en la tablet.
Cada sucursal tiene horario matutino y vespertino (`HorarioTurnoSucursal`, editable
por `ADMIN_GENERAL`); cada `TurnoCaja` pertenece a uno de esos turnos de una fecha
local. Abrir caja exige el conteo de inventario de apertura; cerrar exige, en este
orden, conteo de inventario de cierre, conteo de insumos (si la sucursal lleva; ver «Insumos»),
conteo de efectivo y corte Z. El corte solo
se habilita a la hora de fin del turno; antes, únicamente con usuario y contraseña
de un administrador y motivo (requiere internet). Se puede seguir vendiendo después
de la hora mientras no se haga el corte. Quien dobla turno abre dos turnos de caja.
Los conteos son a ciegas (no se muestra lo esperado), incluyen todo el surtido de
la sucursal y funcionan sin internet con la cola de la fase 4. Cada conteo es un
`ReporteInventarioSucursal` confirmado ligado a su turno de caja y marcado como
apertura o cierre; alimenta el libro de la fase 5, se corrige con versiones por un
administrador y el ERP muestra la diferencia de cada conteo por persona. Para la
consulta de inventarios, las propuestas de abastecimiento y el stock objetivo, el
inventario de un turno de sucursal es el conteo de cierre de su último turno de caja.

Fase 7 (autorizada): pedidos anticipados. La empleada los captura en la tablet de la
sucursal (requiere internet) con cliente, celular de 10 dígitos, fecha de entrega
(desde mañana y hasta 90 días; producción entrega en máximo 48 horas, así que la tablet
propone pasado mañana) y productos marcados `pedidoAnticipado`, con el mismo precio en
todas las sucursales: griego 1 kg $230 y ½ kg $160, natas 1 kg $240 y ½ kg $170 (sin
sabor), deslactosado litro envase $80 y bolsa $77, y litro sin azúcar al precio del litro
en envase de cada sucursal (`ProductoPos.precioIgualA`: un producto cobra lo mismo que otro
en cada sucursal, p. ej. en San Fernando, donde vasos, litros y medios litros tienen otro
precio); griego, deslactosado y sin azúcar de cualquier sabor activo; `ventaMostrador = false`
deja un producto solo por pedido. Se cobra un anticipo de la mitad al total que entra al
corte del turno; el pedido llega de inmediato al calendario de producción en el ERP
(`/produccion/pedidos-anticipados`, permisos `pedidos-anticipados:read` y `:manage`, con
aviso de pedidos por confirmar), que lo confirma o lo rechaza con motivo. Las natas tienen
cupo diario en kilos (`ConfiguracionPedidosAnticipados`, 1.5 kg inicial; `kgNatas` por
producto): no se acepta un pedido que lo exceda y la tablet propone el primer día con
cupo. La tablet muestra el calendario de todas las sucursales (el celular solo de los
propios); en el ERP el celular del cliente solo lo ven los administradores. Producción envía los confirmados ligados a un traspaso de su sucursal (puede ir
sin litros); al recibirlo, quedan en sucursal y se entregan cobrando el resto. Si
producción rechaza, la cajera devuelve el anticipo en efectivo; si el cliente cancela,
con motivo y autorización de administrador, también en efectivo; la devolución no puede
exceder el efectivo de la caja. Los pagos de pedidos (`PagoPedidoAnticipado`) no se
modifican y el efectivo esperado del corte los incluye. Los pedidos no descuentan del
inventario de producción ni del de la sucursal.
Refuerzo de la fase 6: un solo turno de caja por turno de sucursal y día (un corte Z y
dos conteos); si un turno cerró antes, la siguiente apertura es del turno siguiente.

Mitad y mitad (autorizado): un renglón de venta de un producto con sabor puede llevar
un segundo sabor distinto (`DetalleVentaPos.saborId2`, nombre congelado). El precio no
cambia y el inventario de la sucursal descuenta la mitad de los litros de cada sabor (si
la mitad no cabe en tres decimales, el redondeo queda en el primero); la cancelación
regresa lo descontado. Aplica también en la cola sin internet. Los pedidos anticipados
siguen con un solo sabor por renglón.

Vista remota para los dueños (autorizada): pantalla «En vivo» del ERP (`/sucursales/en-vivo`,
`GET /api/pos/en-vivo` y `/api/pos/en-vivo/:sucursalId`, permiso `vista-remota:read`, solo
`ADMIN_GENERAL`), de solo lectura y para el celular; se actualiza cada 30 segundos. Por sucursal activa:
si la tablet está en línea (contacto en los últimos 5 minutos), la caja abierta (cajera, turno y el
efectivo que debería haber, calculado como el corte X, sin imprimir ni avisar en la tablet), la venta del
día por la hora de la tablet sin canceladas (tickets, por método de pago y canceladas aparte), sabores e
insumos en el mínimo, cancelaciones por aprobar y pedidos anticipados por confirmar o para hoy, con
enlaces a sus pantallas. El detalle de una sucursal agrega los métodos de pago, lo que está en el mínimo y
los últimos 10 tickets del día con sus productos. No registra ventas ni cambia nada.
Fuera del POS por ahora: facturación CFDI, integración con terminal bancaria,
crédito a clientes y programas de lealtad.

## Productos

`Sabor` representa un sabor.

Ejemplo:

- Fresa
- Nuez
- Ciruela

`Presentacion` es independiente de `Sabor`. Las únicas presentaciones
iniciales del MVP son:

- 1 litro
- 1/2 litro

No se requiere crear tamaños adicionales en el MVP.
Todo sabor se maneja en 1 litro y en 1/2 litro: no se configuran presentaciones por
sabor (la tabla `SaborPresentacion` y su historial se conservan, sin pantalla ni rutas).
El administrador solo da de alta los sabores; cuántos envases de cada presentación se
dejan en cada tienda se define en su stock objetivo.
El repartidor no puede agregar sabores durante el levantamiento.
No eliminar sabores físicamente. Usar `activo` para desactivarlos.

`Cliente.manejaMedioLitro` determina si se muestra y permite operar con
1/2 litro para ese cliente. Una combinación sabor/presentación solo forma
parte del surtido operativo de un cliente cuando existe explícitamente un
`StockObjetivo`, el sabor está activo y la presentación está permitida para el
cliente. Para 1/2 litro,
`Cliente.manejaMedioLitro` debe ser verdadero.

## Stock

Existen dos conceptos diferentes:

1. stock objetivo
2. existencia registrada

El stock objetivo lo configura el administrador.

La existencia la registra el repartidor.

No mezclar ambos conceptos.
Un `StockObjetivo` no configurado no equivale a cantidad cero: la combinación
queda fuera del surtido operativo. `StockObjetivo.cantidad = 0` sí es válido.
Guardar el stock objetivo de una tienda elimina solo las combinaciones operables que se desmarcan. Los objetivos
de sabores inactivos y los de 1/2 litro de una tienda que no lo maneja se conservan fuera del surtido operativo y
vuelven a operar, sin recapturarlos, al reactivar el sabor o `Cliente.manejaMedioLitro`.
Cada registro de existencias es un snapshot completo de las existencias del
cliente en ese momento. Debe incluir todas las combinaciones operables, con
cantidades explícitas en cero cuando corresponda. Los registros históricos
nunca se sobrescriben. Cada `VisitaCliente` admite un solo levantamiento
original, con llegada del día local actual o de la noche anterior hasta las 06:00
(DN-4, ver «Visitas a tiendas externas»); los errores se resuelven con
correcciones versionadas, nunca con un segundo levantamiento.

## Reposición

La cantidad necesaria para el pedido se obtiene mediante:

`max(stockObjetivo - existenciaActual, 0)`

La reposición es un cálculo de dominio derivado de `StockObjetivo` y
`RegistroExistencias` vigente; no es una entidad persistente. El
`PedidoProduccion` se genera automáticamente al guardar el levantamiento
vigente. No se permite modificar libremente la cantidad de producción de
forma que rompa su relación con `StockObjetivo` y la existencia vigente.

Si hubo un error en la captura, se crea una corrección versionada de
existencias. El registro original permanece en el histórico y el corregido
pasa a ser vigente. Después de la corrección, el pedido debe
recalcularse usando la existencia vigente.
Cada corrección crea un nuevo `RegistroExistencias` inmutable y solo puede
corregirse el último registro de su cadena. Los pedidos anteriores se
conservan como `SUSTITUIDO`; el nuevo pedido, si hay faltantes, queda
`VIGENTE`. La vista `/produccion` consulta solo pedidos vigentes.

## Producción

`/produccion` es una consulta de solo lectura para el día calendario local de
llegada (`VisitaCliente.llegadaAt`), en la zona `BUSINESS_TIMEZONE` (por
defecto `America/Mexico_City`). Sin `fecha`, consulta el día calendario local
anterior; acepta fechas pasadas o futuras explícitas. Solo muestra pedidos
`VIGENTE` ligados al snapshot vigente. Una corrección conserva el día de la
visita original; si la corrección sustituye el pedido o no genera uno nuevo,
el anterior deja de aparecer. El detalle por tienda y el consolidado se
derivan de los mismos pedidos y usan `cantidadSolicitada`. La vista no edita,
crea ni envía pedidos. Esta vista no incluye producción vespertina ni
sucursales.

`/produccion/que-producir` (`GET /api/produccion/que-producir`, permiso
`produccion:read`) es la consulta de solo lectura del día de producción P (hoy por
defecto): pedidos vigentes de tiendas visitadas el día P − 1 (la misma consulta de
`/produccion`), abastecimiento aprobado de sucursales con fecha P y pedidos
anticipados confirmados que se entregan el día P + 1. El total por sabor suma
tiendas (envases de 1 L y ½ L por separado y en litros equivalentes) y sucursales;
los pedidos anticipados van aparte, por producto, sin sumarse. Cada sección solo se
incluye si la cuenta tiene su permiso de lectura (`abastecimiento:read`,
`pedidos-anticipados:read`) y la vista avisa lo omitido. YogurtBase toma como
referencia el total por sabor de ese día; no descuenta nada. El concentrado manual
de necesidades de sucursal se retiró (sin pantalla ni rutas; sus tablas e historial
se conservan).

## Historial administrativo de visitas

`/admin/visitas` es una consulta de solo lectura basada exclusivamente en
`VisitaCliente.llegadaAt`. Sin `fecha`, consulta hoy según
`BUSINESS_TIMEZONE` (por defecto `America/Mexico_City`); admite filtros
opcionales por cliente y repartidor. Cada visita es un evento independiente:
no deduplicar visitas del mismo cliente o repartidor en un día. Mostrar
históricos aunque el cliente o repartidor esté actualmente inactivo.
La vista requiere el permiso `visitas:read`; la autorización no cambia la fuente
de verdad ni las reglas de consulta del historial.

## Totales

Conservar por separado:

- cantidad de envases de 1L
- cantidad de envases de 1/2L

También calcular litros equivalentes:

litros = unidades_1L + unidades_500ml * 0.5

No sustituir los valores originales por el total calculado.

## Bitácora

Registrar automáticamente los movimientos:

- REGISTRO_EXISTENCIAS
- PEDIDO_PRODUCCION

Guardar:

- cliente
- repartidor
- fecha/hora
- tipo
- `registroExistenciasId` nullable
- `pedidoProduccionId` nullable

Debe existir exactamente una de las dos referencias, según el tipo de
movimiento.

El repartidor no crea manualmente entradas en la bitácora.
El "Registro de ventas" de los mockups significa Bitácora/Historial de
movimientos durante el MVP; no representa ventas contables.

## Timestamps

Usar `createdAt` y `updatedAt` en catálogos y configuraciones modificables.
Los registros históricos y movimientos llevan `createdAt` como fecha/hora
del evento; sus detalles heredan la fecha/hora de la cabecera.

## Autenticación y autorización

El frontend y `/api` comparten un solo origen. El Frontend usa Caddy como proxy
inverso: `/api/*` conserva método, ruta, cuerpo y cookies al enviarse al Backend
configurado por `BACKEND_UPSTREAM`. Vite usa `API_PROXY_TARGET` solo en el proxy
local; el bundle consume rutas relativas `/api` y no contiene una URL privada.

El Backend exige `PUBLIC_ORIGIN`, que debe ser el origen HTTP(S) exacto, sin
ruta ni barra final. Las escrituras exigen `Origin` exacto y token CSRF asociado
a la sesión. La sesión opaca se guarda por hash en PostgreSQL y viaja en cookie
host-only, `HttpOnly`, `SameSite=Lax`, `Path=/`; `Secure` se activa cuando
`PUBLIC_ORIGIN` usa HTTPS. No se usan JWT ni tokens en `localStorage`.

Roles vigentes: `SUPERADMIN` (superadministrador), `ADMIN_GENERAL` (dueños, acceso total), `REPARTIDOR`,
`OPERADOR_PRODUCCION` y `CAPTURISTA_SUCURSAL` (empleada de sucursal). El rol
`ADMIN_SUCURSALES` se retiró: sus cuentas pasaron a `ADMIN_GENERAL` con
sesiones revocadas y auditoría de migración. Las empleadas (`CAPTURISTA_SUCURSAL`)
no entran al ERP web: operan solo en la tablet con el PIN de seis dígitos que les
asigna un administrador. Los permisos se guardan en tablas relacionales; las rutas
sin matriz explícita se deniegan. El primer administrador se crea solo con el
comando interactivo `npm run bootstrap:admin`, después de migrar la base; no hay
credenciales por defecto. Si se pierde el acceso, `npm run reset:password` (interactivo, en la terminal
del servidor) muestra las cuentas de administrador activas y restablece la contraseña de una de ellas sin
mostrarla, revoca sus sesiones y lo audita (`CLI_PASSWORD_RESET`). Cambiar roles, desactivar usuario o restablecer
contraseña revoca sus sesiones. No se permite desactivar ni quitar el rol al
último administrador general activo.

El superadministrador siempre lleva también `ADMIN_GENERAL`, de donde hereda todos los permisos
(también los que se agreguen después). Solo un superadministrador crea, cambia roles, restablece la
contraseña, activa, desactiva o elimina cuentas con `ADMIN_GENERAL` o `SUPERADMIN`, y solo él asigna
esos roles; el administrador general administra el resto de las cuentas (operadores, repartidores y
empleadas). No se puede desactivar ni quitar el rol al último superadministrador activo. La migración
que lo crea asigna el rol a la cuenta de administrador general activa más antigua y
`npm run bootstrap:admin` crea el primer administrador ya como superadministrador. Mientras no exista
ningún superadministrador activo se conserva la regla anterior.

`EventoAuditoria` conserva actor, acción, ruta, resultado, solicitud y los IDs
de recurso disponibles sin guardar cuerpos de petición ni contraseñas. La
tabla es append-only. Eventos de login fallido pueden no tener actor. Los
movimientos históricos anteriores conservan actor nulo; no se atribuyen a
usuarios retroactivamente.

Errores del servidor (autorizado por el desarrollador): un filtro global guarda cada respuesta 5xx en
`ErrorServidor` (append-only, trigger) e imprime una línea JSON con nivel `error` en los registros de
Railway: request id, método, ruta sin parámetros de consulta, estado, usuario o terminal, tipo de error,
detalle y los marcos de la pila. Nunca guarda cuerpos, cabeceras, tokens ni valores de la consulta; de los
errores de Prisma solo el tipo y el código, porque sus mensajes copian la consulta. Un error desconocido se
responde con el 500 genérico. Solo el superadministrador (`errores-servidor:read`) los consulta en
`/admin/errores-servidor` (`GET /api/errores-servidor`, hasta 31 días) y los ve en los pendientes del
inicio (errores de las últimas 24 horas). Los errores fuera de una petición se imprimen y el proceso termina
para que Railway lo reinicie.

Excepción autorizada para el POS: las rutas `/api/pos/terminal/*` no usan cookie
ni CSRF. Se autentican con `Authorization: Bearer <token de terminal>` y, para
operar como cajera, `X-Pos-Sesion: <token de sesión>` (12 horas). La tablet
guarda el token de terminal cifrado con Android Keystore, nunca en
`localStorage`. El backend guarda solo hashes; revocar la terminal, emparejar una
tablet nueva o desactivar, cambiar roles o restablecer el secreto de la cajera
invalida sus sesiones. Ninguna otra ruta acepta estos tokens y las rutas de la
terminal no aceptan la cookie del ERP.

Las variables previstas para staging futuro son `BACKEND_UPSTREAM` en Frontend
(URL privada completa del Backend, incluyendo el puerto informado por Railway),
`PUBLIC_ORIGIN` en Backend (dominio HTTPS exacto de Frontend) y el `PORT`
asignado al Frontend para que Caddy escuche. No se deben adivinar dominios ni
puertos internos. Railway no se considera validado hasta probar proxy, cookies
Secure, CSRF, sesiones y permisos en ese environment.

## Inicio y tablero

Los dueños autorizaron el inicio del ERP web con pendientes y un tablero de
indicadores. Los pendientes (`GET /api/inicio/pendientes`) muestran a cada cuenta
solo lo que puede resolver: cancelaciones de venta por aprobar, pedidos anticipados por confirmar, traspasos con
diferencia, propuestas de abastecimiento en borrador, cortes de ayer y hoy con
diferencia y, al superadministrador, errores del servidor de las últimas 24 horas; no crean estados nuevos. El tablero (`GET /api/tablero`, permiso
`tablero:read`, solo `ADMIN_GENERAL`) es de solo lectura y usa los periodos hoy
(por defecto), 7 días, mes en curso y año en curso, en `BUSINESS_TIMEZONE`: venta de
sucursales en pesos sin ventas canceladas (incluye las sin internet ya subidas),
sucursal con más y con menos venta (sucursales activas con caja), cajera con más
venta, sabor más vendido en litros (mitad y mitad reparte la mitad), tienda con más
y con menos reposición en litros equivalentes de pedidos vigentes (tiendas activas
visitadas en el periodo) y pedidos anticipados por entregar. En escritorio,
pendientes y tablero van lado a lado sin scroll; en el celular se alternan.
Cualquier indicador nuevo requiere autorización explícita.

## Reporte de ventas

Los dueños autorizaron un reporte de ventas de las sucursales en el ERP
(`/sucursales/reporte-ventas`, `GET /api/reportes/ventas`, permiso `reportes-ventas:read`,
todos los `ADMIN_GENERAL`). Es de solo lectura. Filtros: periodo de hasta un año (atajos hoy,
ayer, 7 y 15 días, mes en curso y anterior, bimestre, trimestre, semestre, año en curso y
anterior, o desde/hasta), sucursales marcadas con casillas (al menos una), cajera y producto
(tickets que lo incluyen). Los días son de `BUSINESS_TIMEZONE` y cuenta la hora de la tablet.
La venta neta excluye las canceladas. Muestra resumen (venta neta, tickets, ticket promedio,
descuentos por promociones), venta por sucursal, por día (por mes con más de 62 días), por producto, por
sabor en litros (mitad y mitad reparte la mitad), por promoción (tickets, unidades y descuento), los descuentos autorizados aparte, por método de pago y por cajera; los tickets
por página con su detalle (productos, sabores, precios, promociones, pagos); las cancelaciones aparte
(qué, cuánto, quién autorizó y el motivo) y los pedidos anticipados aparte (anticipos,
liquidaciones y devoluciones cobrados en el periodo, sin sumarse a la venta de mostrador; el
celular del cliente no aparece). Se descarga en Excel (una hoja por sección, montos como
números y un renglón por producto vendido) y en PDF (el detalle de tickets solo hasta 300;
con más, remite al Excel), generados en el backend con `exceljs` y `pdfkit`.

## Predicción de ventas (fase futura autorizada)

Los dueños autorizaron, como fase futura con su propio slice, un modelo que estime cuántos litros se
venderán por sucursal y por tienda (tendencia semanal, mensual y anual, festivos y quincenas) y sugiera
cuánto surtir, con su error medido contra lo vendido; la sugerencia nunca se aplica sola: decide el
administrador. Correría en un servicio aparte alimentado desde la base, sin tocar el ERP ni la tablet.
Requisito previo (implementado): entrega real y merma en cada visita a tienda. Después del levantamiento,
el repartidor captura por cada combinación contada los envases que dejó (`entregado`) y los que retiró por
caducidad (`merma`), incluso en cero (`EntregaVisita`, `DetalleEntregaVisita`, `POST/GET
/api/clientes/:id/visitas/:visitaId/entrega`, permiso `reparto:operate`; un `REPARTIDOR` solo en sus visitas).
Solo el mismo día de la visita, salvo la entrega faltante de una visita de anoche hasta las 06:00 (DN-4). Registrar y corregir
son acciones distintas: si la visita ya tiene entrega, registrar responde un conflicto con la vigente y nunca la corrige; corregir
(`POST …/entrega/:entregaId/correcciones`, solo el mismo día) indica la versión que sustituye y se rechaza si ya no es la vigente.
Las filas no se modifican (trigger). Los agotados son las combinaciones contadas en cero. `/admin/visitas` muestra por visita entregado y
merma en litros equivalentes, agotados y la venta estimada desde la visita anterior de la tienda: existencia
anterior − merma anterior + entregado anterior − existencia actual (sin dato si falta el levantamiento o la
entrega de alguna de las dos). La entrega no cambia el pedido. Al guardarla, lo entregado sale del inventario de producción en litros
equivalentes por sabor (`ENTREGA_TIENDA`; la merma no cuenta); una corrección registra solo la diferencia
(`AJUSTE_ENTREGA_TIENDA`). Se permite saldo negativo: el yogurt ya se entregó y nunca se bloquea al repartidor.
Solo descuentan las entregas registradas con el conteo inicial de producción hecho
(`EntregaVisita.descuentaProduccion`); si la primera versión de una visita no descontó, sus correcciones tampoco, aunque después
se haya hecho el conteo inicial. Regla de inventario: si descuenta, la suma de movimientos por visita y sabor es el negativo de los
litros de la entrega vigente; si no, no tiene movimientos. Un conflicto, un rechazo o un reintento nunca genera movimientos.
Las entregas anteriores a este cambio no se descuentan.

## Reparto a tiendas externas: reglas aprobadas

Aprobadas por el usuario el 24 y el 26 de diciembre de 2026 (DN-1 a DN-9). Son reglas de negocio, **no autorización para
programar**: cada una necesita su propio slice. Salvo donde se indica, no están implementadas. El estado de cada una, el
cálculo propuesto y las pruebas están en `docs/FASE-0B-VISITAS.md`.

- DN-1, faltante y salida: se conservan por separado el faltante de la tienda después de la entrega y la salida real de
  inventario. Una misma necesidad de producción no se cuenta dos veces.
- DN-2, pedido procesado: lo es cuando producción confirma explícitamente que lo incorporó a la planificación, con
  responsable y fecha. El cambio de día no lo procesa.
- DN-3, pedido procesado sin entregar: se descuenta de las necesidades equivalentes posteriores hasta su entrega o
  cancelación, considerando entregas parciales.
- DN-4, medianoche: una visita iniciada antes de medianoche se puede terminar hasta las 06:00 del día siguiente en
  `BUSINESS_TIMEZONE`, con su fecha operativa original. Programada en los PR 82 y 83 (sección «Visitas a tiendas externas»).
- DN-5, dos repartidores: pueden visitar la misma tienda el mismo día. Se muestra un aviso, se conservan ambos historiales
  (ya ocurre) y cuenta la última captura válida de la tienda.
- DN-6, anulación: una visita abierta por error se puede anular con motivo, responsable e historial, sin borrar registros.
  Si hay movimientos relacionados, la estrategia de reversión se documenta antes de programarla.
- DN-7, inventario insuficiente: se permite registrar una entrega mayor que el inventario disponible (ya ocurre) y se genera
  una incidencia de conciliación. No se ocultan diferencias ni se modifica la carga inicial para cuadrar.
- DN-8, carga de mercancía: producción la prepara; producción y repartidor confirman las cantidades. Establece el inventario
  bajo responsabilidad del repartidor; las diferencias quedan registradas para conciliación.
- DN-9, sobrantes y merma: la mercancía sobrante regresa cada día al almacén central. Se distinguen el sobrante esperado, la
  devolución física y la diferencia. La merma retirada se registra y no vuelve al inventario disponible para venta.
- Pedidos especiales: son adicionales a la reposición ordinaria y pueden superar temporalmente el stock objetivo (objetivo
  10, existencia 8, reposición 2, pedido especial 5: total solicitado 7). Una visita posterior no elimina, sustituye ni
  duplica uno pendiente. Van a fabricación bajo pedido y registrarlos no descuenta inventario físico.
- Variantes: el administrador configura los productos y los habilita por tienda. El repartidor no modifica las sugerencias.
- Inventario lineal: cada movimiento físico se contabiliza exactamente una vez. La carga es una transferencia entre
  inventarios; la entrega, una salida definitiva; la devolución, una transferencia de regreso; una corrección registra solo
  la diferencia entre versiones.

Hasta autorizar expresamente la transición, las entregas a tiendas siguen descontando del inventario de producción como se
describe en «Predicción de ventas».

## Experiencia de usuario

`docs/PRINCIPIOS-UX.md` es obligatorio para todo desarrollo nuevo con interfaz y para lo que se modifique dentro de un slice,
en todos los módulos. Cada usuario, sin importar su experiencia con la tecnología, debe comprender dónde está, qué hace y por
qué, qué debe capturar, cómo se obtuvo un resultado, qué consecuencias tiene su acción, si quedó registrada, qué sigue y cómo
recuperarse de un error. No autoriza refactorizar la interfaz existente: los incumplimientos se listan en ese documento y se
corrigen por slices autorizados.

## Fuera del alcance autorizado

No implementar todavía:

- lo no implementado de «Reparto a tiendas externas: reglas aprobadas» (falta autorizar cada slice)
- modelo predictivo (autorizado solo como fase futura; ver «Predicción de ventas»)
- rutas
- funcionalidad de sucursal no listada en «Sucursales»
- facturación
- funcionalidad del POS fuera de la fase autorizada en «Punto de venta (POS)»
- ERP

## Environment Preflight & Quality Gates

Todo slice debe comenzar informando: `Environment Preflight: READY`, `BLOCKED` o `BASELINE_FAILED`. No iniciar implementación funcional hasta clasificar el entorno.

### Antes de implementar

- Confirmar repositorio, rama y `git status`; identificar y preservar cambios preexistentes.
- Verificar versiones requeridas de Node/npm y `package-lock.json` en backend y frontend.
- Si faltan dependencias o su estado no es confiable, ejecutar `npm ci` en ambos proyectos. En Windows usar `npm.cmd` si PowerShell bloquea `npm.ps1`.
- Verificar Prisma CLI y herramientas de test, lint y build.
- Si se requiere integración DB, verificar PostgreSQL local y comprobar `DATABASE_URL` sin revelar credenciales. No operar sobre Railway.
- Ejecutar baseline de lint, tests y builds pertinentes. Clasificar como `READY`, `BLOCKED` o `BASELINE_FAILED`.

### Entorno bloqueado o baseline fallido

- Si está `BLOCKED`, no implementar funcionalidad: diagnosticar la causa concreta, revisar logs de npm y no dejar instalaciones ejecutándose indefinidamente. No cambiar configuración global, desactivar protecciones ni alterar dependencias/versiones a ciegas.
- Si falla el baseline, distinguir fallos preexistentes de los introducidos, documentar evidencia y acordar un plan explícito de remediación o aislamiento antes de implementar.
- Reportar causa comprobada, pasos ejecutados y acción necesaria. Nunca declarar terminado un slice sin sus verificaciones.

### Durante el trabajo y al terminar

- Mantener diffs pequeños; respetar arquitectura y contratos; agregar pruebas pertinentes; evitar dependencias innecesarias y mantenimiento oportunista. Explicar decisiones no evidentes.
- Al terminar ejecutar backend lint/tests/build y frontend lint/tests/build; Prisma validate y migrate status cuando apliquen; verificadores PostgreSQL pertinentes; `git diff --check`; revisar también archivos nuevos no rastreados y hacer code review final.
- GitHub Actions (`.github/workflows/ci.yml`) repite en cada pull request y en `main`, contra un PostgreSQL desechable del runner: lint, pruebas y build de backend y frontend, Prisma validate, migraciones desde cero, que coincidan con el esquema y los verificadores de `backend/scripts/ci-verificadores.mjs` (localmente: `DATABASE_URL=<PostgreSQL local> node scripts/ci-verificadores.mjs [filtro]`). Un verificador nuevo se agrega a esa lista con su base aislada.
- Si el slice tiene interfaz, revisar la definición de terminado de `docs/PRINCIPIOS-UX.md` y anotar en el PR lo que no aplica.
- Informar resultados, limitaciones, hallazgos, impacto y entorno utilizado.

### Criterio de entrega y seguridad

- Solo informar `Quality Gate: VERIFIED` cuando se cumplan criterios de aceptación, pasen todas las verificaciones obligatorias aplicables, no haya hallazgos críticos pendientes y se identifique el entorno. En cualquier otro caso informar `Quality Gate: NOT VERIFIED`.
- Nunca ejecutar reset de base de datos sin autorización ni probar accidentalmente contra staging/production. No divulgar secretos, no usar `npm audit fix` indiscriminadamente y no descartar cambios ajenos.
