# Matriz de capacidades

**Corte del 16 de diciembre de 2026.** Instalación de referencia en Windows 10 LTSC, paquete Desktop 26.1212.5555.0, Codex CLI 0.178.0-alpha.5, Node 24.23.0, npm 11.21.3 y puente 0.1.0. La versión del servicio ChatGPT en la nube no se expuso. Todas las filas corresponden a este corte y a esas versiones.

`supported` indica evidencia para la operación y superficie indicadas. `partial` señala límites de alcance. `unsupported` describe una función ausente en esa interfaz o versión del programa. `unverified` indica evidencia insuficiente. Una prueba en Desktop no concede esas herramientas a un proceso independiente. Se han omitido referencias privadas, contenido y marcadores.

## ChatGPT normal

| Operación y superficie | Estado | Método, evidencia y límites |
| --- | --- | --- |
| Enumerar proyectos y conversaciones desde Desktop | partial | `list_projects` distinguió proyectos locales y de ChatGPT. `list_threads` en modo historial con fuente ChatGPT encontró el chat previo del proyecto. Solo se revisó una página y se leyó el destino relevante |
| Leer, enviar y recuperar contexto del chat existente | supported | `read_thread` identificó el producto y el intercambio previo. `send_message_to_thread` envió una prueba sin repetir los datos solicitados. Una lectura posterior del mismo ID devolvió un marcador, el repositorio y la versión correctos en un turno completado |
| Consulta con fuente oficial | supported | En ese chat se obtuvo una respuesta con el enlace a la [guía oficial de proyectos](https://help.openai.com/en/articles/10169521-projects-in-chatgpt). El dato se contrastó con la guía |
| Google Drive en ese chat | supported | Recuperó la fecha y versión de un encabezado autorizado. Creó un documento privado de prueba. Una consulta independiente a Drive confirmó el padre, el carácter privado y el marcador en el contenido. La evidencia se limita a esa cuenta y operación |
| Calendar, investigación profunda nativa, selección efectiva de apps y skills, modelo, esfuerzo y permisos por turno | unverified | El uso de Drive y una consulta con fuente no comprueban estos flujos. No se crearon eventos ni se modificaron permisos |
| Crear chat normal o proyecto nativo desde las herramientas disponibles | unsupported | El creador disponible corresponde a Codex. No se encontró una operación equivalente de creación para ChatGPT normal. Pendiente comprobar la interfaz oficial por separado |
| Decidir aprobaciones del producto y comprobar reanudación | unverified | No se observó una solicitud de aprobación específica de ChatGPT. La prueba de Codex tiene alcance distinto |
| Envío autónomo desde el paquete npm | unsupported | Las herramientas internas de la sesión de Desktop no se exponen al trabajador. El [reto manual](CHATGPT.md) solo comprueba una respuesta declarada por el operador. Falta validar una interfaz admitida de entrega y recepción |

## Codex

| Operación y superficie | Estado | Método, evidencia y límites |
| --- | --- | --- |
| Identidad del trabajo local existente | supported | `thread/read` coincidió con el identificador del chat de arranque y su directorio inicial. Se conservó el directorio original de ese chat |
| Proyecto local de desarrollo | partial | Se verificaron nombre y raíz mediante `project/create`, `project/read` y una nueva consulta de `project/list` en App Server. El listado de proyectos de Desktop omitió el registro. La pertenencia en el selector y el acceso remoto siguen pendientes. Registro experimental de arranque fuera del ejecutor |
| Crear hilo persistente y localizarlo | supported | `thread/start` con proyecto y carpeta, título de prueba y primer turno completado. El historial de Desktop y `read_thread` encontraron el mismo hilo. App Server conservó la asociación al proyecto. Desktop devolvió esa asociación vacía |
| Continuar una conversación | supported | Un segundo turno enviado desde Desktop devolvió el marcador del primero sin que se repitiera en la solicitud. Se verificaron ambos turnos completos tras reconectar mediante `thread/read` y con la CLI pública `codex-check` |
| Autenticación y catálogo | partial | `codex login status` y `account/read` indicaron ChatGPT. `model/list` devolvió nueve modelos y sus esfuerzos. `skills/list` y `app/installed` devolvieron inventarios. El recuento de skills varió entre consultas. Faltan permisos, disponibilidad por cuenta, cuota y controles de gasto efectivos |
| Aplicar modelo, esfuerzo y perfil | partial | El hilo de prueba confirmó `gpt-6.3-astra`, esfuerzo `low`, `readOnly`, red desactivada y aprobación a pedido. Se verificó la configuración devuelta. Quedan pendientes pruebas de aislamiento de lectura y red y otros perfiles |
| Aprobación y rechazo de órdenes inocuas | supported | Un cliente de prueba dedicado recibió `item/commandExecution/requestApproval`. Tras rechazo o cancelación, la ejecución figuró rechazada y sin salida. Otra orden fija de impresión fue aceptada una vez. Se observó resolución, salida prevista, código 0 y turno completado. Sin reglas permanentes |
| Reutilizar decisión obsoleta en servidor o aprobar por voz | unverified | La protección contra repetición y caducidad se probó en la cola local. Falta validarla con el protocolo real y una persona en el canal correspondiente |
| Adaptador publicado | partial | [Diagnóstico por stdio](CODEX.md) y lectura de un hilo con comprobación de carpeta y marcador. Sin escritura automática, control de un propietario externo, creación ni resolución de permisos en el trabajador |

## Núcleo y canal

| Operación | Estado | Evidencia |
| --- | --- | --- |
| Configuración, alta local, revocación y perfiles | supported | Pruebas con configuración ficticia, códigos de un uso, referencias inválidas, cuentas y límites de permisos |
| Colas por host, aislamiento y recuperación | supported | Pruebas sobre SQLite real con dos hosts lógicos, dos dispositivos, reinicio, duplicados, reserva vencida, cambio de perfil y recibo simulado |
| Alexa es-MX | partial | Intenciones, asociación, números por dispositivo, acuse y estado en eventos sintéticos. Sin autenticación del transporte ni reconocimiento de voz comprobado |
| Dos computadoras físicas, dos Echo, acceso remoto y AWS | unverified | Sin despliegue, vinculación física ni mediciones de producción |

## Cómo repetir la aceptación

Usa la [guía de Codex](CODEX.md) y la [guía de ChatGPT](CHATGPT.md) en destinos dedicados. Registra en privado producto, versión, cuenta, host, referencia verificada, hora y evidencia mínima. Comprueba el ID antes y después del envío, la recuperación del marcador en otro turno y el estado de terminación. Para aprobaciones, revisa una acción inocua, decisión única, confirmación del servidor y resultado de la acción. Ante duda de entrega, consulta el mismo destino antes de cualquier otra operación. Repite la prueba al cambiar cuenta, versión o permisos.
