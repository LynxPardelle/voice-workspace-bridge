# Continuidad real en un hilo nuevo de Codex

Esta prueba opcional utiliza [Codex App Server](https://learn.chatgpt.com/docs/app-server) por entrada y salida estándar. Crea un hilo persistente de prueba en el directorio seleccionado y puede consumir cuota de la suscripción en dos turnos. El hilo conserva los mensajes de prueba en el historial de Codex. El resultado solo cubre ese hilo nuevo. La continuidad de conversaciones anteriores, los chats normales de ChatGPT y el transporte de Alexa requieren comprobaciones independientes.

## Antes de iniciar

Usa una instalación privada en modo `local` con exactamente un host activo registrado para el equipo actual. La prueba se ejecuta en este equipo. En una instalación con varios hosts activos, utiliza un estado de pruebas dedicado para impedir una asignación ambigua. Revisa el directorio, el ejecutable de Codex, la cuenta y el espacio de trabajo elegidos. Trabaja con una cuenta de prueba autorizada y un directorio de confianza. El proceso hereda la configuración admitida por Codex. La autenticación con ChatGPT por sí sola no garantiza cuota, controles de gasto, identidad de cuenta inequívoca ni aislamiento de lectura.

Consulta la [guía de instalación y operación](OPERATIONS.md) y el [diagnóstico de Codex](CODEX.md). Elige exactamente un modelo y un esfuerzo presentes en la consulta actual. La prueba exige una decisión explícita del operador y se mantiene fuera de la demo, de Alexa y de la CI.

```sh
npm run vwb -- doctor codex
npm run vwb -- codex-probe HOST REQUEST MODEL EFFORT
```

Sustituye los argumentos en mayúsculas por tus referencias locales. Mantén la misma clave de solicitud para reconocer el ensayo. Nunca generes otra clave para sortear una entrega pendiente de verificación. La salida de la prueba omite mensajes, identificadores de la plataforma, rutas y datos personales.

## Qué comprueba el adaptador

1. Arranca un único proceso de Codex y exige autenticación de tipo `chatgpt`. Consulta el catálogo y solicita el proveedor OpenAI. Excluye las variables de clave de API de OpenAI y Codex del proceso hijo. Antes de crear el hilo, asignarle título y enviar cada turno, vuelve a comprobar el tipo de acceso, los datos de cuenta disponibles y la autorización local del host. No guarda los datos de cuenta.
2. Crea el hilo **VWB · Prueba de continuidad Codex** y comprueba carpeta, configuración efectiva, perfil de solo lectura, red desactivada en el sandbox y aprobación a pedido. Antes de enviar el primer turno, entrega la referencia y el marcador al registro privado del operador.
3. Envía dos textos fijos. El primero pide reproducir una clave ficticia aleatoria. El segundo pide recordarla sin repetirla en el mensaje. Se pide la velocidad estándar. El adaptador nunca recibe instrucciones libres para enviar al hilo.
4. Para cada turno exige una notificación `turn/completed` con las referencias correctas. Relee el hilo y los turnos en orden, verifica los mensajes enviados y las respuestas exactas y rechaza actividad adicional. El segundo envío requiere que el primero esté comprobado y el hilo se encuentre inactivo.

El proceso solicita desactivar apps, plugins, memoria y shell durante el ensayo y pide desactivar la búsqueda web. El cliente interrumpe el flujo si detecta elementos de herramientas, redirección de modelo o una petición de aprobación. Estas comprobaciones del protocolo no garantizan que otras herramientas del entorno estén aisladas técnicamente. El sandbox de una orden local tampoco bloquea la conexión del propio cliente con el servicio de inferencia.

## Interpretar el resultado

| Estado del adaptador | Acción |
| --- | --- |
| `verified` | Ambos turnos coincidieron. La referencia privada permite contrastar el resultado desde la interfaz oficial o el diagnóstico de lectura |
| `failed` | Revisa la causa resumida y los turnos ya comprobados. Un fallo de validación puede dejar un hilo creado o una respuesta distinta de la esperada |
| `unknown_delivery` | No vuelvas a enviar. Comprueba el destino original y el historial antes de cualquier otra acción |

El adaptador espera hasta 120 segundos por proceso y limita la salida de protocolo a 16 MiB. Interrumpir el proceso no confirma que el servidor haya cancelado una operación. No se reanuda un hilo de otro propietario ni se reintenta un envío. La prueba se ejecuta sin activar RPC experimentales de registro de proyectos.

## Reconciliación de solo lectura

Desde el mismo directorio, ejecuta `npm run vwb -- codex-reconcile HOST REQUEST`. La tabla privada `codex_probes` guarda la clave de deduplicación, el vínculo al host y al directorio, el modelo, el esfuerzo, la fecha, el resultado y la referencia y marcador del hilo. Protege ese archivo. La salida evita mostrar el contenido. Repetir `codex-probe` con los mismos argumentos devuelve el estado guardado con `replay: true`. Un cambio de parámetros con la misma clave se rechaza. Una entrega incierta bloquea otra prueba en el mismo host. Si el proceso terminó antes de guardar el identificador o falta uno de los turnos, la reconciliación automática no puede determinar el resultado y conserva el bloqueo. Se requiere revisar el historial antes de decidir cómo recuperar la instalación.

La función `reconcileCodexProbe` abre una sesión independiente con un plazo de 20 segundos. Solo admite el saludo del protocolo, `account/read`, `thread/read` y `thread/turns/list`. Consulta la referencia privada del ensayo y comprueba el identificador del hilo, su directorio, dos turnos distintos completos, las dos instrucciones exactas y sus respuestas correspondientes. Ignora el título del hilo y los metadatos de razonamiento. Rechaza mensajes adicionales, acciones de herramientas y resultados incompletos.

Si las comprobaciones fallan, conserva `unknown_delivery`. La función nunca envía el mensaje faltante, reanuda el hilo ni proporciona aprobaciones. Una coincidencia indica `evidence: "content_only"` y verifica el contenido recuperado en ese instante. No demuestra la cuenta original, el modelo ni los permisos efectivos. Una reconciliación tampoco descarta una redirección o una petición de autorización anterior. El estado `notLoaded` en esta conexión no indica si existe otro escritor.

## Pruebas sintéticas

```sh
npm run build
node --test dist/tests/probe.test.js
```

Las pruebas utilizan un transporte ficticio y cubren desconexión, autorización inesperada, cambio de cuenta, modelo incompatible, respuestas incorrectas y conflictos de identidad. No abren un proceso de Codex ni envían turnos.
