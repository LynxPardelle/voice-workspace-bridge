# Estado de implementación

**16 de diciembre de 2026 · 0.2.0 experimental.** La instalación local permite comprobar cada producto en un destino real y probar la coordinación de trabajos en una simulación. La cola de voz sigue aislada de los dos productos. La [matriz de capacidades](CAPABILITIES.md) separa la evidencia de la interfaz, los adaptadores y las pruebas sintéticas.

## Resultado reproducible

- Monorepo TypeScript y npm con lockfile, esquema JSON, dos configuraciones ficticias y CLI. Una instalación limpia con `npm ci --ignore-scripts` pasó `npm run check` con 74 pruebas sin credenciales y la demo de extremo a extremo con `npm run demo`.
- Selección explícita de producto, destino, perfil y capacidades. Registro y revocación de hosts y dispositivos, colas por host, exclusión de escritores, caducidad y decisiones vinculadas al turno. SQLite persiste el estado.
- En PowerShell se arrancó el trabajador, se enviaron dos encargos simulados a hosts distintos, se aprobó una vez el segundo y se comprobó su reanudación sin cambiar de turno. Se repitieron las claves sin duplicar trabajos. La bandeja quedó vacía y se detuvo el proceso. La demo automática también recuperó un recibo incierto sin reenviar.
- [Canal Alexa de desarrollo](ALEXA.md) probado con eventos sintéticos en español de México. [Propuesta de piloto](../infra/README.md) y estimador disponibles para revisión. Sin servicios AWS desplegados, compras de API, publicación de la skill ni pruebas físicas con Echo.

## Pruebas independientes en destinos reales

**ChatGPT.** Se comprobó el contexto de un chat anterior, una consulta con fuente y una operación de prueba en Drive. Se creó un proyecto privado y otro chat de ChatGPT en la web oficial. Desktop encontró los dos por referencia y recuperó el marcador desde otra superficie. En ese mismo chat un nuevo desafío generado por la CLI terminó con dos respuestas correctas. [El verificador](CHATGPT.md) aceptó el recibo una vez y rechazó su reutilización. El módulo con registro persistente procesó las lecturas finales sin nuevas escrituras. La integración sigue necesitando un cliente de confianza con acceso a Desktop.

**Codex.** Se comprobaron hilos, modelo, esfuerzo y decisiones de aprobación y rechazo de órdenes inocuas en pruebas acotadas. El [ensayo de la CLI](PROBE.md) creó un hilo de prueba, completó dos turnos y reconoció una petición repetida. Una sesión independiente verificó el contenido por lectura. La protección añadida para revocación y cambio de cuenta antes de cada escritura se probó con transporte sintético.

**Proyecto de desarrollo.** App Server confirmó la carpeta y su proyecto local. En Desktop se encontró el proyecto de ChatGPT. La entrada de carpeta local sigue ausente en ese catálogo. Desktop rechazó el traslado de dos hilos dedicados al no identificar su proyecto de origen. El proyecto privado y el directorio de código conservan identidades independientes.

## Siguiente tarea · Probar un encargo acotado desde un cliente autorizado

Desde móvil o Desktop, retomar en el proyecto nativo con esta tarea de desarrollo. Evaluar un transporte admitido que pueda autenticar al cliente de ChatGPT y enlazar una solicitud local al chat de prueba.

1. Comprobar qué interfaz puede aportar cuenta, espacio, proyecto, conversación y propiedad de escritura sin usar endpoints privados. Si solo existe el acceso asistido de Desktop, conservar ese límite en la matriz.
2. Implementar una prueba con una única solicitud de lectura de estado y una respuesta breve. Vincular petición, remitente, turno y resultado. Simular desconexión después del envío, revocación y dos clientes competidores.
3. Aceptar la prueba solo si hay evidencia del turno correcto, aislamiento del dispositivo y ausencia de reenvío tras reiniciar. Mantener cerrada la cola de voz para tareas reales mientras falte una de las comprobaciones.

Para retomar usa el [README](../README.md) y la [guía operativa](OPERATIONS.md). La referencia exacta de cada entrega es su commit en Git. Conserva la evidencia de esta instalación fuera del repositorio.
