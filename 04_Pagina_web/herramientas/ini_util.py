"""Leer y escribir config.ini sin borrar sus comentarios (cambia o agrega una sola clave)."""
import configparser
import re
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]
INI = WEB.parent / "06_Herramientas_PC" / "config.ini"


def leer():
    cfg = configparser.ConfigParser(inline_comment_prefixes=(";",))
    cfg.read(INI, encoding="utf-8")
    return cfg


def valor(seccion, clave):
    return leer().get(seccion, clave, fallback="").strip()


def poner(seccion, clave, nuevo):
    """Deja 'clave = nuevo' en [seccion]: reemplaza la línea si existe; si no, la agrega al final de la sección."""
    lineas = INI.read_text(encoding="utf-8").splitlines()
    inicio = next((i for i, l in enumerate(lineas) if l.strip().lower() == f"[{seccion}]"), None)
    if inicio is None:
        while lineas and not lineas[-1].strip():
            lineas.pop()
        lineas += ["", f"[{seccion}]", f"{clave} = {nuevo}"]
    else:
        fin = next((i for i in range(inicio + 1, len(lineas)) if lineas[i].strip().startswith("[")), len(lineas))
        patron = re.compile(rf"^\s*{re.escape(clave)}\s*[=:]", re.I)
        i = next((i for i in range(inicio + 1, fin) if patron.match(lineas[i])), None)
        if i is not None:
            lineas[i] = f"{clave} = {nuevo}"
        else:
            ultima = max([j for j in range(inicio, fin) if lineas[j].strip()] or [inicio])
            lineas.insert(ultima + 1, f"{clave} = {nuevo}")
    INI.write_text("\n".join(lineas) + "\n", encoding="utf-8")
