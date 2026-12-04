"""Publica el vigilante de alertas (Worker "camara-alertas", corre solo cada 2 min) y le sube sus claves.
También sube TG_TOKEN a la página (para avisar a quien se autoriza) y actualiza el menú de comandos del bot.
Imprime solo nombres, nunca claves.

Uso:  python configurar_alertas.py
Necesita: config.ini con [influxdb] url, org, token_lectura y [telegram] token, permitidos; y npx wrangler login.
"""
import subprocess
import sys

from ini_util import WEB, valor
from subir_secretos import NPX, desplegar, subir
from configurar_telegram import COMANDOS, api

CONFIG = str(WEB / "alertas" / "wrangler.toml")


def wrangler(*args, entrada=None):
    return subprocess.run([NPX, "wrangler", *args], cwd=WEB, text=True, encoding="utf-8", errors="replace",
                          capture_output=True, **({"input": entrada} if entrada is not None else {"stdin": subprocess.DEVNULL}))


def main():
    secretos = {"INFLUX_URL": valor("influxdb", "url"), "INFLUX_ORG": valor("influxdb", "org"),
                "INFLUX_TOKEN": valor("influxdb", "token_lectura"), "TG_TOKEN": valor("telegram", "token"),
                "TG_PERMITIDOS": valor("telegram", "permitidos")}
    falta = [k for k, v in secretos.items() if not v]
    if falta:
        sys.exit("Faltan en config.ini: " + ", ".join(falta))

    r = wrangler("deploy", "--config", CONFIG)
    lineas = [l for l in (r.stdout + r.stderr).splitlines() if "schedule" in l.lower() or "Deployed" in l or "rror" in l or "Uploaded" in l]
    print(("✔ vigilante publicado: " if r.returncode == 0 else "✖ no se pudo publicar el vigilante: ") + " | ".join(lineas[-3:]))
    if r.returncode:
        sys.exit(1)
    for nombre, v in secretos.items():
        r = wrangler("secret", "put", nombre, "--config", CONFIG, entrada=v)
        print(("✔ " if r.returncode == 0 else "✖ ") + f"vigilante: {nombre}" + ("" if r.returncode == 0 else f"  ({r.stderr.strip().splitlines()[-1:]})"))

    print("Página:")
    if subir({"TG_TOKEN": secretos["TG_TOKEN"]}):
        desplegar()
    api(secretos["TG_TOKEN"], "setMyCommands", commands=COMANDOS)
    print("✔ menú de comandos del bot actualizado")


if __name__ == "__main__":
    main()
