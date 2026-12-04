"""
Puente USB -> MQTT (solo si el ESP32 no logra conectarse por WiFi)

Lee el ESP32 por el puerto USB (COM5 por defecto, ver config.ini) y publica lo mismo que publicaría
el ESP32 por WiFi:
    <prefijo>/datos     JSON con temperatura, humedad, ventilador_pct, humidificador_pct, modo
    <prefijo>/eventos   avisos del ESP32
y reenvía al ESP32 los comandos que lleguen a <prefijo>/comandos con el formato "<COMANDO> <CLAVE>".

Ejecutar: doble clic en iniciar_puente.bat  (o en VS Code: Run Python File).  Ctrl+C para terminar.
Cierra antes el Monitor Serie del Arduino IDE: el puerto lo puede usar un solo programa.
"""
import configparser
import json
import sys
import time
from pathlib import Path

import paho.mqtt.client as mqtt
import serial

CFG = configparser.ConfigParser(inline_comment_prefixes=(";",))
CFG.read(Path(__file__).resolve().parent.parent / "config.ini", encoding="utf-8")
PUERTO = sys.argv[1] if len(sys.argv) > 1 else CFG.get("usb", "puerto", fallback="COM5")
SERVIDOR = CFG.get("mqtt", "servidor")
PUERTO_MQTT = CFG.getint("mqtt", "puerto")
PREFIJO = CFG.get("mqtt", "prefijo").strip("/")
CLAVE = CFG.get("mqtt", "clave").strip().upper()
COMANDOS = {"AUTO", "PRUEBA", "DETENER", "SINAGUA", "CONAGUA"}   # más FAN n / HUM n

esp32 = None


def al_conectar(cliente, userdata, flags, codigo, properties=None):
    cliente.subscribe(f"{PREFIJO}/comandos")
    print(f"[MQTT] Conectado a {SERVIDOR}. Publicando en {PREFIJO}/datos y /eventos")


def al_recibir(cliente, userdata, msg):
    partes = msg.payload.decode("utf-8", errors="ignore").strip().upper().split()
    if len(partes) < 2 or partes[-1] != CLAVE:
        print(f"[MQTT] Comando rechazado (falta la clave o es incorrecta): {' '.join(partes)[:40]}")
        return
    cmd = " ".join(partes[:-1])
    if cmd.split()[0] not in COMANDOS | {"FAN", "HUM"}:
        print(f"[MQTT] Comando desconocido: {cmd}")
        return
    if esp32:
        esp32.write((cmd + "\n").encode("ascii"))
        print(f">>> Comando {cmd} enviado al ESP32 por USB")


def main():
    global esp32
    try:
        cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"puente-casa-{int(time.time()) % 100000}")
    except AttributeError:   # paho-mqtt 1.x
        cliente = mqtt.Client(client_id=f"puente-casa-{int(time.time()) % 100000}")
    cliente.on_connect, cliente.on_message = al_conectar, al_recibir
    cliente.connect_async(SERVIDOR, PUERTO_MQTT, keepalive=30)
    cliente.loop_start()

    while True:
        try:
            with serial.Serial(PUERTO, 115200, timeout=15) as p:
                esp32 = p
                print(f"[USB] Conectado al ESP32 en {PUERTO}")
                while True:
                    linea = p.readline().decode("utf-8", errors="ignore").strip()
                    if not linea:
                        continue
                    partes = linea.split(",")
                    if partes[0] == "EVT":
                        texto = ",".join(partes[1:])
                        cliente.publish(f"{PREFIJO}/eventos", texto)
                        print(f"[evento] {texto}")
                    elif partes[0] == "DATA" and len(partes) == 7 and partes[1] != "ms":
                        try:
                            datos = {"temperatura": float(partes[2]), "humedad": float(partes[3]),
                                     "ventilador_pct": int(partes[4]), "humidificador_pct": int(partes[5]),
                                     "modo": partes[6], "ms": int(partes[1])}
                        except ValueError:
                            continue
                        cliente.publish(f"{PREFIJO}/datos", json.dumps(datos))
                        print(f"[datos -> MQTT] {datos['temperatura']:.1f} °C  {datos['humedad']:.1f} %HR  "
                              f"secador {datos['ventilador_pct']} %  humidificador {datos['humidificador_pct']} %  {datos['modo']}")
        except serial.SerialException as e:
            esp32 = None
            print(f"[USB] {PUERTO} no disponible ({e}). Reintento en 5 s (¿Monitor Serie abierto?)")
            time.sleep(5)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nTerminado.")
