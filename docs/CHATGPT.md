# Prueba manual de continuidad en ChatGPT

**Estado permanente de esta prueba** · `human-reported`, `unverified`. Una persona elige el chat y compara su identidad en la interfaz oficial. El puente genera dos mensajes, valida el código devuelto y comprueba que el destino registrado siga siendo el mismo. El operador conoce el código desde el principio y podría devolverlo sin usar ChatGPT. Por ello, incluso una coincidencia deja sin verificar el acceso programático.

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

Los comandos se ejecutan localmente y terminan al devolver el resultado. No envían contenido, leen historiales, modifican perfiles ni habilitan permisos. ChatGPT procesa los mensajes que tú envías según la configuración de tu cuenta. La aprobación, el acceso a conectores y la investigación con fuentes requieren pruebas independientes en el destino.
