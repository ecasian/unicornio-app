# Arquitectura del MVP — Yogurt Unicornio

## Alcance y estructura

### Convención de idioma

Los módulos internos del dominio usan nombres en español; por ejemplo,
`backend/src/modules/autenticacion` y
`frontend/src/modules/autenticacion`. La API pública conserva `/api/auth`,
los permisos `auth:*`, el evento `auth:expired` y las variables `AUTH_*` por
compatibilidad con clientes y configuración existentes. También se conservan
los nombres de comandos `auth:*`, archivos de scripts y carpetas de migraciones
ya publicados: cambiarlos requiere una migración coordinada de consumidores,
automatizaciones o historial. Los nombres TypeScript exportados `AuthModule`,
`AuthService` y `AuthenticatedUser` también se conservan temporalmente; cambiar
esos símbolos requiere actualizar los módulos y pruebas que los importan. Las
rutas visibles son `/login`; cerrar sesión es una acción autenticada, no una
ruta pública.

Aplicación web modular, con frontend y backend separados, API REST y una base
PostgreSQL. Las vistas Administrador y Repartidor utilizan las mismas reglas de
dominio del backend. El MVP original no autenticaba; el slice
`feat/auth-rbac-audit` agrega usuarios internos, sesiones y permisos de backend.
La selección manual del repartidor permanece para el flujo, mientras que las
cuentas con rol `REPARTIDOR` quedan ligadas a un único repartidor.

Estructura propuesta para la implementación posterior:

```text
frontend/src/
  app/                 navegación y composición de vistas
  modules/             clientes, catalogo, stock-objetivo, sucursales,
                       existencias, reposicion, pedidos, bitacora, repartidores
  shared/              cliente REST, tipos y componentes comunes
backend/src/
  modules/             mismos límites funcionales y reglas del dominio
  db/                  conexión PostgreSQL y migraciones
  shared/              validación, errores y configuración
docs/                  decisiones y referencias del producto
```

## Módulos

| Módulo | Responsabilidad |
| --- | --- |
| Clientes | Alta, edición, activación, desactivación y consulta de tiendas externas. |
| Repartidores | Catálogo simple y selección de un repartidor activo. |
| Catálogo | Sabores, las dos presentaciones iniciales y disponibilidad por sabor. |
| Stock objetivo de clientes | Cantidades configuradas por el administrador para el surtido de cada cliente externo. |
| Stock objetivo de sucursales | Objetivo base permanente en litros por sucursal y sabor; separado del inventario por turno y del concentrado de necesidades. |
| Propuesta diaria de abastecimiento de sucursales | Snapshot versionado de referencia y decisión humana; no crea pedidos ni movimientos de inventario. |
| Consolidado de abastecimiento aprobado | Consulta de solo lectura de la última versión por sucursal/fecha y suma únicamente las decisiones confirmadas no obsoletas. |
| Visitas | Registra la llegada del repartidor al cliente antes del levantamiento. |
| Historial administrativo de visitas | Consulta de solo lectura de llegadas por día, cliente y repartidor. |
| Existencias | Captura y consulta de snapshots completos e históricos. |
| Reposición (futura) | Cálculo derivado del objetivo y la existencia vigente; no persiste una entidad `Reposicion`. |
| Pedidos a producción | Creación automática con la cantidad necesaria al guardar existencias; consulta de solo lectura en `/produccion`. |
| Bitácora | Registro automático y consulta de movimientos. |

Las experiencias incluyen `/admin`, `/repartidor` y `/produccion`. El pedido
se crea al guardar existencias y se recalcula al corregirlas mediante un nuevo
snapshot. `/produccion` no escribe datos.

El módulo de sucursales conserva separados el concentrado de necesidades en
cubetas, los inventarios físicos por turno y el objetivo base en litros.
El concentrado de necesidades se retiró antes de operar (la propuesta de
abastecimiento lo sustituye): no tiene pantalla ni rutas (`/concentrado-sucursales`
y `/sucursales/:id/necesidades` ya no existen); sus tablas e historial se conservan.
El catálogo de sucursales vive en `/configuracion/sucursales`.

## Navegación del ERP web

El ERP agrupa sus pantallas en cuatro secciones de trabajo, cada una con
pestañas en orden de uso, y una entrada de Configuración
(`frontend/src/app/navigation.ts` es la única fuente del mapa):

- Producción: qué producir, pedidos anticipados, YogurtBase, inventario y
  traspasos. El detalle por tienda (`/produccion`) y por sucursal
  (`/produccion/abastecimiento-sucursales`) se abren desde «Qué producir» y
  marcan esa pestaña.
- Sucursales: inventario en vivo, inventario por turno, propuestas y cortes de caja.
- Reparto: captura y visitas.
- Configuración (`/configuracion`): catálogos (sabores, productos y precios,
  clientes, repartidores), sucursales (catálogo en `/configuracion/sucursales`,
  objetivos, horarios, ubicación de producción), equipo (usuarios y roles,
  terminales de caja) y auditoría.

Las rutas de cada pantalla no cambian; solo se agrupan. Las secciones y
pestañas sin permiso no se muestran y la autorización sigue en el backend.
En el celular las secciones van en una barra inferior y las pestañas se
deslizan de lado.

El inicio (`/`) lista los pendientes que la cuenta puede resolver
(`GET /api/inicio/pendientes`, permiso `auth:session`; el backend filtra cada tipo
por el permiso que lo resuelve y omite los que están en cero):

- pedidos anticipados por confirmar (`pedidos-anticipados:manage`);
- traspasos con diferencia por resolver (`traspasos:resolve`);
- propuestas de abastecimiento de hoy en adelante cuya versión más reciente sigue
  en borrador, en sucursales activas (`abastecimiento:manage`);
- cortes de ayer y de hoy (turnos abiertos ese día local) con diferencia de
  efectivo o con ventas con diferencias de catálogo (`pos:manage`).

Solo cuenta estados que ya existen en cada módulo; no agrega estados de revisión.
Las cuentas sin ninguno de esos permisos (ni `tablero:read`) no tienen inicio:
entran directo a su primera sección.

El tablero (`GET /api/tablero?periodo=HOY|SIETE_DIAS|MES|ANIO`, permiso
`tablero:read`, solo `ADMIN_GENERAL`) acompaña a los pendientes. Todos los periodos
terminan hoy: 7 días incluye hoy y los seis anteriores; mes y año son el mes y el
año en curso. Reglas:

- Ventas: `VentaPos` sin `CancelacionVentaPos`, por `vendidaAt` (hora de la tablet).
  Los cobros de pedidos anticipados no son ventas del POS y no suman.
- Sucursal con menos venta: entre sucursales activas con alguna terminal, aunque
  vendan cero. «Menos» solo aparece con dos o más candidatas.
- Sabor más vendido: litros con `ProductoPos.litrosYogurt` vigente y la misma regla
  de mitad y mitad que el inventario de sucursal.
- Reposición de tiendas: `cantidadSolicitada × Presentacion.litrosEquivalentes` de
  pedidos `VIGENTE` cuya visita (`VisitaCliente.llegadaAt`) cae en el periodo; la de
  menos reposición se elige entre tiendas activas visitadas, aunque no pidieran nada.
- Pedidos por entregar: pedidos anticipados `CONFIRMADO`, `EN_CAMINO` o
  `EN_SUCURSAL`, sin importar el periodo; `paraHoy` cuenta los que se entregan hoy.

El verificador `npm run verify:tablero-db` exige la base local aislada y vacía
`tablero_indicadores_test`.
«Registro de ventas» en los mockups se interpreta como Bitácora/Historial de
movimientos, sin ventas contables.

## Entidades y relaciones

| Entidad | Campos principales | Relaciones |
| --- | --- | --- |
| `Cliente` | `id`, `nombre`, `celular`, `direccion`, `manejaMedioLitro`, `activo`, `createdAt`, `updatedAt` | Tiene objetivos, visitas, snapshots, pedidos y movimientos. No se relaciona con sucursales. |
| `Sucursal` | `id`, `nombre`, `activo`, `createdAt`, `updatedAt` | Tiene concentrados de necesidades, inventarios por fecha/turno y objetivos base. |
| `StockObjetivoSucursal` | `sucursalId`, `saborId`, `litros Decimal(14,3)`, `createdAt`, `updatedAt` | Clave única por sucursal y sabor. Una fila con cero es objetivo explícito; sin fila significa no configurado. |
| `PropuestaAbastecimiento` | `sucursalId`, `fecha`, `version`, estado, snapshot de reporte fuente y timestamps | Versiones por sucursal/fecha. La versión más reciente es la actual; confirmadas e históricas se preservan. |
| `DetallePropuestaAbastecimiento` | `propuestaId`, `saborId`, estado de referencia, objetivo/existencia/sugerencia/decisión `Decimal(14,3)` | Snapshot inmutable de entradas al calcular; decisión nullable hasta captura explícita; `SIN_DATOS` no se interpreta como cero. |
| `Repartidor` | `id`, `nombre`, `activo`, `createdAt`, `updatedAt` | Identifica visitas, snapshots, pedidos y movimientos. No tiene otros campos en el MVP. |
| `Sabor` | `id`, `nombre`, `activo`, `createdAt`, `updatedAt` | Se relaciona con presentaciones mediante `SaborPresentacion` y aparece en los detalles. |
| `Presentacion` | `id`, `nombre`, `litrosEquivalentes`, `createdAt`, `updatedAt` | Valores iniciales: 1 litro (`1`) y 1/2 litro (`0.5`); no se crean otros tamaños en el MVP. |
| `SaborPresentacion` | `saborId`, `presentacionId`, `habilitada`, `createdAt`, `updatedAt` | Una combinación única por sabor y presentación. |
| `StockObjetivo` | `clienteId`, `saborId`, `presentacionId`, `cantidad`, `createdAt`, `updatedAt` | Una combinación única por cliente, sabor y presentación; su existencia define el surtido configurado. |
| `VisitaCliente` | `id`, `clienteId`, `repartidorId`, `llegadaAt`, `fechaLocal`, `numeroDelDia` (nulos en las anteriores) | Llegada con hora generada por el servidor. Única por tienda, repartidor, día local y número del día; un CHECK exige que día y número vayan juntos. Admite un solo snapshot original y sus correcciones versionadas. No registra salida ni ubicación. |
| `RegistroExistencias` | `id`, `clienteId`, `repartidorId`, `visitaClienteId`, `corrigeRegistroExistenciasId`, `createdAt` | Cabecera inmutable de un snapshot; la referencia nullable y única enlaza una corrección con su versión anterior sin permitir ramas. La visita es obligatoria en escrituras nuevas y nullable en BD para conservar históricos previos. |
| `DetalleExistencias` | `registroExistenciasId`, `saborId`, `presentacionId`, `cantidad` | Una fila por combinación operable; hereda la fecha/hora de su cabecera. |
| `PedidoProduccion` | `id`, `clienteId`, `repartidorId`, `registroExistenciasId`, `estado`, `createdAt` | Referencia obligatoria y única al snapshot que lo originó; tiene detalles. Solo se crea si existe algún faltante positivo. `estado` es `VIGENTE` o `SUSTITUIDO`; los pedidos anteriores se conservan. |
| `DetallePedido` | `pedidoProduccionId`, `saborId`, `presentacionId`, `cantidadSugerida`, `cantidadSolicitada` | Una fila por faltante positivo; hereda la fecha/hora de su cabecera. Ambas cantidades son iguales en este slice. |
| `MovimientoBitacora` | `id`, `clienteId`, `repartidorId`, `createdAt`, `tipo`, `registroExistenciasId` nullable, `pedidoProduccionId` nullable | `createdAt` es la fecha/hora del movimiento. Exactamente una referencia, según `tipo`. |
| `UsuarioInterno` | `id`, `nombre`, username único normalizado, correo histórico opcional, `passwordHash` Argon2id, `activo`, `repartidorId` nullable único, timestamps | Tiene roles y sesiones; la relación opcional con `Repartidor` limita las operaciones del rol `REPARTIDOR`. |
| `Rol`, `Permiso` | `codigo` único y nombre/descripción | Catálogos sembrados por migración; la matriz se relaciona mediante `RolPermiso`. |
| `UsuarioRol`, `RolPermiso` | Claves compuestas de sus dos FKs, `assignedAt` para `UsuarioRol` | Permiten roles múltiples y permisos declarativos sin duplicar usuarios. FKs restrictivas. |
| `Sesion` | UUID, `tokenHash`, `csrfHash`, `usuarioId` nullable, `expiresAt`, `revokedAt`, `lastSeenAt` | El valor aleatorio del navegador nunca se guarda en claro. Sesiones anónimas temporales sirven para CSRF previo al login. |
| `EventoAuditoria` | `id`, actor nullable, acción, ruta, método, resultado, requestId, metadata sin cuerpo, `createdAt` | Append-only por triggers que bloquean UPDATE, DELETE y TRUNCATE; los eventos previos al login o legacy conservan actor nulo. |
| `IntentoAcceso` | `claveHash`, contador y ventana, `bloqueadoHasta`, `updatedAt` | Límites persistentes por hash de correo/IP y por IP; no almacena correos ni contraseñas en claro. |

Para `REGISTRO_EXISTENCIAS`, solo `registroExistenciasId` tiene valor; para
`PEDIDO_PRODUCCION`, solo `pedidoProduccionId` tiene valor. Los IDs históricos
permanecen válidos cuando se desactiva un cliente, sabor o repartidor. Ninguno
de esos catálogos se elimina físicamente. `Reposicion` no figura entre las
entidades porque su resultado se calcula y no se persiste.

## Reglas de negocio

1. `StockObjetivo` y `RegistroExistencias` son conceptos distintos. El
   administrador configura el primero; el repartidor captura el segundo.
2. Una combinación sabor/presentación es operable para un cliente solo cuando
   existe un `StockObjetivo` explícito, `Sabor.activo = true`,
   `SaborPresentacion.habilitada = true` y la presentación está permitida para
   el cliente. Para 1/2 litro esto exige `Cliente.manejaMedioLitro = true`.
   Un objetivo ausente excluye la combinación; `StockObjetivo.cantidad = 0`
   la mantiene en el surtido operativo. Guardar el stock objetivo reemplaza
   solo las combinaciones operables: las de sabores inactivos o de 1/2 litro
   no permitido se conservan y vuelven a operar al reactivarse.
3. Las capturas nuevas incluyen todas las combinaciones operables del cliente.
   Una cantidad de cero se registra explícitamente; una combinación omitida
   hace incompleto el snapshot. Los snapshots anteriores no se modifican.
4. Las cantidades son enteros no negativos. Antes de un levantamiento operativo
   se registra una visita del mismo cliente y repartidor. El servidor
   fija `llegadaAt`; el celular no la envía. No hay salida, GPS, rutas ni tracking.
   Cada visita admite un solo levantamiento original: un segundo POST con la
   misma visita responde 409 y no crea snapshot ni pedido; un error se resuelve
   con una corrección versionada. El índice único parcial
   `RegistroExistencias_visita_original_key` lo garantiza en PostgreSQL. La
   llegada debe pertenecer al día calendario actual de `BUSINESS_TIMEZONE` o,
   hasta las 06:00, al anterior (DN-4); cualquier otra responde 409 y exige
   registrar una llegada nueva. Las correcciones conservan la visita y el día
   originales. `visitas/plazo-visita.ts` es el único lugar que define el plazo;
   lo usan `visitas/hoy`, la llegada, el levantamiento y la entrega. Las
   escrituras lo evalúan después de tomar el candado por cliente, así que
   decide el instante en que se guarda.
   `POST /clientes/:id/visitas` es idempotente: toma el candado por cliente y,
   si la visita pedida ya existe hoy, la devuelve con 200 y `retomada: true`;
   solo responde 201 al registrar una llegada nueva. `numeroDelDia` es la
   posición de la visita en el día: pedir el siguiente registra otra visita
   legítima y responde 409 si la anterior no tiene levantamiento o si se salta
   un número. El número viaja con la `fecha` que informó `visitas/hoy`: si ya
   cambió el día, devuelve la visita de anoche dentro del plazo o responde 409,
   sin registrar otra. Sin número ni fecha (pantallas anteriores) se retoma la
   más reciente de hoy o, dentro del plazo, la de ayer sin terminar.

   **Capturas idempotentes** (`visitas/solicitud-reparto.ts`). Las cuatro
   escrituras (levantamiento, entrega y sus correcciones) siguen el mismo orden
   dentro de su transacción: candado de la clave (`pg_advisory_xact_lock` sobre
   `solicitud-reparto:<uuid en minúsculas>`), búsqueda de la clave en las dos
   tablas, candado de la tienda, reglas (visita, versión, plazo, combinaciones),
   candado de producción si es entrega, escritura y auditoría. Ese orden evita
   interbloqueos y hace que un reintento se confirme aunque hoy ya no pudiera
   guardarse. La intención se compara como texto (`contenidoDe`) y se
   reconstruye de los registros, que son inmutables; no se guarda aparte.

   | Respuesta | Cuándo |
   |---|---|
   | 201 `repetida: false` | Se guardó |
   | 200 `repetida: true` | La clave ya había guardado lo mismo; devuelve ese registro con su `vigente` |
   | 409 `CLAVE_EN_USO` | La clave guardó otra cosa; sin datos |
   | 409 `YA_REGISTRADA` | Se quiso crear y ya existe; trae `vigente` y `correccionPermitida` |
   | 409 `VERSION_ANTERIOR` | Se corrige una versión que ya no es la vigente; trae la vigente |
   | 409 `PLAZO_VENCIDO`, `SOLO_MISMO_DIA` | Plazo de DN-4 |

   La consulta por clave lee sin esperar candados: con la escritura en proceso
   responde `SIN_CONFIRMAR`, que no es una falla. La entrega devuelve además
   `registroVigenteId`: si el conteo cambió mientras se capturaba, la entrega se
   guarda igual (es un hecho físico) y la pantalla puede avisarlo.

   *Trazabilidad.* `EventoAuditoria` guarda en la misma transacción el
   `actorUsuarioId` (la cuenta que guardó) y en `metadata` el `recurso`, el
   `targetId` (la versión), `creada`, `repartidorId` (el de la visita), `visitaId`
   y `corrigeId`. El responsable de una versión es el actor del evento
   `MUTATION_SUCCEEDED` con ese `targetId` y `creada: true`; un reintento queda con
   `creada: false`. Los eventos anteriores no llevan esos datos ni se completan.

   *Cómo retirar la compatibilidad sin clave.* 1) Con la pantalla nueva en
   operación, contar por día los registros nuevos con `claveSolicitud` nula en
   ambas tablas. 2) Tras 14 días seguidos en cero, quitar `IsOptional` en
   `ClaveSolicitud()` y volver obligatoria la clave en `solicitudRepetida`.
   3) Cambiar el caso T16 del verificador para exigir 400 sin clave. La columna
   sigue aceptando nulos por el historial; no se inventan claves anteriores.
   `GET /clientes/:id/visitas/hoy` devuelve `ahora` y `terminaAt` del servidor,
   las visitas del día con su avance derivado y los ids del levantamiento y la
   entrega vigentes y, aparte, `diaAnterior` con las de ayer y su `limite`. Dos visitas legítimas siguen generando dos pedidos vigentes; esa
   regla no cambia en este slice.

   *Estado en la pantalla* (`frontend/src/modules/repartidor-inicio/avance.ts`).
   El encabezado sale de `visitas/hoy` y la captura de la entrega vigente: dos
   consultas que pueden responder en momentos distintos. Los ids del conteo y de la
   entrega de una visita solo crecen y sus versiones no se borran, así que ambas se
   fusionan (`structuralSharing`) por el id mayor: una respuesta anterior que llega
   tarde no regresa nada. Si se sabe de una versión más reciente que la cargada, se
   consulta una vez; mientras no llegue, la cargada se muestra como anterior y no se
   puede guardar encima. No hay consultas periódicas ni reenvíos.

   *Visibilidad y foco.* `AuthenticatedLayout` mide la cabecera y la barra inferior
   y las publica como `--alto-cabecera` y `--alto-barra` para `scroll-padding`; si
   juntas pasan de un tercio del alto, la cabecera deja de quedarse fija.
   `shared/foco.ts` devuelve el foco cuando el control que se usó ya no está.
5. Guardar existencias genera automáticamente un pedido si alguna combinación
   necesita producción. Para cada una se calcula
   `cantidadNecesaria = max(stockObjetivo - existenciaActual, 0)`; solo se
   persisten detalles con faltante positivo. Si todos son cero, se conserva el
   snapshot sin pedido. `cantidadSugerida` y `cantidadSolicitada` coinciden en
   este slice. No hay edición libre de cantidades de producción.
6. Una corrección crea otra versión inmutable del snapshot. Solo el último
   registro de la cadena es vigente y puede corregirse de nuevo. Conserva
   cliente, repartidor, visita y combinaciones originales; valida el surtido
   vigente y recalcula faltantes con el objetivo actual en una transacción.
   El pedido anterior queda `SUSTITUIDO` y se crea uno `VIGENTE` solo si hay
   faltantes. `/produccion` consulta únicamente pedidos `VIGENTE` ligados al
   snapshot que sigue vigente; el detalle y el consolidado se derivan del
   mismo conjunto dentro de una lectura `RepeatableRead`.
7. Los totales conservan por separado unidades de 1 L y de 1/2 L. Los litros
   equivalentes se calculan como `unidades1L + unidades500ml * 0.5`.
8. Una desactivación impide nuevas operaciones con el catálogo desactivado,
   pero conserva los registros históricos que lo referencian.
9. Los catálogos y configuraciones modificables tienen `createdAt` y
   `updatedAt`. Los registros históricos y movimientos tienen `createdAt`
   como fecha/hora del evento; sus detalles toman esa fecha/hora de la
   cabecera, sin timestamps propios.
10. `StockObjetivoSucursal` es el objetivo base permanente en litros deseados
    tras abastecimiento. Es independiente de `StockObjetivo` de clientes,
    `ReporteInventarioSucursal` y `NecesidadSucursal`.
11. El reemplazo de objetivos de una sucursal es completo y transaccional.
    Cero se persiste explícitamente; una fila ausente no equivale a cero.
    Los objetivos existentes de sabores inactivos deben preservarse sin cambio
    al reemplazar el conjunto; no se pueden crear ni editar mientras el sabor
    permanezca inactivo.
12. La comparación usa únicamente el snapshot confirmado exacto de sucursal,
    fecha y turno seleccionados. Valores sin fila permanecen ausentes; la
    diferencia informativa se calcula como objetivo menos existencia solo
    cuando existen ambos. No genera pedidos ni reposición automática.
13. Los ajustes de cantidad por jornada pertenecen a otro slice y nunca
    sobrescriben este objetivo base. No se aplica al inventario de sucursales
    el umbral del 50% usado en el dominio de clientes externos.
14. La propuesta para fecha D usa exclusivamente el inventario VESPERTINO
    confirmado de D−1; no combina turnos ni usa borradores. La sugerencia es
    `max(objetivo − existencia, 0)` solo cuando ambas entradas existen.
    Cuando alguna falta, se marca `SIN_DATOS`, no se asigna sugerencia y Fer o
    Jonathan pueden ingresar una decisión manual explícita, incluso cero.
15. Una propuesta permanece BORRADOR hasta confirmación; la cantidad decidida
    es editable solo en borrador y requiere una entrada explícita para cada
    sabor activo. La confirmación la vuelve inmutable. Si cambia la fuente del
    borrador, la confirmación queda bloqueada; recalcular crea una nueva
    versión con nuevas sugerencias y decisiones manuales sin definir, dejando
    intacta la versión anterior. Una versión confirmada puede seguirse de una
    nueva versión, que tampoco sobrescribe el historial.
16. El consolidado diario usa la fecha calendario de `BUSINESS_TIMEZONE` y
    selecciona una sola versión (la más reciente) por sucursal. Una última
    versión BORRADOR se presenta como `PENDIENTE` y oculta cualquier
    confirmación anterior; una versión obsoleta se presenta como
    `REQUIERE_REVISION`. Solo se suman `decisionLitros` de la última versión
    `CONFIRMADA` y vigente. Los detalles ausentes continúan como ausentes y el
    cero explícito permanece visible. Sucursales inactivas se incluyen para
    preservar la lectura histórica. El concentrado de cubetas, yogurt base,
    inventario disponible y pedidos de clientes son fuentes separadas y no se
    incluyen en este resumen. La lectura se ejecuta en `RepeatableRead` y no
    cambia propuestas ni estados.
17. El surtido de una sucursal son los sabores activos con
    `StockObjetivoSucursal` explícito (un objetivo de cero cuenta). Un
    borrador de cierre solo admite sabores del surtido y puede estar
    incompleto; confirmarlo exige litros explícitos para todos, incluso cero.
    Una sucursal sin surtido no puede confirmar cierres hasta que un
    administrador configure su stock objetivo.
18. Un cierre confirmado no se edita. `ADMIN_GENERAL` lo corrige con
    `POST /api/inventario-sucursales/reportes/:id/correcciones` (permiso
    `inventario-sucursales:correct`), que exige el surtido completo y un motivo.
    La versión anterior pasa a `SUSTITUIDO` con sus detalles y su autor; la
    nueva queda `CONFIRMADO` con `corrigeReporteId`, el actor y el motivo. Solo
    se corrige la versión vigente, y el índice parcial
    `ReporteInventarioSucursal_vigente_key` garantiza un único reporte vigente
    por sucursal, fecha y turno. Las consultas, la comparación con el objetivo y
    la propuesta usan solo la versión vigente; la propuesta basada en la
    versión sustituida queda obsoleta y debe recalcularse.
19. Una empleada puede cerrar cualquier sucursal activa, pero confirma a lo
    más un cierre por fecha y turno: no puede cerrar el matutino del mismo día
    en dos sucursales, y sí puede doblar turno (matutino y vespertino). Se
    valida al abrir el cierre y otra vez al confirmar; cuentan también sus
    cierres que después se sustituyeron por una corrección.

## Inventario de producción y traspasos a sucursal

- `MovimientoInventarioProduccion` es el libro de producto terminado de
  producción en litros por sabor; el saldo es la suma de sus movimientos. Cada
  movimiento referencia exactamente su origen: `CONTEO` (conteo físico),
  `SABORIZADO` (acondicionamiento de YogurtBase), `TRASPASO_SALIDA`,
  `AJUSTE_TRASPASO` o `CANCELACION_TRASPASO`. Las escrituras que leen o cambian saldos se serializan con
  un advisory lock.
- `ConteoProduccion` guarda, por sabor contado, el saldo del sistema y lo
  contado; la diferencia se registra como movimiento. El primer conteo es el
  inventario inicial. Los sabores no contados no cambian.
- El saborizado suma `litrosObtenidos` en la misma transacción del
  acondicionamiento; un reintento idempotente no duplica la entrada. Los
  acondicionamientos anteriores a este slice no se acreditan: el conteo inicial
  fija el punto de partida.
- `TraspasoSucursal` se arma por sabor y formato (`CUBETA_10`, `CUBETA_6`,
  `CUBETA_4`, `LITRO`). Al enviarlo se descuentan sus litros de producción; no
  se envía más del saldo de cada sabor. La empleada lo recibe en la tablet de
  la sucursal (`POST /api/pos/terminal/traspasos/:id/recepcion`) registrando la
  cantidad recibida de cada línea, incluso cero. Si todo coincide queda
  `RECIBIDO`; si no, `CON_DIFERENCIA` y la nota de recepción es obligatoria
  (3 a 500 caracteres).
- La tablet consulta el historial de su sucursal
  (`GET /api/pos/terminal/traspasos/historial?desde=&hasta=`, días locales,
  máximo 31, por defecto los últimos 7): traspasos enviados o recibidos en el
  rango, en todos los estados, con `recepcion: { fecha, turno }`. El turno se
  deduce del horario vigente de la sucursal (antes del inicio del vespertino es
  matutino); sin horario completo, `turno` es nulo. No incluye saldos.
- Solo `ADMIN_GENERAL` (`traspasos:resolve`) resuelve una diferencia, con nota
  obligatoria: `AJUSTAR_PRODUCCION` regresa a producción lo no recibido (o
  descuenta lo recibido de más) y `PERDIDA` deja la diferencia registrada sin
  ajustar. El traspaso queda `RESUELTO`.
- Un traspaso `ENVIADO` puede cancelarse (`traspasos:cancel`, ADMIN_GENERAL y
  OPERADOR_PRODUCCION) con motivo obligatorio; fuera de `ADMIN_GENERAL`, solo
  quien lo envió. Los litros regresan a producción con `CANCELACION_TRASPASO`
  y el traspaso queda `CANCELADO`, fuera de la recepción. Cancelar y recibir
  bloquean la misma fila: si coinciden, solo una gana. Un trigger de PostgreSQL
  solo permite las transiciones `ENVIADO → RECIBIDO | CON_DIFERENCIA |
  CANCELADO` y `CON_DIFERENCIA → RESUELTO`.
- No se envía ningún traspaso hasta que exista el conteo inicial de producción.
- Lo recibido es lo que se acreditará a la sucursal cuando exista su inventario
  esperado (conteo de entrada + traspasos recibidos − ventas), en un slice
  posterior. Las entregas a tiendas externas descuentan de producción en
  litros equivalentes (`ENTREGA_TIENDA`; una corrección registra la diferencia).

### Reparto a tiendas externas (reglas aprobadas, sin implementar)

DN-1 a DN-9 están aprobadas en `AGENTS.md`; su estado y el diseño propuesto, en `docs/FASE-0B-VISITAS.md`. Lo que sigue no
existe todavía en el código ni en la base. Restricciones que debe respetar quien lo implemente:

| Regla | Restricción de arquitectura |
|---|---|
| DN-1 | El faltante de la tienda y la salida real son dos datos. El faltante sustituye al cálculo actual del pedido; no se le suma |
| DN-2 | Procesado es un hecho con responsable y fecha, no un estado deducido del calendario |
| DN-3 | Lo pendiente se compara por tienda, sabor y presentación, y disminuye con cada entrega parcial |
| DN-4 | La ventana hasta las 06:00 se define en un solo lugar y la usan la consulta, el levantamiento y la entrega. La visita conserva su día en consultas y pedidos |
| DN-5 | La última captura es de la tienda, no del repartidor. El aviso no expone datos de la visita ajena; `RepartidorScopeGuard` no se relaja |
| DN-6 | Anular agrega un registro; no borra ni modifica. Los movimientos se compensan en el libro del que salieron, una sola vez |

Inventario del repartidor (DN-7 a DN-9):

| Hecho físico | Contabilidad | Origen → destino |
|---|---|---|
| Carga confirmada por producción y repartidor | Transferencia | Producción → repartidor |
| Entrega en tienda | Salida definitiva | Inventario del repartidor → fuera |
| Devolución diaria del sobrante | Transferencia | Repartidor → producción |
| Merma retirada de la tienda | Registro, sin entrada al inventario disponible | Tienda → fuera |
| Corrección | Diferencia entre versiones | El mismo inventario de la versión corregida |

Cada hecho genera un solo movimiento neto. Una entrega mayor que lo registrado se acepta y abre una incidencia de
conciliación, sin alterar la carga. Hoy la entrega descuenta directamente de producción (`ENTREGA_TIENDA`,
`AJUSTE_ENTREGA_TIENDA`); ese comportamiento se conserva hasta autorizar la transición y nunca convive con un segundo
descuento por la misma entrega. Los pedidos especiales serán una entidad aparte: no son `PedidoProduccion` ni
`PedidoAnticipado` y no generan movimientos de inventario al registrarse.

## Presencia física por ubicación

- `Sucursal` guarda `latitud`, `longitud` (ambas o ninguna) y `radioMetros`
  (5 a 500, 30 por defecto); `UbicacionProduccion` es la fila única (id = 1)
  de producción. Solo `ADMIN_GENERAL` (`ubicaciones:manage`) las configura en
  `/admin/ubicaciones` y calibra con `POST /api/ubicaciones/prueba`, que no
  guarda nada.
- `verificarPresencia` (backend) exige, salvo a `ADMIN_GENERAL`, una lectura del
  navegador con precisión de ± 50 m o mejor y a no más del radio (haversine).
  Se aplica al abrir y al confirmar el cierre por QR, al recibir un traspaso,
  al enviarlo y al registrar un conteo de producción; si falta la ubicación del
  lugar, se bloquea.
- Se guardan solo distancia y precisión en metros (`confirmacionDistanciaM`,
  `envioDistanciaM`, `recepcionDistanciaM`, `ConteoProduccion.distanciaM` y sus
  precisiones); nulas cuando opera el administrador. La Geolocation API solo
  funciona con HTTPS (o localhost). Una app que falsifica el GPS puede pasar;
  la presencia fuerte llegará con el equipo fijo por sucursal.

## Experiencia de usuario

`docs/PRINCIPIOS-UX.md` define los estándares de todos los módulos y la definición de terminado de los slices con interfaz.
Consecuencias para la arquitectura:

- La API responde errores en español que se pueden mostrar. La traducción de fallas de red y de servidor debe quedar en un
  solo lugar del frontend (`shared/api`); hoy cada pantalla muestra el mensaje recibido.
- Una escritura sin respuesta es de resultado incierto: la pantalla consulta el estado antes de ofrecer repetirla. Las
  operaciones nuevas que puedan repetirse necesitan identidad propia (clave de solicitud o clave de negocio única).
- El avance de un proceso se recupera del servidor, no del almacenamiento del navegador. La cola sin internet de la tablet es
  la excepción autorizada.
- Una respuesta con datos estimados, incompletos o por conciliar lo indica en el contrato, para que la pantalla lo muestre.

## Responsabilidades por vista

**Administrador:** crea y edita clientes; activa o desactiva clientes, sabores
y repartidores; configura `manejaMedioLitro`, sabores, disponibilidad de
presentaciones por sabor, stock objetivo de clientes y objetivo base de
sucursales; consulta existencias, pedidos y bitácora. Las presentaciones
iniciales se mantienen limitadas a 1 L y 1/2 L; no se crean tamaños
adicionales durante el MVP.

**Repartidor:** selecciona manualmente un repartidor activo y un cliente activo;
consulta objetivos, marca su llegada y registra existencias. No crea sabores ni
movimientos de bitácora de forma manual. El pedido nace al guardar el snapshot.

**Producción:** `/produccion` consulta de solo lectura los pedidos vigentes cuya
visita asociada ocurrió en la fecha local solicitada. La fecha se interpreta en
`BUSINESS_TIMEZONE` (por defecto `America/Mexico_City`); sin fecha, usa el día
calendario local anterior. La fecha de visita permanece como criterio aunque
el snapshot se haya corregido después. Muestra detalle por tienda y
consolidado por sabor/presentación a partir de `cantidadSolicitada`; fechas sin
pedidos devuelven una respuesta vacía. No permite editar ni enviar pedidos.
El flujo de Producción no implementa operaciones de sucursales ni producción
vespertina.

**Consolidado de abastecimiento aprobado:**
`/produccion/abastecimiento-sucursales` consulta en `BUSINESS_TIMEZONE` una
fecha operativa (por defecto, hoy). Por cada sucursal muestra la última versión
de propuesta: solo una confirmada y no obsoleta aporta litros decididos al
detalle y consolidado; un borrador queda pendiente, una referencia obsoleta
requiere revisión y la ausencia de propuesta se señala aparte. El total usa
Decimal exacto y no representa producción fabricada ni inventario disponible.
El concentrado de sucursales, YogurtBase y pedidos de clientes externos no se
combinan con esta consulta. La vista es de solo lectura.

**Historial administrativo de visitas:** `/admin/visitas` consulta
`VisitaCliente.llegadaAt` como fuente de verdad, en el día calendario de
`BUSINESS_TIMEZONE` (por defecto `America/Mexico_City`). Sin fecha explícita,
usa hoy, a diferencia de Producción, que usa ayer. Los filtros de cliente y
repartidor son opcionales. Devuelve todas las visitas en orden descendente de
llegada, incluidas visitas repetidas y las vinculadas a clientes o repartidores
inactivos. No escribe, edita ni elimina visitas. La ruta requiere el permiso
`visitas:read`; la autorización no cambia la fuente ni el contrato de consulta.

## Autenticación, permisos y auditoría

### Mismo origen y proxy

La SPA y la API se publican bajo el origen del Frontend. El cliente usa
`/api/...` relativo. En desarrollo, Vite escucha en `http://127.0.0.1:4173` y
proxy `/api` a `API_PROXY_TARGET` (por defecto `http://127.0.0.1:3000`). Esta
variable no lleva prefijo `VITE_` y no se incluye en el bundle.

El contenedor de Frontend ejecuta Caddy. `Caddyfile` atiende primero `/api` y
`/api/*` con `reverse_proxy {$BACKEND_UPSTREAM}` sin reescribir la ruta. El
proxy conserva método, query, body, cookies y encabezados `Set-Cookie`; las
rutas restantes usan `try_files {path} /index.html` para el fallback SPA. Si
Backend no responde, `/api/*` entrega error de proxy (502), nunca `index.html`.
`BACKEND_UPSTREAM` es una URL runtime completa, incluyendo host privado y el
puerto interno exacto informado por la plataforma. Caddy escucha en `PORT`
asignado al servicio.

### Sesiones y CSRF

`PUBLIC_ORIGIN` es obligatorio y debe ser el origen exacto, sin path ni barra
final. Las únicas rutas públicas son `GET /api/health`, `GET /api/auth/csrf` y
`POST /api/auth/login`; el resto requiere sesión autenticada y permiso
explícito. Las rutas sin matriz de permiso se deniegan por defecto.

El backend genera un token de sesión aleatorio de 256 bits y guarda solo su
SHA-256 en PostgreSQL. La cookie de sesión es host-only, `HttpOnly`,
`SameSite=Lax`, `Path=/`, con duración fija de 8 horas; se llama `__Host-...`
y agrega `Secure` cuando `PUBLIC_ORIGIN` usa HTTPS. No contiene atributo
`Domain`. El token CSRF queda ligado a la fila de sesión: una cookie no
HttpOnly separada permite conservar un token sincronizador estable entre
pestañas, y el cliente lo envía en `X-CSRF-Token` en cambios de estado.
Toda escritura valida que `Origin` coincida exactamente con `PUBLIC_ORIGIN` y
que el hash CSRF corresponda a la sesión. No se usa JWT ni `localStorage`.

Contraseña: Argon2id, 64 MiB de memoria, 3 iteraciones, paralelismo 1 y hash de
32 bytes. El login usa respuesta genérica para correo/contraseña incorrectos y
límites persistentes de 10 intentos por combinación de correo/IP y 100 por IP
en 15 minutos. El backend usa la IP observada por su servidor HTTP; la
topología de staging deberá mantenerlo accesible solo desde el proxy privado.

### Matriz de roles

| Rol | Acceso |
| --- | --- |
| `ADMIN_GENERAL` | Rol de los dueños: todos los permisos, incluida la gestión de sucursales, inventarios y abastecimiento; administra usuarios y roles y consulta auditoría. `ADMIN_SUCURSALES` se retiró y sus cuentas pasaron a este rol. |
| `CAPTURISTA_SUCURSAL` | Empleada de sucursal: captura y confirma el cierre por turno de cualquier sucursal activa mediante su QR, con PIN personal en su navegador autorizado; un cierre por fecha y turno. Recibe traspasos con el QR de recepción de la sucursal. No consulta el consolidado. |
| `REPARTIDOR` | Lectura de clientes, catálogo y stock objetivo de clientes; registrar visitas y existencias; solo el `Repartidor` asignado a su usuario. |
| `OPERADOR_PRODUCCION` | Lectura/registro de Producción y YogurtBase; conteos del inventario de producción, envío de traspasos y cancelación de los que envió mientras van en camino; lectura de catálogo, sucursales, inventarios y abastecimiento aprobado. No resuelve diferencias de traspasos. |

La matriz de permisos es persistente en `Rol`, `Permiso` y `RolPermiso`; el
backend resuelve permiso por método/ruta y deniega rutas no registradas.
La cuenta de la empleada no está ligada a una sucursal y tiene un PIN de seis
dígitos. Su navegador personal se autoriza con una invitación de un solo uso
(ver «Cierre de sucursales mediante QR y cuenta personal»); los registros
antiguos `EquipoSucursal` ya no autorizan sesiones.
La credencial del navegador vence a los 90 días, se guarda por hash y es revocable.
Cerrar sesión y confirmar un cierre conservan la autorización del navegador.
El backend comprueba la cuenta y el navegador en cada sesión de captura y aplica
límites persistentes de intentos. Los cierres conservan turno, fecha y persona
que confirmó. Los históricos sin autor conservan ese dato ausente.

Eliminar una cuenta inactiva revoca sus sesiones, invalida su contraseña o PIN
y libera su ficha de reparto cuando existe. La cuenta sale del listado y no
puede reactivarse. Su identidad y nombre de usuario se conservan para auditoría
y cierres previos, y el nombre queda reservado.

Frontend oculta opciones no autorizadas, protege rutas profundas y muestra
403. Cambiar roles, desactivar usuario o restablecer contraseña revoca sesiones
activas. No se permite desactivar ni quitar el rol al último administrador
general activo; un advisory lock serializa esos cambios concurrentes.

El bootstrap del primer administrador requiere terminal interactiva, solicita
contraseña sin mostrarla, comprueba que no haya un administrador activo y usa
un lock de base. El evento de bootstrap tiene actor nulo porque todavía no
existía una sesión autenticada. No hay usuario ni contraseña por defecto.

### Auditoría

Cada mutación HTTP agrega `MUTATION_REQUESTED` antes del controller. Al resolver
la operación, agrega `MUTATION_SUCCEEDED`; si falla, registra
`MUTATION_FAILED` después del rollback del servicio. Los eventos terminales
usan `requestId` generado por Backend y un índice PostgreSQL único parcial que
permite como máximo un resultado terminal por solicitud. Reintentar la misma
escritura terminal es idempotente; un resultado terminal incompatible se
rechaza. La API no presenta éxito si no puede persistir el evento terminal:
responde 503 e incluye el `requestId` en el encabezado de respuesta para
revisión antes de reintentar.

Los terminales `MUTATION_SUCCEEDED` de las operaciones transaccionales se
insertan con el actor autenticado dentro de la misma transacción PostgreSQL que
la mutación. La respuesta de éxito se emite después del commit. Esto aplica a
autenticación (login/logout/administración), visitas, captura y corrección de
existencias con sus pedidos y movimientos, captura/confirmación de inventario
por turno, lotes y acondicionamientos de YogurtBase, propuestas (crear,
decidir, recalcular y confirmar), necesidades de sucursales (guardar y
confirmar), reemplazos de objetivos de stock y presentaciones de sabores. El
interceptor HTTP intenta registrar el terminal al resolver la ruta; si ya fue
escrito en la transacción, reconoce el mismo resultado y no crea otro evento.
Un fallo al escribir el éxito dentro de la transacción revierte también la
mutación.

Las altas y ediciones de clientes, sabores, repartidores y sucursales también
guardan `MUTATION_SUCCEEDED` en la misma transacción Prisma que el cambio. Si
la auditoría no puede insertarse, el cambio se revierte; el interceptor reconoce
el terminal existente y no duplica el evento. Cuando una operación falla y su
transacción revierte, el interceptor agrega `FAILED`; si la escritura de ese
terminal también falla, `REQUESTED` permanece sin terminal y significa
resultado desconocido hasta reconciliarlo por `requestId`. Ese ID correlaciona
auditoría, pero no vuelve idempotente la operación de negocio. No existe todavía
una ruta de entrega/surtido físico que registrar.
Antes de reintentar se debe seguir el contrato de cada ruta: por ejemplo,
acondicionamientos usan `claveSolicitud` con validación de mismo payload;
los reemplazos `PUT` de objetivos y presentaciones vuelven a guardar el estado
completo; confirmaciones inmutables pueden responder conflicto al segundo
intento; reintentar una captura de existencias con la misma visita responde
409 sin duplicar el snapshot ni el pedido, y las correcciones crean snapshots
versionados; repetir una llegada devuelve la visita ya registrada;
crear lotes y propuestas puede crear otro registro/versión; y guardar
un borrador de inventario o necesidades reemplaza el borrador identificado por
su clave de negocio. Ante `REQUESTED` sin terminal, primero se consulta el
estado del recurso para aplicar ese contrato; no se reenvía ciegamente un
`POST`. Los eventos no se editan ni eliminan.

Se guardan ruta, método, request ID, parámetros de ruta, ID de recurso devuelto
y status HTTP de errores; nunca el cuerpo, credenciales, hashes de correo,
cookies o tokens. Las denegaciones de sesión, permiso, CSRF y ámbito de
repartidor se registran antes de responder; si el registro falla, el Backend
falla cerrado con 503. `EventoAuditoria` es append-only: triggers bloquean
`UPDATE`, `DELETE` y `TRUNCATE`. Los registros/movimientos históricos no se
editan ni reciben actor retroactivo.

### Validación local y rollout de autenticación

El Quality Gate local usa PostgreSQL aislado y prueba el proxy Vite, cookies
HTTP locales, CSRF, permisos y auditoría. No valida atributos de cookie
`Secure`, TLS ni el proxy Railway. Antes de staging:

El smoke HTTP local (`npm run smoke:auth-http --prefix backend`) requiere que
`DATABASE_URL` ya apunte a `auth_rbac_audit_test` en loopback y que sus
migraciones estén aplicadas. Antes de iniciar servicios consulta
`current_database()`. Luego inicia su propio Backend con esa misma URL, espera
la dirección/puerto que el proceso anuncia por IPC y levanta Vite como proxy
same-origin en loopback y en un puerto del sistema. No consume
`AUTH_SMOKE_ORIGIN` ni llama servicios locales preexistentes. Rechaza
redirecciones y, ante éxito o fallo, cierra únicamente el Backend hijo y el
servidor Vite que creó. El comando
`npm run verify:auth-smoke-isolation --prefix backend` ejecuta el smoke con un
servidor local señuelo para comprobar que recibe cero solicitudes. Los
fixtures de prueba se desactivan y sus sesiones se limpian; el usuario
administrador DEMO preexistente se conserva. La auditoría append-only generada
por el smoke no se borra.

1. Confirmar el dominio HTTPS exacto en `PUBLIC_ORIGIN` y el upstream privado
   completo en `BACKEND_UPSTREAM`; Caddy debe ser el único proxy al Backend,
   y `trust proxy = 1` presupone exactamente ese salto.
2. Revisar logs de `REQUESTED` sin terminal y verificar que el índice parcial
   pueda crearse sin duplicados históricos; aplicar migraciones con
   `prisma migrate deploy`, sin reset.
3. Desplegar Backend y proxy Frontend; probar cookie host-only `Secure`,
   `HttpOnly`, `SameSite=Lax`, Origin/CSRF, 401/403, expiración, revocación,
   límites de login y matriz de roles antes de uso real.

El rollback de aplicación es a una versión compatible conservando la
migración y los eventos append-only. No retirar el índice parcial ni resetear
la base como rollback. Si auth o auditoría falla, cerrar escrituras y restaurar
la versión compatible; conservar Backend accesible solo por Caddy y revisar
solicitudes pendientes por `requestId` antes de reintentar. Staging y
producción siguen sin validarse desde este entorno.

### Variables de despliegue futuro

- Frontend: Dockerfile de `frontend/`, `BACKEND_UPSTREAM` con URL privada completa y `PORT` inyectado.
- Backend: `PUBLIC_ORIGIN` con el dominio HTTPS exacto del Frontend; `DATABASE_URL` existente y `BUSINESS_TIMEZONE` conservadas.
- Build de frontend: no requiere `VITE_API_URL`; todas las llamadas son relativas.
- Backend no debe exponerse como origen público para usar `X-Forwarded-For` con confianza; Caddy debe ser su único proxy de entrada.

Estas variables están documentadas para un deploy futuro. Railway no se ha
cambiado ni desplegado en este slice. Antes de considerar autenticación lista
para operación real, staging debe validar cookie `Secure`, proxy, CSRF,
sesiones revocables, códigos 401/403 y la matriz por endpoint.

## Flujo de registro de existencias

1. Al entrar a la vista, se selecciona un repartidor activo; después, un
   cliente activo.
2. El sistema muestra solo las combinaciones con `StockObjetivo` explícito,
   sabor activo, relación `SaborPresentacion` habilitada y presentación
   permitida para el cliente. Para clientes sin medio litro no muestra ni
   acepta filas de 1/2 litro. Un objetivo de cero sigue apareciendo.
3. El repartidor pulsa «Llegué a la tienda». El backend valida cliente y
   repartidor activos y registra `VisitaCliente.llegadaAt`, o devuelve la visita
   de hoy si ya existía. La pantalla lleva la selección en la dirección
   (`?repartidor=&tienda=`) y pide el avance a `GET /clientes/:id/visitas/hoy`:
   al recargar o volver continúa en el paso pendiente. Sin esa respuesta no
   ofrece registrar la llegada. «Retomar visita» solo cambia la visita que se
   muestra; «Registrar otra visita» pide confirmación y envía el número
   siguiente. Una pendiente de anoche se retoma con su día y su límite a la
   vista; el plazo se mide con la hora del servidor (`ahora`), no con la del
   dispositivo (`useVisitasDeTienda`). Tres reglas de la captura:
   - *No se pierde sola.* La captura abierta vive en `VisitaTienda` y ninguna
     actualización, cambio de día o guardado de otro equipo la cierra; si hay
     conflicto se comparan ambas versiones y decide la persona (abajo). Con cantidades
     sin guardar, navegar, usar Atrás o cerrar sesión pide confirmación
     (`useCambiosSinGuardar`, que necesita el enrutador de datos de
     `app/providers.tsx`) y recargar o cerrar muestra el aviso del navegador.
   - *No se afirma lo que no se sabe.* Un guardado está guardando, confirmado,
     rechazado (4xx) o por verificar (sin respuesta o 5xx). Por verificar
     consulta al servidor por la clave del envío y solo confirma si la
     encuentra guardada (`useEnvioVerificado`). Cada intención lleva su clave:
     la misma operación, versión y cantidades la conservan; cambiar algo genera
     otra. Que no aparezca no prueba que falló, así que sigue por verificar.
     Nunca reenvía solo: repetir es acción de la persona, usa la misma clave y
     no se duplica aunque el primer envío siga en camino. Si lo suyo se guardó y
     después alguien lo corrigió, dice ambas cosas y muestra lo vigente.
   - *Sin mensajes técnicos.* `shared/api/errores.ts` traduce los errores; el
     estado y el id de solicitud solo van a la consola del navegador.
   Resolver un conflicto (`Comparacion.tsx`): cuando el servidor responde
   `YA_REGISTRADA` o `VERSION_ANTERIOR` no se guardó nada y la pantalla compara,
   por producto y presentación, lo escrito con lo guardado, su fecha y hora, y
   marca cada diferencia de entregado, merma o conteo. «Dejar lo del sistema»
   descarta lo escrito tras confirmarlo. «Corregir con mis cantidades» no
   guarda: abre una corrección sobre la versión comparada, explica sus
   consecuencias y espera «Guardar corrección»; si la versión vuelve a cambiar,
   se compara otra vez. Una creación nunca se convierte sola en corrección. Con
   las mismas cantidades no se ofrece corregir: se explica que ya estaban
   registradas, sin decir quién las guardó. Si el conteo cambia durante la
   entrega, se avisa, se muestra el vigente y se conservan las cantidades: lo
   entregado se puede registrar.
   Límites: no se guarda nada en el equipo, así que se pierde lo no guardado si
   el sistema cierra el navegador por la fuerza, se apaga el celular o vence la
   sesión. Se pierde también la clave: al volver, la visita muestra lo que haya
   quedado guardado.
4. El repartidor introduce una cantidad no negativa para **cada** combinación,
   incluidos los ceros.
5. El backend valida la visita del mismo cliente y repartidor, que su llegada
   sea del día local actual o de anoche dentro del plazo de las 06:00 (DN-4),
   que la visita no tenga ya un levantamiento
   original y que el snapshot sea completo; guarda una nueva cabecera ligada a
   la visita con sus detalles.
   Los registros anteriores a esta entidad conservan `visitaClienteId = null`
   y siguen siendo legibles. Nunca se sobrescriben.
6. En la misma transacción crea un movimiento `REGISTRO_EXISTENCIAS` con
   cliente, repartidor, fecha/hora y referencia al snapshot.
7. Calcula faltantes con el objetivo validado y los detalles persistidos. Si
   alguno es positivo, crea pedido, detalles y movimiento `PEDIDO_PRODUCCION`
   en la misma transacción. Los históricos anteriores no se completan
   retroactivamente.

## Flujo Reparto → Producción

Repartidor → seleccionarse → seleccionar cliente → marcar «Llegué» → registrar
llegada → capturar existencias → guardar levantamiento → calcular faltantes →
crear pedido automáticamente → permitir corrección versionada si hubo error →
Producción consulta al día siguiente por tienda y en consolidado.

El flujo termina con la corrección versionada, el pedido recalculado cuando es
necesario y la confirmación al repartidor. Producción consulta pedidos
vigentes agrupados por el día local de la llegada.

## Bitácora automática

Los movimientos previstos son `REGISTRO_EXISTENCIAS` y `PEDIDO_PRODUCCION`.
El segundo se crea solo si hubo faltantes. `VisitaCliente` es la fuente de verdad
de la llegada y no genera un movimiento adicional. La bitácora se consulta
desde Administrador en un slice futuro y sus entradas
se crean únicamente como efecto de guardar correctamente el registro o pedido
correspondiente. Cada entrada guarda exactamente una de las referencias
`registroExistenciasId` o `pedidoProduccionId`, de acuerdo con `tipo`. No hay
captura manual, ventas contables ni entradas para acciones futuras fuera del
MVP.

### Transición al acceso por usuario

En Cuentas y permisos, verifica el usuario asignado a cada cuenta. Un administrador puede consultar `SELECT id, nombre, username FROM "UsuarioInterno" ORDER BY id;`. Antes de retirar el acceso con correo histórico, prueba el usuario de cada administrador en una ventana privada con su contraseña actual. El límite por cuenta e IP se comparte entre los dos identificadores.

### Cierre de sucursales mediante QR y cuenta personal

Cada hoja imprimible contiene dos enlaces estables `/cierre/:sucursalId/:turno`, uno por turno. El enlace no contiene PIN ni credenciales. La fecha operativa se resuelve en el Backend con `BUSINESS_TIMEZONE` al abrir el cierre. Solo en desarrollo local contra `auth_rbac_audit_test`, `LOCAL_DEMO_DATE=YYYY-MM-DD` permite controlar esa fecha para pruebas; no se acepta en producción.

El administrador crea una cuenta con rol `CAPTURISTA_SUCURSAL` (visible como «Empleada de sucursal») sin PIN inicial y emite una invitación con vencimiento. El token se guarda como SHA-256; la vista previa no lo consume. La activación bloquea la invitación en PostgreSQL, guarda el PIN con Argon2id, crea `EquipoPersonal` y marca la invitación como usada en una sola transacción. El navegador recibe una cookie HttpOnly, SameSite=Lax, host-only y Secure en HTTPS. Las antiguas filas `EquipoSucursal` permanecen para historial, pero ya no autorizan sesiones. Las cuentas antiguas requieren una invitación nueva.

Tras iniciar sesión, `POST /api/inventario-sucursales/cierre/abrir` guarda sucursal, fecha y turno en la sesión. Las lecturas del reporte, el borrador y la confirmación de una empleada deben coincidir con ese contexto; la consulta consolidada requiere otro permiso. La confirmación guarda actor, auditoría terminal y revocación de la sesión en la misma transacción. El navegador personal sigue autorizado para otro turno. Un conflicto por cierre ya confirmado devuelve 409 y conserva el reporte original.

La captura muestra un renglón por cada sabor del surtido de la sucursal; confirmar exige todos con litros explícitos. Si la empleada ya confirmó ese turno del día en otra sucursal, abrir o confirmar responde 409; puede doblar turno con el otro horario. Un error en un cierre confirmado lo corrige `ADMIN_GENERAL` como versión nueva con motivo (reglas 17 a 19); la versión de la empleada queda en el historial con su nombre.
