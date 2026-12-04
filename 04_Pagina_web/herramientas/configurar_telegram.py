"""Deja listo el bot de Telegram (privado) y autoriza a quien le pidió entrar. Imprime solo nombres, nunca claves.

La primera vez (lo hace el usuario, 2 minutos):
  1. En Telegram, @BotFather -> /newbot -> nombre y usuario del bot (terminado en "bot"). Entrega un token.
  2. Pegarlo en config.ini:   [telegram]
                               token = <el token>
  3. Mandarle cualquier mensaje al bot y correr este script.

Para autorizar a alguien más (Seba, el profe):
  1. Esa persona le escribe al bot. El bot le contesta que es privado y deja anotada su solicitud (7 días).
  2. python configurar_telegram.py   -> muestra cada solicitud y pregunta "¿Autorizar? (s/n)".

Uso:  python configurar_telegram.py           pregunta por cada solicitud
      python configurar_telegram.py --lista   solo muestra las solicitudes
      python configurar_telegram.py --todos   autoriza todas sin preguntar
"""
import json
import re
import secrets
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime

from ini_util import WEB, poner, valor
from subir_secretos import NPX, desplegar, subir

URL_WEBHOOK = "https://camara-humedad.pages.dev/api/telegram"
COMANDOS = [{"command": "estado", "description": "Humedad, temperatura, predicción de la IA y sílica"},
            {"command": "silica", "description": "Semáforo de la sílica"},
            {"command": "alertas", "description": "Si hay algún problema ahora"},
            {"command": "silenciar", "description": "Pausar los avisos automáticos (/silenciar 2 = 2 horas)"},
            {"command": "avisos", "description": "Volver a activar los avisos"},
            {"command": "solicitudes", "description": "(Administrador) quién pidió usar el bot"},
            {"command": "autorizados", "description": "(Administrador) quiénes pueden usar el bot"}]
CLAVE = "tg_solicitudes"


def api(token, metodo, **params):
    datos = urllib.parse.urlencode({k: json.dumps(v) if isinstance(v, (list, dict, bool)) else v
                                    for k, v in params.items()}).encode()
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/{metodo}", data=datos, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        cuerpo = json.loads(e.read() or b"{}")
        sys.exit(f"Telegram respondió error en {metodo}: {cuerpo.get('description', e.code)}")


# Solicitudes guardadas por la página en el KV "ESTADO"
def kv_id():
    m = re.search(r'binding\s*=\s*"ESTADO"\s*\n\s*id\s*=\s*"([0-9a-f]+)"', (WEB / "wrangler.toml").read_text(encoding="utf-8"))
    return m.group(1) if m else sys.exit("No encontré el id del KV ESTADO en wrangler.toml")


def wrangler(*args):
    return subprocess.run([NPX, "wrangler", *args], cwd=WEB, text=True, encoding="utf-8", errors="replace",
                          capture_output=True)


def solicitudes():
    """{chat_id: {nombre, usuario, t}} de la clave "tg_solicitudes" (la escribe functions/api/telegram.js)."""
    r = wrangler("kv", "key", "get", CLAVE, "--namespace-id", kv_id(), "--remote", "--text")
    texto = r.stdout.strip()
    if r.returncode or not texto.startswith("{"):
        return {}                         # todavía nadie pidió entrar
    try:
        return json.loads(texto)
    except ValueError:
        print("La lista de solicitudes estaba dañada; se ignora.")
        return {}


def guardar_solicitudes(lista):
    if lista:
        wrangler("kv", "key", "put", CLAVE, json.dumps(lista), "--namespace-id", kv_id(), "--remote")
    else:
        wrangler("kv", "key", "delete", CLAVE, "--namespace-id", kv_id(), "--remote")


def describir(d):
    nombre = d.get("nombre") or "sin nombre"
    usuario = f" (@{d['usuario']})" if d.get("usuario") else ""
    cuando = f" · {datetime.fromtimestamp(d['t'] / 1000):%d-%m %H:%M}" if d.get("t") else ""
    return nombre + usuario + cuando


def preguntar(texto):
    try:
        return input(texto).replace("﻿", "").strip().lower().startswith("s")
    except EOFError:                      # sin teclado (lo corrió otro programa): no se autoriza a nadie
        return None


def main():
    token = valor("telegram", "token")
    if not token:
        sys.exit("Falta [telegram] token en config.ini (lo entrega @BotFather con /newbot).")
    bot = api(token, "getMe")["result"]
    print(f"Bot: @{bot['username']} ({bot['first_name']})")
    permitidos = [c.strip() for c in valor("telegram", "permitidos").replace(";", ",").split(",") if c.strip()]
    webhook = api(token, "getWebhookInfo")["result"].get("url")

    if webhook and valor("telegram", "secreto"):
        # El bot ya está configurado: autorizar a más gente no necesita publicar la página (lista en el KV).
        import autorizar_telegram
        return autorizar_telegram.main()

    candidatos, pendientes = {}, {}
    if not webhook:
        # Primera vez: sin webhook, Telegram guarda los mensajes y se leen con getUpdates.
        for u in api(token, "getUpdates")["result"]:
            m = u.get("message") or u.get("edited_message") or {}
            chat = m.get("chat") or {}
            if chat.get("type") == "private" and str(chat["id"]) not in permitidos:
                candidatos[str(chat["id"])] = {"nombre": " ".join(filter(None, [chat.get("first_name"), chat.get("last_name")])),
                                               "usuario": chat.get("username", "")}
    else:
        pendientes = solicitudes()
        candidatos = {c: d for c, d in pendientes.items() if c not in permitidos}

    if not candidatos:
        print("No hay solicitudes nuevas. Para sumar a alguien: que le escriba al bot y vuelve a correr esto.")
    else:
        print("Solicitudes:")
        for d in candidatos.values():
            print("  -", describir(d))
    if "--lista" in sys.argv:
        return

    nuevos, respondidas = [], []
    for cid, d in candidatos.items():
        ok = True if "--todos" in sys.argv else preguntar(f"¿Autorizar a {describir(d)}? (s/n): ")
        if ok is None:
            print("  (sin respuesta: no se autorizó a nadie; usa --todos para autorizar sin preguntar)")
            break
        print(f"  {'✔ autorizado' if ok else '✖ rechazado'}: {d.get('nombre') or 'sin nombre'}")
        respondidas.append(cid)
        if ok:
            nuevos.append(cid)
    if webhook and (respondidas or len(pendientes) > len(candidatos)):
        # quedan solo las que no se respondieron (las de chats ya autorizados también se borran)
        guardar_solicitudes({c: d for c, d in candidatos.items() if c not in respondidas})
    if not permitidos and not nuevos:
        sys.exit("Nadie autorizado todavía. Mándale un mensaje al bot desde tu Telegram y vuelve a correr esto.")

    secreto = valor("telegram", "secreto") or secrets.token_urlsafe(32)
    if webhook and not nuevos and valor("telegram", "secreto"):
        print(f"Autorizados: {len(permitidos)} (sin cambios)")
        return
    permitidos += nuevos
    poner("telegram", "permitidos", ",".join(permitidos))
    poner("telegram", "secreto", secreto)
    print(f"Autorizados: {len(permitidos)}")
    if not (subir({"TG_PERMITIDOS": ",".join(permitidos), "TG_SECRETO": secreto}) and desplegar()):
        sys.exit("Falló la subida o la publicación.")
    api(token, "setMyCommands", commands=COMANDOS)
    api(token, "setWebhook", url=URL_WEBHOOK, secret_token=secreto, allowed_updates=["message"])
    info = api(token, "getWebhookInfo")["result"]
    print(f"✔ Webhook: {info.get('url')}  (mensajes pendientes: {info.get('pending_update_count', 0)})")
    print("Listo: los autorizados ya pueden escribirle /estado al bot.")


if __name__ == "__main__":
    main()
