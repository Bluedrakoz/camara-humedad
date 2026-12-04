"""Deja listo el bot de WhatsApp (responde solo cuando le escriben). Imprime solo nombres, nunca claves.

Antes (lo hace el usuario en developers.facebook.com):
  1. Crear una app con el caso de uso de WhatsApp (tipo Empresa) y abrir "Configuración de la API".
  2. Agregar tu número (y los de Seba y el profe, hasta 5) como destinatarios del número de prueba.
  3. Pegar en config.ini:   [whatsapp]
                             token = <token de acceso>      (el temporal dura 24 h; mejor uno de usuario del sistema)
                             phone_id = <Identificador del número de teléfono>
                             app_secret = <Configuración de la app -> Básica -> Clave secreta de la app>

Uso:  python configurar_whatsapp.py            revisa todo, sube los secretos, publica y copia la palabra de
                                                verificación al portapapeles para pegarla en Meta
      python configurar_whatsapp.py --copiar   solo vuelve a copiar la palabra de verificación
      python configurar_whatsapp.py --webhook  registra el webhook por la API (sin la pantalla de Meta);
                                                necesita [whatsapp] app_id y waba_id
"""
import json
import secrets
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

from ini_util import poner, valor
from subir_secretos import desplegar, subir

URL_WEBHOOK = "https://camara-humedad.pages.dev/api/whatsapp"
VERSION = "v25.0"


def copiar(texto):
    subprocess.run(["clip"], input=texto, text=True, check=True)


def revisar_numero(token, phone_id):
    req = urllib.request.Request(f"https://graph.facebook.com/{VERSION}/{phone_id}?fields=display_phone_number,verified_name",
                                 headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        err = json.loads(e.read() or b"{}").get("error", {})
        sys.exit(f"Meta no aceptó el token o el phone_id: {err.get('message', e.code)}")


def graph(metodo, ruta, token, **params):
    datos = urllib.parse.urlencode(params).encode() if metodo == "POST" else None
    url = f"https://graph.facebook.com/{VERSION}/{ruta}" + ("" if datos is not None or not params else "?" + urllib.parse.urlencode(params))
    req = urllib.request.Request(url, data=datos, method=metodo, headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        err = json.loads(e.read() or b"{}").get("error", {})
        sys.exit(f"Meta respondió error en {ruta}: {err.get('message', e.code)}")


def registrar_webhook():
    """Lo mismo que 'Configuración -> Webhook' en Meta, pero por la API: la app recibe los mensajes en la página."""
    app_id, waba_id = valor("whatsapp", "app_id"), valor("whatsapp", "waba_id")
    if not (app_id and waba_id):
        sys.exit("Faltan en config.ini [whatsapp]: app_id (está en la dirección de la app) y waba_id "
                 "(Identificador de la cuenta de WhatsApp Business).")
    token_app = f"{app_id}|{valor('whatsapp', 'app_secret')}"
    # Meta llama al GET de /api/whatsapp con la palabra de verificación antes de aceptar.
    graph("POST", f"{app_id}/subscriptions", token_app, object="whatsapp_business_account", callback_url=URL_WEBHOOK,
          verify_token=valor("whatsapp", "verify"), fields="messages", include_values="true")
    graph("POST", f"{waba_id}/subscribed_apps", valor("whatsapp", "token"))
    subs = graph("GET", f"{app_id}/subscriptions", token_app).get("data", [])
    for s in subs:
        campos = ", ".join(f["name"] for f in s.get("fields", []))
        print(f"✔ Webhook {s.get('object')}: {s.get('callback_url')}  campos: {campos}  activo: {s.get('active')}")


def main():
    verify = valor("whatsapp", "verify") or secrets.token_urlsafe(24)
    if "--webhook" in sys.argv:
        registrar_webhook()
        return
    if "--copiar" in sys.argv:
        poner("whatsapp", "verify", verify)
        copiar(verify)
        print("Palabra de verificación copiada: pégala en Meta (Ctrl+V).")
        return
    falta = [k for k in ("token", "phone_id", "app_secret") if not valor("whatsapp", k)]
    if falta:
        sys.exit("Faltan en config.ini [whatsapp]: " + ", ".join(falta))
    token, phone_id, app_secret = (valor("whatsapp", k) for k in ("token", "phone_id", "app_secret"))
    n = revisar_numero(token, phone_id)
    print(f"Número del bot: {n.get('display_phone_number')} ({n.get('verified_name', 'sin nombre')})")
    poner("whatsapp", "verify", verify)
    if not (subir({"WA_TOKEN": token, "WA_PHONE_ID": phone_id, "WA_APP_SECRET": app_secret, "WA_VERIFY": verify})
            and desplegar()):
        sys.exit("Falló la subida o la publicación.")
    copiar(verify)
    print(f"""
Falta en Meta (WhatsApp -> Configuración -> Webhook -> Editar):
  URL de devolución de llamada:  {URL_WEBHOOK}
  Token de verificación:         Ctrl+V  (ya está copiado)
  -> Verificar y guardar. Después, en "Campos del webhook", suscribirse a "messages".
Luego escríbele "estado" al número del bot desde un número registrado.""")


if __name__ == "__main__":
    main()
