# Diagnóstico local de Codex

El adaptador experimental abre un proceso de [Codex App Server](https://learn.chatgpt.com/docs/app-server) por entrada y salida estándar. Usa la sesión configurada por el operador. Evita reanudar hilos, iniciar turnos, instalar plugins o resolver solicitudes. La comprobación de un hilo de Codex queda limitada a ese hilo. Un resultado positivo deja pendiente toda comprobación de ChatGPT normal.

La CLI incluye además un [ensayo de escritura independiente](PROBE.md) en un hilo de prueba nuevo. Requiere una orden explícita y consume cuota.

## Requisitos y diagnóstico

Usa Node.js 24 y un ejecutable nativo de Codex en una entrada absoluta de confianza del `PATH`. En Windows se requiere `codex.exe`. Los lanzadores de shell como `codex.cmd` quedan fuera de esta prueba. Trabaja en una carpeta de confianza y comprueba la cuenta en la interfaz oficial. Desde la raíz del repositorio instalado e inicializado puedes consultar el catálogo sin leer conversaciones.

```sh
codex --version
codex login status
npm run build
npm run vwb -- doctor codex
```

- `auth` refleja el método informado por `account/read`. El valor `chatgpt` deja sin verificar cuota, créditos, controles de facturación y acceso a chats de ChatGPT. Si falta autenticación o la cuenta es distinta, revisa el inicio de sesión oficial antes de continuar.
- `models` presenta modelos visibles y niveles de esfuerzo ofrecidos por `model/list`. La configuración efectiva de un turno requiere su propia prueba.
- `skills` cuenta las entradas descubiertas y habilitadas en el directorio, además de errores de lectura. `apps` cuenta las instaladas, habilitadas y con alguna herramienta invocable según la última instantánea de `app/installed`. El proceso evita forzar actualizaciones. Verifica aparte conexión, cuenta externa, permiso y operación en el destino.
- Un catálogo `null` significa que la consulta no produjo evidencia utilizable. Comprueba la versión y la compatibilidad del método. Cero entradas describe la instantánea local.

## Verificación opcional de un destino

1. En la carpeta del proyecto, abre un hilo de prueba dedicado en Codex. Incluye un marcador ficticio único de 6 a 256 caracteres y pide que lo repita. Después pide que lo recuerde sin volver a incluirlo en tu mensaje.
2. Comprueba que el identificador obtenido de Codex pertenece al hilo elegido. Mantén privados su UUID y el marcador. Ejecuta la prueba desde la raíz si esa es también la carpeta del hilo. En PowerShell, las siguientes instrucciones solicitan ambos valores de forma interactiva para evitar incorporarlos al historial de comandos.

```powershell
$testThread = Read-Host 'UUID del hilo dedicado'
$testMarker = Read-Host 'Marcador ficticio'
@{threadId=$testThread; marker=$testMarker} | ConvertTo-Json -Compress | npm run vwb -- codex-check
Remove-Variable testThread, testMarker
```

El adaptador comprueba UUID y directorio con `thread/read` antes de consultar el historial paginado mediante `thread/turns/list`. `verified` indica la coincidencia del marcador en un mensaje de usuario. `assistantMarker` indica que apareció también en un mensaje posterior del asistente dentro de un turno completado. `laterTurnMarker` exige una respuesta completada en un turno posterior sin repetición del marcador en las entradas visibles del usuario de ese turno. Para demostrar continuidad inspecciona también la segunda respuesta en el propio destino. Los contadores y estados describen la lectura de ese momento. El estado `notLoaded` corresponde al proceso de diagnóstico y deja abierta la posibilidad de que otro cliente esté activo.

La prueba procesa mensajes en memoria. Devuelve indicadores y recuentos sin transcripciones, rutas, identificadores ni datos de la cuenta. Se interrumpe ante errores de identidad, historial incompleto o límites de 20 segundos, 16 MiB de salida y 10 páginas por colección de hasta 20 entradas cada una. Usa un hilo breve y conserva únicamente resultados redactados. El puente no inicia reintentos ni pulsa autorizaciones al fallar esta prueba.
