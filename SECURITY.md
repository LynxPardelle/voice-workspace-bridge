# Seguridad y privacidad

Prototipo local para un operador de confianza. No conectes un receptor de red a la CLI ni publiques el directorio de estado. El acceso al archivo SQLite equivale al control del registro de esa instalación. La base carece de cifrado propio. Protege el disco, el directorio del operador y sus respaldos. Archivos exportados, retos, IDs y evidencia requieren el mismo cuidado.

- Usa cuentas y destinos de prueba autorizados. La CLI de diagnóstico de Codex lee en memoria el historial del hilo indicado y devuelve indicadores. Solo ejecútala en directorios de confianza y con un ejecutable de confianza.
- Nunca envíes al repositorio claves, cookies, archivos de sesión, direcciones privadas, IDs de cuenta o dispositivo, rutas personales, transcripciones ni registros sin revisar. Las exclusiones de Git son una ayuda parcial. Revisa también los commits anteriores.
- La asociación de un dispositivo representa una política local. Un evento JSON sin autenticación y la identidad de una cuenta de voz no prueban quién habla. Mantén los permisos sensibles en la interfaz de confianza.
- El simulador no puede aprobar acciones de la plataforma. Conserva los controles de aprobación originales y no ejecutes acciones fuera del alcance verificado.
- Si se expone una credencial, revócala en el proveedor y revisa la actividad antes de restaurar acceso. Para reportar un fallo usa el canal privado de seguridad de GitHub si está disponible. En su ausencia solicita un canal privado al mantenedor sin publicar material sensible ni detalles explotables.
