# Fase 0B. Visitas a tiendas externas: auditoría y propuesta

Fecha: 24 de diciembre de 2026. Código auditado: `main` en `0bab3e7`.

**Alcance:** auditoría, documentación y propuesta. Este documento no cambia el comportamiento del sistema.

**Autorizaciones.** El 24 de diciembre de 2026 el usuario autorizó programar los PR 1, 2 y 3 de la sección 12. El 26 de
diciembre autorizó integrar el PR 1 y aprobó DN-1 a DN-9 (sección 11). El 27 de diciembre autorizó integrar los PR 2 y 3 y
su despliegue solo en staging, y pidió el diseño del PR 4. Programar los PR 4 a 7 y las fases posteriores sigue sin autorizar. Cada merge requiere autorización independiente.

## Estado al 27 de diciembre de 2026

- **Aprobado:** la regla de negocio está decidida.
- **Implementado:** el código existe; se indica si está en `main` o solo en una rama.
- **Verificado:** hay evidencia de pruebas y se indica dónde.
- **Pendiente:** no hay código o falta autorizarlo.

| Elemento | Aprobado | Implementado | Verificado | Pendiente |
|---|---|---|---|---|
| PR 1: verificadores (GitHub 81) | Sí | Sí, en `main` (`538a093`) | Local, CI de `main` y despliegue en staging | Nada |
| PR 2: API de visitas (GitHub 82) | Sí | Sí, en `main` (`ad2db5f`), con DN-4 | Local, CI de `main`, migración y despliegue en staging | Pruebas funcionales en staging |
| PR 3: pantalla (GitHub 83) | Sí | Sí, en `main` (`19da6c9`), con V1 a V5 corregidos | Local, CI de `main`, navegador en tamaño de celular y despliegue en staging | Pruebas funcionales en staging y celular real |
| **V6: una entrega se sobrescribe sin avisar** (sección 14) | Corregirla en el PR 4 | No | Reproducido en staging y en una prueba local | Autorizar el PR 4 |
| DN-4 | Sí, y autorizado adelantarla | Sí, en `main` | Local y CI; en staging falta un cruce natural de medianoche | Lo que depende de DN-2 (sección 13) |
| DN-1 a DN-3 y DN-5 a DN-9 | Sí | No, salvo lo parcial de la sección 11 | No | Autorizar su programación |
| PR 4 | Diseño pedido, sin programar | No; propuesta en `docs/FASE-0B-PR4-DISENO.md` | No | Revisar el diseño y autorizar |
| PR 5 a 7 | No | No | No | Autorización |
| Principios de UX (`docs/PRINCIPIOS-UX.md`) | Sí | Como norma documental | No aplica | Corregir los incumplimientos listados, sin refactorización general |

**Producción no ha cambiado:** sigue en `24c8eea`, sin los PR 1 a 3.

Las secciones 2 a 9 describen `main` como estaba el 24 de diciembre, antes de los PR 1 a 3. Se conservan como evidencia.

## Resumen

- La pantalla del repartidor guarda la visita solo en memoria y el servidor no ofrece cómo recuperarla. Al recargar,
  cambiar de tienda o perder la respuesta, la única salida es registrar otra llegada.
- Cada llegada repetida puede terminar en otro pedido y otra entrega. En las pruebas, un faltante de 8 L llegó a
  producción como 16 L y una entrega de 8 L descontó 16 L del inventario.
- Dentro de una misma visita las defensas funcionan: un solo levantamiento, un solo pedido vigente y un descuento exacto.
  El problema está en la frontera entre visitas.
- Se propone numerar las visitas del día. Una llegada repetida devuelve la visita en curso; una segunda visita legítima
  se pide de forma explícita.
- El pedido mezcla dos datos: lo que le falta a la tienda y lo que producción debe reponer. DN-1 aprobó separarlos.

## 1. Decisiones confirmadas

Confirmadas por el usuario el 24 de diciembre de 2026 para tiendas externas.

| # | Decisión | Estado hoy |
|---|---|---|
| C1 | El administrador configura productos con variante, sabor, presentación y características. Cada combinación se identifica sin ambigüedad y se habilita por tienda con un stock máximo | No existe; fase posterior |
| C2 | El repartidor no modifica la reposición sugerida; registra la entrega real según lo que trae | Se cumple |
| C3 | El repartidor puede registrar pedidos especiales para una próxima visita | No existe; fase posterior |
| C4 | Confirmar la entrega real descuenta el inventario exactamente una vez | Se cumple en una visita; falla si la visita se repite (R04) |
| C5 | Una sugerencia o un pedido pendiente no descuenta inventario físico | Se cumple (P04) |
| C6 | El flujo de inventario es lineal, transaccional, idempotente, auditable y resistente a reintentos | Parcial (R07, R12) |
| C7 | Una tienda puede tener varias visitas legítimas el mismo día y todas se conservan | Se conservan, pero no se distinguen de un duplicado (R01) |
| C8 | La última captura válida determina las existencias, considerando entregas y retiradas | No se cumple: se suman las capturas (R08) |
| C9 | Se respetan los pedidos ya procesados | No existe el concepto (R10, R11); DN-2 lo define |
| C10 | Recargar, reconectar o reintentar no genera otra visita, pedido, entrega ni descuento | No se cumple (R01 a R04) |
| C11 | Los productos adicionales entregados descuentan inventario; los pedidos especiales van a fabricación bajo pedido | Fase posterior |

### Reglas para fases posteriores

Confirmadas el mismo día. **No están implementadas** ni autorizadas para programarse.

| # | Regla | Decisión que resuelve |
|---|---|---|
| C12 | Producción prepara la carga; producción y repartidor confirman las cantidades; las diferencias se registran para conciliación | DN-8 |
| C13 | El sobrante regresa cada día al almacén central; se distinguen sobrante esperado, devolución física y diferencia | DN-9 |
| C14 | Los pedidos especiales se suman a la reposición ordinaria y pueden superar el objetivo: objetivo 10, existencia 8, reposición 2, especial 5, total 7 | Precisa C3 y C11 |
| C15 | Una visita posterior no elimina, sustituye ni duplica un pedido especial pendiente | Límite del PR 6 |
| C16 | Entregar más de lo registrado se permite y genera una incidencia; no se modifica la carga para cuadrar | DN-7 |
| C17 | Cada movimiento físico se contabiliza una vez; una corrección registra solo la diferencia entre versiones | Precisa C4 y C6 |
| C18 | El inventario de producción conserva su funcionamiento hasta autorizar la transición | Sección 7 |

C2 resuelve la decisión D7 de la auditoría anterior y C8 resuelve la D9. La D8 (si lo entregado resta del pedido) queda
resuelta para las existencias; para el pedido la resuelve DN-1.

## 2. Flujo actual y causa raíz

```mermaid
flowchart TD
  A[Elige tienda] --> B["«Llegué a la tienda»<br/>POST visitas"]
  B -->|siempre crea| V[(VisitaCliente)]
  V --> L["Levantamiento<br/>POST registros-existencias"]
  L --> R[(RegistroExistencias)]
  L -->|faltante mayor que 0| P[(PedidoProduccion VIGENTE)]
  R --> E["Entrega y merma<br/>POST visitas/:id/entrega"]
  E --> I[(MovimientoInventarioProduccion<br/>ENTREGA_TIENDA)]
  P --> Q["/produccion y Qué producir<br/>suman todos los VIGENTE del día"]
  B -.-> X{{Recarga, cambio de tienda<br/>o respuesta perdida}}
  L -.-> X
  E -.-> X
  X -->|la pantalla olvida la visita| A
```

### Causa raíz

Son tres causas que se combinan:

1. **La visita no se puede recuperar.** `RepartidorInicioPage.tsx` guarda visita, registro y avance en `useState`.
   No hay ninguna ruta para consultar las visitas del repartidor: `visitas.controller.ts` solo tiene `POST`. Incluso
   «Cambiar cliente» y volver, sin recargar, pierde la visita.
2. **La llegada no tiene identidad.** `VisitasService.create` siempre inserta. No hay clave de solicitud, restricción
   única ni candado que excluya otra llegada (usa `FOR SHARE`). El servidor no puede distinguir un reintento de una
   segunda visita legítima.
3. **La protección termina en la visita.** El índice `RegistroExistencias_visita_original_key`, el pedido vigente y el
   descuento de la entrega se calculan por visita. Con dos visitas, `ProduccionService` suma dos pedidos vigentes.

La suma de pedidos no es un descuido: `verify-produccion-db.mjs` la comprueba («Debe mantener ambas visitas del mismo
cliente como pedidos separados», 2 + 4 = 6). C8 cambia esa regla, así que su verificador debe cambiar en el mismo PR.

## 3. Reproducción

Cada caso se ejecutó por HTTP contra PostgreSQL 16 local desechable, con objetivo de 10 envases de 1 litro. El script es
`backend/scripts/auditoria-visitas-0b-db.mjs`; coincidieron 17 de 17. No va en el CI porque comprueba defectos;
al integrar el PR 2 dejará de reproducir los que ese PR corrige.

| # | Caso | Resultado observado |
|---|---|---|
| R01 | Reintentar la llegada | 2 solicitudes, 2 visitas |
| R02 | 10 llegadas simultáneas | 10 visitas |
| R03 | Recargar después del levantamiento y repetirlo | Faltan 8 L; `/produccion` y «Qué producir» piden 16 L |
| R04 | Repetir la visita completa con su entrega | Se entregan 8 L; se descuentan 16 L |
| R05 | Se pierde la respuesta del levantamiento | El reintento responde 409 sin decir qué registro existe |
| R06 | Se pierde la respuesta de una corrección | El reintento responde 409 sin indicar la versión vigente |
| R07 | Llega tarde el reintento de una entrega ya corregida | Entrega 8, corrección 3, reintento 8: queda 8 |
| R08 | Dos visitas legítimas el mismo día | La última captura pide 1 L; producción ve 9 L |
| R09 | Una visita abandonada entre dos visitas reales | La venta estimada sale «sin dato» (eran 4 L) |
| R10 | Faltante de ayer todavía sin entregar | Hoy se vuelve a pedir completo: 8 L + 8 L |
| R11 | Corregir por API un levantamiento de hace días | El pedido de esa fecha cambia de 8 L a 1 L |
| R12 | Llegada a las 23:50 y entrega después de medianoche | 409: lo entregado nunca se descuenta |
| R13 | `UPDATE` directo a levantamientos y pedidos históricos | PostgreSQL lo acepta; no hay trigger |

Protecciones que funcionan y no deben perderse:

| # | Protección | Evidencia |
|---|---|---|
| P01 | Un levantamiento original por visita | 10 simultáneos: 1 guardado, 9 conflictos, 1 pedido |
| P02 | Reenviar la entrega no vuelve a descontar | 10 simultáneas: −8 L exactos, aunque quedan 10 versiones |
| P03 | Una corrección deja un solo pedido vigente | El anterior queda `SUSTITUIDO` |
| P04 | Existencias y pedidos no mueven inventario | 0 movimientos |

En la pantalla se confirmaron cuatro casos con una prueba temporal, no conservada: recargar después de la llegada,
recargar después del levantamiento (además ya no deja registrar la entrega), cambiar de tienda y volver, y reintentar
tras una respuesta perdida. Los cuatro terminan en una segunda llegada. El levantamiento avisa cuando el resultado es
incierto; la llegada y la entrega no.

### Cómo repetirla

Con el backend compilado y una base **local, vacía y migrada** llamada `visitas_auditoria_0b_test`, desde `backend`:

```powershell
$env:DATABASE_URL = 'postgresql://USUARIO:CLAVE@localhost:5432/visitas_auditoria_0b_test'; $env:PUBLIC_ORIGIN = 'http://localhost:5173'; node scripts/auditoria-visitas-0b-db.mjs
```

### ¿Ya hay duplicados reales?

No se consultó staging ni producción. Esta consulta de solo lectura, probada en la base desechable, lista las tiendas con
más de una visita del mismo repartidor en un día:

```sql
SELECT v."clienteId", v."repartidorId",
       (v."llegadaAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Mexico_City')::date AS dia,
       COUNT(*) AS visitas, COUNT(r.id) AS con_levantamiento, COUNT(e.id) AS con_entrega, COUNT(p.id) AS pedidos_vigentes,
       MAX(v."llegadaAt") - MIN(v."llegadaAt") AS entre_primera_y_ultima
FROM "VisitaCliente" v
LEFT JOIN "RegistroExistencias" r ON r."visitaClienteId" = v.id
  AND NOT EXISTS (SELECT 1 FROM "RegistroExistencias" c WHERE c."corrigeRegistroExistenciasId" = r.id)
LEFT JOIN "EntregaVisita" e ON e."visitaClienteId" = v.id
  AND NOT EXISTS (SELECT 1 FROM "EntregaVisita" c WHERE c."corrigeEntregaId" = e.id)
LEFT JOIN "PedidoProduccion" p ON p."registroExistenciasId" = r.id AND p.estado = 'VIGENTE'
GROUP BY 1, 2, 3 HAVING COUNT(*) > 1 ORDER BY dia DESC, visitas DESC;
```

El resultado no distingue por sí solo un duplicado de una segunda visita legítima; alguien debe revisarlo.

---

**De la sección 4 a la 10 todo es propuesta técnica.** Solo lo que corresponde a los PR 1, 2 y 3 está autorizado para
programarse.

## 4. Flujo propuesto y estados de la visita

La idea central es que la visita tenga un número dentro del día. La identidad de una visita sería tienda, repartidor,
día local y número.

- La primera llegada pide la visita 1. Si ya existe, el servidor la devuelve; no crea otra.
- Una segunda visita legítima es la número 2. Solo se crea con el botón «Registrar otra visita», que muestra la hora de
  la anterior, y solo si la anterior ya tiene levantamiento.
- Diez solicitudes de la visita 2 producen una sola visita 2.

```mermaid
flowchart TD
  A[Elige tienda] --> G["GET visitas/hoy"]
  G -->|sin visitas| B["«Llegué a la tienda»<br/>POST visita 1"]
  G -->|visita sin terminar| C[Retoma en el paso pendiente]
  G -->|visita con entrega| D{¿Qué necesita?}
  D -->|corregir| C
  D -->|«Registrar otra visita»| B2["POST visita N + 1"]
  B --> L[Levantamiento con clave de solicitud]
  B2 --> L
  C --> L
  C --> E
  L --> P["Pedido de la última captura<br/>sustituye al no procesado del día"]
  L --> E[Entrega con clave y versión esperada]
  E --> I[(Un solo movimiento neto<br/>por visita y sabor)]
```

```mermaid
stateDiagram-v2
  [*] --> Llegada: POST visita N
  Llegada --> Llegada: recarga o reintento
  Llegada --> Levantada: levantamiento
  Levantada --> Levantada: corrección del mismo día
  Levantada --> Entregada: entrega y merma
  Entregada --> Entregada: corrección del mismo día
  Llegada --> SinCaptura: termina el día
  Levantada --> SinEntrega: termina el plazo
  Entregada --> Cerrada: termina el plazo
  SinCaptura --> [*]
  SinEntrega --> [*]
  Cerrada --> [*]
```

El estado se **deriva** de lo que ya existe (levantamiento, entrega y día); no se guarda. Así no puede contradecir a los
registros ni obliga al repartidor a «terminar» la visita.

| Alternativa | A favor | En contra |
|---|---|---|
| **Número de visita del día (recomendada)** | Funciona tras recargar, en otro celular y con solicitudes simultáneas; la garantiza un índice único | Dos columnas nuevas |
| Solo clave de solicitud (`uuid`) | Patrón ya usado en ventas del POS y requisiciones | Tras recargar o cambiar de celular la clave se pierde y se duplica |
| Estado abierta/terminada guardado | Explícito | Exige cerrar cada visita; una olvidada bloquea o confunde la siguiente |
| Ventana de tiempo (ignorar llegadas en N minutos) | Sin cambios de base | Arbitraria: falla con recargas tardías y con segundas visitas cercanas |

## 5. Idempotencia y concurrencia

Todas las escrituras de una tienda tomarían el candado por cliente que ya usan existencias y entregas
(`STOCK_OBJETIVO_LOCK_NAMESPACE`), también la llegada. El orden sería siempre cliente, después producción y, en el
futuro, inventario del repartidor.

| Operación | Identidad | Reintento idéntico | Solicitud distinta |
|---|---|---|---|
| Llegada | Tienda + repartidor + día + número | 200 con la visita y `retomada: true` | Número siguiente, solo si la anterior tiene levantamiento |
| Levantamiento | `claveSolicitud` + un original por visita | 200 con el mismo registro y su pedido | 409 con el registro vigente |
| Corrección | `claveSolicitud` + registro que corrige | 200 con la misma corrección | 409 con el registro vigente |
| Entrega | `claveSolicitud` + `corrigeEntregaId` esperado | 200 con la misma versión, sin movimientos | 409 con la entrega vigente |

- `claveSolicitud` es un `uuid` que genera la pantalla y reutiliza hasta recibir respuesta. El saborizado de YogurtBase
  ya funciona así (`idempotentResponse`). La misma clave con otro contenido responde 409.
- `corrigeEntregaId` esperado resuelve R07: un reintento atrasado ya no puede deshacer una corrección.
- Un índice único parcial respalda cada regla por si dos procesos se cruzan.
- Ante un error de red, la pantalla consulta `visitas/hoy` antes de ofrecer el reintento.
- Compatibilidad: una pantalla anterior que no envía número recibe la última visita de hoy, si existe.

**Permisos.** `GET /api/clientes/:id/visitas/hoy` necesita su renglón en la matriz (`reparto:operate`); sin él se deniega.
`RepartidorScopeGuard` debe limitarla a las visitas del repartidor ligado a la cuenta.

**Bitácora.** Conserva sus dos tipos y su restricción. Retomar una visita no crea movimiento. Un reintento queda en
`EventoAuditoria` como solicitud, sin otro registro de negocio.

## 6. Impacto sobre pedidos

Regla propuesta, según C8 y C9:

- Al guardar un levantamiento, el pedido `VIGENTE` y no procesado de la misma tienda y día pasa a `SUSTITUIDO` y conserva
  qué registro lo sustituyó. Producción, «Qué producir», YogurtBase y tablero ya leen solo `VIGENTE`, así que no
  necesitan otra regla.
- «Última» se decide por la visita, no por la hora de guardado. Corregir la visita 1 cuando ya existe la 2 crea la nueva
  versión del levantamiento sin volver vigente su pedido. Hoy esa corrección respondería 409 si el pedido ya está
  sustituido, y debe ajustarse en el mismo PR.
- Un pedido procesado no cambia. Por eso las correcciones se limitarían al mismo día, como ya ocurre con las entregas.

### Por qué hacía falta DN-1

Hoy el pedido es objetivo menos lo contado y la entrega no lo cambia. Ejemplo con objetivo 10, contado 2 y entrega 8:

| Significado del pedido | Producción fabrica | Consecuencia |
|---|---|---|
| Lo que salió y hay que reponer (hoy, con una visita) | 8 | Recupera los 8 L que salieron del inventario de producción |
| Lo que le falta a la tienda después de entregar | 0 | Nadie repone esos 8 L: el inventario de producción no tiene mínimo de yogurt |

La regla de «última captura» tiene el mismo efecto con dos visitas. En R08 salieron 8 L y la segunda captura pide 1 L:

- Como necesidad de la tienda, según C8, lo correcto es 1 L.
- Como reposición de producción, los 9 L de hoy coinciden con lo que salió más lo pendiente. Es una coincidencia: si la
  primera visita no hubiera entregado nada, la suma pediría de más, como en R03.

**Se recomienda separar los dos datos:** el faltante de la tienda (objetivo − (existencia − merma + entregado)) y la
reposición de producción (lo entregado más lo que quedó pendiente). **Aprobado el 26 de diciembre de 2026** como DN-1; el
cálculo está en la sección 11.

### Otras consultas

- **Historial de visitas:** sigue mostrando cada visita. La venta estimada debe ignorar las visitas sin levantamiento al
  buscar la anterior (R09); es un cambio de lectura que también corrige el histórico mostrado.
- **Tablero:** «tienda con más reposición» deja de inflarse por visitas repetidas.
- **Stock objetivo:** una corrección recalcula con el objetivo actual, no con el del momento. Es un hallazgo previo (H4)
  que esta fase no cambia.

## 7. Impacto sobre inventario

### Lo que existe

`ENTREGA_TIENDA` descuenta del inventario de producción, en litros por sabor, al guardar la entrega.
`AJUSTE_ENTREGA_TIENDA` registra solo la diferencia contra lo ya descontado por la visita. Solo descuentan las entregas
con `descuentaProduccion`, que se fija en la primera versión y heredan las correcciones. Se permite saldo negativo.

**La Fase 0B no cambia este mecanismo.** Al impedir la visita repetida, desaparece el doble descuento de R04.

### Inventario por repartidor (fase posterior)

Hoy el yogurt que va en la camioneta sigue contado como existencia de producción hasta que se entrega.

| Alternativa | Valoración |
|---|---|
| Seguir descontando de producción | Simple, pero no se sabe qué trae cada repartidor ni se detectan faltantes en ruta |
| **Carga: producción → repartidor → tienda (recomendada)** | Cada salida tiene un origen y se puede cuadrar al final de la ruta; sigue el patrón de los traspasos |
| Reservar en producción sin transferir | No es una salida física y duplica el concepto de saldo |

```mermaid
flowchart LR
  P[(Producción)] -->|CARGA_REPARTIDOR −X| R[(Repartidor +X)]
  R -->|ENTREGA_TIENDA −Y| T[Tienda]
  R -->|DEVOLUCION| P
```

Compatibilidad y transición para no descontar dos veces:

1. Libro nuevo `MovimientoInventarioRepartidor`, append-only, en envases por sabor y presentación. La carga resta de
   producción y suma al repartidor en la misma transacción, con la conversión a litros que ya existe.
2. Cada entrega guarda **un solo origen**: ninguno, producción o repartidor. Las actuales con `descuentaProduccion`
   quedan en producción y las demás en ninguno. No se recalcula nada.
3. Las correcciones heredan el origen de la primera versión, como hoy.
4. PostgreSQL rechaza un movimiento cuyo libro no sea el del origen. Ya existe un trigger así para producción; se
   agregaría su equivalente para el repartidor.
5. El cambio se activa por repartidor con su primera carga. Antes de ella, sus entregas siguen saliendo de producción.
6. Invariante a verificar: producción + repartidores + entregado permanece constante en cargas, entregas y devoluciones.

### Pedidos especiales y productos adicionales (fases posteriores)

- `PedidoAnticipado` no sirve para tiendas externas: exige sucursal, terminal, turno de caja y anticipo. Un pedido especial
  de tienda necesita su propia entidad e ir en una sección aparte de «Qué producir», sin sumarse a la reposición.
- Producción solo lleva yogurt en litros por sabor. Griego por gramos o granola necesitan un inventario por artículo antes
  de poder descontarse.

## 8. Cambios propuestos en la base de datos

Todos son aditivos. Las filas anteriores quedan en nulo y no se modifican.

| Tabla | Cambio | Resuelve |
|---|---|---|
| `VisitaCliente` | `fechaLocal date`, `numeroDelDia int`, ambos nulos en el historial; único parcial (`clienteId`, `repartidorId`, `fechaLocal`, `numeroDelDia`) | R01, R02 |
| `RegistroExistencias` | `claveSolicitud uuid` única y nula | R05, R06 |
| `EntregaVisita` | `claveSolicitud uuid` única y nula | R07, P02 |
| `PedidoProduccion` | `sustituidoPorRegistroId` nulo, referencia al registro que lo sustituyó | R08 |
| Existencias, pedidos, visitas y bitácora | Triggers de inmutabilidad; el pedido solo pasa de `VIGENTE` a `SUSTITUIDO` | R13 |

- Las visitas de hoy sin número al momento del despliegue se reconocen por `llegadaAt`; la siguiente continúa la cuenta.
- Las columnas nulas permiten volver al código anterior sin revertir la migración. Los triggers son la excepción: van en
  su propio PR, al final.
- Los verificadores actuales limpian con `deleteMany`. Deben correr en bases desechables, sin limpieza, antes de agregar
  los triggers.
- Los duplicados anteriores no se borran ni se corrigen automáticamente. Si alguno descontó de más, el conteo físico de
  producción ya registra la diferencia.

## 9. Verificador `verify-admin-visitas-db.mjs`

**Causa.** El script es del 8 de octubre de 2026, anterior a la autenticación (migración del 12 de noviembre). El commit
`14e8519` agregó una sesión a los verificadores de existencias, correcciones y producción, pero no a este. Consulta con
`globalThis.fetch`, sin cookie, y recibe 401. No es un defecto de `/admin/visitas`: exigir sesión es lo correcto.

**Comprobación.** Una copia temporal que solo agrega `createVerifierSession` pasa completa contra una base nueva; el
original falla en la misma prueba con `401 !== 200`.

**Cómo incorporarlo al CI.**

1. Usar `createVerifierSession` y cerrarla en el `finally`.
2. Agregar `['admin_visitas_test', 'verify-admin-visitas-db.mjs']` a la lista de `ci-verificadores.mjs`.
3. Agregar también existencias, correcciones, producción, catálogo y stock, que siguen fuera del CI. Los cinco pasaron
   en la auditoría, cada uno en su base recién migrada; después se vio que el del catálogo falla con la configuración
   regional de la imagen del CI (`en_US.utf8`) porque comparaba por nombre. El PR 1 lo corrige.
4. Actualizar el comentario de `ci-verificadores.mjs` que los declara fuera de la lista.

Existencias y correcciones provocan errores 500 a propósito para probar el rollback; sus líneas `level: error` en el
registro son esperadas.

## 10. Plan de pruebas

| Nivel | Qué se comprueba |
|---|---|
| Reproducción | Cada caso R se convierte en verificador con el resultado contrario, en el PR que lo corrige |
| Regresión | P01 a P04 siguen pasando; los 29 verificadores actuales más los seis de tiendas |
| Concurrencia | 10 llegadas, 10 «otra visita», 10 levantamientos y 10 entregas a la vez; corrección contra entrega; dos repartidores en la misma tienda |
| Idempotencia | Misma clave y contenido; misma clave con otro contenido; reintento posterior a una corrección |
| Fechas | 23:59 y 00:00 en `America/Mexico_City`; visita abierta ayer; visitas sin número del día del despliegue |
| Permisos | Un repartidor no ve ni retoma visitas ajenas; sin sesión, 401; sin permiso, 403 |
| Inventario | Un movimiento neto por visita y sabor; suma del libro igual a lo entregado vigente |
| Consultas | `/produccion`, «Qué producir», YogurtBase, tablero e historial con una y dos visitas |
| Pantalla | Recarga en cada paso, cambio de tienda, respuesta perdida, doble toque, dos pestañas |
| Migración | Desde cero y sobre una base con historial; el código anterior funciona con el esquema nuevo |
| Celular real | Recargar y perder señal en una visita en staging, con tienda de prueba |

## 11. Decisiones de negocio aprobadas

El usuario aprobó DN-1 a DN-9 el 26 de diciembre de 2026. **Aprobar la regla no autoriza a programarla.**

| # | Definición aprobada | Dónde se programaría | Implementación |
|---|---|---|---|
| DN-1 | Conservar por separado el faltante de la tienda después de la entrega y la salida real de inventario. Una misma necesidad no se cuenta dos veces | PR 6 | Pendiente |
| DN-2 | Un pedido queda procesado cuando producción confirma explícitamente que lo incorporó a la planificación. Se registran responsable y fecha. El cambio de día no lo procesa | PR 6 | Pendiente |
| DN-3 | Lo procesado y pendiente de entrega se descuenta de las necesidades equivalentes posteriores hasta entregarse o cancelarse, con entregas parciales | Después del PR 6 | Pendiente |
| DN-4 | Una visita iniciada antes de medianoche se puede terminar hasta las 06:00 del día siguiente, con su fecha operativa original y la zona horaria comercial | PR 82 y 83, adelantada del PR 4 | En `main` y en staging (sección 13) |
| DN-5 | Dos repartidores pueden visitar la misma tienda el mismo día. Se muestra un aviso, se conservan ambos historiales y cuenta la última captura válida de la tienda | Aviso y última captura: PR 6 | Parcial: ambos historiales ya se conservan |
| DN-6 | Se puede anular una visita abierta por error, con motivo, responsable e historial, sin borrar registros | Slice propio | Pendiente |
| DN-7 | Se puede registrar una entrega mayor que el inventario disponible y se genera una incidencia de conciliación | Inventario por repartidor | Parcial: hoy se permite, sin incidencia |
| DN-8 | Producción prepara la carga; producción y repartidor confirman las cantidades | Inventario por repartidor | Pendiente |
| DN-9 | Los sobrantes regresan cada día al almacén central. La merma retirada se registra y no vuelve al inventario disponible para venta | Inventario por repartidor | Parcial: la merma ya se registra y no se reincorpora |

Se mantienen: pedidos especiales adicionales a la reposición, variantes configurables, sugerencias que el repartidor no
modifica e inventario lineal sin dobles descuentos (C1 a C3, C6, C14 a C17).

### Cómo aplicar DN-1 a DN-3 sin contar dos veces

Propuesta técnica para el PR 6, por tienda, sabor y presentación:

- **Faltante de la tienda** = máximo de 0 y objetivo − (existencia − merma + entregado), con la última captura válida.
- **Salida real** = lo entregado en todas las visitas. Es lo que producción debe reponer.
- **Necesidad de producción** = salida real + faltante − procesado pendiente de entrega.

El pedido actual (objetivo − existencia) ya equivale a la suma de los dos primeros datos cuando hay una sola visita, sin
merma y sin entregar de más. Por eso el faltante nunca debe sumarse al pedido actual: lo sustituye.

| Caso, con objetivo 10 | Faltante | Salida real | Necesidad | Hoy |
|---|---|---|---|---|
| Había 2, entregó 8 | 0 | 8 | 8 | 8 |
| Había 2, entregó 5 | 3 | 5 | 8 | 8 |
| Había 2, retiró 1 por merma, entregó 8 | 1 | 8 | 9 | 8 |
| Captura repetida: había 2 dos veces, sin entrega (R03) | 8 | 0 | 8 | 16 |
| Dos visitas: entregó 8; después había 9 (R08) | 1 | 8 | 9 | 9 |

La salida real no puede contarse en dos días de planificación: al confirmar DN-2, lo incorporado queda ligado a ese
pedido.

### DN-6: estrategia de reversión previa

Requisito del usuario antes de programarla. Propuesta:

| Estado de la visita | Qué revierte la anulación |
|---|---|
| Solo llegada | Nada más: no hay pedido ni movimientos. La visita queda anulada con motivo, responsable y hora |
| Con levantamiento | El levantamiento deja de contar como última captura y su pedido no procesado pasa a un estado final sin borrarse. Vuelve a contar la captura válida anterior |
| Con pedido procesado | No se anula en silencio: producción decide si lo cancela (DN-3) |
| Con entrega | Un movimiento compensatorio en el mismo libro del que salió, por el neto ya descontado de la visita. Exige confirmar que la entrega física no ocurrió; si ocurrió, se corrige, no se anula |

Todo ocurre en una transacción con el candado de la tienda, y anular dos veces no revierte dos veces.

### Detalles por precisar al programar cada una

No detienen esta fase. La recomendación acompaña a cada pregunta.

- DN-2: ¿se confirma por pedido o por día completo, y se puede deshacer? Se recomienda por día, con detalle por tienda, y
  deshacer solo con motivo.
- DN-4 con DN-2: un levantamiento de las 02:00 genera un pedido con fecha del día anterior, que producción pudo haber
  consultado. La propuesta está en la sección 13, «Dependencia con DN-2».
- DN-5: ¿qué ve un repartidor de la visita de otro? Se recomienda solo que existe y su hora, sin nombre ni cantidades.
- DN-6: ¿quién anula? Se recomienda el repartidor mientras solo haya llegada y un administrador en los demás casos.

## 12. Plan de implementación

Cada PR es independiente, se revisa por separado y no se integra sin autorización.

| PR | Rama sugerida | Contenido | Migración | Depende de |
|---|---|---|---|---|
| 1 (integrado) | `test/verificadores-tiendas-ci` | Sesión en `verify-admin-visitas-db` y seis verificadores de tiendas en el CI | No | Nada |
| 2 | `feat/visita-retomable-api` | Número de visita, llegada idempotente, `GET visitas/hoy` y permisos (R01, R02) | Sí | 1 |
| 3 | `feat/visita-retomable-pantalla` | Retomar en el paso pendiente, «Registrar otra visita» y avisos de resultado incierto (R03, R04) | No | 2 |
| 4 | `feat/capturas-idempotentes` | Clave de solicitud, versión esperada y conflictos con el registro vigente (R05 a R07, V6 y V8). Diseño en `docs/FASE-0B-PR4-DISENO.md`, que propone dividirlo en 4A y 4B. R12 se adelantó a los PR 82 y 83 | Sí | 3 |
| 5 | `fix/venta-estimada-sin-captura` | Ignorar visitas sin levantamiento en la venta estimada (R09) | No | 1 |
| 6 | `feat/pedido-ultima-captura` | Última captura de la tienda, faltante y salida separados, confirmación de producción y aviso de dos repartidores (R08, R11; DN-1, DN-2, DN-5) | Sí | 4 |
| 7 | `feat/historicos-inmutables` | Triggers de inmutabilidad (R13) | Sí | 6 |

Con el 2 y el 3 desaparece la causa principal de los duplicados. El script de auditoría
se retira cuando todos sus casos estén en verificadores.

Fuera de esta fase, cada uno con su propia autorización: pedidos procesados pendientes de entregar (R10), inventario por
repartidor, catálogo de productos adicionales y pedidos especiales.

**Antes de programar** cada PR se actualizan `AGENTS.md` y `docs/ARCHITECTURE.md` con la regla autorizada. Hoy
`AGENTS.md` dice que la entrega no cambia el pedido, no define qué pedido cuenta con dos visitas el mismo día y no
contempla productos adicionales ni pedidos especiales de tiendas externas.

## 13. Revisión de los PR 82 y 83 frente a DN-4 y DN-5

Fecha: 26 de diciembre de 2026. Código revisado: `4710898` (API) y `7f3b4fb` (pantalla). El servidor se probó con
PostgreSQL 16 desechable en una zona horaria donde acababa de pasar la medianoche y con cuentas `REPARTIDOR` reales; la
misma prueba se repitió con el código de `main`. La pantalla se probó con el servidor simulado de sus pruebas.

**Las correcciones de V1 a V5 se autorizaron después y están en `main` desde el 27 de diciembre.** Las dos tablas siguientes
conservan los hallazgos como se encontraron.

### Hallazgos corregidos en las ramas

| # | Hallazgo | Evidencia | Corrección propuesta |
|---|---|---|---|
| V1 | **Al pasar la medianoche la visita desaparece de la pantalla sin explicación.** Al desbloquear el celular se vuelve a consultar el día, la lista llega vacía, se pierde la entrega a medio escribir y se ofrece «Llegué a la tienda». Con `main` la pantalla conservaba la visita | S1: sin aviso ni alerta. El servidor devuelve `visitas: []`, rechaza la entrega con 409 y acepta otra llegada: 2 visitas y 2 pedidos vigentes | Adelantar DN-4 a estos PR: hasta las 06:00 la API devuelve aparte la visita sin terminar de ayer y acepta su levantamiento y entrega; la pantalla la ofrece primero, con su fecha |
| V2 | **Se pierden cantidades escritas sin avisar.** «Retomar visita», que agrega el PR 83, sigue activo con la entrega abierta. También ocurre al cambiar de tienda y si otro equipo guarda mientras se cuenta | S2: el formulario de entrega desaparece. S6: el conteo vuelve vacío. S8: la captura se cierra sin aviso | Pedir confirmación antes de salir con cantidades sin guardar y no cerrar una captura abierta por una actualización automática |
| V3 | **Una entrega guardada se anuncia como fallida.** Si se pierde la respuesta, la pantalla dice «No se pudo guardar: Failed to fetch» | S3: la entrega estaba guardada en el servidor. El texto es anterior al PR 83, pero este dice atender la respuesta perdida | Consultar la entrega vigente tras el error y mostrar «guardada» o «sin confirmar». La idempotencia sigue en el PR 4 |
| V4 | **Los avisos nuevos muestran texto técnico en inglés** | S7: «El servidor no confirmó tu llegada (Failed to fetch)» | Quitar el detalle técnico; decir qué revisar |
| V5 | `AGENTS.md` del PR 82 dice que al cambiar el día la visita ya no se retoma | Contradice DN-4 | Corregir la frase junto con V1 |

### Cómo quedaron

| # | Causa raíz | Corrección |
|---|---|---|
| V1 | La API identificaba la visita solo por el día actual y la pantalla mostraba únicamente esa lista | `visitas/plazo-visita.ts` define el plazo una sola vez para la consulta, la llegada, el levantamiento y la entrega. `visitas/hoy` devuelve aparte `diaAnterior`. La pantalla ofrece la pendiente con su fecha y su límite |
| V2 | El formulario abierto dependía de los datos del servidor: cada actualización podía desmontarlo | La captura abierta se guarda aparte, con la versión que había al abrirla. Salir con cantidades pide confirmar; un cambio de otro equipo se muestra y decide la persona |
| V3 | Cualquier error, incluida la falta de respuesta, se trataba como rechazo | Cuatro estados: guardando, confirmado, rechazado y por verificar. Sin respuesta se consulta al servidor y solo se confirma si la versión sigue a la que había y las cantidades son iguales. Nunca reenvía solo |
| V4 | Se mostraba el mensaje del navegador o del servidor tal cual | Un solo lugar traduce los errores (`shared/api/errores.ts`); el detalle técnico queda en la consola |
| V5 | La regla cambió después de escribir el PR 82 | `AGENTS.md`, `ARCHITECTURE.md` y `README.md` corregidos en las ramas |

Al reproducirlos apareció otro caso de V2: si fallaba por señal la revisión de la sesión, toda la página se reemplazaba por
«No se pudo comprobar la sesión: Failed to fetch» y se perdía la captura. También está corregido.

El recorrido con navegador y servidor reales mostró un caso de V3 que la simulación no cubría: si la conexión se corta,
Chrome puede **repetir por su cuenta** el envío. La primera copia se guardó y la segunda recibió 409 a los 24 ms, así que
la pantalla habría dicho «No se guardó». Por eso un 409 también se verifica antes de informar.

**Límite exacto.** Cuenta la hora del servidor al guardar, en `BUSINESS_TIMEZONE`: 05:59:59.999 se acepta y 06:00:00.000
ya no. La visita, su número y su pedido conservan el día original; levantamiento, entrega y movimientos guardan su instante
real. De madrugada solo se registra lo que falta: una entrega ya guardada no se corrige al día siguiente. La corrección
del levantamiento no tenía límite de fecha y no cambió.

### Dependencia con DN-2: pedidos que llegan de madrugada

Un levantamiento de madrugada agrega un pedido al día original. **No modifica ningún pedido existente**, pero la lista de
ese día crece y producción pudo haberla consultado. Hoy el sistema no sabe si producción ya la usó, porque esa confirmación
es DN-2 y no existe. Mientras tanto, la pantalla pide al repartidor avisar a producción.

Propuesta para el PR 6, sin programar:

1. Al confirmar un día, guardar responsable, hora y los pedidos incluidos.
2. Un pedido que llega después de la confirmación se muestra aparte, como «llegó después de planificar», sin sumarse al
   total confirmado.
3. Producción lo incorpora de forma explícita, al mismo día o al siguiente, y queda registrado.

### Lo que sigue necesitando el PR 4

La verificación por cantidades cubre la respuesta perdida, pero no sustituye una clave de solicitud ni una versión esperada:

- Una petición atrasada, o repetida por el navegador, puede crear otra versión de la entrega con las mismas cantidades. El inventario no se descuenta dos veces.
- Si otro equipo guarda una entrega distinta entre la última consulta y el envío, el servidor toma la segunda como una
  corrección de la primera. **Esta revisión lo trató como un caso menor; es V6 y tiene su propia sección (14).**
- Dos equipos que capturan exactamente lo mismo no se distinguen: se confirma que esas cantidades están registradas.

### Lo que la pantalla no puede proteger

Nada se guarda en el celular. Se pierde lo no guardado si el sistema cierra el navegador por la fuerza, se apaga el
equipo o vence la sesión. El aviso al recargar o cerrar la pestaña lo muestra el navegador, y algunos celulares lo omiten.

### Corresponden a fases posteriores

| # | Hallazgo | Por qué puede esperar | Fase |
|---|---|---|---|
| V10 (antes V6) | Dos repartidores en la misma tienda: ambos historiales se conservan, pero ninguno recibe aviso y los dos pedidos se suman (8 y 1) | Igual que hoy. El modelo es compatible: la visita incluye al repartidor. El aviso necesita definir qué se revela sin romper la privacidad | PR 6 |
| V7 | Dos visitas legítimas suman dos pedidos | Igual que hoy. La confirmación del PR 83 lo advierte | PR 6 |
| V8 | Repetir el envío de una entrega crea otra versión, sin otro descuento; levantamiento y corrección responden 409 | Protegido por visita; la pantalla consulta antes de repetir. Falta la clave de solicitud | PR 4 |
| V9 | Una llegada por error queda abierta y se retoma todo el día con su hora original | No genera pedido ni inventario | DN-6 |

El número V6 se reasignó el 27 de diciembre al hallazgo de la sección 14.

### Lo que se sostiene

- **Privacidad:** un repartidor recibe 403 al consultar las visitas de hoy, el levantamiento o la entrega de otro, y al
  registrar una llegada a su nombre. Sin `repartidorId` también se deniega. La caché de la pantalla se borra al salir.
- **Recuperación:** el avance sale del servidor. Si no se puede consultar, no se ofrece registrar la llegada.
- **Retomar y registrar otra:** son acciones distintas; solo la segunda escribe, pide confirmación y muestra el número.
- **DN-4 y la migración:** `fechaLocal` guarda el día de llegada, que es la fecha operativa original. DN-4 no necesita otra
  migración, pero la visita de ayer debe ir en un campo aparte de `visitas`: la pantalla numera por esa lista.

### Versiones mezcladas durante el despliegue

Frontend y Backend se despliegan por separado; en los dos últimos despliegues de staging, el
Frontend terminó entre 40 segundos y 2 minutos antes.

| Combinación | Resultado comprobado |
|---|---|
| Pantalla nueva, servidor anterior | `visitas/hoy` responde 404 y una llegada numerada, 400. La pantalla no deja registrar y ofrece «Reintentar». No duplica |
| Pantalla anterior, servidor nuevo | La llegada repetida devuelve la misma visita. Después del levantamiento, contar otra vez responde 409. No duplica, pero no permite una segunda visita hasta recargar |
| Servidor anterior, esquema nuevo | Funciona; las visitas quedan sin número y después se numeran por su hora |

- El `index.html` de staging se sirve sin `Cache-Control`, así que un navegador puede conservar la pantalla anterior un
  tiempo. Es previo a estos PR. Conviene enviar `Cache-Control: no-cache` solo para ese archivo, en un cambio aparte.
- Los PR 82 y 83 deben integrarse juntos y fuera del horario de reparto.

### Migración y reversión

- La migración agrega dos columnas nulas, una validación y un índice único. No modifica filas. Crear el índice bloquea
  brevemente las escrituras de `VisitaCliente`, una tabla pequeña.
- **Integrar el PR 82 a `main` aplica la migración en staging**, porque el paso previo al despliegue ejecuta
  `prisma migrate deploy`. Autorizar ese merge es autorizar esa migración.
- Para revertir se regresan **los dos servicios** al commit anterior; regresar solo el Backend deja la pantalla nueva sin
  poder registrar. Las columnas pueden quedarse. Quitarlas es opcional:
  `ALTER TABLE "VisitaCliente" DROP COLUMN "numeroDelDia", DROP COLUMN "fechaLocal";`
- En producción, además: respaldo verificado antes y ventana sin rutas abiertas.

**Resultado:** los PR 82 y 83 se integraron juntos el 27 de diciembre, con la migración aplicada solo en staging. Falta validar en
staging y en un celular físico antes de considerar producción.

## 14. V6: una entrega vigente se sobrescribe sin avisar

Detectado el 27 de diciembre de 2026 por la validación independiente de staging, en `19da6c9`. **Sin corregir.** Su
corrección es obligatoria en el PR 4.

**Reproducción.** La misma visita se abre en dos pestañas con la misma sesión. A escribe 7, B guarda 8 y después A toca
«Guardar entrega». El servidor acepta los 7 como una corrección, sin advertencia. Producción registra −8 y después +1: una
salida neta de 7. A nunca pidió corregir una entrega.

| Aspecto | Hallazgo |
|---|---|
| Causa raíz | La misma ruta registra y corrige. La pantalla conoce la versión que vio, pero no la envía, y el servidor encadena la nueva a la vigente |
| Por qué el aviso de V2 no basta | Solo aparece si la pantalla alcanzó a consultar de nuevo antes de guardar. Una prueba local temporal lo confirmó: con la consulta terminada avisa; sin ella, o a medias, sobrescribe |
| Origen | Es anterior a los PR 82 y 83: viene de la primera versión de las entregas (`3d18a16`) |
| Alcance | También ocurre entre dos celulares, al corregir desde dos equipos y con un envío atrasado (R07). Levantamientos y correcciones de existencias no se sobrescriben: responden 409 |
| Producción | El mismo código está en `24c8eea`, sin aviso en pantalla. Se comprobó leyendo el código, no los datos |
| Daño | Queda vigente una cantidad que nadie confirmó sobre la otra. Ambas versiones se conservan y el libro coincide con la vigente |
| Por qué no se detectó | El verificador y el servidor simulado de las pruebas daban por correcta esa conversión en corrección |
| Mitigación | Capturar cada visita en un solo equipo y una sola pestaña |

El diseño, la migración, la reversión y la matriz de pruebas están en `docs/FASE-0B-PR4-DISENO.md`. Falta autorizar su
programación.

## Límites de esta auditoría

- La auditoría no se probó en staging ni en producción, ni midió cuántos duplicados reales existen. V6 se detectó después, en
  staging.
- No se probó en un celular físico con pérdida de señal.
- La propuesta de los PR 4 a 7 no se ha programado; los nombres de columnas y rutas pueden ajustarse al implementarla.
