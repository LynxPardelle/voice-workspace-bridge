# Operación local

## Requisitos e instalación

Usa la versión de Node indicada en el [README](../README.md), npm y un disco local. En Windows se probó PowerShell 7.7. Ejecuta `npm ci --ignore-scripts` y `npm run check` en la raíz. Si npm no reconoce una autoridad de confianza que Windows sí reconoce, prueba `$env:NODE_USE_SYSTEM_CA = "1"` en esa consola. Conserva activa la verificación TLS.

La CLI usa `.vwb` en la raíz por defecto. `VWB_HOME` selecciona otro directorio. Configúralo en cada terminal que trabaje con la misma instancia. El ejemplo siguiente crea un registro vacío en una ubicación privada independiente de la demo. Protege el directorio con los permisos del sistema operativo. Evita unidades sincronizadas o compartidas.

```powershell
$env:VWB_HOME = Join-Path $HOME ".vwb-local"
npm run vwb -- init
npm run vwb -- doctor
npm run vwb -- help
```

El modo `local` permite administrar registros y comprobar destinos. El despacho de trabajos de voz a servicios reales está bloqueado. El [ensayo real de Codex](PROBE.md) y la [validación de ChatGPT](CHATGPT.md) se ejecutan por separado. El modo `demo` permite únicamente el simulador. Al inicializar una carpeta nueva también puedes pasar un archivo semilla de confianza mediante `init ARCHIVO`. Repetir `init` preserva la instalación. Un archivo con identidad o modo distinto detiene el proceso. Para cambiar entre instalaciones selecciona otro directorio.

Para comprobar toda la demo sin cambiar el estado del operador, usa `npm run demo`. El script crea una base temporal independiente, ejecuta ciclos de los dos hosts simulados y termina sin dejar un trabajador activo. La demostración interactiva utiliza la base elegida con `VWB_HOME` y se detiene con Ctrl+C.

## Alta y configuración

Estos comandos de administración local representan dos máquinas y dos dispositivos. El código se genera y consume en este equipo, en el mismo registro de SQLite. Cada código sirve una vez, dura cinco minutos y queda ligado al host. El transporte remoto y la autenticación física de dispositivos siguen pendientes.

```powershell
$code = npm run --silent vwb -- pair desk-a
$code | npm run --silent vwb -- enroll desk-a
$code = npm run --silent vwb -- pair desk-b
$code | npm run --silent vwb -- enroll desk-b
Remove-Variable code
npm run vwb -- bind kitchen operator cli desk-a
npm run vwb -- bind studio operator cli desk-b
$private = Join-Path $env:VWB_HOME "config.local.json"
npm run vwb -- export $private
```

Edita la copia privada de acuerdo con la [referencia de configuración](CONFIG.md). `export` exige el sufijo `.local.json` y se niega a sobrescribir un archivo. Elige otro nombre para conservar versiones. No guardes secretos en ella. Las credenciales de los productos permanecen en sus clientes oficiales.

```powershell
npm run vwb -- validate $private
npm run vwb -- apply $private
npm run vwb -- catalog kitchen
npm run vwb -- doctor
```

`apply` conserva registros, revocaciones e identidad de instalación. Cambiar un destino o cualquiera de sus perfiles invalida los trabajos anteriores que requerían ese vínculo. Para revocar de forma permanente un host usa `npm run vwb -- revoke desk-b`. No se reasignan sus trabajos. Un nuevo registro requiere otra identidad. `bind` es idempotente para la misma asociación. El operador decide conscientemente cada canal, propietario y lista de hosts.

## Procesar, responder y recuperar

En la demo, el formato de envío es `submit DEVICE PRODUCT TARGET REQUEST [SCENARIO] [PROFILE]`. `PRODUCT` exige `chatgpt` o `codex`. Elige un perfil de `catalog DEVICE` o deja el predeterminado del destino. La CLI genera la tarea de resumen del avance. Los identificadores siguientes se obtienen de la salida de cada operación.

| Escenario | Prueba y resultado |
| --- | --- |
| `summary` | `submit echo-a codex code-a uno summary dev-a`, seguido de `tick host-a` y `status echo-a JOB` |
| `question` | Tras el ciclo, consulta `inbox echo-a`. Usa `decide echo-a JOB PENDING short` o `detail` y ejecuta otro ciclo |
| `approval` | Usa `accept_once` o `decline` dentro de 60 segundos. El identificador caducado nunca autoriza otra tarea |
| `failure` | Fallo conocido anterior al efecto. Revisa el historial de estados |
| `uncertain` | El simulador guarda un recibo y pierde el acuse. `reconcile echo-a JOB` busca la pareja exacta del trabajo y el turno sin repetir la acción |

El prefijo de cada comando de la tabla es `npm run vwb --`. Usa una clave de solicitud nueva para cada escenario. `cancel DEVICE JOB` funciona en espera, pendiente de decisión o atención. Si se interrumpió el trabajador durante la entrega, espera hasta 30 segundos, consulta `inbox DEVICE` y reconcilia la entrega incierta. Cuando el simulador puede demostrar que no hubo efecto, devuelve `failed`. Solo entonces evalúa una solicitud nueva. No extrapoles esa prueba a un sistema externo.

## Arranque, actualización y desinstalación

- Arranca con `npm start` para todos los hosts vigentes o `npm run vwb -- start host-a` para uno. Detén cada proceso con Ctrl+C. La CLI no instala servicios ni tareas programadas.
- Para actualizar, detén los procesos y respalda todo el directorio privado fuera de Git. Comprueba el estado del checkout y conserva cambios propios. En un clon limpio usa `git pull --ff-only`, `npm ci --ignore-scripts`, `npm run check` y `npm run vwb -- doctor`. El formato actual es v1. Se rechazan formatos desconocidos. Para volver atrás usa el código anterior con una copia de su respaldo compatible.
- Para desinstalar, detén los procesos, conserva la evidencia que necesites y elimina solo el clon y los directorios privados de esa instancia que hayas comprobado. Quita `VWB_HOME` de la terminal. Borrar SQLite pierde las asociaciones, los resultados y la protección contra reenvíos anteriores. La retención es local hasta eliminación manual. Los chats y documentos de prueba creados en otros productos se administran por separado. La demo no crea servicios en la nube.
