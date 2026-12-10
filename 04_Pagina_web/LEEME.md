# Página web de la cámara (v2)

**En internet: https://camara-humedad.pages.dev**. La vista admin está en https://camara-humedad.pages.dev/admin.html. Se publicó el 30-11-2026.

- **Pública** (`/`): humedad, temperatura y semáforo de la sílica en vivo, gráficos de 6 h, 24 h y 7 días, y tabla con descarga a Excel o CSV.
- **Admin** (`/admin.html`): pide contraseña. Muestra todo, más los botones de control con comandos firmados, el estado del ESP32, el botón "Sílica cambiada" y los datos crudos.

Los secretos **nunca** van en `public/`. Están en `config.ini` (sección `[web]`), en `.dev.vars` para el PC y como secretos en Cloudflare para la web.

## Usuarios admin

- Se entra con **usuario y contraseña**. Hoy hay 3 cuentas: `jere`, `seba` y `admin` (esta es la de mostrarle al profe).
- `config.ini [web] usuarios` guarda **solo el hash** de cada contraseña (PBKDF2-SHA256 con sal). Las contraseñas no están escritas en ningún archivo.
- Para crear o cambiar una: `python herramientas/crear_usuario.py nombre`. Pide la contraseña, con 8 caracteres como mínimo.
- Para quitar una: `python herramientas/crear_usuario.py nombre --borrar`
- Después de cualquiera de los dos, correr `armar_dev_vars.py` (PC) y `subir_secretos.py` (web).

## Probar en el PC

1. `python herramientas/armar_dev_vars.py` crea `.dev.vars`. En el PC sirven las mismas cuentas, más una cuenta "prueba" que usa `probar_admin.mjs`.
2. `npx wrangler pages dev --port 8788 --ip 127.0.0.1` y abrir http://127.0.0.1:8788
3. Pruebas:
   - `node --test "functions/**/*.test.js"`
   - `node herramientas/probar_admin.mjs`, con el servidor local abierto.

## Subir a internet (Cloudflare Pages, gratis)

1. Tener la cuenta de Cloudflare y en `config.ini` el `[influxdb] token_lectura`, que es un token de **solo lectura**.
2. `npx wrangler login`: autoriza en el navegador.
3. `npx wrangler pages project create camara-humedad --production-branch main`
4. `npx wrangler kv namespace create ESTADO`. Copiar el `id` que entrega en `wrangler.toml`.
5. `python herramientas/subir_secretos.py`
6. `npx wrangler pages deploy`. Entrega la dirección `https://camara-humedad.pages.dev`.

En la web sirven las mismas cuentas de `[web] usuarios`. La cuenta "prueba" existe solo en el PC.

## ESP32 (comandos firmados)

- `python herramientas/generar_secretos_h.py` escribe `secretos.h` junto al `.ino`, con la misma clave de firma que usa Cloudflare.
- Desde que se carga el programa nuevo, el monitor viejo (`monitor_mqtt.html`) ya no puede mandar comandos. Ahora se mandan desde la vista admin.
- Por USB los comandos siguen funcionando sin firma.

## Bots de WhatsApp y Telegram

- Contestan **solo cuando les escriben**: `estado` (humedad, temperatura, predicción de la IA y sílica) o `sílica` (solo el semáforo). Nunca mandan mensajes solos.
- **Telegram (privado):** solo contesta a los chats de `config.ini [telegram] permitidos`.
  1. En Telegram, @BotFather → `/newbot` → copiar el token a `config.ini`, en `[telegram]` como `token = ...`
  2. Escribirle al bot desde cada Telegram que lo usará.
  3. `python herramientas/configurar_telegram.py`: agrega esos chats, sube los secretos, publica y registra el webhook.
  - **Autorizar a alguien más:** que le escriba al bot (le contesta que es privado y anota su solicitud por 7 días). Esperar 1 minuto, correr `python herramientas/autorizar_telegram.py` y responder `s` o `n` a cada solicitud. `--lista` solo muestra, `--todos` autoriza todas sin preguntar y `--quitar` saca a alguien. Los autorizados se guardan en el KV (`tg_permitidos`), así que **no hay que publicar de nuevo**. Ese script no tiene claves: sirve en cualquier notebook con Python, Node.js y `npx wrangler login`.
  - **Desde el mismo Telegram (lo más fácil):** cuando alguien le escribe, al dueño le llega "🙋 … pidió usar el bot" con el comando /autorizar_<id>. También: /solicitudes, /autorizados, /quitar_<id> (solo el dueño).
  - **Alertas automáticas:** el Worker `alertas/` ("camara-alertas", corre cada 2 min con Cron Trigger) avisa a los autorizados si la humedad sale de la banda del material, si la temperatura sale de 15–25 °C o si el ESP32 deja de mandar datos (primer aviso tras 3 min, recordatorio cada 10 min, aviso cuando se arregla). Cada persona: /silenciar, /silenciar 2 (horas), /avisos, /alertas. Para todos: botones "Pausar" de la vista admin. Se publica con `python herramientas/configurar_alertas.py` (la cuenta de Cloudflare necesita su subdominio workers.dev: se crea solo al abrir "Workers & Pages" en el panel).
- **WhatsApp:** usa el número de prueba gratis de Meta, que solo contesta a los números registrados en Meta (hasta 5).
  1. App en developers.facebook.com con WhatsApp. Copiar a `config.ini [whatsapp]`: `token`, `phone_id` y `app_secret`.
  2. `python herramientas/configurar_whatsapp.py`: revisa el token, sube los secretos, publica y deja copiada la palabra de verificación.
  3. En Meta → WhatsApp → Configuración → Webhook: URL `https://camara-humedad.pages.dev/api/whatsapp`, token de verificación Ctrl+V, y suscribir "messages".
- Probar en el PC: `node herramientas/probar_bots.mjs`, con el servidor local abierto. En el PC se usan claves de prueba; las reales solo están en Cloudflare.
