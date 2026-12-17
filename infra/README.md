# Propuesta de piloto AWS para revisión

**Piloto implementado en la versión 0.3.0.** Consulta [instalación, pruebas y retirada](pilot/README.md). La primera instalación ensayó AWS y la laptop con eventos sintéticos. Para esta fase se usa una sola tabla bajo demanda para consulta y cola en lugar de SQS. La skill sigue pendiente de validación con Amazon. El resto del documento describe la propuesta más amplia para varios hosts.

**Propuesta de ampliación.** Región propuesta `us-east-1`, una instalación, una laptop y un Echo en desarrollo. El [modelo de costos](../docs/COSTS.md) estima entre USD 1.16 y 2.49 al mes para ese alcance. La calculadora corresponde a esa previsión. El piloto de lectura tiene recursos distintos. La publicación comercial se mantiene fuera de alcance.

## Flujo y recursos previstos

1. Una skill de desarrollo en español de México llama directamente a una función Lambda de 256 MB. Limitar el disparador al ID de la skill. Verificar cuenta y dispositivo vinculados, resolver el destino y guardar de forma condicional el encargo por instalación, canal e identificador de petición. Acusar recibo solo después del registro duradero.
2. Usar una tabla DynamoDB bajo demanda con particiones por instalación y host. Guardar referencias, estado, resumen breve, vencimientos, número hablado por dispositivo, aprobaciones y señal de disponibilidad. Proponer siete días para resultados y 15 minutos para selecciones. Verificar el vencimiento al leer incluso si la fila aún existe. Evitar historiales completos, archivos, audio y credenciales de los productos.
3. Enviar la referencia a una cola SQS Standard exclusiva del host, con cola de errores propia. Conservar una marca de envío pendiente en la tabla. Si la función se interrumpe, reconciliar esa marca antes de volver a encolar. Los reintentos del transporte deben recuperar el mismo trabajo. Una pérdida de confirmación del runtime exige comprobar la conversación original antes de considerar un nuevo envío.
4. El trabajador consulta su cola por conexiones salientes cada 20 segundos en reposo. Renueva la visibilidad mientras mantiene la propiedad del trabajo, actualiza su señal de disponibilidad cada minuto y registra la aceptación, el turno y el resultado antes de retirar el mensaje. Si el host está desconectado, conservar la tarea hasta su vencimiento. Una segunda laptop recibe sus propios permisos, cola y registro de salud.
5. CloudWatch recibe recuentos, latencias y categorías de error sin contenido de solicitudes. Proponer siete días de retención, avisos ante mensajes atascados o fallos repetidos y alertas de gasto a USD 5 y USD 10. Cada consulta de voz vuelve a comprobar propietario y dispositivo antes de leer el estado.

## Condiciones para autorizar el piloto

- Confirmar el destino de prueba real y la continuidad en él, así como el alcance de lectura, las opciones disponibles y la ruta de cobro. Comprobar primero los flujos de desconexión, duplicados y aprobaciones con datos ficticios.
- Revisar qué instrucciones podrán salir de la laptop, su cifrado en tránsito y reposo, retención de mensajes y eliminación de datos. Las credenciales del producto permanecen en el host. La identidad del dispositivo es insuficiente para aprobar acciones sensibles.
- Seleccionar un mecanismo de credenciales temporales por host con revocación individual. Restringir cada rol a su cola y sus particiones. Separar el rol de entrada del de ejecución y ambos del de despliegue. Incluir el costo de la solución de identidad elegida.
- Antes de crear recursos, revisar una futura síntesis de CDK y el cambio propuesto para la cuenta, región y etiquetas de la instalación. Confirmar explícitamente el presupuesto y el despliegue. Probar primero la skill en desarrollo, medir costos y verificar aislamiento con dos hosts antes de extender su uso.

## Parada y eliminación previstas

Deshabilitar la entrada de la skill y el disparador. Detener la recepción de nuevos trabajos y reconciliar los que sigan activos o inciertos. Detener cada trabajador, revocar sus credenciales y desvincular los dispositivos. Identificar por etiquetas los recursos de esta instalación. Decidir si se conserva alguna evidencia autorizada antes de eliminar datos.

Tras autorización de eliminación, retirar la pila y revisar sus recursos retenidos, incluidas colas de errores, tabla, copias de seguridad, grupos de logs, alertas, roles y artefactos de compilación. Comprobar que cesen invocaciones, sondeos y escrituras y revisar la facturación una vez contabilizado el uso pendiente. Los recursos compartidos con otras instalaciones se revisan por separado.
