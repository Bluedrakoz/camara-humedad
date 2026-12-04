"""Arma 04_Pagina_web/.dev.vars (secretos para probar la página en el PC) desde config.ini. Imprime solo nombres.

Uso: python armar_dev_vars.py
- Usa [influxdb] token_lectura si existe; si no, el token del ESP32 (solo para pruebas locales).
- Si falta [web] secreto_sesion / clave_firma, crea valores aleatorios y los guarda en config.ini.
- Usuarios admin: los de [web] usuarios (crear_usuario.py) + uno "prueba" solo para el PC.
"""
import configparser
import secrets
from pathlib import Path

import crear_usuario

AQUI = Path(__file__).resolve().parent
PRUEBA = secrets.token_urlsafe(12)
WEB = AQUI.parent
INI = WEB.parent / "06_Herramientas_PC" / "config.ini"


def leer():
    cfg = configparser.ConfigParser(inline_comment_prefixes=(";",))
    cfg.read(INI, encoding="utf-8")
    return cfg


def asegurar_web(cfg):
    """Crea las claves de la sección [web] que falten (aleatorias) y las agrega al final de config.ini."""
    nuevas = {}
    for k, n in (("secreto_sesion", 32), ("clave_firma", 32)):
        if not cfg.get("web", k, fallback="").strip():
            nuevas[k] = secrets.token_hex(n)
    if nuevas:
        texto = INI.read_text(encoding="utf-8")
        if "[web]" not in texto:
            texto = texto.rstrip("\n") + "\n\n[web]\n"
        elif cfg.sections()[-1] != "web":
            raise SystemExit("La sección [web] de config.ini debe ser la última para poder agregarle claves")
        texto = texto.rstrip("\n") + "\n" + "".join(f"{k} = {v}\n" for k, v in nuevas.items())
        INI.write_text(texto, encoding="utf-8")
    return list(nuevas)


def valores(cfg):
    g = lambda s, k: cfg.get(s, k, fallback="").strip()
    return {
        "INFLUX_URL": g("influxdb", "url"),
        "INFLUX_ORG": g("influxdb", "org"),
        "INFLUX_TOKEN": g("influxdb", "token_lectura") or g("influxdb", "token"),
        "MQTT_PREFIJO": g("mqtt", "prefijo"),
        # Los mismos usuarios de la web + "prueba" (contraseña al azar, solo en .dev.vars, para probar_admin.mjs).
        # El secreto de sesión es nuevo cada vez: una sesión del PC no sirve en la web.
        "ADMIN_USUARIOS": ";".join(e for e in (g("web", "usuarios"), crear_usuario.entrada("prueba", PRUEBA)) if e),
        "ADMIN_SECRETO": secrets.token_hex(32),
        "PRUEBA_CLAVE": PRUEBA,
        "CLAVE_FIRMA": g("web", "clave_firma"),
        # Bots: en el PC solo valores de prueba (probar_bots.mjs); los reales van solo a Cloudflare.
        "TG_SECRETO": secrets.token_urlsafe(16),
        "TG_PERMITIDOS": "1",
        "WA_APP_SECRET": secrets.token_hex(16),
        "WA_VERIFY": secrets.token_urlsafe(12),
        "WA_PHONE_ID": "111",
        "WA_TOKEN": "prueba-local",
    }


def main():
    cfg = leer()
    creadas = asegurar_web(cfg)
    if creadas:
        cfg = leer()
        print("Creadas en config.ini [web]:", ", ".join(creadas))
    v = valores(cfg)
    faltan = [k for k, x in v.items() if not x]
    if faltan:
        raise SystemExit("Faltan en config.ini: " + ", ".join(faltan))
    (WEB / ".dev.vars").write_text("".join(f'{k}="{x}"\n' for k, x in v.items()), encoding="utf-8")
    origen = "token_lectura" if cfg.get("influxdb", "token_lectura", fallback="").strip() else "token del ESP32 (solo local)"
    print(f".dev.vars listo con: {', '.join(v)}  (InfluxDB: {origen})")


if __name__ == "__main__":
    main()
