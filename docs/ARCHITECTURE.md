# Arquitectura y límites

```mermaid
flowchart LR
  C[CLI local] --> B[Coordinador]
  A[Evento sintético Alexa] --> R[Receptor local]
  R --> B
  B --> S[(SQLite)]
  W[Trabajador por host] --> B
  W --> M[Simulador]
  C --> D[Diagnóstico Codex por stdio]
  C --> H[Reto manual ChatGPT]
```

El monorepo utiliza npm workspaces, módulos ESM y TypeScript. El código se compila desde la raíz. Los límites de paquete organizan el código dentro de un mismo proceso. El receptor carece de un puerto de red. El CLI de administración presupone un operador de confianza con acceso al estado local.

## Identidades y perfiles

`packages/contracts` define solicitudes normalizadas, decisiones, estados y reservas. Un futuro canal debe verificar su origen y resolver instalación, canal, propietario y dispositivo antes de llamar al núcleo. La sesión y el identificador de petición tienen funciones distintas. La versión actual exige producto y destino explícitos en cada envío. No infiere «ese chat» a partir de una sesión anterior.

`packages/config` comprueba el esquema y sus relaciones. `packages/core/resolve.ts` limita por dispositivo y host, rechaza nombres ambiguos y valida modelos, esfuerzo, herramientas, permisos y cuentas dentro del destino. Una aplicación externa y una skill se comprueban por separado. La selección exclusiva requiere soporte explícito. Toda afirmación de compatibilidad real en un JSON queda sujeta a verificación independiente.

## Propiedad y entrega

1. `apps/relay` traduce un evento de prueba mediante `packages/channels/alexa`. El coordinador registra recepción y cola en una transacción inmediata de SQLite. La clave única combina instalación, canal y petición. Una huella del contenido semántico protege frente a colisiones. Cambiar la sesión no duplica el efecto.
2. Cada trabajo de `packages/core/bridge.ts` fija destino, perfil y revisión. El registro solo admite una ruta por conversación de origen conocida. La cola conserva el orden por host. Un host con una acción en curso, una decisión abierta o una entrega incierta bloquea el siguiente despacho en esa interfaz.
3. `apps/worker` toma una reserva exclusiva, registra aceptación y persiste el resultado o la pregunta. El simulador acepta dos clases de resumen. El texto hablado nunca se ejecuta como código. El trabajador registra una señal por ciclo. El indicador de actividad vence a los 15 segundos, la reserva a los 30 y el encargo a los 15 minutos.
4. Un pendiente incluye turno, acción, alcance, opciones y vencimiento sobre el registro del trabajo. Solo el mismo canal, dispositivo y propietario pueden decidir una vez. La decisión permite continuar en otro ciclo. Un cambio de vínculo exige revisión.
5. Tras una pérdida de confirmación el host queda bloqueado hasta reconciliar. Solo `packages/runtimes/mock` tiene efectos íntegramente representados en la misma base. Una operación externa necesita evidencia propia en el destino. El diseño prohíbe reenvío automático o sustitución por otro host.

Las comprobaciones de `packages/runtimes/codex` y `packages/runtimes/chatgpt` son independientes del despacho. El [ensayo de Codex](PROBE.md) reserva una clave en SQLite antes de crear un hilo nuevo. El adaptador de ChatGPT acepta evidencia de un cliente de Desktop autorizado. El futuro adaptador para escribir en conversaciones existentes deberá verificar la cuenta, la cuota, la política efectiva, el propietario activo y el destino exacto. Habrá que observar aceptación, inicio, solicitud de permiso, decisión y terminación con identificadores correlacionados. Si falta evidencia, conservar el trabajo pendiente de atención.

El [piloto de lectura](../infra/pilot/README.md) comprueba un transporte más pequeño con una cola transaccional en DynamoDB y sondeo saliente desde una laptop. Solo acepta indicadores predefinidos de dos destinos. El usuario de la skill y su dispositivo se vinculan antes de aceptar solicitudes. La señal del host, el vencimiento y la propiedad de cada reserva se vuelven a comprobar antes de informar del resultado.

La [propuesta remota](../infra/README.md) añade transporte saliente, una cola por host, control de permisos independiente y seguimiento de costos. Mantener credenciales administrativas fuera de los dispositivos de voz.
