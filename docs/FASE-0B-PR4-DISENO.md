# Fase 0B, PR 4. Capturas idempotentes y con control de versiones

Fecha: 27 de diciembre de 2026. Código revisado: `main` en `19da6c9`.

**Es una propuesta. Nada de este documento está programado ni autorizado para programarse.** Complementa a
`docs/FASE-0B-VISITAS.md` (hallazgos R05 a R07, V6 y V8).

## 1. Qué resuelve

- Una captura hecha sobre una versión anterior nunca sustituye en silencio a una más reciente (V6, R07).
- Reintentar un guardado devuelve lo que ya se guardó, sin otra versión, otro pedido ni otro movimiento (R05, R06, V8).
- Corregir es siempre una acción explícita, distinta de registrar por primera vez.

Alcance: levantamientos, correcciones de existencias, entregas, correcciones de entregas y lo que generan en la misma
transacción (pedidos, bitácora e inventario de producción).

Fuera de alcance: qué pedido cuenta con dos visitas (PR 6), triggers de inmutabilidad (PR 7), inventario por repartidor,
POS y sucursales. La llegada no cambia: su número del día ya la hace idempotente.

## 2. V6: causa y alcance

**Hallazgo.** Con la misma visita abierta en dos pestañas, B guarda 8 y después A guarda 7. El servidor toma los 7 como una
corrección. Producción registra −8 y luego +1.

**Causa raíz.** La pantalla recuerda la entrega que había al abrir (`base`), pero no la envía. `POST …/entrega` sirve
tanto para registrar como para corregir, y el servidor decide solo: si ya existe una entrega, encadena la nueva como su
corrección (`corrigeEntregaId: anterior?.id ?? null`, en `entregas.ts`). El candado ordena las dos solicitudes, pero no
detecta que la segunda se hizo sin conocer la primera.

**Cuándo avisa hoy la pantalla.** Se reprodujo con una prueba temporal, ya retirada:

| Situación al tocar «Guardar entrega» en A | Resultado |
|---|---|
| A no ha vuelto a consultar (por ejemplo, dos ventanas a la vista o dos celulares) | Sobrescribe sin aviso |
| A volvió a consultar y terminó | Avisa y bloquea el botón |
| A volvió a consultar, pero la respuesta no ha llegado | Sobrescribe sin aviso |

El aviso depende de la velocidad de una consulta. La protección tiene que estar en el servidor.

**Desde cuándo existe.** El comportamiento del servidor viene de la primera versión de las entregas (`3d18a16`), no de los
PR 82 y 83. También está en `24c8eea`, el commit que corre en producción, donde la pantalla ni siquiera tiene el aviso. Se
comprobó leyendo el código; no se consultaron datos de producción.

**Por qué no lo detectaron las pruebas.** El verificador de entregas comprueba que un segundo envío crea una corrección, y
el servidor simulado de la pantalla copia esa misma regla. Ambos daban por bueno el defecto.

### Las demás escrituras

| Escritura | ¿Puede sobrescribir en silencio? | ¿Un reintento devuelve lo guardado? |
|---|---|---|
| Levantamiento | No: un índice único permite uno por visita | No: responde 409 (R05) |
| Corrección de existencias | No: la ruta lleva el registro que corrige | No: responde 409 (R06) |
| Entrega | **Sí (V6)** | No: crea otra versión (V8) |
| Corrección de entrega | **Sí (V6 y R07)** | No: crea otra versión (V8) |

El modelo correcto ya existe en el sistema: la corrección de existencias. La propuesta lleva las entregas a ese mismo modelo
y agrega la clave de solicitud a las cuatro escrituras.

## 3. Arquitectura

Dos mecanismos independientes, porque resuelven problemas distintos:

| Mecanismo | Pregunta que responde | Sin él |
|---|---|---|
| **Clave de solicitud** (`claveSolicitud`, UUID v4) | ¿Ya guardé exactamente esta intención? | Un reintento duplica o parece un fallo |
| **Versión esperada** | ¿Lo que voy a sustituir es lo que la persona vio? | V6 |

### Contrato

| Escritura | Ruta | Versión esperada |
|---|---|---|
| Levantamiento | `POST /api/clientes/:id/registros-existencias` | Ninguna: solo crea |
| Corrección de existencias | `POST /api/clientes/:id/registros-existencias/:registroId/correcciones` | `registroId`, como hoy |
| Entrega | `POST /api/clientes/:id/visitas/:visitaId/entrega` | Ninguna: **solo crea** |
| Corrección de entrega | `POST /api/clientes/:id/visitas/:visitaId/entrega/:entregaId/correcciones` **(nueva)** | `entregaId` |
| Consultar una solicitud | `GET /api/clientes/:id/visitas/:visitaId/solicitudes/:clave` **(nueva)** | No aplica |

Las cuatro escrituras reciben `claveSolicitud` en el cuerpo. Con rutas separadas, una creación no puede convertirse en
corrección: el servidor no tiene de dónde inferirlo. Además, la auditoría distingue ambas acciones por su ruta.

La consulta responde `GUARDADA`, con el registro y si sigue vigente, o `NO_REGISTRADA`. Una clave de otra visita
responde `NO_REGISTRADA`, sin revelar que existe.

### Respuestas

| Caso | Respuesta | ¿Escribe algo de negocio? |
|---|---|---|
| Se guardó | 201 con el registro | Sí, una vez |
| Misma clave y mismo contenido | 200 con el registro original y `repetida: true` | No |
| Misma clave con otro contenido, visita, versión u operación | 409 `CLAVE_EN_USO`, sin datos del otro registro | No |
| Se quiere crear y ya existe | 409 `YA_REGISTRADA` con la versión vigente | No |
| Se corrige una versión que ya no es la vigente | 409 `VERSION_ANTERIOR` con la versión vigente | No |
| Fuera de plazo | 409 `PLAZO_VENCIDO` o `SOLO_MISMO_DIA` | No |

- «Resultado original» es el registro que creó esa solicitud, aunque después se haya corregido: vuelve con
  `vigente: false`. Un reintento atrasado confirma que se guardó y no revive cantidades viejas.
- Un conflicto incluye `vigente` (cantidades, hora de guardado) y `correccionPermitida`, calculado con la hora del
  servidor. Así la pantalla compara sin otra consulta.
- Cada solicitud, también la rechazada, sigue quedando en `EventoAuditoria`. Eso no es un registro de negocio.

### Orden dentro de la transacción

```mermaid
sequenceDiagram
  participant P as Pantalla
  participant S as Servidor
  participant DB as PostgreSQL
  P->>S: Escritura con claveSolicitud
  S->>S: Sesión, permiso y alcance del repartidor
  S->>DB: BEGIN y candado de la clave
  S->>DB: Buscar la clave en existencias y entregas
  alt Ya existe con el mismo contenido
    S-->>P: 200 repetida, con el registro original
  else Ya existe con otro contenido
    S-->>P: 409 CLAVE_EN_USO
  else No existe
    S->>DB: Candado de la tienda
    S->>S: Visita, plazo (DN-4), versión esperada y combinaciones
    alt No corresponde
      S->>DB: ROLLBACK
      S-->>P: 409 con la versión vigente
    else Correcto
      S->>DB: Candado de producción (solo entregas)
      S->>DB: Registro, pedido o movimientos, bitácora y auditoría
      S->>DB: COMMIT
      S-->>P: 201
    end
  end
```

- **La clave se revisa antes que el plazo, el surtido y los catálogos.** Algo guardado a las 05:59 se confirma a las 06:05,
  aunque ya no se pueda guardar nada nuevo. El permiso y el alcance del repartidor sí se revisan antes.
- **Orden de candados:** clave, tienda, producción. Es el orden actual con la clave al frente, y cada solicitud toma una
  sola clave, así que no hay espera circular.
- El candado de la clave es `pg_advisory_xact_lock(hashtextextended('solicitud-reparto:' || clave, 0))`. Una segunda
  copia espera a la primera y encuentra su resultado.
- Se conserva `READ COMMITTED`: cada lectura posterior al candado ve lo que confirmó la transacción anterior.
- La entrega usa hoy los límites predeterminados de Prisma (2 s para empezar y 5 s para terminar). Se igualan a los 15 s
  de las demás escrituras.
- Un rechazo no guarda la clave. Es seguro porque una versión sustituida nunca vuelve a ser vigente y una visita con
  entrega nunca vuelve a quedar sin ella.

### Pedidos

- El pedido se genera en la transacción del levantamiento o de su corrección. No necesita clave propia: hereda la del
  registro y tiene un índice único por registro.
- Un reintento devuelve el pedido ya generado y **no recalcula** con el stock objetivo de ese momento.
- La sustitución exige que el pedido siga `VIGENTE` en la misma instrucción (`UPDATE … WHERE estado = 'VIGENTE'`) y que
  cambie exactamente una fila; si no, se revierte todo.
- Una corrección rechazada deja el pedido anterior `VIGENTE`.

### Inventario

- El cálculo no cambia: cada versión lleva el libro a «menos lo entregado» y registra solo la diferencia.
- La versión se comprueba antes de tomar el candado de producción. Un rechazo no llega a calcular movimientos y, si algo
  fallara después, la transacción se revierte completa.
- Invariante que comprobará el verificador: por visita y sabor, la suma del libro es igual a menos los litros de la entrega
  vigente. Una entrega repetida no agrega filas.
- V6 no descuadraba el libro contra la entrega vigente (−8 + 1 = −7); el error era qué entrega quedaba vigente.

### Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Solo refrescar más seguido la pantalla | Reduce la ventana, no la cierra |
| Solo la clave | Las dos pestañas de V6 tienen intenciones distintas, con claves distintas |
| Solo la versión | Cierra V6, pero un reintento legítimo seguiría recibiendo un conflicto |
| Una ruta con `corrigeEntregaId` opcional | Omitirlo por error volvería a dejar la intención ambigua |
| Tabla central de solicitudes | Otra entidad que mantener. Los registros ya son la evidencia de lo enviado y se pueden comparar |
| Cabecera `Idempotency-Key` | El sistema ya usa `claveSolicitud` en el saborizado y `uuid` en requisiciones, siempre en el cuerpo |
| Aislamiento `SERIALIZABLE` | No detecta que la persona vio datos viejos y obliga a reintentos automáticos |

## 4. Protección en PostgreSQL

| Regla | Defensa | Estado |
|---|---|---|
| Un levantamiento original por visita | Índice único parcial | Existe |
| Una entrega original por visita | Índice único parcial | Existe |
| Una versión se corrige una sola vez | `corrige…Id` único en ambas tablas | Existe |
| Un pedido por levantamiento | Índice único | Existe |
| Un movimiento por entrega y sabor | Índice único parcial | Existe |
| Una clave se usa una sola vez | `claveSolicitud` única en cada tabla; entre tablas, el candado de la clave | **Nueva** |
| Una corrección pertenece a la misma visita | Trigger al insertar | **Nueva** |

Las dos primeras impiden dos originales, y la tercera impide dos correcciones de la misma versión. PostgreSQL no puede saber
qué vio la persona: por eso la versión esperada viaja en la solicitud y se comprueba con el candado tomado.

## 5. Migración

Una sola, `capturas_idempotentes`, solo aditiva:

```sql
ALTER TABLE "RegistroExistencias" ADD COLUMN "claveSolicitud" UUID;
ALTER TABLE "EntregaVisita" ADD COLUMN "claveSolicitud" UUID;
CREATE UNIQUE INDEX "RegistroExistencias_claveSolicitud_key" ON "RegistroExistencias"("claveSolicitud");
CREATE UNIQUE INDEX "EntregaVisita_claveSolicitud_key" ON "EntregaVisita"("claveSolicitud");

CREATE FUNCTION "entrega_corrige_misma_visita"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "EntregaVisita" WHERE "id" = NEW."corrigeEntregaId" AND "visitaClienteId" = NEW."visitaClienteId") THEN
    RAISE EXCEPTION 'Una corrección de entrega debe ser de la misma visita' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "EntregaVisita_misma_visita" BEFORE INSERT ON "EntregaVisita"
  FOR EACH ROW WHEN (NEW."corrigeEntregaId" IS NOT NULL) EXECUTE FUNCTION "entrega_corrige_misma_visita"();

CREATE FUNCTION "existencias_corrige_misma_visita"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "RegistroExistencias" WHERE "id" = NEW."corrigeRegistroExistenciasId" AND "visitaClienteId" = NEW."visitaClienteId") THEN
    RAISE EXCEPTION 'Una corrección de existencias debe ser de la misma visita' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "RegistroExistencias_misma_visita" BEFORE INSERT ON "RegistroExistencias"
  FOR EACH ROW WHEN (NEW."corrigeRegistroExistenciasId" IS NOT NULL) EXECUTE FUNCTION "existencias_corrige_misma_visita"();
```

- No modifica filas. Lo anterior queda con la clave en nulo y los triggers solo revisan filas nuevas.
- Crear los índices bloquea brevemente las escrituras de las dos tablas.
- La clave se agrega nula y sin restricción de obligatoriedad, para que el código anterior siga funcionando si se revierte.
- **Comprobado** en una base local desechable con las 66 migraciones de `main`: se aplica, rechaza la clave repetida, la
  segunda corrección de una versión y la corrección de otra visita, acepta inserciones sin clave y se revierte completa.

Integrar el PR aplica la migración en staging, porque el paso previo al despliegue ejecuta `prisma migrate deploy`.

## 6. Comportamiento de la pantalla

### La clave

- Se genera al tocar guardar y queda ligada a tres cosas: operación, versión esperada y cantidades. Si cambia alguna, es
  otra intención y lleva otra clave.
- Mientras el resultado sea incierto, las cantidades siguen bloqueadas y «Enviar otra vez» usa **la misma** clave.
- No se guarda en el navegador, como hoy. Si se recarga la página, la versión esperada protege: una copia atrasada llega a
  crear sobre una visita que ya tiene entrega y se rechaza.
- Sigue sin reenviar sola. Después de un corte solo consulta, ahora por clave en lugar de comparar cantidades.

| Consulta por clave | Qué muestra |
|---|---|
| Guardada y vigente | «Confirmado: el sistema tiene guardada tu entrega» |
| Guardada, pero corregida después | «Tu entrega se guardó y después se corrigió», con lo vigente |
| No registrada | «Por verificar», con «Revisar ahora» y «Enviar otra vez» |
| Sin respuesta | «Por verificar»; revisa de nuevo al volver la señal |

### El conflicto de V6

A no pierde lo que escribió y ve lo que hay, por sabor y presentación:

> **Esta visita ya tiene una entrega guardada a las 10:42**
> No guardamos la tuya ni cambiamos nada. Compara antes de seguir.
>
> | Fresa · 1 litro | Tú escribiste | En el sistema |
> |---|---|---|
> | Entregado | **7** | **8** |
> | Retiré caducado | 0 | 0 |
>
> [Dejar lo del sistema] [Corregir con mis cantidades]

- Muestra todas las combinaciones y marca con texto las que difieren, no solo con color. Incluye la merma: corregir también
  la reemplaza.
- «Corregir con mis cantidades» no guarda. Cambia la captura a corrección de la entrega de las 10:42 y el botón pasa a
  «Guardar corrección». Hacen falta dos acciones explícitas.
- Si entre tanto alguien vuelve a corregir, aparece otra comparación con lo más reciente.
- Si las cantidades son iguales, dice «El sistema ya tiene estas mismas cantidades» y solo ofrece «Continuar». No crea otra
  versión.
- Si ya no se puede corregir (visita de ayer), no ofrece el botón y dice que avise a un administrador.
- El aviso anticipado actual se conserva como ayuda; ya no es la protección.

El levantamiento y su corrección usan la misma comparación, con «Había» en lugar de entregado y merma.

### Decisiones y principios que se conservan

| Referencia | Cómo se cumple |
|---|---|
| DN-1, DN-2 y DN-3 | No se tocan el cálculo ni el significado del pedido; siguen para el PR 6 y posteriores |
| DN-4 | Mismo plazo y hora del servidor. Una entrega de ayer se crea, no se corrige. Un reintento de algo ya guardado se confirma aunque el plazo haya vencido |
| DN-5 | Dos repartidores tienen visitas distintas: no chocan entre sí y ambos historiales se conservan |
| DN-6 | No se anula nada. El modelo por versiones no la impide |
| DN-7 | Se sigue permitiendo entregar más de lo registrado, con saldo negativo |
| DN-8 y DN-9 | Sin cambios; la merma sigue sin volver al inventario |
| PRINCIPIOS-UX 5, 7, 8, 9 y 14 | Botones que nombran la acción, errores con salida, cuatro estados distintos, sin duplicados y sin perder lo escrito |
| PRINCIPIOS-UX 11 y 12 | Permiso y alcance en el servidor; comparación legible en 375 px, con teclado y foco en el aviso |

## 7. Impacto

| Área | Cambio |
|---|---|
| `visitas/entregas.ts` | Separar crear y corregir; versión esperada; clave; límites de tiempo |
| `existencias/existencias.service.ts` | Clave en las dos escrituras; conflicto con lo vigente; sustitución condicionada del pedido |
| Una pieza compartida | Candado, búsqueda y comparación de la clave, para no repetirla en ambos servicios |
| `auth.guards.ts` | Dos rutas en la matriz (`reparto:operate`) y en el alcance del repartidor. Sin eso, se deniegan |
| Pantalla de reparto | `useEnvioVerificado`, `EntregaForm`, `VisitaTienda`, `AvisoConflicto` y las dos API |
| Verificadores | `verify-entregas-tiendas-db` y `verify-continuidad-visitas-db` corrigen por la ruta anterior y deben cambiar; uno nuevo, `verify-capturas-idempotentes-db` |
| Pruebas de pantalla | Su servidor simulado debe aplicar el contrato nuevo, no la regla que ocultó V6 |
| Documentación | `AGENTS.md` («volver a guardar el mismo día crea una corrección versionada» deja de ser cierto), `ARCHITECTURE.md`, `README.md` y el informe 0B |

Sin cambios: `/produccion`, «Qué producir», YogurtBase, tablero, `/admin/visitas`, inventario por conteo, traspasos y POS
(la tablet no usa estas rutas).

## 8. Compatibilidad

Frontend y Backend se despliegan por separado y puede haber celulares con la pantalla anterior abierta.

| Pantalla | Servidor | Resultado |
|---|---|---|
| Actual | Nuevo | Registrar funciona sin clave. Guardar sobre una entrega existente da 409 y **muestra la comparación que ya existe hoy**. Para corregir hay que recargar la página y volver a escribir |
| Nueva | Actual | No guarda nada: el servidor rechaza el campo nuevo (400) o la ruta nueva (403 o 404). Se evita desplegando 4B cuando 4A ya responda |
| Nueva | Nuevo | Comportamiento completo |
| Actual | Actual | V6 sigue presente |

**Solicitudes sin clave.** Se propone aceptarlas durante la transición solo donde ya son seguras: crear cuando no existe nada
y corregir existencias, que ya lleva la versión. Nunca corrigen una entrega. Exigir la clave desde el primer día dejaría
a un repartidor con la pantalla abierta sin poder guardar lo que ya contó. Un cambio posterior la hace obligatoria.

**Dos entregas, una sola ventana:**

| PR | Rama | Contenido | Migración |
|---|---|---|---|
| 4A | `feat/capturas-idempotentes-api` | Contrato, reglas, verificadores. **Con esto V6 queda cerrado en el servidor** | Sí |
| 4B | `feat/capturas-idempotentes-pantalla` | Clave, consulta por clave, comparación y corrección explícita | No |

Se integran juntos, primero 4A, fuera del horario de reparto, cada uno con su autorización.

## 9. Reversión

1. Regresar **los dos servicios** al despliegue anterior. Regresar solo el Backend deja a la pantalla nueva sin guardar.
2. Dejar la base como está: el código anterior ignora las columnas y cumple los triggers.
3. V6 vuelve a estar presente hasta corregir y desplegar de nuevo.
4. Quitar la migración es opcional y requiere autorización. Pierde las claves, no las capturas:

```sql
DROP TRIGGER "EntregaVisita_misma_visita" ON "EntregaVisita";
DROP FUNCTION "entrega_corrige_misma_visita"();
DROP TRIGGER "RegistroExistencias_misma_visita" ON "RegistroExistencias";
DROP FUNCTION "existencias_corrige_misma_visita"();
ALTER TABLE "EntregaVisita" DROP COLUMN "claveSolicitud";
ALTER TABLE "RegistroExistencias" DROP COLUMN "claveSolicitud";
```

No se corrige ningún dato histórico: una entrega sustituida por V6 no se distingue de una corrección legítima.

## 10. Matriz de pruebas

PG es un verificador contra PostgreSQL real por HTTP; UI, prueba de pantalla. T01 a T04 deben **fallar con el código actual**
antes de programar la corrección.

### Versiones

| # | Caso | Nivel | Resultado esperado |
|---|---|---|---|
| T01 | V6 exacto: B guarda 8; A crea 7 | PG, UI | 409 `YA_REGISTRADA` con los 8; una versión; libro en −8; ningún movimiento nuevo |
| T02 | V6 con la consulta de A sin terminar | UI | Igual que T01; A conserva el 7 y ve la comparación |
| T03 | A y B corrigen la misma versión | PG, UI | Una gana; la otra recibe `VERSION_ANTERIOR` con la nueva |
| T04 | Entrega 8, corrección 3 y llega tarde la creación de 8 | PG | Sigue vigente 3 |
| T05 | A elige «Corregir con mis cantidades» y guarda | PG, UI | Corrección de la versión de B; libro en −7 |
| T06 | Mientras A decide, otro equipo corrige | UI | Segunda comparación, con lo más reciente |
| T07 | Corregir una entrega de otra visita o tienda | PG | Rechazo; el trigger lo impide también con SQL directo |
| T08 | Levantamiento y corrección de existencias en dos equipos | PG, UI | Conflicto con el registro vigente; un solo pedido `VIGENTE` |

### Idempotencia

| # | Caso | Nivel | Resultado esperado |
|---|---|---|---|
| T09 | Repetir las cuatro escrituras con la misma clave | PG | 200 `repetida`, mismo id; sin versión, pedido, bitácora ni movimiento nuevos |
| T10 | Mismo contenido con los renglones en otro orden | PG | Se reconoce como repetida |
| T11 | Misma clave con otra cantidad, visita, versión, tienda u operación | PG | 409 `CLAVE_EN_USO`, sin datos del otro registro |
| T12 | Repetir después de que se corrigió | PG, UI | Registro original con `vigente: false`; lo vigente no cambia |
| T13 | Repetir después de cambiar el stock objetivo | PG | Mismo pedido, sin recalcular |
| T14 | Repetir con el sabor o la tienda ya desactivados | PG | Devuelve el original |
| T15 | Rechazo y nuevo intento con la misma clave | PG | Se evalúa de nuevo; una versión vieja nunca pasa |
| T16 | Clave ausente o mal formada | PG | Ausente: regla de transición. Mal formada: 400 |

### Concurrencia y fallas

| # | Caso | Nivel | Resultado esperado |
|---|---|---|---|
| T17 | 10 copias simultáneas con la misma clave, en cada escritura | PG | Un 201 y nueve 200 con el mismo id |
| T18 | 10 creaciones simultáneas con claves distintas | PG | Una guardada y nueve conflictos; un descuento |
| T19 | 10 correcciones simultáneas de la misma versión | PG | Una guardada y nueve conflictos |
| T20 | Entrega, corrección de existencias, conteo y traspaso a la vez | PG | Sin interbloqueos ni 500; saldos exactos |
| T21 | Respuesta perdida tras guardar | PG, UI | La consulta por clave la confirma, sin otro envío |
| T22 | Petición perdida antes de llegar | UI | Por verificar; el reenvío usa la misma clave |
| T23 | El navegador reenvía solo | PG, UI | Ambas copias dan el mismo registro; no se anuncia un fallo |
| T24 | La persona descarta, captura otra cantidad y luego llega la primera copia | PG, UI | La primera copia se rechaza; vale la segunda captura |
| T25 | Falla provocada después de insertar y antes de confirmar | PG | Se revierte todo; el reintento guarda una vez |
| T26 | Doble toque en «Guardar» | UI | Un solo envío |

### Inventario, pedidos, fechas y permisos

| # | Caso | Nivel | Resultado esperado |
|---|---|---|---|
| T27 | Conteo de filas antes y después de cada rechazo | PG | Sin cambios en entregas, existencias, pedidos, bitácora ni movimientos |
| T28 | Suma del libro contra la entrega vigente, con 1 L y ½ L | PG | Iguales por visita y sabor |
| T29 | Entrega sin conteo inicial y su corrección | PG | Sigue sin descontar |
| T30 | Corrección de existencias rechazada | PG | El pedido anterior sigue `VIGENTE` |
| T31 | Entrega faltante a las 05:59:59.999 y 06:00:00.000 | PG | Se acepta; se rechaza |
| T32 | Reintento a las 06:05 de lo guardado a las 05:59 | PG | 200 con el original |
| T33 | Corregir de madrugada la entrega de ayer | PG, UI | `SOLO_MISMO_DIA`; sin botón de corregir |
| T34 | Un repartidor usa rutas, claves o versiones de otro | PG | 403 o `NO_REGISTRADA`; nunca cantidades ajenas |
| T35 | Rutas nuevas sin sesión, sin permiso o sin token CSRF | PG | 401 o 403 |
| T36 | Dos repartidores en la misma tienda | PG | Sin conflicto entre visitas (DN-5) |

### Pantalla, compatibilidad y despliegue

| # | Caso | Nivel | Resultado esperado |
|---|---|---|---|
| T37 | Comparación en 375 px, con teclado y foco | UI, navegador | Legible; diferencias marcadas con texto |
| T38 | Mismas cantidades desde dos equipos | UI | «Ya tiene estas mismas cantidades»; sin otra versión |
| T39 | Merma distinta y entregado igual | UI | La merma aparece como diferencia |
| T40 | Ningún mensaje técnico en ningún estado | UI | Se comprueba en todas las pruebas |
| T41 | Las tres combinaciones de la sección 8 con el servidor o la pantalla nuevos | PG, UI | Ninguna sobrescribe en silencio |
| T42 | Migración desde cero y sobre una base con historial | PG | Las filas anteriores no cambian |
| T43 | Código anterior sobre el esquema nuevo | PG | Funciona |
| T44 | V6 con dos pestañas y con dos equipos, tienda de prueba | Staging | Igual que T01, revisando el inventario |
| T45 | Pérdida de señal durante la entrega | Celular físico | Igual que T21 y T22 |

Además: lint, pruebas y builds completos, los verificadores vigentes y el CI. Producción queda fuera.

## 11. Decisiones por confirmar

| # | Pregunta | Recomendación |
|---|---|---|
| P1 | ¿Se aceptan solicitudes sin clave durante la transición? | Sí, solo donde no pueden sustituir nada. Hacerla obligatoria en un cambio posterior |
| P2 | ¿Un PR o dos? | Dos, 4A y 4B, integrados en la misma ventana |
| P3 | Si el levantamiento se corrigió mientras se capturaba la entrega, ¿se rechaza la entrega? | No. La entrega es un hecho físico y no sustituye el conteo. La pantalla muestra el conteo vigente |
| P4 | ¿Dos equipos con las mismas cantidades son un conflicto? | No para la persona: se informa y no se crea otra versión |

## 12. Riesgos residuales

- **V6 sigue activo** en staging y en el código de producción hasta desplegar 4A. Mientras tanto, conviene capturar cada
  visita en un solo equipo y una sola pestaña.
- Una persona puede elegir corregir con cantidades equivocadas después de comparar. Queda registrado y se conservan ambas
  versiones.
- `EntregaVisita` no guarda qué cuenta la capturó; está en la auditoría y, si descontó, en el movimiento. La comparación
  muestra la hora, no el nombre.
- El stock objetivo que edita el administrador también conserva el último guardado sin comparar versiones. Es otra
  pantalla y no forma parte de este PR.
