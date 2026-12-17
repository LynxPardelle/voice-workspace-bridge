# Costos de una instalación propia

El [piloto de lectura de la versión 0.3.0](../infra/pilot/README.md) utiliza una tabla DynamoDB bajo demanda para la cola y una función Lambda con invocaciones directas. La prueba terminó con el trabajador detenido. No genera sondeo continuo en reposo. Pueden mantenerse costos de almacenamiento de registros y datos. Los valores siguientes no constituyen una medición ni un límite de facturación.

**Escenario de planificación del 15 de diciembre de 2026, región us-east-1.** La base local funciona sin aprovisionar AWS. Este cálculo orienta la revisión del [piloto propuesto](../infra/README.md). Los valores están en USD por mes antes de impuestos, sin descontar promociones ni capa gratuita.

| Operaciones diarias de referencia | 1 host | 5 hosts, volumen repartido | 5 hosts, volumen completo en cada uno |
| ---: | ---: | ---: | ---: |
| 10 | 1.16 | 1.48 | 1.81 |
| 50 | 1.43 | 1.75 | 3.16 |
| 200 | 2.49 | 2.81 | 8.45 |

Desde la raíz, `node infra/estimate.mjs` reproduce la tabla sin red. Para estudiar otra carga, ajusta `daily`, `storageGB` y `logsGB` en una copia local. En la tercera columna de precios se multiplican por cinco tanto las operaciones como el almacenamiento y los registros. La provisión compartida se suma solo una vez.

## Supuestos que más afectan al resultado

El mes tiene 30 días. Una operación ocupa cuatro interacciones de voz, incluidas preguntas y consultas de estado. El volumen de operaciones recoge el uso de todos los Echo. El número de hosts añade sondeos y señales de disponibilidad.

| Servicio | Consumo modelado | Precio de referencia en USD |
| --- | --- | --- |
| [Lambda x86](https://aws.amazon.com/lambda/pricing/) | 4 invocaciones por operación, 256 MB durante 0.3 s cada una | 0.20 por millón y 0.0000166667 por GB-s |
| [SQS Standard](https://aws.amazon.com/sqs/pricing/) | 129,600 recepciones mensuales por host con [espera de 20 s](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/best-practices-setting-up-long-polling.html) y 6 solicitudes pequeñas por operación | 0.40 por millón según el [ejemplo de AWS](https://docs.aws.amazon.com/solutions/latest/automated-security-response-on-aws/cost.html) |
| [DynamoDB Standard bajo demanda](https://aws.amazon.com/dynamodb/pricing/) | 10 escrituras de hasta 1 KB y 20 lecturas consistentes de hasta 4 KB por operación, más 43,200 escrituras por host. Sin transacciones | 0.625 y 0.125 por millón de unidades, respectivamente |
| DynamoDB | 0.10, 0.25 o 1 GB-mes según escenario | 0.25 por GB-mes |
| [CloudWatch Logs](https://aws.amazon.com/cloudwatch/pricing/) | 0.10, 0.50 o 2 GB de ingesta y los mismos GB-mes retenidos como supuesto conservador | 0.50 por GB ingerido y 0.03 por GB-mes |
| Margen estimado | Monitoreo, autenticación ligera, tráfico y solicitudes adicionales | 1.00 por instalación |

Un host adicional con el mismo volumen total añade unos USD 0.079 en sondeos y escrituras al mes. La referencia inicial de **USD 1–3 mensuales** supone una instalación pequeña. Conviene reservar USD 5–10 y alertar al alcanzar los umbrales aprobados. Una alerta presupuestaria por sí sola deja los recursos en ejecución.

Antes del piloto hay que recalcular con las tarifas de la cuenta y región elegidas, incluyendo identidad, monitoreo, tráfico, retención, colas de errores y reintentos. Esta estimación excluye NAT Gateway, EC2 permanente, IP dedicada, claves de cliente, CA privada administrada y soporte de pago. Si el diseño requiere alguno, volver a revisión.

## Suscripción y equipo

El objetivo es usar solo una suscripción existente cuando el destino admita ese acceso y disponga de cuota. El cálculo asume USD 0 de API incremental. La cuota, los controles de compra y el costo de la suscripción dependen de la cuenta. El puente no contrata créditos ni cambia automáticamente a una API de pago. Esta propuesta usa el audio de la skill y excluye servicios separados de voz o transcripción.

La laptop, el Echo y la conexión se consideran disponibles. Mide el consumo incremental de energía si cambia el tiempo de encendido. La estimación de ingeniería es de 12–24 horas para decidir la viabilidad y 120–240 horas totales para una versión pública configurable, condicionadas a que existan interfaces compatibles. Son referencias de esfuerzo, sin compromiso de calendario.
