"""Escribe secretos.h (clave de firma de comandos) para el programa del ESP32, desde config.ini [web] clave_firma.
Imprime solo nombres, nunca valores. La clave la crea armar_dev_vars.py la primera vez.

Uso: python generar_secretos_h.py [config.ini] [carpeta_del_ino]
"""
import configparser
import re
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
INI = RAIZ / "06_Herramientas_PC" / "config.ini"
INO = RAIZ / "01_Firmware_ESP32" / "maqueta_mqtt_ia"


def generar(ini: Path, carpeta: Path) -> list[str]:
    cfg = configparser.ConfigParser(inline_comment_prefixes=(";",))
    cfg.read(ini, encoding="utf-8")
    clave = cfg.get("web", "clave_firma", fallback="").strip()
    if not clave:
        raise SystemExit("Falta [web] clave_firma en config.ini: corre primero armar_dev_vars.py")
    if not re.fullmatch(r"[0-9A-Za-z_-]{8,128}", clave):
        raise SystemExit("La clave de firma solo puede tener letras, números, - y _ (8 a 128)")
    (carpeta / "secretos.h").write_text(
        "// Generado por 04_Pagina_web/herramientas/generar_secretos_h.py desde config.ini. NO compartir.\n"
        "// La misma clave está en Cloudflare (secreto CLAVE_FIRMA): firma los comandos de la vista admin.\n"
        "#pragma once\n"
        f'#define CLAVE_FIRMA "{clave}"\n', encoding="utf-8")
    return ["CLAVE_FIRMA"]


if __name__ == "__main__":
    ini = Path(sys.argv[1]) if len(sys.argv) > 1 else INI
    carpeta = Path(sys.argv[2]) if len(sys.argv) > 2 else INO
    print("secretos.h listo con:", ", ".join(generar(ini, carpeta)), "→", carpeta)
