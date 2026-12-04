"""
MQTT -> InfluxDB

Se suscribe a <prefijo>/datos (lo que publica el ESP32 o el puente USB) y guarda cada lectura en
InfluxDB Cloud. Los datos se mandan en lotes cada 10 s; si se corta internet quedan en cola.

Ejecutar: doble clic en iniciar_influxdb.bat  (o en VS Code: Run Python File).  Ctrl+C para terminar.
Prueba rápida de la cuenta (escribe un solo punto, sin MQTT):  python mqtt_a_influxdb.py --prueba
"""
import configparser
import json
import sys
import threading
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

import paho.mqtt.client as mqtt

CFG = configparser.ConfigParser(inline_comment_prefixes=(";",))
CFG.read(Path(__file__).resolve().parent.parent / "config.ini", encoding="utf-8")
SERVIDOR = CFG.get("mqtt", "servidor")
PUERTO_MQTT = CFG.getint("mqtt", "puerto")
PREFIJO = CFG.get("mqtt", "prefijo").strip("/")
URL = CFG.get("influxdb", "url").strip().rstrip("/")
ORG = CFG.get("influxdb", "org").strip()
BUCKET = CFG.get("influxdb", "bucket").strip()
TOKEN = CFG.get("influxdb", "token").strip()
MEDICION = CFG.get("influxdb", "medicion", fallback="camara").strip()

cola, lock = [], threading.Lock()


def nivel(h):
    """Banda 50-53 %: óptimo 50-53 %, crítico 48/55 %, emergencia 45 %."""
    if h <= 45: return "emergencia_baja"
    if h <= 48: return "critico_bajo"
    if h >= 55: return "critico_alto"
    if h < 50: return "preocupante_baja"
    if h > 53: return "preocupante_alta"
    return "optimo"


def linea(d, ts):
    modo = str(d.get("modo") or "-").replace(" ", "\\ ").replace(",", "\\,")
    return (f"{MEDICION},dispositivo=esp32-camara-v2,modo={modo} "
            f"temperatura={float(d['temperatura'])},humedad={float(d['humedad'])},"
            f"ventilador_pct={int(d.get('ventilador_pct', 0))}i,humidificador_pct={int(d.get('humidificador_pct', 0))}i,"
            f"nivel_humedad=\"{nivel(float(d['humedad']))}\" {ts}")


def escribir(lineas):
    url = f"{URL}/api/v2/write?org={quote(ORG)}&bucket={quote(BUCKET)}&precision=s"
    req = Request(url, data="\n".join(lineas).encode("utf-8"), method="POST",
                  headers={"Authorization": f"Token {TOKEN}", "Content-Type": "text/plain; charset=utf-8"})
    urlopen(req, timeout=20).read()


def explicar_error(e):
    if isinstance(e, HTTPError):
        cuerpo = e.read().decode("utf-8", errors="ignore")[:200]
        pista = {401: "token incorrecto o sin permiso de escritura en el bucket",
                 404: "org o bucket mal escritos (respeta mayúsculas)",
                 400: "datos rechazados"}.get(e.code, "")
        return f"HTTP {e.code} {pista} · {cuerpo}"
    return str(e)


def ciclo_envio():
    total = 0
    while True:
        time.sleep(10)
        with lock:
            lote = cola[:500]
        if not lote:
            continue
        try:
            escribir(lote)
            with lock:
                del cola[:len(lote)]
            total += len(lote)
            print(f"[InfluxDB] OK: {len(lote)} punto(s) guardado(s) · total {total}")
        except Exception as e:
            print(f"[InfluxDB] Error: {explicar_error(e)} · {len(cola)} en cola, reintento en 10 s")


def al_conectar(cliente, userdata, flags, codigo, properties=None):
    cliente.subscribe(f"{PREFIJO}/datos")
    print(f"[MQTT] Conectado a {SERVIDOR}, escuchando {PREFIJO}/datos")


def al_recibir(cliente, userdata, msg):
    try:
        d = json.loads(msg.payload.decode("utf-8"))
        l = linea(d, int(time.time()))
    except (ValueError, KeyError, TypeError) as e:
        print(f"[MQTT] Mensaje inválido: {msg.payload[:80]} ({e})")
        return
    with lock:
        cola.append(l)
        del cola[:-20000]
    print(f"[MQTT] {d['temperatura']:.1f} °C  {d['humedad']:.1f} %HR  -> en cola para InfluxDB")


def main():
    if not (URL and ORG and BUCKET and TOKEN):
        sys.exit("Falta completar url, org, bucket o token en la sección [influxdb] de config.ini")
    if "--prueba" in sys.argv:
        try:
            escribir([linea({"temperatura": 20.0, "humedad": 51.5, "modo": "PRUEBA"}, int(time.time()))])
            print("[InfluxDB] Prueba OK: se guardó 1 punto con modo=PRUEBA. Búscalo en Data Explorer.")
        except Exception as e:
            print(f"[InfluxDB] La prueba falló: {explicar_error(e)}")
        return
    print(f"[InfluxDB] Destino: {URL} · org {ORG} · bucket {BUCKET}")
    threading.Thread(target=ciclo_envio, daemon=True).start()
    try:
        cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"influx-casa-{int(time.time()) % 100000}")
    except AttributeError:   # paho-mqtt 1.x
        cliente = mqtt.Client(client_id=f"influx-casa-{int(time.time()) % 100000}")
    cliente.on_connect, cliente.on_message = al_conectar, al_recibir
    cliente.connect(SERVIDOR, PUERTO_MQTT, keepalive=30)
    cliente.loop_forever()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nTerminado.")
