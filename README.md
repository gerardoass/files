# WhatsApp Keyword Notifier

## Requisitos
- Node.js 18.17 o superior (se recomienda una versión LTS reciente).
- npm.

## Instalación
1. Sube `index.js`, `package.json` y `.gitignore` a una carpeta propia del servidor.
2. Edita `index.js` y cambia `DESTINATION_NUMBER` por el número receptor en formato internacional, solo dígitos. Ejemplo Perú: `51987654321`.
3. En la consola, dentro de esa carpeta, ejecuta:

```bash
npm install
npm start
```

4. Escanea el QR desde WhatsApp > Dispositivos vinculados > Vincular dispositivo.
5. Mantén el proceso activo con el gestor de procesos del panel, si está disponible.

## Configuración
- `DESTINATION_NUMBER`: teléfono que recibe las alertas.
- `KEYWORDS`: palabras que activan la alerta.
- `NOTIFICATION_TEMPLATE`: texto de la notificación. Admite `{sender}` y `{message}`.

## Sesión
La carpeta `auth_info/` se crea y llena al vincular. No la compartas ni la subas a repositorios públicos. Si se pierde, tendrás que vincular otra vez.

## Notas
- El bot solo envía notificaciones al número configurado; no responde automáticamente al remitente.
- Usa una cuenta que controles y respeta el consentimiento y las reglas de WhatsApp.
- Baileys es una integración no oficial y puede dejar de funcionar si WhatsApp cambia su protocolo.
