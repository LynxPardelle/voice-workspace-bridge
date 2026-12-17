# Piloto privado de Alexa en español de México

Este piloto permite consultar dos destinos de prueba desde un dispositivo autorizado. Usa una cuenta propia de AWS, un perfil de Amazon Developer y la [instalación local del puente](../../docs/OPERATIONS.md). El acceso a AWS por sí solo no permite registrar una skill. Un evento inyectado directamente en Lambda prueba el transporte privado. Quedan pruebas distintas para el simulador oficial y el Echo físico.

## Qué puede salir de la laptop

Solo se devuelven estados de una lista cerrada. Codex comprueba los dos turnos del [ensayo registrado](../../docs/PROBE.md) mediante una lectura independiente. ChatGPT devuelve el último estado de una conversación de prueba obtenido por un cliente autorizado de Desktop. La lectura vence a los 15 minutos desde la observación en Desktop. Consultar una tarea histórica o repetirla no extiende ese plazo. El estado de pendientes de ChatGPT se refiere exclusivamente a la bandeja local del destino. Los pendientes de Codex devuelven «no disponible». El piloto no crea turnos, toma dictado, lee conversaciones en voz alta, cambia de cuenta ni concede permisos.

La skill solo acepta lanzamientos y consultas controladas. Los eventos incluyen identificadores de Amazon que Lambda reduce a una huella de skill, usuario y dispositivo. El trabajador no recibe esa identidad en el proceso Node. No se guardan audios, textos de conversación ni tokens de los productos en AWS. Un código oído en el dispositivo permite proponer una vinculación. Solo un operador autenticado de la instalación puede confirmarla. El dispositivo identifica una asociación, nunca a la persona que habla.

## Pruebas locales sin AWS

Desde la raíz, con Python 3.13 y Node 24, usa un entorno de Python aislado. Los ejemplos para Windows usan una terminal de PowerShell. Para otro sistema adapta las rutas del entorno y el ejecutable de ASK.

```powershell
npm ci --ignore-scripts
npm run check
python -m venv .venv
$py = (Resolve-Path .venv/Scripts/python.exe).Path
& $py -m pip install -r infra/pilot/requirements-test.txt
& $py -B -m unittest discover -s infra/pilot
```

Las pruebas de Python usan Moto y respuestas sintéticas. Para operar sin las pruebas basta con `requirements.txt`. La integración continua no registra skills, envía mensajes ni recibe credenciales de AWS o de Amazon.

## Diseño y costos

Una pila por instalación y host de prueba, con una Lambda Python 3.13 de 256 MB y 7 segundos, una tabla DynamoDB bajo demanda, dos roles IAM y un grupo de logs de siete días. El disparador de Alexa se añade solo al vincular una skill. El valor inicial `local-pilot` es un marcador de prueba para invocaciones con firma IAM y sin permisos de Alexa. No hay URL de función, API Gateway, puertos entrantes a la laptop, clave de acceso creada, proceso residente ni tarea programada.

Se eligió una cola en la misma tabla para registrar en una transacción la tarea, su número por dispositivo y el trabajo pendiente. La repetición del ID recupera el resultado original. La cola y las referencias de trabajo caducan en 24 horas. El plazo de ejecución es de 15 minutos, la reserva exclusiva de 75 segundos y el código de vinculación de 5 minutos. El TTL de DynamoDB puede eliminar las filas con retraso. El código verifica la vigencia al leer. Los contadores y vínculos de los dispositivos permanecen hasta su baja o la retirada del piloto. La baja permanente bloquea el mismo vínculo. Una interrupción puede repetir una lectura después de vencer la reserva. No hay escrituras a las conversaciones en este flujo.

El trabajador usa STS para obtener permisos temporales sobre la partición del piloto. La sesión puede durar una hora y el sondeo dura entre 1 y 3000 segundos por ejecución. Por defecto consulta cada 10 segundos y actualiza su señal una vez por minuto. La disponibilidad se considera reciente durante 90 segundos. Se consulta una página de hasta diez filas por ciclo. Si quedan páginas, el siguiente ciclo continúa desde el cursor. Así los trabajos de dispositivos revocados no bloquean a los demás. El cursor vuelve al principio al agotar la cola o reiniciar el proceso. Esta versión atiende un único host real por pila. El núcleo de demostración sigue probando varios hosts lógicos y otros canales.

La tabla limita su rendimiento bajo demanda a 20 unidades de lectura y 20 de escritura por segundo. Esto no equivale a un tope de gasto. El transporte consume solicitudes de DynamoDB, invocaciones y tiempo de Lambda, almacenamiento y logs. El sondeo de 20 minutos implica unas 120 consultas y 20 señales en reposo. El escenario de [costos](../../docs/COSTS.md) es una previsión de una arquitectura más amplia. Revisa [DynamoDB](https://aws.amazon.com/dynamodb/pricing/on-demand/), [Lambda](https://aws.amazon.com/lambda/pricing/) y [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/) en tu región. No se crean alarmas de facturación ni suscripciones de correo automáticamente.

## Configurar una instalación propia

1. Usa la instalación privada en modo `local`, con un host activo, un dispositivo de consola autorizado y un destino real de [ChatGPT](../../docs/CHATGPT.md). Elige una clave de prueba de Codex que ya haya concluido correctamente en esa carpeta.
2. Para proporcionar el último estado de ChatGPT, el cliente de confianza debe contrastar una entrada de catálogo y la lectura independiente del mismo chat, con la cuenta correcta. El cliente local pasa por entrada estándar a `node packages/runtimes/pilot/run.mjs --attest` una proyección JSON según [la prueba](../../tests/pilot-status.test.mjs). Solo se admite el instante observado, el vínculo local y las identidades y estados mínimos, sin transcripción. El código no puede autenticar por sí mismo al emisor del JSON y no debe ofrecerse como un servicio de red.
3. Instala AWS CLI y usa una identidad autorizada para CloudFormation. El parámetro de operador identifica al usuario o rol IAM autorizado para asumir el rol local. Evita credenciales administrativas para la operación cotidiana. Cada persona gestiona su propia cuenta y sus gastos.
4. Reserva un directorio privado fuera de Git. Usa rutas existentes de tu instalación. El ejemplo presupone que `VWB_HOME` ya está definido.

```powershell
$p = Join-Path $env:VWB_HOME 'pilot'
New-Item -ItemType Directory -Force -Path $p | Out-Null
$template = Join-Path $p 'template.local.json'
& $py infra/pilot/stack.py --output $template
$region = 'us-east-1'
$stack = 'voice-workspace-bridge-pilot'
aws cloudformation validate-template --region $region --template-body "file://$template"
```

### Crear recursos con una revisión previa

Estos pasos sí pueden generar cargos. Revisa la plantilla y elige una pila nueva. Si ya tienes una pila de esta instalación, verifica sus etiquetas y salta la creación. El ARN del ejemplo presupone un usuario IAM. Para sesiones federadas usa el ARN del rol IAM correspondiente y verifica la política de confianza.

```powershell
$principal = aws sts get-caller-identity --query Arn --output text
aws cloudformation create-change-set --region $region --stack-name $stack --change-set-name review-pilot --change-set-type CREATE --template-body "file://$template" --parameters "ParameterKey=OperatorArn,ParameterValue=$principal" --tags Key=Project,Value=VoiceWorkspaceBridge Key=Stage,Value=Development --capabilities CAPABILITY_IAM
aws cloudformation wait change-set-create-complete --region $region --stack-name $stack --change-set-name review-pilot
aws cloudformation describe-change-set --region $region --stack-name $stack --change-set-name review-pilot --query "Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType]"
```

Revisa que aparezcan solo altas de Records, Ingress, HostRole, IngressRole y PilotLogs. Tras autorizar esos recursos, aplica el cambio.

```powershell
aws cloudformation execute-change-set --region $region --stack-name $stack --change-set-name review-pilot
aws cloudformation wait stack-create-complete --region $region --stack-name $stack
```

### Preparar y vincular la skill de desarrollo

Usa la [CLI de Alexa](https://developer.amazon.com/en-US/docs/alexa/smapi/quick-start-alexa-skills-kit-command-line-interface.html) en un directorio independiente de la aplicación. El archivo opcional `ask-tools.json` ajusta versiones transitivas para el cliente de SMAPI de este piloto. Algunas versiones cambian de versión mayor. Solo se contempla el subconjunto usado aquí. No utilices esta copia para gestionar otros proyectos. Conserva el lockfile privado. El directorio del ejemplo debe ser nuevo al instalar.

```powershell
$tools = Join-Path $env:VWB_HOME 'tools-smapi'
New-Item -ItemType Directory -Path $tools -ErrorAction Stop
Copy-Item infra/pilot/ask-tools.json (Join-Path $tools 'package.json')
npm install --prefix $tools --ignore-scripts --no-fund
npm audit --prefix $tools
$ask = Join-Path $tools 'node_modules/.bin/ask.cmd'
& $py infra/pilot/configure.py --ask $ask --probe example-check --host laptop --device desk --target test-chat --stack $stack --region $region
$skill = Join-Path $p 'skill.local.json'
$worker = Join-Path $p 'worker.local.json'
& $py infra/pilot/activate.py --config $skill --preflight
```

Sustituye `example-check` por la clave de un ensayo de Codex ya completado. La opción `--preflight` compara la plantilla, la configuración local y la pila. También lee la configuración de Lambda, su política y la presencia de una URL mediante `GetFunctionConfiguration`, `GetPolicy` y `GetFunctionUrlConfig`. Si hay una URL de función o un permiso ajeno al piloto, detiene la activación. Antes de habilitar Alexa, `& $py infra/pilot/smoke.py --directory $p` ejecuta una prueba en AWS con un dispositivo sintético, un vínculo temporal y lecturas reales. Exige una lectura reciente de ChatGPT en reposo. Desvincula el dispositivo de prueba al finalizar. No se puede usar con una skill vinculada.

Para registrar la skill, usa una [cuenta de Amazon Developer](https://developer.amazon.com/en-US/docs/alexa/ask-overviews/create-developer-account.html) que corresponda a tu Echo en español de México. Verifica sus permisos en la interfaz oficial de Amazon. No copies códigos de autorización al chat, a archivos públicos o a los registros del proyecto.

```powershell
& $ask configure --profile vwb
& $py infra/pilot/skill.py doctor --config $skill
```

Si ya existe el perfil, empieza por `doctor`. Solo consulta las cuentas y el acceso de lectura al catálogo. Si la sesión es válida y la lista de cuentas está vacía, completa el registro en el [portal de Amazon](https://developer.amazon.com/dashboard) o solicita acceso a la cuenta correcta. Si ya aparece la cuenta pero el perfil se creó sin identificador de desarrollador, vuelve a configurar exclusivamente ese perfil y repite el diagnóstico. Este paso no demuestra permiso de creación.

Con el acceso y el destino verificados, ejecuta la activación.

```powershell
& $py infra/pilot/activate.py --config $skill
```

La activación repite el diagnóstico, crea o comprueba la skill de desarrollo, conserva su ID en privado y espera la confirmación del manifiesto. Una espera agotada después de guardar el ID permite reanudar con el mismo archivo. El permiso de Lambda se limita a [esa única skill](https://developer.amazon.com/en-US/docs/alexa/custom-skills/host-a-custom-skill-as-an-aws-lambda-function.html). El cambio de CloudFormation debe limitarse a la función y al permiso de invocación. Se vuelve a leer la política de la función, se comprueba el modelo, se solicita la habilitación en desarrollo y se intenta abrir la skill en el [simulador de Amazon](https://developer.amazon.com/en-US/docs/alexa/smapi/skill-simulation-api.html). La verificación exige un lanzamiento de la skill correcta en es-MX y la respuesta esperada del receptor. Si la creación pierde el acuse, un archivo privado de reserva impide crear otra skill. Comprueba el ID en el portal antes de continuar. No se envía a certificación ni se publica. Cada fase de SMAPI se puede revisar con `skill.py` y `--help`.

## Probar y detener

1. Di «Alexa, abre puente de trabajo». Al escuchar el código temporal, confirma desde la consola privada con `& $py infra/pilot/link.py pair --alias sala --config $skill`. Comprueba que el código proceda de tu dispositivo. El código se lee sin eco.
2. Inicia el trabajador con `& $py infra/pilot/worker.py --config $worker --seconds 1200`. Para un solo ciclo usa `--once`. Para detenerlo antes de tiempo pulsa Ctrl+C.
3. Abre la skill y di «estado del puente», «estado de código» o «estado de consulta». Ante el acuse pregunta «¿Cómo va la tarea uno?» usando el número devuelto. Distingue una lectura de Codex del último estado observado en ChatGPT.
4. Para revocar el dispositivo usa `& $py infra/pilot/link.py revoke --alias sala --config $skill`. La asociación queda deshabilitada. El alias es local y privado.

Usa un directorio privado en un volumen compatible con enlaces físicos, como NTFS. Si se pierde la confirmación del vínculo, repite `pair` con el mismo alias. El comprobante local permite verificar la transacción original o pedir un código nuevo del mismo dispositivo si la escritura no se completó. Un alias antiguo sin comprobante requiere revisión. No reemplaces su archivo para forzar el alta.

Al retirar la instalación, detén el trabajador, deshabilita las pruebas de la skill y comprueba sus vínculos. Conserva solo la evidencia autorizada. Revisa los recursos con `aws cloudformation list-stack-resources --stack-name $stack --region $region`. Si has aprobado la eliminación de sus datos, retira exclusivamente esa pila con `aws cloudformation delete-stack --stack-name $stack --region $region` y espera con `aws cloudformation wait stack-delete-complete --stack-name $stack --region $region`. Revisa el portal, los logs y la facturación posterior. La skill de Amazon y los archivos privados se gestionan aparte.
