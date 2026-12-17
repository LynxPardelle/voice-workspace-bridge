# Instrucciones del proyecto

Lee primero `docs/STATUS.md`, `docs/CAPABILITIES.md` y `SECURITY.md`. El código pertenece a una instalación genérica administrada por su operador. Mantén los ejemplos ficticios, los datos locales privados y la separación entre canal, host, cuenta, runtime y destino.

- Usa Node 24 LTS y npm desde la raíz. Instala con `npm ci --ignore-scripts`. Ejecuta `npm run check` y revisa el diff antes de publicar. `npm run vwb -- init demo` inicializa la demo. `npm run vwb -- tick` procesa un ciclo.
- La CI utiliza datos sintéticos. Las pruebas reales requieren un destino dedicado y autorización. Evita consultar historiales ajenos a la prueba. El diagnóstico de Codex es de lectura. El ensayo explícito codex-probe crea un hilo real con mensajes fijos y consume cuota. El reto de ChatGPT necesita un operador o cliente autorizado. La cola general de voz usa el simulador. La cola de la pila piloto solo admite estados de lectura. Para cambios del piloto usa también las pruebas de Python de `infra/pilot/README.md`. Mantén separados los eventos IAM controlados, la simulación oficial y el Echo físico.
- No uses endpoints privados, bases internas ni automatización de la aplicación para suplir una interfaz ausente. No dependas de RPC experimentales para producción. Mantén decisiones humanas específicas, sin aprobaciones automáticas ni cambio de cuenta, producto, destino o facturación.
- Conserva un escritor por interfaz y conversación. Un envío incierto exige reconciliación. Prueba reintentos, reinicios y revocación en cada cambio de ciclo de vida.
- Documenta cambios de soporte con fecha, versión y evidencia redactada. Revisa la propuesta de infraestructura antes de cualquier despliegue con autorización específica.
