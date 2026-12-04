"""Autoriza (o quita) personas en el bot de Telegram de la cámara. Funciona en cualquier PC o notebook.

No guarda ninguna clave: usa tu sesión de Cloudflare (npx wrangler login) para leer y escribir dos listas
del KV "ESTADO" de la página:
  tg_solicitudes  -> quienes le escribieron al bot sin estar autorizados (las anota la página, duran 7 días)
  tg_permitidos   -> los autorizados después del dueño (la página los lee en cada mensaje: no hay que publicar)

Necesita: Python 3 y Node.js instalados, y una vez:  npx wrangler login
Uso:  python autorizar_telegram.py            muestra todo y pregunta s/n por cada solicitud
      python autorizar_telegram.py --lista    solo muestra
      python autorizar_telegram.py --todos    autoriza todas las solicitudes sin preguntar
      python autorizar_telegram.py --quitar   muestra los autorizados y pregunta a quién quitar
"""
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime

KV_ESTADO = "8bf2ace30d2547b9b275894cd76a19e8"     # id del KV "ESTADO" del proyecto camara-humedad (no es secreto)
SOLICITUDES, PERMITIDOS = "tg_solicitudes", "tg_permitidos"


def npx():
    for c in (shutil.which("npx.cmd"), shutil.which("npx"), r"C:\Program Files\nodejs\npx.cmd"):
        if c and os.path.exists(c):
            return c
    sys.exit("No encontré Node.js. Instálalo desde https://nodejs.org (versión LTS) y vuelve a intentar.")


def wrangler(*args, entrada=None):
    # stdin aparte: si no, wrangler se come lo que escribes para responder s/n
    return subprocess.run([npx(), "--yes", "wrangler", *args], text=True, encoding="utf-8", errors="replace",
                          capture_output=True, **({"input": entrada} if entrada is not None else {"stdin": subprocess.DEVNULL}))


def leer(clave):
    r = wrangler("kv", "key", "get", clave, "--namespace-id", KV_ESTADO, "--remote", "--text")
    t = r.stdout.strip()
    if "not authenticated" in (r.stdout + r.stderr).lower() or "wrangler login" in r.stderr:
        sys.exit("Falta iniciar sesión en Cloudflare. Corre:  npx wrangler login   y vuelve a intentar.")
    try:
        return json.loads(t) if t.startswith("{") else {}
    except ValueError:
        return {}


def escribir(clave, datos):
    if datos:
        r = wrangler("kv", "key", "put", clave, json.dumps(datos, ensure_ascii=False), "--namespace-id", KV_ESTADO, "--remote")
    else:
        r = wrangler("kv", "key", "delete", clave, "--namespace-id", KV_ESTADO, "--remote")
    if r.returncode:
        sys.exit("Cloudflare no aceptó el cambio: " + (r.stderr.strip().splitlines() or ["sin detalle"])[-1])


def describir(d):
    nombre = d.get("nombre") or "sin nombre"
    usuario = f" (@{d['usuario']})" if d.get("usuario") else ""
    t = d.get("t") or d.get("desde")
    return nombre + usuario + (f" · {datetime.fromtimestamp(t / 1000):%d-%m %H:%M}" if t else "")


def preguntar(texto):
    try:
        return input(texto).replace("﻿", "").strip().lower().startswith("s")   # PowerShell a veces antepone un BOM
    except EOFError:
        return None


def main():
    print("Leyendo las listas del bot en Cloudflare...")
    permitidos, solicitudes = leer(PERMITIDOS), leer(SOLICITUDES)
    solicitudes = {c: d for c, d in solicitudes.items() if c not in permitidos}
    print("\nAutorizados (además del dueño del bot):")
    for d in permitidos.values() or []:
        print("  -", describir(d))
    if not permitidos:
        print("  (nadie más)")
    print("\nSolicitudes pendientes:")
    for d in solicitudes.values():
        print("  -", describir(d))
    if not solicitudes:
        print("  (ninguna; si alguien recién le escribió al bot, espera 1 minuto y vuelve a correr esto)")
    if "--lista" in sys.argv:
        return

    if "--quitar" in sys.argv:
        cambio = False
        for cid, d in list(permitidos.items()):
            ok = preguntar(f"¿Quitar a {describir(d)}? (s/n): ")
            if ok is None:
                print("  (sin respuesta: no se cambió nada)")
                break
            if ok:
                del permitidos[cid]
                cambio = True
            print(f"  {'✖ quitado' if ok else '✔ se mantiene'}: {d.get('nombre') or cid}")
        if cambio:
            escribir(PERMITIDOS, permitidos)
            print("\nListo. En 1 minuto deja de contestarle.")
        return

    respondidas = []
    for cid, d in solicitudes.items():
        ok = True if "--todos" in sys.argv else preguntar(f"\n¿Autorizar a {describir(d)}? (s/n): ")
        if ok is None:
            print("  (sin respuesta: no se cambió nada)")
            break
        respondidas.append(cid)
        if ok:
            permitidos[cid] = {"nombre": d.get("nombre", ""), "usuario": d.get("usuario", ""), "desde": int(time.time() * 1000)}
        print(f"  {'✔ autorizado' if ok else '✖ rechazado'}: {d.get('nombre') or 'sin nombre'}")
    if respondidas:
        escribir(PERMITIDOS, permitidos)
        escribir(SOLICITUDES, {c: d for c, d in solicitudes.items() if c not in respondidas})
        print("\nListo. En 1 minuto el bot ya les contesta /estado.")


if __name__ == "__main__":
    main()
