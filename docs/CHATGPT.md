# Continuidad de ChatGPT

Hay dos tipos de evidencia. El flujo manual permite comprobar un código. El flujo asistido permite validar un recibo de dos turnos proporcionado por un cliente de Desktop con acceso al destino. Ambos requieren un operador de confianza. Ninguno conecta automáticamente la cola de voz a ChatGPT.

## Prueba manual

**Estado de la comprobación manual** · `human-reported`, `unverified`. Una persona elige el chat y compara su identidad en la interfaz oficial. El puente genera dos mensajes, valida el código devuelto y comprueba que el destino registrado siga siendo el mismo. El operador conoce el código desde el principio y podría devolverlo sin usar ChatGPT. Por ello, incluso una coincidencia deja sin verificar el acceso programático.

## Preparar un destino privado

Desde la raíz del repositorio, con dependencias instaladas, usa una sesión nueva de PowerShell. El siguiente ejemplo reserva una carpeta independiente para el ensayo. Si ya existe, reutiliza la configuración de esa instalación o elige otra carpeta vacía.

```powershell
npm run build
$env:VWB_HOME = Join-Path $HOME ".vwb-chatgpt-test"
New-Item -ItemType Directory -Path $env:VWB_HOME -ErrorAction Stop
$local = Join-Path $env:VWB_HOME "config.local.json"
Copy-Item -LiteralPath examples/local.json -Destination $local -ErrorAction Stop
```

1. Abre en ChatGPT normal un proyecto y una conversación dedicados a la prueba. Verifica la cuenta activa y el espacio de trabajo. No uses conversaciones privadas ajenas al ensayo.
2. Edita únicamente la copia privada. Cambia `installationId` y las cuatro referencias ficticias del destino `test-chat` por las de tu instalación. `accountRef` y `workspaceRef` identifican la cuenta y el espacio de trabajo. `sourceProjectId` y `sourceConversationId` deben corresponder al proyecto y al chat concretos. Si la interfaz no ofrece referencias fiables, conserva el estado pendiente. No deduzcas identificadores del título ni introduzcas credenciales.
3. El dispositivo local `desk` pertenece al operador `operator` y tiene acceso al host `laptop`. Los ejemplos mantienen esos nombres locales. Las referencias de origen permanecen en la configuración privada.

```powershell
npm run vwb -- init $local
npm run vwb -- chatgpt-begin desk test-chat
```

La inicialización guarda la configuración en SQLite. Usa una instalación nueva para el primer ensayo. El archivo público `examples/local.json` también permite practicar el flujo con referencias ficticias. Esa práctica solo comprueba el programa local.

## Comprobar el intercambio

1. Copia solo `prompt` en el chat elegido. Espera la respuesta `LISTO`.
2. En el mismo chat envía solo `followUp`. Comprueba si la respuesta contiene únicamente el código solicitado.
3. Confirma de nuevo en la interfaz cuenta, espacio de trabajo, proyecto y conversación. Introduce el identificador local correspondiente al destino observado. En `challenge` escribe los 32 caracteres del reto inicial, sin prefijo. La respuesta completa del segundo turno se lee por entrada estándar.

```powershell
$target = Read-Host "ID local del destino comprobado"
$challenge = Read-Host "challenge"
Read-Host "Respuesta completa VWB-..." | npm run vwb -- chatgpt-check desk $target $challenge
```

El reto vence a los diez minutos. Una coincidencia consume el reto una sola vez. Un cambio de destino, instalación, cuenta, dispositivo o permisos de acceso al host impide reutilizar la comprobación anterior. El archivo temporal bajo `VWB_HOME` lleva el reto en el nombre y contiene una huella SHA-256 de la vinculación y el vencimiento. Los retos sin completar pueden dejar archivos caducados en ese directorio. Trata la carpeta completa como privada.

Los comandos de esta guía se ejecutan localmente y terminan al devolver el resultado. El acceso a los chats se realiza por separado en la interfaz o mediante herramientas autorizadas. ChatGPT procesa los mensajes que tú envías según la configuración de tu cuenta. La aprobación, el acceso a conectores y la investigación con fuentes requieren pruebas independientes en el destino.

## Prueba asistida por un cliente de Desktop

El cliente autorizado debe verificar por separado la cuenta, el espacio de trabajo, el proyecto y el chat dedicado. Usa `chatgpt-begin` como en la prueba manual. Envía únicamente los dos mensajes del reto, esperando que el primero termine antes de enviar el segundo. Si el historial tarda, vuelve a leer sin repetir el envío.

En lugar de `chatgpt-check`, entrega a `npm run --silent vwb -- desktop-check desk test-chat CHALLENGE` por entrada estándar un único JSON UTF-8 de hasta 64 000 bytes. Sustituye `CHALLENGE` por el valor del reto. Nunca envíes el historial completo. El [ejemplo de prueba](../tests/cli.test.ts) muestra la estructura de datos sintéticos.

- `listing` contiene la identidad del chat y del proyecto, el producto y el estado del catálogo. `thread` aporta una lectura independiente del mismo chat. Ambas lecturas deben corresponder a ChatGPT y estar inactivas.
- `turns` contiene exactamente los dos turnos terminados, el más reciente primero. Cada turno tiene un identificador distinto y un único par de mensaje y respuesta. Se comparan los cuatro textos completos.
- La comprobación correcta consume el reto y devuelve `desktop-reported` y `partial`. No autentica al emisor del JSON ni guarda la transcripción. La prueba manual y la asistida no se pueden completar con el mismo reto.

### Integración opcional de un cliente de confianza

[runRecordedExchange](../packages/runtimes/chatgpt/recorded.mjs) recibe una conexión privada de Node SQLite fuera de transacción y opciones para [el intercambio](../packages/runtimes/chatgpt/exchange.mjs). El cliente suministra `expected` con `projectId` y `threadId`, los textos fijos `prompt` y `followUp` y estas funciones.

- `assertAuthorized()` devuelve sincrónicamente `true` solo con permiso vigente para esa instalación, identidad y reto. El cliente protege el vencimiento, comprueba el vínculo y controla las demás aplicaciones que pueden escribir.
- `read()` devuelve la estructura anterior con cero, uno o dos turnos **del reto**. Solo puede devolver cero antes de iniciar una prueba nueva en un destino confirmado. Una respuesta incompleta o la presencia de un mensaje ajeno al reto requieren detenerse. Nunca conviertas un error de lectura en un historial vacío.
- `send(text)` envía una vez al destino verificado y devuelve `true` si recibe el acuse. Ante un error de red no reintenta. El módulo espera hasta 12 lecturas por envío, separadas por seis segundos y con un máximo global de tres minutos. Una espera agotada no cancela una solicitud ya transmitida.

Todos los escritores locales de esta interfaz deben compartir la misma base privada. Se registra la intención antes del primer envío y se bloquea otro intercambio pendiente. Una llamada posterior con el mismo reto solo puede leer. Si el resultado es `complete`, entrega su `receipt` al verificador de la CLI. Ante `unknown_delivery`, vuelve a consultar el mismo destino. Un único turno o un reto vencido pueden requerir revisión del operador. No borres el estado para forzar otro envío. Los [ensayos del registro](../tests/exchange.test.mjs) cubren concurrencia y reinicio. El paquete no proporciona las credenciales ni las funciones de Desktop.
