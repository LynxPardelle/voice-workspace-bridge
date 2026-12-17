# Alexa en español de México

El [piloto de desarrollo](../infra/pilot/README.md) incorpora un [manifiesto](../infra/skill/skill.json), un [modelo es-MX](../infra/skill/interactionModels/custom/es-MX.json) y un receptor AWS de consultas de estado. Se verificó el recorrido privado por AWS con eventos de formato Alexa. La sesión de Amazon se comprobó con una consulta autenticada. Faltan el acceso de desarrollador, la simulación oficial y la prueba con el dispositivo físico.

## Primera prueba con la skill de desarrollo

Después de habilitar la skill en la cuenta del Echo y comprobar la simulación, di «Alexa, abre puente de trabajo». En la primera apertura del dispositivo se espera un código para [vincular el Echo en la laptop](../infra/pilot/README.md#probar-y-detener). No compartas ese código en registros ni en el chat.

Con el dispositivo vinculado y el trabajador en marcha, vuelve a abrir la skill y di «estado del puente». Usa «estado de código» para comprobar el hilo de prueba de Codex o «estado de consulta» para conocer el último estado observado de ChatGPT. Cada consulta de producto recibe un número propio. Pregunta «¿Cómo va la tarea uno?» con el número anunciado. Mientras la laptop está conectada y el trabajo sigue pendiente, la respuesta invita a preguntar de nuevo. Si se cierra la sesión, abre la skill y usa el mismo número desde el mismo Echo.

## Modelo de la demostración local

El [modelo de interacción de desarrollo](../packages/channels/alexa/es-MX.json) y el [adaptador](../packages/channels/alexa/index.ts) permiten probar eventos JSON ficticios de forma local. La demo se ejecuta sin conexión con Amazon. La compilación del modelo en el servicio y las pruebas de voz con un Echo se verifican aparte.

Para ejecutar las pruebas del canal desde la raíz, con las dependencias instaladas, usa estos comandos.

```sh
npm run build
node --test dist/tests/alexa.test.js dist/tests/relay.test.js
```

El [ejemplo de integración](../tests/alexa.test.ts) construye una solicitud controlada, verifica sus identidades y la pasa al selector de destinos. Los dispositivos del ejemplo general tienen canal `cli`. La prueba demuestra que la selección falla antes de vincular explícitamente el canal `alexa` en memoria.

La [prueba del recorrido completo local](../tests/relay.test.ts) llama a `receive` del [receptor](../apps/relay/index.ts), registra dos encargos en SQLite en memoria y ejecuta `tick` del [trabajador](../apps/worker/index.ts) por host. Otra sesión de cada dispositivo consulta la tarea 17. Aunque coincida el número hablado, cada dispositivo oye su propio resumen simulado. La prueba cubre también una retransmisión, colisiones de identificadores, consultas de otro propietario o dispositivo y encargos que vencen antes de arrancar el trabajador.

El receptor devuelve `{ jobId, response }`. El identificador se conserva internamente para asociarlo al número hablado. Solo `response` tiene el formato de respuesta de Alexa. El coordinador asigna números consecutivos por dispositivo y propietario en la misma transacción que registra el trabajo. Las pruebas también usan un mapa explícito para ensayar asociaciones erróneas.

## Qué se puede probar

| Frase de ejemplo | Interpretación |
| --- | --- |
| «Con Codex en código resume el avance» | `SubmitIntent` con producto Codex y alias código |
| «Usa ChatGPT en consulta y resume los pendientes» | `SubmitIntent` con producto ChatGPT y alias consulta |
| «Cómo va la tarea diecisiete» | `StatusIntent` para el número 17 de ese dispositivo |

Las frases son propuestas. El adaptador acepta solo dos solicitudes de resumen y una consulta de estado. Una solicitud sin producto o sin destino requiere aclaración. El destino se resuelve contra el catálogo autorizado. Una selección con texto parecido a una ruta se rechaza. La prueba usa destinos simulados.

Los campos de producto, destino y tarea usan tipos propios. Si se incorpora texto libre, [AMAZON.SearchQuery](https://developer.amazon.com/en-US/docs/alexa/custom-skills/slot-type-reference.html) requiere una frase portadora y una muestra separada de los otros campos. Habrá que vincular ese segundo paso a una selección confirmada con vencimiento.

## Contrato y límites de confianza

- `parseAlexa(event, bindings)` valida un `IntentRequest` es-MX. Compara la skill y el usuario de la sesión con `context.System` y exige una única asociación que también corresponda al dispositivo. El propietario y el dispositivo lógicos provienen del registro privado. Las palabras dictadas y los atributos de sesión quedan fuera de esa decisión.
- `AlexaBinding` contiene `skillId`, `userId`, `amazonDeviceId`, `owner` y `deviceId`. Su mapa opcional `jobs` traduce números hablados vigentes a identificadores internos. El coordinador debe suministrar únicamente asociaciones autorizadas para esa instalación y volver a comprobar la propiedad del trabajo antes de leerlo. En ausencia de un mapa explícito el receptor consulta la tabla local de SQLite. Los números no se reciclan y el prototipo admite hasta 999999 por asociación.
- La salida conserva `channel`, `requestId`, `owner`, `deviceId` y `sessionId`. Usa instalación, canal e identificador de petición para deduplicar y compara también el propietario y el destino antes de devolver un trabajo previo. `submit` añade `product`, `target` y `text`. `status` añade `jobId`.
- Un JSON de prueba permite simular todos los campos. Antes del uso real, exigir [origen verificado e ID de skill](https://developer.amazon.com/en-US/docs/alexa/custom-skills/handle-requests-sent-by-alexa.html). La cuenta y el dispositivo dejan abierta la identidad física del hablante. El canal carece de un flujo de autorizaciones por voz.
- `alexaResponse(text)` genera una [respuesta de texto plano](https://developer.amazon.com/en-US/docs/alexa/custom-skills/request-and-response-json-reference.html) de hasta 500 caracteres. El llamador debe limitar el mensaje a información apta para oírse en voz alta. Para un encargo ya persistido, «Recibí la tarea diecisiete» es un acuse suficiente. Consultar el estado en otra interacción. Alexa dispone de [unos ocho segundos](https://developer.amazon.com/en-US/docs/alexa/custom-skills/send-the-user-a-progressive-response.html) para recibir la respuesta completa.

El [piloto propuesto](../infra/README.md) prevé una skill de desarrollo, sin abrir puertos en la laptop. Falta probar el reconocimiento de nombres, el contexto entre sesiones, la reproducción del resumen y la recuperación tras desconexiones en hardware real.
