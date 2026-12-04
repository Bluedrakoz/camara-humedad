"""Crea o cambia un usuario admin de la página. Guarda en config.ini [web] usuarios SOLO un hash
(PBKDF2-SHA256 con sal al azar), nunca la contraseña. La contraseña se lee de la entrada estándar.

Uso:   python crear_usuario.py jere            (pide la contraseña)
       python crear_usuario.py jere --borrar   (lo quita)
Después: python armar_dev_vars.py (PC) y python subir_secretos.py (web).
"""
import configparser
import getpass
import hashlib
import re
import secrets
import sys
from pathlib import Path

INI = Path(__file__).resolve().parents[2] / "06_Herramientas_PC" / "config.ini"
ITERACIONES = 10000   # en Cloudflare gratis hay 10 ms de CPU por consulta: más iteraciones no alcanzan


def entrada(usuario, clave, sal=None):
    sal = sal or secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", clave.encode(), bytes.fromhex(sal), ITERACIONES).hex()
    return f"{usuario}:{ITERACIONES}:{sal}:{h}"


def guardar(usuario, clave=None, ini=INI):
    if not re.fullmatch(r"[a-z0-9_-]{2,20}", usuario):
        raise SystemExit("Usuario: 2 a 20 letras minúsculas, números, - o _")
    cfg = configparser.ConfigParser(inline_comment_prefixes=(";",))
    cfg.read(ini, encoding="utf-8")
    actuales = [e for e in cfg.get("web", "usuarios", fallback="").split(";") if e.strip()]
    actuales = [e for e in actuales if e.split(":")[0] != usuario]
    if clave is not None:
        if len(clave) < 8:
            raise SystemExit("La contraseña debe tener al menos 8 caracteres")
        actuales.append(entrada(usuario, clave))
    linea = "usuarios = " + ";".join(actuales)
    texto = ini.read_text(encoding="utf-8")
    if re.search(r"(?m)^usuarios\s*=.*$", texto):
        texto = re.sub(r"(?m)^usuarios\s*=.*$", lambda _: linea, texto)
    elif "[web]" in texto and cfg.sections()[-1] == "web":
        texto = texto.rstrip("\n") + "\n" + linea + "\n"
    else:
        raise SystemExit("Falta la sección [web] al final de config.ini (corre armar_dev_vars.py)")
    ini.write_text(texto, encoding="utf-8")
    return [e.split(":")[0] for e in actuales]


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    u = sys.argv[1].strip().lower()
    if "--borrar" in sys.argv:
        quedan = guardar(u)
    else:
        if sys.stdin.isatty():
            clave = getpass.getpass(f"Contraseña para {u}: ")
        else:   # PowerShell manda el texto con una marca BOM al inicio: utf-8-sig la quita
            clave = sys.stdin.buffer.readline().decode("utf-8-sig").lstrip("﻿").rstrip("\r\n")
        quedan = guardar(u, clave)
    print("Usuarios admin:", ", ".join(quedan))
