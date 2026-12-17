# Voice Workspace Bridge

Puente experimental para dirigir una solicitud a una conversación de **ChatGPT** o **Codex** desde un dispositivo registrado. Cada instalación tiene su propio catálogo de hosts, cuentas, perfiles y permisos.

**Versión 0.3.1 · Piloto experimental.** El [piloto AWS para Alexa es-MX](infra/pilot/README.md) permite consultar dos estados de prueba mediante una cola privada y un trabajador temporal. El transporte se comprobó con invocaciones firmadas y eventos sintéticos. El diagnóstico separa el inicio de sesión de Amazon, el registro de desarrollador y el acceso al catálogo de skills. En la instalación de referencia se confirmó la sesión. Faltan el alta de desarrollador y la prueba de voz desde Echo. La cola general de voz de la CLI conserva el simulador. La CLI permite [crear y comprobar un hilo real de Codex](docs/PROBE.md) con dos mensajes fijos, deduplicar la solicitud y volver a comprobar el resultado sin reenviar. También valida [un intercambio de dos turnos de ChatGPT](docs/CHATGPT.md) mediante un recibo que aporta un cliente autorizado de Desktop. La instalación de referencia comprobó un proyecto nativo y su chat usando la web oficial y Desktop. Faltan la escritura autónoma en chats existentes de ChatGPT, el reconocimiento de voz en un Echo y la operación entre equipos físicos. Consulta la [matriz de capacidades](docs/CAPABILITIES.md) y el [estado de implementación](docs/STATUS.md).

## Prueba automática sin credenciales

En un clon con las dependencias instaladas, `npm run demo` compila y ejecuta el recorrido completo con una base temporal aislada. Comprueba dos hosts lógicos, la espera de aprobación, la continuación del mismo turno, solicitudes repetidas y una entrega incierta. Al terminar elimina únicamente su estado temporal.

## Primera ejecución

Instala Git, Node.js 24 LTS desde 24.13 y npm. Desde una carpeta de trabajo abre PowerShell o una terminal equivalente.

```sh
git clone https://github.com/LynxPardelle/voice-workspace-bridge.git
cd voice-workspace-bridge
npm ci --ignore-scripts
npm run check
npm run vwb -- init demo
npm run vwb -- doctor
npm run vwb -- catalog echo-a
npm start
```

La demo no exige credenciales. Si el repositorio ya está clonado, empieza en su raíz con `npm ci --ignore-scripts`. `check` verifica tipos, compila y ejecuta pruebas ficticias. `init demo` crea la base privada en `.vwb` y conserva el estado al repetirlo. `npm start` deja en primer plano un trabajador que consulta los hosts locales cada segundo. **Ctrl+C** lo detiene. Para ejecutar solo un ciclo usa `npm run vwb -- tick`.

En una segunda terminal en la misma raíz y con el mismo `VWB_HOME`, prueba ambos destinos.

```sh
npm run vwb -- submit echo-a codex code-a ejemplo-1
npm run vwb -- submit echo-b chatgpt ask-b ejemplo-2 approval
npm run vwb -- inbox echo-b
```

El primer envío devuelve el identificador `id` y una secuencia de estados. Tras el siguiente ciclo del trabajador, la bandeja del segundo muestra un permiso con su propio `pending.id`. Sustituye los identificadores en mayúsculas por los valores de tu salida.

```sh
npm run vwb -- status echo-a ID_PRIMERO
npm run vwb -- decide echo-b ID_SEGUNDO ID_PENDIENTE accept_once
npm run vwb -- status echo-b ID_SEGUNDO
```

La aceptación devuelve el encargo a la cola. Solo el trabajador puede completar el turno. `decline` lo cancela. Repetir un envío con la misma clave y contenido recupera el trabajo anterior. Usa una clave distinta para un nuevo encargo.

## Instalar tu propia instancia

- [Instalación, operación, actualización y eliminación](docs/OPERATIONS.md) · altas, revocaciones, errores y recuperación.
- [Configuración y perfiles](docs/CONFIG.md) · [esquema](config.schema.json), [demo](examples/demo.json) y [ejemplo local](examples/local.json). Mantén privadas tus referencias y usa tus propias cuentas.
- [Pruebas de ChatGPT](docs/CHATGPT.md) y [diagnóstico real de Codex](docs/CODEX.md) · pruebas separadas y opcionales.
- [Alexa es-MX](docs/ALEXA.md) · eventos de desarrollo y números de tarea por dispositivo.
- [Arquitectura](docs/ARCHITECTURE.md), [seguridad](SECURITY.md), [costos](docs/COSTS.md) y [propuesta de piloto](infra/README.md).

Cada operador administra su propia instalación y sus costos. La demo no compra créditos ni crea recursos AWS. El despliegue opcional de CloudFormation sí genera recursos y puede ocasionar cargos. La skill solo se prepara en desarrollo. Los clientes reales pueden requerir conexión, autenticación y cuota de suscripción.

Licencia [MIT](LICENSE) para el código del proyecto. Consulta [cómo contribuir](CONTRIBUTING.md).
