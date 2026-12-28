# Principios de experiencia de usuario

Aprobados por el usuario el 26 de diciembre de 2026. Aplican a todos los módulos actuales y futuros de Unicornio: ERP web,
vista del repartidor y app de la tablet (repositorio `unicornio-pos`).

**Alcance de este documento.** Es obligatorio para los desarrollos nuevos y para lo que se modifique dentro de un slice. No
autoriza una refactorización general de la interfaz: los incumplimientos existentes se listan al final y se corrigen de
forma progresiva, cada uno con su autorización.

## Principio fundamental

Cada usuario, sin importar su experiencia con la tecnología, debe comprender en todo momento:

| Pregunta | Qué debe resolver la pantalla |
|---|---|
| ¿Dónde estoy? | Título, módulo y, si aplica, tienda, sucursal, fecha o visita abierta |
| ¿Qué estoy haciendo? | El nombre de la tarea en sus palabras |
| ¿Por qué debo hacerlo? | Una frase cuando el motivo no es evidente |
| ¿Qué información necesito dar? | Campos con etiqueta, unidad y qué escribir cuando es cero |
| ¿Cómo se obtuvo este resultado? | Desglose del cálculo |
| ¿Qué consecuencias tendrá mi acción? | Aviso antes de guardar, solo si importa |
| ¿Quedó registrado? | Confirmación explícita del servidor |
| ¿Qué hago después? | Siguiente paso visible |
| ¿Cómo me recupero? | Reintentar, corregir, cancelar o continuar donde me quedé |

## Estándares obligatorios

| # | Estándar | Cómo se comprueba |
|---|---|---|
| 1 | Flujos guiados y progreso visible cuando corresponda | Un proceso de varios pasos muestra el actual y lo que falta |
| 2 | Lenguaje natural en español de México | Sin nombres de código, siglas internas ni palabras en inglés |
| 3 | Terminología consistente entre módulos | Se usan los términos de la tabla de abajo |
| 4 | Resultados calculados con desglose consultable | Se puede ver de dónde sale el número: «Objetivo 10 − había 2 = faltan 8» |
| 5 | Confirmaciones informativas en operaciones relevantes | Dicen qué va a pasar y a qué; el botón nombra la acción |
| 6 | Mensajes de éxito que expliquen los cambios | Dicen qué se guardó y qué cambió, no solo «Guardado» |
| 7 | Errores accionables, sin mensajes técnicos | Dicen qué pasó y qué hacer. Nunca «Failed to fetch», códigos HTTP ni nombres de campos |
| 8 | Diferenciar pendiente, confirmado, rechazado e incierto | Los cuatro estados se distinguen por texto, no solo por color |
| 9 | Prevención de duplicados y recuperación de procesos | Doble toque, recarga y respuesta perdida probados |
| 10 | Historial y trazabilidad según permisos | Quien tiene permiso ve quién, cuándo y qué cambió |
| 11 | Información y acciones adaptadas a cada rol | No se muestra una acción que la cuenta no puede hacer; el permiso se valida en el servidor |
| 12 | Diseño responsive y accesible | Usable a 375 px y con teclado; etiquetas, foco visible y contraste suficiente |
| 13 | Estados de carga, vacío, error y recuperación | Los cuatro existen y están probados |
| 14 | Advertencia ante pérdida de información sin guardar | Se avisa al salir, cambiar de registro o actualizarse la pantalla |
| 15 | Evitar confirmaciones innecesarias y exceso de información | Solo se confirma lo difícil de deshacer o con consecuencias para otros |
| 16 | Ningún indicador presenta como definitivo un dato incompleto, estimado o pendiente de conciliación | El dato lleva su condición junto al número, no en una nota lejana |

## Resultado de una operación

| Estado | Cuándo | Qué se dice |
|---|---|---|
| Pendiente | Enviándose, en cola sin internet o esperando a otra persona | Qué falta y si hay que esperar o se puede seguir |
| Confirmada | El servidor respondió que la guardó | Qué quedó registrado y qué sigue |
| Rechazada | El servidor respondió que no la guardó | Por qué y cómo corregirlo |
| Incierta | No hubo respuesta o falló el servidor | Que no se pudo confirmar. Se consulta el estado antes de ofrecer repetir |

Nunca se afirma que algo **no** se guardó si el servidor no lo confirmó. Solo se dice que repetir es seguro cuando la
operación es idempotente.

## Términos

| Usar | Significa | Evitar en pantalla |
|---|---|---|
| Tienda | Tienda externa (`Cliente` en el código) | Cliente |
| Cliente | Persona que compra en una sucursal o hace un pedido anticipado | Usarlo para una tienda |
| Sucursal | Punto de venta propio | Tienda |
| Conteo o levantamiento de existencias | Lo que había en la tienda al llegar | Registro, snapshot, captura |
| Objetivo | Envases que debe tener la tienda | Stock |
| Faltan | Objetivo menos lo que hay | Cantidad solicitada |
| Entregado | Lo que se dejó en la tienda | Surtido |
| Merma | Lo que se retiró por caducidad | Devolución |
| Sobrante | Lo que regresa al almacén central al terminar la ruta | Merma |
| Administrador | Cuenta con acceso de administración | `ADMIN_GENERAL` |

Un término nuevo se agrega aquí en el mismo PR que lo usa. Los nombres del código no cambian por esta tabla.

## Definición de terminado

Un slice con interfaz está terminado cuando, además de los Quality Gates de `AGENTS.md`:

- [ ] La pantalla responde las nueve preguntas del principio fundamental.
- [ ] Usa los términos de este documento.
- [ ] Muestra carga, vacío, error y recuperación.
- [ ] Distingue pendiente, confirmado, rechazado e incierto en cada escritura.
- [ ] Recarga, doble toque y respuesta perdida no duplican ni ocultan lo guardado, con pruebas.
- [ ] Avisa antes de perder información sin guardar.
- [ ] Los cálculos muestran su desglose y los datos estimados o incompletos lo dicen.
- [ ] Ningún mensaje muestra texto técnico.
- [ ] Se revisó en 375 px, con teclado y con cada rol que la usa.
- [ ] Los incumplimientos que no se corrigen quedan en la lista de abajo.

El cuerpo del PR indica qué puntos no aplican y por qué. Sin esta revisión, el resultado es `Quality Gate: NOT VERIFIED`.

## Incumplimientos existentes

Revisión del código del ERP en `main` (`538a093`) el 26 de diciembre de 2026. Es una búsqueda dirigida, **no una
auditoría completa**: no se evaluaron contraste, lector de pantalla, teclado ni pruebas con personas, y la app de la tablet
no se revisó. No se corrige nada en este cambio.

| # | Incumplimiento | Dónde | Estándar | Prioridad |
|---|---|---|---|---|
| U1 | Sin conexión, el usuario ve el texto del navegador («Failed to fetch»). También hay mensajes como «La API respondió con HTTP 500» | `shared/api/request.ts`; 40 archivos de pantallas muestran `error.message` tal cual | 2, 7 | Alta |
| U2 | Casi ninguna escritura distingue «rechazada» de «incierta» | Solo el levantamiento y su corrección avisan del resultado incierto; YogurtBase traduce la falta de conexión | 8, 9 | Alta |
| U3 | Se puede perder lo escrito sin aviso | 23 archivos tienen formularios; solo la propuesta de abastecimiento y el stock objetivo de sucursal advierten al salir | 14 | Alta |
| U4 | «Cliente» y «tienda» nombran lo mismo, a veces en la misma pantalla | Reparto, Tiendas Externas, historial de visitas y stock objetivo | 3 | Media |
| U5 | El rol interno `ADMIN_GENERAL` aparece en mensajes | Reparto, cuando la cuenta no tiene ficha vinculada | 2, 7 | Media |
| U6 | El pedido del levantamiento muestra «8 envases» sin decir que es el objetivo menos lo contado | Confirmación del levantamiento | 4 | Media |
| U7 | La auditoría muestra códigos de acción, método y ruta como contenido principal | `AuditPage` | 2, 10 | Media |
| U8 | Un «—» en entregado, merma o venta estimada no explica qué falta | Historial de visitas | 13, 16 | Media |
| U9 | Cinco confirmaciones usan el cuadro del navegador, que no nombra la acción en el botón | Terminales, propuesta de abastecimiento y stock objetivo de sucursal | 5 | Baja |
| U10 | Los pedidos de tiendas pueden incluir visitas repetidas y se muestran como total definitivo | `/produccion` y «Qué producir»; se resuelve con la Fase 0B | 16 | Alta |
| U11 | Guardar una entrega puede sustituir la que otro equipo registró, sin avisar ni pedir corregirla | Reparto; hallazgo V6 de `docs/FASE-0B-VISITAS.md` | 5, 8, 9 | Alta |

En la pantalla del repartidor, el PR 83 (en `main` desde el 27 de diciembre de 2026) corrige U1 a U3 y U5, y deja «tienda» como único nombre (U4) y explica el
pedido (U6). El detalle está en `docs/FASE-0B-VISITAS.md`, sección 13. Las demás pantallas siguen pendientes.

**Orden sugerido:** U1 y U2 juntos en `shared/api`, porque benefician a todos los módulos; U3 al tocar cada formulario; los
demás, cuando un slice modifique esa pantalla.
