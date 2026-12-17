# Configurar destinos y perfiles

[El ejemplo](../examples/demo.json) contiene una instalación ficticia. Los dos dispositivos de ejemplo usan el canal `cli`. Los nombres «Echo» ayudan a probar el ruteo y la separación de preferencias. Para probar hardware real faltan la vinculación con el canal autenticado y el transporte.

| Dispositivo | Host | Producto elegido | Destino y alias | Perfil | Resultado |
| --- | --- | --- | --- | --- | --- |
| `echo-a` | `host-a` | `codex` | `code-a` o «código» | `dev-a` | Simulación de desarrollo |
| `echo-b` | `host-b` | `chatgpt` | `ask-b` o «consulta» | `docs-b` | Simulación con una skill y una app de documentos |
| `echo-a` | `host-a` | `chatgpt` | `pending-chat` | Pendiente | Envío bloqueado |

## Preparar una instalación

1. Conserva el ejemplo sin datos reales. Usa el flujo de inicialización de la [guía principal](../README.md) y guarda los ajustes privados fuera de Git. El formato es JSON UTF-8. `version` vale `1`. Un cambio de versión sin migración se rechaza. Respalda la configuración y el estado juntos antes de actualizar.
2. Mantén estable `installationId`. Los identificadores del puente admiten de 1 a 96 caracteres en minúsculas, dígitos, guion, punto y guion bajo. El primero debe ser una letra o un dígito. Usa alias legibles con acentos en `aliases`. Evita incluir datos privados en los alias, nombres de herramientas o nombres de perfiles que el catálogo pueda mostrar.
3. Registra cada host y asocia cada dispositivo a su propietario, canal y lista de hosts autorizados. `defaultTarget` es opcional y pertenece a uno de esos hosts. Un registro en JSON por sí solo no autentica un dispositivo. El adaptador de entrada debe comprobar el origen antes de entregar la identidad al coordinador.
4. Para cada destino conserva el producto, adaptador, host, runtime, entorno de ejecución, cuenta, espacio de trabajo, proyecto y conversación. Deja las referencias originales desconocidas en `null`. Usa referencias privadas en lugar de secretos. Un destino con `environment: "cloud"` sigue dependiendo de su host. Si registras una conversación conocida dos veces con el mismo producto, cuenta, espacio y proyecto, la validación rechaza la segunda ruta.
5. Cada perfil pertenece a un único destino y elige modelo, esfuerzo, lectura, escritura, red, skills y apps. Indica la cuenta y los permisos de cada app. Utiliza identificadores de la lista específica del destino. La capacidad de leer archivos no garantiza que el acceso quede aislado a un directorio.
6. Consulta el catálogo con la identidad vinculada. Su cobertura es `registered_only`. Incluye los destinos registrados de hosts permitidos y vigentes. Omite referencias originales y evidencia. La compatibilidad y la posibilidad de envío son campos distintos. Si alguien declara a mano que un adaptador real tiene soporte total o parcial, el catálogo conserva su estado efectivo sin verificar.

El modo `local` puede comenzar vacío o con el [ejemplo local](../examples/local.json), que registra la laptop ficticia `laptop`, el dispositivo `desk` y el chat pendiente `test-chat`. Solo `demo` admite el adaptador `mock`. El envío desde la cola a los adaptadores reales está bloqueado en ambos modos, incluso si se edita `status` a mano. El diagnóstico y el ensayo acotado de escritura de Codex se ejecutan por separado. `billing: "subscription_only"` expresa la política del puente. No cambia los ajustes de crédito de una cuenta.

## Registro local y límites de confianza

El operador que controla el archivo SQLite administra la instalación. Protege tanto el archivo como sus copias de respaldo con los permisos del sistema operativo. En el primer inicio, utiliza únicamente una configuración de confianza. Puede incluir registros iniciales para pruebas. Una inicialización posterior conserva los datos existentes aunque reciba otra configuración. Utiliza bases separadas para la demo y tu instalación.

Cada código de emparejamiento sirve para un único host durante cinco minutos. El registro guarda su huella SHA-256. Emitir otro código para el mismo host invalida el anterior. El alta consume el código y registra el host en una sola transacción. Si se revoca un host, su identificador queda reservado. Elige otro identificador para volver a registrarlo.

Asocia cada dispositivo a hosts vigentes. Repetir una asociación idéntica conserva el registro. Un intento de sustituir el propietario, canal o lista de hosts se rechaza. Las actualizaciones generales permiten editar los destinos, perfiles, preferencias y el destino predeterminado del dispositivo. No pueden modificar el modo, la identidad de instalación, los registros de hosts o las asociaciones.

Estos controles operan en la base local. Una asociación no entrega credenciales de administración ni verifica la identidad física de otra computadora o de quien habla ante un Echo. Para usar el puente en red queda pendiente autenticar cada extremo y verificar su transporte.

## Cómo se elige un destino

`preferences` guarda sugerencias configurables. ChatGPT es la preferencia inicial para consultas, investigación, documentos y calendario. Codex es la preferencia inicial para desarrollo. El resolutor exige producto y destino explícitos. Los valores sugeridos no provocan cambios automáticos de producto ni de host.

El resolutor comprueba propietario, canal y dispositivo. Busca por identificador o alias entre los hosts permitidos del producto elegido. Reconoce diferencias de mayúsculas, espacios y composición Unicode. Conserva los acentos. Si hay dos coincidencias, pide el host o el identificador. Cuando se omite el perfil se usa `defaultProfile` del destino. Un perfil explícito incorrecto detiene la operación.

Cada capacidad declarada distingue `supported`, `partial`, `unsupported` y `unverified`. El estado `supported` exige versión, fecha UTC y evidencia. En el ejemplo todos los valores de soporte son sintéticos. Los perfiles se verifican al resolverlos, por lo que una conexión que deja de estar disponible puede diagnosticarse sin perder el registro.

- Una skill debe estar instalada, habilitada y utilizable. Si está vinculada a una cuenta, debe coincidir con la del destino. Una app también debe estar conectada a la cuenta solicitada y disponer de cada permiso requerido.
- `selection` indica si el destino puede imponer la selección (`enforced`), recibir una preferencia (`preference`) o requiere intervención (`interface`). `exclusiveTools: true` exige que el destino pueda imponer la selección.
- Ante un modelo, esfuerzo, permiso o herramienta incompatible, elige otro perfil válido o verifica el acceso en la interfaz correspondiente. El puente no instala herramientas ni cambia permisos globales.

## Validación para desarrollo

[El esquema JSON](../config.schema.json) cubre la estructura y los tipos. [El validador](../packages/config/index.ts) añade unicidad, relaciones entre registros y compatibilidad entre modo, producto y adaptador. [El resolutor](../packages/core/resolve.ts) verifica el acceso al destino y los requisitos del perfil.

Después de instalar las dependencias, desde la raíz puedes probar la configuración y verificar que el esquema publicado coincide con el validador.

```sh
npm run build
node --test dist/tests/config.test.js dist/tests/registry.test.js
```

Para regenerar el esquema después de cambiar el formato, vuelve a compilar y ejecuta lo siguiente en PowerShell o Bash.

```sh
node --input-type=module -e 'import { z } from "zod"; import {configSchema} from "./dist/packages/config/index.js"; import {writeFileSync} from "node:fs"; writeFileSync("config.schema.json", JSON.stringify(z.toJSONSchema(configSchema), null, 2) + "\n")'
```
