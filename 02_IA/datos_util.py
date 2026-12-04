"""
Carga todos los CSV de la cámara en una sola tabla (lo usan entrenar_modelo.py y comparar_arquitecturas.py).

Lee de 03_Datos/mediciones:
  - mqtt_casa_*.csv      los que descarga el monitor web (hora de Chile)
  - influxdata_*.csv     los que exporta InfluxDB (hora UTC: se pasa a hora de Chile)
y de 03_Datos/respaldos_influxdb:
  - camara_*.csv         los que baja respaldar_influxdb.py (traen hora_chile)
Si una misma lectura aparece en los dos archivos, se queda una sola vez.

Los CSV nuevos se copian a 03_Datos/mediciones y se leen solos.
"""
from pathlib import Path

import pandas as pd

RAIZ = Path(__file__).resolve().parents[1]
CARPETA_DATOS = RAIZ / "03_Datos" / "mediciones"
CARPETA_RESPALDOS = RAIZ / "03_Datos" / "respaldos_influxdb"
COLUMNAS = ["temperatura", "humedad", "ventilador_pct", "humidificador_pct"]


def _leer_monitor(ruta):
    df = pd.read_csv(ruta, parse_dates=["fecha_hora"])
    return df.rename(columns={"fecha_hora": "tiempo"})


def _leer_influx(ruta):
    # Los CSV de InfluxDB traen 3 líneas de encabezado que empiezan con "#"
    df = pd.read_csv(ruta, comment="#")
    if "hora_chile" in df.columns:
        # Exportado con la consulta que ya resta 3 horas: es hora de Chile aunque termine en "Z"
        df["tiempo"] = pd.to_datetime(df["hora_chile"], utc=True).dt.tz_localize(None)
    else:
        df["tiempo"] = pd.to_datetime(df["time"], utc=True)
        # InfluxDB guarda en UTC; Chile en octubre está en UTC-3 (horario de verano)
        df["tiempo"] = (df["tiempo"] - pd.Timedelta(hours=3)).dt.tz_localize(None)
    return df


def cargar_datos(mostrar=True):
    """Devuelve una tabla (DataFrame) con una fila por lectura, ordenada por tiempo."""
    partes = []
    for ruta in sorted(CARPETA_DATOS.glob("mqtt_casa_*.csv")):
        partes.append(_leer_monitor(ruta))
    for ruta in sorted(CARPETA_DATOS.glob("influxdata_*.csv")):
        partes.append(_leer_influx(ruta))
    for ruta in sorted(CARPETA_RESPALDOS.glob("camara_*.csv")):
        partes.append(_leer_influx(ruta))
    if not partes:
        raise FileNotFoundError(f"No hay CSV en {CARPETA_DATOS}")

    df = pd.concat([p[["tiempo"] + COLUMNAS] for p in partes], ignore_index=True)
    df = df.dropna().sort_values("tiempo")
    # La misma lectura puede venir del monitor y de InfluxDB con 1-2 s de diferencia
    df["clave"] = df["tiempo"].dt.round("10s")
    df = df.drop_duplicates("clave").drop(columns="clave").reset_index(drop=True)
    if mostrar:
        print(f"Archivos leídos: {len(partes)} · lecturas: {len(df)} · "
              f"desde {df['tiempo'].min():%d-%m %H:%M} hasta {df['tiempo'].max():%d-%m %H:%M}")
    return df
