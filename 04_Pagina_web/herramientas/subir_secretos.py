"""Sube los secretos de config.ini a Cloudflare Pages (proyecto camara-humedad). Imprime solo nombres.

Antes: npx wrangler login  y  npx wrangler pages project create camara-humedad
Uso:   python subir_secretos.py              (sube todo y publica de nuevo para que la web los use)
Exige [influxdb] token_lectura (token de SOLO LECTURA; el del ESP32 no se sube a la web).
Los de los bots ([telegram] y [whatsapp]) se suben solo si ya están en config.ini.
"""
import subprocess
import sys
from pathlib import Path

from ini_util import leer

WEB = Path(__file__).resolve().parents[1]
NPX = r"C:\Program Files\nodejs\npx.cmd"
PROYECTO = "camara-humedad"


def secretos_de(cfg):
    g = lambda s, k: cfg.get(s, k, fallback="").strip()
    base = {
        "INFLUX_URL": g("influxdb", "url"),
        "INFLUX_ORG": g("influxdb", "org"),
        "INFLUX_TOKEN": g("influxdb", "token_lectura"),
        "MQTT_PREFIJO": g("mqtt", "prefijo"),
        "ADMIN_USUARIOS": g("web", "usuarios"),   # solo hashes (crear_usuario.py)
        "ADMIN_SECRETO": g("web", "secreto_sesion"),
        "CLAVE_FIRMA": g("web", "clave_firma"),
    }
    bots = {
        "TG_SECRETO": g("telegram", "secreto"),
        "TG_PERMITIDOS": g("telegram", "permitidos"),
        "TG_TOKEN": g("telegram", "token"),          # para avisarle a alguien que fue autorizado
        "WA_TOKEN": g("whatsapp", "token"),
        "WA_PHONE_ID": g("whatsapp", "phone_id"),
        "WA_APP_SECRET": g("whatsapp", "app_secret"),
        "WA_VERIFY": g("whatsapp", "verify"),
    }
    return base, {k: v for k, v in bots.items() if v}


def subir(secretos):
    """Sube cada secreto con wrangler (el valor va por la entrada estándar, nunca en pantalla)."""
    ok = True
    for nombre, valor in secretos.items():
        r = subprocess.run([NPX, "wrangler", "pages", "secret", "put", nombre, "--project-name", PROYECTO],
                           input=valor, text=True, encoding="utf-8", errors="replace", cwd=WEB, capture_output=True)
        ok &= r.returncode == 0
        print(("✔ " if r.returncode == 0 else "✖ ") + nombre + ("" if r.returncode == 0 else f"  (código {r.returncode})"))
    return ok


def desplegar():
    """Publica la página (los secretos nuevos recién se usan en la publicación siguiente)."""
    r = subprocess.run([NPX, "wrangler", "pages", "deploy", "--branch", "main"], text=True, encoding="utf-8",
                       errors="replace", cwd=WEB, capture_output=True)
    lineas = [l for l in (r.stdout + r.stderr).splitlines() if "pages.dev" in l or "Success" in l or "rror" in l]
    print(("✔ publicada: " if r.returncode == 0 else "✖ no se pudo publicar: ") + " | ".join(lineas[-2:]))
    return r.returncode == 0


def main():
    base, bots = secretos_de(leer())
    faltan = [k for k, v in base.items() if not v]
    if faltan:
        sys.exit("Faltan en config.ini: " + ", ".join(faltan) +
                 ("  (crea en InfluxDB un token de solo lectura y ponlo como [influxdb] token_lectura)" if "INFLUX_TOKEN" in faltan else ""))
    if subir({**base, **bots}):
        desplegar()


if __name__ == "__main__":
    main()
