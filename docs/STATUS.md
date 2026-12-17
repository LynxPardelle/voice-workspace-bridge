# Estado de implementación

**16 de diciembre de 2026 · 0.3.1 experimental.** La [matriz de capacidades](CAPABILITIES.md) distingue las consultas de estado reales, los eventos sintéticos y el reconocimiento en un equipo físico. El [piloto privado de Alexa](../infra/pilot/README.md) ya se probó con una laptop en Windows y una pila de AWS en us-east-1. El puente aún no recibe peticiones pronunciadas desde un Echo.

## Resultado del piloto de lectura

- AWS confirmó cinco recursos nuevos de CloudFormation. La función Lambda quedó activa con invocación privada IAM, sin URL pública y sin disparador de Alexa hasta verificar la skill. DynamoDB usa capacidad bajo demanda, TTL y una sola transacción para la solicitud, el número de tarea y la entrada en la cola.
- En una prueba de integración, una solicitud sintética de apertura recibió un código temporal y el operador vinculó el dispositivo simulado. El trabajador asumió un rol de una hora y registró su disponibilidad mediante conexiones salientes.
- Se registraron dos tareas independientes. La primera comprobó por lectura los dos turnos reales del ensayo de Codex. La segunda recuperó la observación reciente de un chat real verificado en Desktop. No se envió una pregunta nueva a los productos. El dispositivo de prueba recibió ambos resultados a través de invocaciones firmadas.
- Se repitieron los eventos y se consultó desde otro dispositivo. Se conservaron dos resultados y se denegó la consulta ajena. Se revocó el vínculo sintético, se confirmó el rechazo y se detuvo el trabajador. La pila permanece disponible y puede generar cargos por uso.
- Se actualizó solo el código de la función, sin reemplazo ni recursos adicionales. La comprobación posterior contrastó la plantilla y la configuración efectiva de Lambda. Se repitió el recorrido de dos tareas y se verificó la indicación de seguimiento con el número correcto mientras la tarea seguía pendiente. Un sondeo final encontró la cola vacía.
- Las 48 pruebas de Python cubren el control del permiso de invocación, los diagnósticos de cuenta, la simulación con respuestas ficticias, la recuperación de un vínculo tras perder el acuse y la paginación ante diez trabajos revocados. El vencimiento de la observación de ChatGPT se calcula desde la lectura original, incluso al volver a preguntar. La integración continua opera sin credenciales personales.
- La configuración local para Amazon Developer y la plantilla desplegada superaron la comprobación previa. ASK logró iniciar sesión. La consulta autenticada de Amazon devolvió HTTP 200 con una lista vacía de cuentas de desarrollador. El portal mostró el formulario de registro. El diagnóstico de lectura detuvo el flujo antes de crear una skill. Quedan pendientes la compilación de es-MX, la habilitación de desarrollo, el simulador y el Echo físico.

## Resultado reproducible

- Monorepo TypeScript y npm con lockfile, esquema JSON, dos configuraciones ficticias y CLI. Una instalación limpia con `npm ci --ignore-scripts` pasó `npm run check` con 84 pruebas de Node sin credenciales y la demo de extremo a extremo con `npm run demo`.
- Selección explícita de producto, destino, perfil y capacidades. Registro y revocación de hosts y dispositivos, colas por host, exclusión de escritores, caducidad y decisiones vinculadas al turno. SQLite persiste el estado.
- En PowerShell se arrancó el trabajador, se enviaron dos encargos simulados a hosts distintos, se aprobó una vez el segundo y se comprobó su reanudación sin cambiar de turno. Se repitieron las claves sin duplicar trabajos. La bandeja quedó vacía y se detuvo el proceso. La demo automática también recuperó un recibo incierto sin reenviar.
- [Canal Alexa de desarrollo](ALEXA.md) probado con eventos sintéticos en español de México. [Propuesta de piloto](../infra/README.md) y estimador disponibles para revisión. El piloto privado de lectura se desplegó después de revisar la propuesta de infraestructura. Sin compras de API, publicación comercial ni pruebas físicas con Echo.

## Pruebas independientes en destinos reales

**ChatGPT.** Se comprobó el contexto de un chat anterior, una consulta con fuente y una operación de prueba en Drive. Se creó un proyecto privado y otro chat de ChatGPT en la web oficial. Desktop encontró los dos por referencia y recuperó el marcador desde otra superficie. En ese mismo chat un nuevo desafío generado por la CLI terminó con dos respuestas correctas. [El verificador](CHATGPT.md) aceptó el recibo una vez y rechazó su reutilización. El módulo con registro persistente procesó las lecturas finales sin nuevas escrituras. La integración sigue necesitando un cliente de confianza con acceso a Desktop.

**Codex.** Se comprobaron hilos, modelo, esfuerzo y decisiones de aprobación y rechazo de órdenes inocuas en pruebas acotadas. El [ensayo de la CLI](PROBE.md) creó un hilo de prueba, completó dos turnos y reconoció una petición repetida. Una sesión independiente verificó el contenido por lectura. La protección añadida para revocación y cambio de cuenta antes de cada escritura se probó con transporte sintético.

**Proyecto de desarrollo.** App Server confirmó la carpeta y su proyecto local. En Desktop se encontró el proyecto de ChatGPT. La entrada de carpeta local sigue ausente en ese catálogo. Desktop rechazó el traslado de dos hilos dedicados al no identificar su proyecto de origen. El proyecto privado y el directorio de código conservan identidades independientes.

## Siguiente tarea · Primera prueba desde Echo Dot

En la instalación privada, completar el registro de Amazon Developer y ejecutar el diagnóstico de solo lectura. Si aparece una cuenta y el perfil aún carece de asociación, configurarlo para esa cuenta y terminar el flujo de [activación de desarrollo](../infra/pilot/README.md). Confirmar que la autorización de Lambda corresponde a una única skill, comprobar el modelo es-MX y la apertura en el simulador oficial. Con la cuenta correcta y el idioma compatible, probar «Alexa, abre puente de trabajo» y confirmar el código del dispositivo físico en la laptop.

Actualizar el estado observado de ChatGPT, iniciar un sondeo acotado y confirmar que «estado de código» y «estado de consulta» generan tareas independientes. Preguntar por cada número en una sesión distinta. Registrar la latencia y el aislamiento antes de ampliar el piloto. La escritura autónoma en una conversación existente sigue fuera del canal de voz hasta validar identidad, propiedad y entrega.

Para retomar usa el [README](../README.md) y la [guía operativa](OPERATIONS.md). Conserva la evidencia de esta instalación fuera del repositorio.
