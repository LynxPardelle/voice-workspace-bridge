# Matriz de capacidades

**Corte del 16 de diciembre de 2026.** Instalación de referencia en Windows 10 LTSC, paquete Desktop 26.1212.5555.0, Codex CLI 0.178.0-alpha.5, Node 24.23.0, npm 11.21.3 y puente 0.3.1. La versión del servicio ChatGPT en la nube no se expuso. Todas las filas corresponden a este corte y a esas versiones.

`supported` indica evidencia para la operación y superficie indicadas. `partial` señala límites de alcance. `unsupported` describe una función ausente en esa interfaz o versión del programa. `unverified` indica evidencia insuficiente. Una prueba en Desktop no concede esas herramientas a un proceso independiente. Se han omitido referencias privadas, contenido y marcadores.

## ChatGPT normal

| Operación y superficie | Estado | Método, evidencia y límites |
| --- | --- | --- |
| Enumerar proyectos y conversaciones desde Desktop | partial | `list_projects` distinguió proyectos locales y de ChatGPT. `list_threads` en modo historial con fuente ChatGPT encontró el chat previo. Una consulta posterior por proyecto encontró el nuevo chat de prueba. La cobertura se limita a los destinos consultados |
| Leer, enviar y recuperar contexto del chat existente | supported | `read_thread` identificó el producto y el intercambio previo. `send_message_to_thread` envió una prueba sin repetir los datos solicitados. Una lectura posterior del mismo ID devolvió un marcador, el repositorio y la versión correctos en un turno completado |
| Consulta con fuente oficial | supported | En ese chat se obtuvo una respuesta con el enlace a la [guía oficial de proyectos](https://help.openai.com/en/articles/10169521-projects-in-chatgpt). El dato se contrastó con la guía |
| Google Drive en ese chat | supported | Recuperó la fecha y versión de un encabezado autorizado. Creó un documento privado de prueba. Una consulta independiente a Drive confirmó el padre, el carácter privado y el marcador en el contenido. La evidencia se limita a esa cuenta y operación |
| Calendar, investigación profunda nativa, selección efectiva de apps y skills, modelo, esfuerzo y permisos por turno | unverified | El uso de Drive y una consulta con fuente no comprueban estos flujos. No se crearon eventos ni se modificaron permisos |
| Crear un proyecto privado y un chat de ChatGPT en la web oficial | supported | Se crearon ambos y se comprobaron en Desktop por sus referencias. El catálogo indica `projectKind: chatgpt`. El chat indica `kind: chatgpt` e `isWork: true`. En el chat previo se observó `isWork: false` |
| Continuidad de ese chat entre web y Desktop | supported | Un primer turno en la web y una consulta desde Desktop recuperaron el marcador sin repetirlo. Se observó demora entre el acuse y la actualización del historial. Se confirmó el resultado en ambas superficies |
| Crear automáticamente un proyecto y chat de ChatGPT desde la CLI | unsupported | El creador de hilos de Codex no aporta esta operación. La prueba anterior utilizó la interfaz web |
| Validar un recibo real de Desktop en la CLI | partial | Un nuevo reto se completó en el chat dedicado mediante herramientas de Desktop. `desktop-check` contrastó ambos turnos y rechazó reutilizar el reto. El registro de intercambios procesó dos veces la lectura final sin enviar. No se autentica la procedencia del JSON |
| Decidir aprobaciones del producto y comprobar reanudación | unverified | No se observó una solicitud de aprobación específica de ChatGPT. La prueba de Codex tiene alcance distinto |
| Envío autónomo desde el paquete npm | unsupported | Las herramientas internas de la sesión de Desktop no se exponen al trabajador. El [adaptador asistido](CHATGPT.md) necesita funciones de lectura y envío de un cliente de confianza. Falta validar una interfaz admitida de entrega y recepción |

## Codex

| Operación y superficie | Estado | Método, evidencia y límites |
| --- | --- | --- |
| Identidad del trabajo local existente | supported | `thread/read` coincidió con el identificador del chat de arranque y su directorio inicial. Se conservó el directorio original de ese chat |
| Proyecto local de desarrollo | partial | Se verificaron nombre y raíz mediante `project/create`, `project/read` y una nueva consulta de `project/list` en App Server. El listado de proyectos de Desktop omitió el registro local pese a mostrar el proyecto nativo de ChatGPT. Dos traslados de hilos dedicados a ese proyecto se rechazaron por falta de un origen identificable. La pertenencia en el selector y el acceso remoto siguen pendientes. Registro experimental de arranque fuera del ejecutor |
| Crear hilo persistente y localizarlo | supported | `thread/start` con proyecto y carpeta, título de prueba y primer turno completado. El historial de Desktop y `read_thread` encontraron el mismo hilo. App Server conservó la asociación al proyecto. Desktop devolvió esa asociación vacía |
| Continuar una conversación | supported | Un segundo turno enviado desde Desktop devolvió el marcador del primero sin que se repitiera en la solicitud. Se verificaron ambos turnos completos tras reconectar mediante `thread/read` y con la CLI pública `codex-check` |
| Autenticación y catálogo | partial | `codex login status` y `account/read` indicaron ChatGPT. `model/list` devolvió nueve modelos y sus esfuerzos. `skills/list` y `app/installed` devolvieron inventarios. El recuento de skills varió entre consultas. Faltan permisos, disponibilidad por cuenta, cuota y controles de gasto efectivos |
| Aplicar modelo, esfuerzo y perfil | partial | El hilo de prueba confirmó `gpt-6.3-astra`, esfuerzo `low`, `readOnly`, red desactivada y aprobación a pedido. Se verificó la configuración devuelta. Quedan pendientes pruebas de aislamiento de lectura y red y otros perfiles |
| Aprobación y rechazo de órdenes inocuas | supported | Un cliente de prueba dedicado recibió `item/commandExecution/requestApproval`. Tras rechazo o cancelación, la ejecución figuró rechazada y sin salida. Otra orden fija de impresión fue aceptada una vez. Se observó resolución, salida prevista, código 0 y turno completado. Sin reglas permanentes |
| Reutilizar decisión obsoleta en servidor o aprobar por voz | unverified | La protección contra repetición y caducidad se probó en la cola local. Falta validarla con el protocolo real y una persona en el canal correspondiente |
| Ensayo real desde la CLI | supported | [Prueba por stdio](PROBE.md) con creación de un hilo y dos turnos verificados. Repetir la misma solicitud devolvió el resultado guardado. Una segunda sesión releyó ambos turnos sin enviar. El refuerzo de revocación e identidad por escritura se comprobó con datos sintéticos |
| Despacho a conversaciones existentes | unsupported | El [diagnóstico](CODEX.md) comprueba una carpeta y un marcador. Faltan verificación de propietario externo y resolución de permisos en el trabajador. La prueba anterior solo escribe en un hilo nuevo |

## Núcleo y canal

| Operación | Estado | Evidencia |
| --- | --- | --- |
| Configuración, alta local, revocación y perfiles | supported | Pruebas con configuración ficticia, códigos de un uso, referencias inválidas, cuentas y límites de permisos |
| Colas por host, aislamiento y recuperación | supported | Pruebas sobre SQLite real con dos hosts lógicos, dos dispositivos, reinicio, duplicados, reserva vencida, cambio de perfil y recibo simulado |
| Piloto AWS en us-east-1 | supported | CloudFormation completó la pila. Se verificaron la función privada Python 3.13, la tabla bajo demanda con TTL activo, los dos roles y siete días de retención de logs. Sin URL de Lambda |
| Transporte AWS a la laptop | supported | En el [ensayo IAM](../infra/pilot/README.md) se enviaron dos eventos sintéticos de consulta. El trabajador asumió un rol temporal, registró su señal y procesó exactamente dos trabajos. Lambda devolvió ambos resultados. Los reintentos conservaron los números, un dispositivo distinto fue rechazado y el vínculo temporal se revocó |
| Consulta acotada de Codex | supported | Se comprobó el contenido de los dos turnos del ensayo real con una lectura independiente. Sin escribir, ejecutar comandos por voz o solicitar otro turno |
| Estado de ChatGPT | partial | Desktop comprobó la identidad del chat y si estaba ocupado. El trabajador procesó el último estado. El límite de 15 minutos se cuenta desde la lectura inicial. Una prueba con reloj controlado confirmó que consultar al segundo 899 no renueva la vigencia. Sin consulta autónoma al historial ni respuesta de un turno nuevo |
| Sesión de Amazon y acceso de desarrollador | partial | ASK CLI 2.30.7 completó la autenticación. `get-vendor-list` devolvió HTTP 200 sin cuentas de desarrollador. El portal solicitó el registro. El perfil carece de la asociación necesaria para consultar el catálogo |
| Skill es-MX y simulación de Amazon | unverified | Modelo y manifiesto preparados. El verificador exige identidad de skill, apertura en es-MX y respuesta esperada. Se probaron respuestas ficticias. Quedan pendientes el registro, el permiso de Lambda, la compilación y el simulador oficial |
| Verificación de la función del piloto | partial | AWS confirmó la actualización del código sin reemplazo. La lectura de configuración y permisos confirmó el modo privado, sin URL ni disparador. El rechazo de permisos adicionales o sin restricción a una skill se probó localmente |
| Seguimiento por número y recuperación | partial | El recorrido IAM comprobó que una tarea en curso devuelve una indicación con su número y mantiene la sesión abierta. Los ensayos locales cubren la recuperación de un vínculo sin repetir la escritura y el avance de la cola ante una página de tareas revocadas |
| Dos computadoras físicas, Echo y voz real | unverified | Se usó una laptop real con eventos de prueba. Sin verificación física, de idioma del dispositivo, reconocimiento ni latencia de extremo a extremo |

## Cómo repetir la aceptación

Usa la [guía de Codex](CODEX.md) y la [guía de ChatGPT](CHATGPT.md) en destinos dedicados. Registra en privado producto, versión, cuenta, host, referencia verificada, hora y evidencia mínima. Comprueba el ID antes y después del envío, la recuperación del marcador en otro turno y el estado de terminación. Para aprobaciones, revisa una acción inocua, decisión única, confirmación del servidor y resultado de la acción. Ante duda de entrega, consulta el mismo destino antes de cualquier otra operación. Repite la prueba al cambiar cuenta, versión o permisos.
