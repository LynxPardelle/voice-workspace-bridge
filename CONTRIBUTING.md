# Colaborar

Revisa [el estado](docs/STATUS.md) y [la matriz](docs/CAPABILITIES.md). Trabaja en una rama de un clon propio y reproduce el cambio con cuentas, conversaciones y dispositivos ficticios.

1. Usa Node 24 y ejecuta `npm ci --ignore-scripts` y `npm run check`.
2. Añade una prueba para el flujo normal y otra para la pérdida de acceso o confirmación. Si cambia el contrato valida la compatibilidad del esquema y la recuperación de estados persistidos.
3. Actualiza las instrucciones y documenta la evidencia con fecha, versión, superficie y limitaciones. Mantén las pruebas reales fuera de CI y los datos personales fuera del historial.
4. Revisa el diff y todos los commits enviados. Propón un cambio acotado e indica cómo probarlo y revertirlo.

El código nuevo propio se distribuye bajo MIT. Mantén avisos y licencias de terceros. npm instala Zod, TypeScript y las definiciones de tipos de Node y Undici con sus licencias originales. El repositorio contiene las referencias y el lockfile, sin redistribuir esos paquetes.
