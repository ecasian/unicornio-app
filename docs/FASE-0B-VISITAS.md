# Fase 0B. Visitas a tiendas externas: auditoría y propuesta

Fecha: 24 de diciembre de 2026. Código auditado: `main` en `0bab3e7`.

**Alcance:** auditoría, documentación y propuesta. Este documento no cambia el comportamiento del sistema.

**Autorización del 24 de diciembre de 2026:** el usuario autorizó programar los PR 1, 2 y 3 de la sección 12. Los PR 4 a 7
y las fases posteriores siguen sin autorizar. Cada merge requiere autorización independiente.

## Resumen

- La pantalla del repartidor guarda la visita solo en memoria y el servidor no ofrece cómo recuperarla. Al recargar,
  cambiar de tienda o perder la respuesta, la única salida es registrar otra llegada.
- Cada llegada repetida puede terminar en otro pedido y otra entrega. En las pruebas, un faltante de 8 L llegó a
  producción como 16 L y una entrega de 8 L descontó 16 L del inventario.
- Dentro de una misma visita las defensas funcionan: un solo levantamiento, un solo pedido vigente y un descuento exacto.
  El problema está en la frontera entre visitas.
- Se propone numerar las visitas del día. Una llegada repetida devuelve la visita en curso; una segunda visita legítima
  se pide de forma explícita.
- Hay que decidir una regla antes de tocar los pedidos: si el pedido es lo que le falta a la tienda o lo que producción
  debe reponer (DN-1).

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
| C9 | Se respetan los pedidos ya procesados | No existe el concepto (R10, R11) |
| C10 | Recargar, reconectar o reintentar no genera otra visita, pedido, entrega ni descuento | No se cumple (R01 a R04) |
| C11 | Los productos adicionales entregados descuentan inventario; los pedidos especiales van a fabricación bajo pedido | Fase posterior |

### Reglas para fases posteriores

Confirmadas el mismo día. **No están implementadas** ni autorizadas para programarse.

| # | Regla | Decisión que resuelve |
|---|---|---|
| C12 | Producción prepara la carga; producción y repartidor confirman las cantidades; las diferencias se registran para conciliación | DN-8 |
| C13 | El sobrante regresa cada día al almacén central; se distinguen sobrante esperado, devolución física y diferencia | DN-9, salvo la merma |
| C14 | Los pedidos especiales se suman a la reposición ordinaria y pueden superar el objetivo: objetivo 10, existencia 8, reposición 2, especial 5, total 7 | Precisa C3 y C11 |
| C15 | Una visita posterior no elimina, sustituye ni duplica un pedido especial pendiente | Límite del PR 6 |
| C16 | Entregar más de lo registrado se permite y genera una incidencia; no se modifica la carga para cuadrar | DN-7 |
| C17 | Cada movimiento físico se contabiliza una vez; una corrección registra solo la diferencia entre versiones | Precisa C4 y C6 |
| C18 | El inventario de producción conserva su funcionamiento hasta autorizar la transición | Sección 7 |

C2 resuelve la decisión D7 de la auditoría anterior y C8 resuelve la D9. La D8 (si lo entregado resta del pedido) queda
resuelta para las existencias, no para el pedido: ver DN-1.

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

**A partir de aquí todo es propuesta técnica.** Solo lo que corresponde a los PR 1, 2 y 3 está autorizado para programarse.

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

### La regla que falta definir (DN-1)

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
reposición de producción (lo entregado más lo que quedó pendiente). Mientras no se decida, el PR de pedidos no debe
empezar.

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

## 11. Decisiones de negocio pendientes

| # | Pregunta | Recomendación | Detiene |
|---|---|---|---|
| **DN-1** | ¿El pedido es lo que le falta a la tienda después de entregar o lo que producción debe reponer? | Guardar los dos datos por separado | PR 6 |
| DN-2 | ¿Cuándo queda «procesado» un pedido? | Al terminar el día de la visita, que es cuando producción lo consulta | PR 6 |
| DN-3 | Si un pedido procesado todavía no se entrega, ¿se resta del siguiente? | Sí, hasta que una entrega lo cubra | PR posterior (R10) |
| DN-4 | ¿Hasta qué hora se puede entregar una visita que cruzó la medianoche? | Hasta las 6:00 del día siguiente, contada en el día de la visita | PR 4, solo R12 |
| DN-5 | ¿Dos repartidores pueden visitar la misma tienda el mismo día? | Sí, con aviso; cuenta la última captura de la tienda | PR 6 |
| DN-6 | ¿Hace falta anular una visita abierta por error? | No por ahora: sin levantamiento no afecta pedidos, inventario ni ventas | Ninguno |
| DN-9 | ¿Qué pasa con la merma retirada de la tienda? (el sobrante ya se resolvió en C13) | Registrarla y no regresarla al inventario vendible | Inventario por repartidor |

DN-7 y DN-8 quedaron resueltas en C16 y C12.

## 12. Plan de implementación

Cada PR es independiente, se revisa por separado y no se integra sin autorización.

| PR | Rama sugerida | Contenido | Migración | Depende de |
|---|---|---|---|---|
| 1 | `test/verificadores-tiendas-ci` | Sesión en `verify-admin-visitas-db` y seis verificadores de tiendas en el CI | No | Nada |
| 2 | `feat/visita-retomable-api` | Número de visita, llegada idempotente, `GET visitas/hoy` y permisos (R01, R02) | Sí | 1 |
| 3 | `feat/visita-retomable-pantalla` | Retomar en el paso pendiente, «Registrar otra visita» y avisos de resultado incierto (R03, R04) | No | 2 |
| 4 | `feat/capturas-idempotentes` | Clave de solicitud, versión esperada y conflictos con el registro vigente (R05 a R07); R12 con DN-4 | Sí | 3 |
| 5 | `fix/venta-estimada-sin-captura` | Ignorar visitas sin levantamiento en la venta estimada (R09) | No | 1 |
| 6 | `feat/pedido-ultima-captura` | Un pedido vigente por tienda y día; correcciones solo del mismo día (R08, R11) | Sí | 4, DN-1, DN-2, DN-5 |
| 7 | `feat/historicos-inmutables` | Triggers de inmutabilidad (R13) | Sí | 6 |

Los PR 1 a 5 no dependen de DN-1. Con el 2 y el 3 desaparece la causa principal de los duplicados. El script de auditoría
se retira cuando todos sus casos estén en verificadores.

Fuera de esta fase, cada uno con su propia autorización: pedidos procesados pendientes de entregar (R10), inventario por
repartidor, catálogo de productos adicionales y pedidos especiales.

**Antes de programar** cada PR se actualizan `AGENTS.md` y `docs/ARCHITECTURE.md` con la regla autorizada. Hoy
`AGENTS.md` dice que la entrega no cambia el pedido, no define qué pedido cuenta con dos visitas el mismo día y no
contempla productos adicionales ni pedidos especiales de tiendas externas.

## Límites de esta auditoría

- No se probó en staging ni en producción, ni se midió cuántos duplicados reales existen.
- No se probó en un celular físico con pérdida de señal.
- La propuesta no se ha programado; los nombres de columnas y rutas pueden ajustarse al implementarla.
