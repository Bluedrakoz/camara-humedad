"""
Respaldo de InfluxDB Cloud: descarga los últimos días del bucket a CSV (InfluxDB borra lo que tiene más de 30 días).

Lee url, org, bucket y token de config.ini (sección [influxdb]) y guarda en 03_Datos/respaldos_influxdb,
en la raíz del proyecto:
  camara_<desde>_a_<hasta>.csv        una fila cada 10 s: temperatura, humedad, ventiladores, humidificador, IA
  esp32_estado_<desde>_a_<hasta>.csv  una fila por minuto: WiFi, señal, memoria, cortes, motivo del arranque

La columna hora_chile ya está en hora de Chile (UTC-3) y la lee datos_util.py. Ojo: estos archivos traen las
intervenciones (aperturas, silicona, pruebas), así que NO se copian tal cual a 03_Datos/mediciones.

Ejecutar:  python respaldar_influxdb.py          (30 días)
           python respaldar_influxdb.py 7        (solo los últimos 7 días)
Solo usa la biblioteca estándar de Python.
"""
import configparser
import csv
import io
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

AQUI = Path(__file__).resolve().parent
CFG = configparser.ConfigParser(inline_comment_prefixes=(";",))
CFG.read(AQUI.parent / "config.ini", encoding="utf-8")
URL, ORG, BUCKET, TOKEN = (CFG.get("influxdb", k, fallback="").strip() for k in ("url", "org", "bucket", "token"))
SALIDA = AQUI.parent.parent / "03_Datos" / "respaldos_influxdb"
CHILE = timedelta(hours=-3)          # noviembre a marzo: horario de verano (UTC-3)
TRAMO = timedelta(days=3)            # se pide de a 3 días para no pasar los límites de la cuenta gratis

MEDICIONES = {
    "Camara": ["modo", "temperatura", "humedad", "ventilador_pct", "humidificador_pct", "humedad_prevista",
               "nivel_humedad"],
    "esp32_estado": ["wifi", "internet", "rssi", "heap_libre", "heap_bloque", "cortes_wifi", "motivo_corte",
                     "sin_internet_s", "encendido_min", "inicio"],
}


def consultar(flux):
    req = Request(f"{URL}/api/v2/query?org={quote(ORG)}", method="POST",
                  data=json.dumps({"query": flux, "type": "flux",
                                   "dialect": {"header": True, "annotations": []}}).encode(),
                  headers={"Authorization": "Token " + TOKEN, "Content-Type": "application/json",
                           "Accept": "application/csv"})
    with urlopen(req, timeout=180) as r:
        return list(csv.DictReader(io.StringIO(r.read().decode("utf-8"))))


def bajar(medicion, desde, hasta):
    filas, t = [], desde
    while t < hasta:
        fin = min(t + TRAMO, hasta)
        flux = (f'from(bucket: "{BUCKET}") |> range(start: {t:%Y-%m-%dT%H:%M:%SZ}, stop: {fin:%Y-%m-%dT%H:%M:%SZ}) '
                f'|> filter(fn: (r) => r._measurement == "{medicion}") '
                f'|> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value") '
                f'|> group() |> sort(columns: ["_time"])')
        filas += [f for f in consultar(flux) if f.get("_time")]
        print(f"  {medicion}: {t + CHILE:%d-%m %H:%M} a {fin + CHILE:%d-%m %H:%M} -> {len(filas)} filas", flush=True)
        t = fin
    return filas


def main():
    if not all((URL, ORG, BUCKET, TOKEN)):
        sys.exit("Falta completar url, org, bucket o token en la sección [influxdb] de config.ini")
    dias = int(sys.argv[1]) if len(sys.argv) > 1 else 30
    hasta = datetime.now(timezone.utc).replace(microsecond=0)
    desde = hasta - timedelta(days=dias)
    SALIDA.mkdir(exist_ok=True)
    for medicion, columnas in MEDICIONES.items():
        try:
            filas = bajar(medicion, desde, hasta)
        except HTTPError as e:
            sys.exit(f"InfluxDB respondió {e.code}: {e.read()[:300].decode(errors='ignore')}")
        if not filas:
            print(f"  {medicion}: sin datos")
            continue
        utc = [datetime.fromisoformat(f["_time"].replace("Z", "+00:00")) for f in filas]
        a, b = utc[0] + CHILE, utc[-1] + CHILE
        ruta = SALIDA / f"{medicion.lower()}_{a:%Y-%m-%d_%H%M}_a_{b:%Y-%m-%d_%H%M}.csv"
        with open(ruta, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["time", "hora_chile"] + columnas)
            for t, fila in zip(utc, filas):
                w.writerow([f"{t:%Y-%m-%dT%H:%M:%SZ}", f"{t + CHILE:%Y-%m-%d %H:%M:%S}"] + [fila.get(c, "") for c in columnas])
        print(f"Guardado: {ruta.name} ({len(filas)} filas, {a:%d-%m %H:%M} a {b:%d-%m %H:%M} hora de Chile)")


if __name__ == "__main__":
    main()
