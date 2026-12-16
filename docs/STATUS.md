# Estado de implementación

**16 de diciembre de 2026 · 0.1.0 experimental.** Base local ejecutable. El objetivo de escuchar y encargar trabajo por voz en una conversación real sigue abierto. La [matriz de capacidades](CAPABILITIES.md) distingue pruebas del producto, herramientas de Desktop y funciones del código distribuido.

## Resultado reproducible

- Monorepo TypeScript y npm con lockfile, esquema JSON, dos configuraciones ficticias y CLI. `npm ci --ignore-scripts` y `npm run check` ejecutan la validación, compilación y 49 pruebas sin credenciales personales.
- Selección explícita de producto y destino, perfiles, catálogo por dispositivo, registros, revocación, colas por host, exclusión de escritores, caducidad y decisiones asociadas al turno. SQLite persiste el estado. El simulador permite ensayar desconexión y pérdida del acuse.
- Arranque en primer plano y parada comprobados. Dos trabajos de demostración en hosts diferentes recuperaron un recibo incierto y reanudaron una acción aprobada en otro ciclo.
- En Desktop se comprobó un chat previo de ChatGPT con contexto, fuente y documento de prueba de Drive. En Codex se verificaron creación y continuidad de hilo, configuración y aprobación o rechazo inocuos. El diagnóstico del programa leyó el destino Codex real. El envío autónomo desde la cola a cualquiera de los productos sigue desactivado.
- [Canal de desarrollo](ALEXA.md) con eventos locales en español de México. [Propuesta de costos y retirada](../infra/README.md) para revisión. Sin servicios AWS desplegados ni compras de API. Sin pruebas con Echo físico.

## Siguiente tarea · Comprobar la entrada de ChatGPT desde un proyecto nativo

1. En móvil o Desktop, abre Proyectos y crea un proyecto privado **Voice Workspace Bridge** si aún falta. Abre dentro un chat normal de prueba con el nombre **VWB · Continuidad ChatGPT**. Guarda un marcador ficticio exclusivo de ese chat. Conserva referencias solo en el registro privado.
2. En Desktop, vuelve a consultar proyectos e historial con fuente ChatGPT y verifica que el chat pertenece al proyecto. Envía un segundo mensaje que pida el marcador sin incluirlo. Confirma el resultado por ID. Contrasta la evidencia con el [reto manual](CHATGPT.md).
3. Evalúa si una interfaz admitida permite al trabajador recibir y devolver un encargo acotado en ese chat. Si se estudia una bandeja de intercambio, comprueba primero permisos de carpeta, cadencia efectiva, costo y continuidad. Evita activar sondeos recurrentes durante la prueba. Documenta el resultado en la matriz antes de habilitar escrituras.
4. En paralelo, verifica en el selector local de Desktop la carpeta del clon y la asociación del hilo Codex. Para el futuro adaptador de escritura prueba detección del propietario activo y reconciliación de un turno sin duplicarlo.

Para retomar el desarrollo usa el [README](../README.md) y la [guía operativa](OPERATIONS.md). La referencia exacta de cada entrega es su commit en Git. Mantén fuera de Git la evidencia privada y las referencias de la instalación.
