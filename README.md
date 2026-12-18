# Cámara de humedad para objetos de museo

Proyecto de título · INACAP Santiago Sur · Sebastian Gutierrez y Jeremias Villegas · Docente guía: Leonardo Moya Romero

Maqueta de acrílico que mantiene la **humedad relativa (HR)** que necesita cada material de museo (papel, madera,
pergamino, pinturas, máscaras, fotografías, metales…). Un **ESP32-S3** con sensor **SHT30** controla ventiladores con
sílica (secan) y un humidificador; una **IA TFLite** (red convolucional 1D, 289 pesos) predice la HR a 10 minutos
con un rango de confianza del 90 %. Los datos van a **InfluxDB Cloud** y se ven en vivo en
**https://camara-humedad.pages.dev** (vista pública, vista admin con login y bot de Telegram).

## Carpetas

| Carpeta | Qué hay |
|---|---|
| `01_Firmware_ESP32` | Programa del ESP32 (`maqueta_mqtt_ia`): control, banda por material, MQTT firmado, InfluxDB e IA. Cómo cargarlo: `COMO_CARGAR.txt` |
| `02_IA` | Entrenamiento de la IA (`entrenar_modelo.py`) y sus resultados: gráficos, informe y `modelo.h` |
| `03_Datos` | Mediciones de la cámara (`mediciones`, con `intervenciones.txt`) y respaldos de InfluxDB |
| `04_Pagina_web` | Página en Cloudflare Pages + Functions, bots de Telegram y WhatsApp, alertas y pruebas |
| `05_Caja_v3` | Caja: planos técnicos (`planos_v3`), cortes láser en DXF (`cortes_laser`), torre de humidificación (`torre_humidificacion`) y guías de armado (`guias_armado`) |
| `06_Herramientas_PC` | Plantilla de `config.ini`, monitor web, puente USB → MQTT y respaldo de InfluxDB |
| `07_Documentos` | **Informe final** en PDF (`Informe_final`), materiales y fórmulas, diagramas del informe en draw.io (`Diagramas_flujo`), comparación con museos y simulación |
| `08_PCB_KiCad` | PCB del sistema en KiCad 10: esquemático, diseño de la placa y lista de componentes (`LEEME.md`) |

## Humedad según el material

En la vista admin se elige el material guardado; la página manda al ESP32 el comando firmado `BANDA min max MATERIAL`
y el ESP32 calcula sus umbrales (consigna `c = (min+max)/2`, franja de ±1,5 %HR, histéresis 1 %HR) y los guarda en la
flash. La lista de materiales, las fuentes y las fórmulas (humedad de equilibrio de la madera, vida relativa del papel,
punto de rocío) están en `04_Pagina_web/public/materiales.js` y en `07_Documentos/Materiales_HR_y_formulas.pdf`.

## Armar el proyecto en otro PC

Las claves **no se suben** (ver `.gitignore`):

1. Copiar `06_Herramientas_PC/config.ejemplo.ini` como `config.ini` y llenarlo.
2. Copiar `01_Firmware_ESP32/maqueta_mqtt_ia/credenciales.ejemplo.h` como `credenciales.h` (WiFi e InfluxDB).
3. `python 04_Pagina_web/herramientas/generar_secretos_h.py` crea `secretos.h` (clave de firma de los comandos).
4. Página: ver `04_Pagina_web/LEEME.md` (secretos de Cloudflare con `herramientas/subir_secretos.py`).
5. Herramientas del PC (puente USB, MQTT → InfluxDB, respaldos): `python -m pip install -r 06_Herramientas_PC/requirements.txt`.

ESP32: Arduino IDE con la placa **ESP32S3 Dev Module** y **USB CDC On Boot: Enabled**. Librerías: Adafruit SHT31,
PubSubClient y Chirale_TensorFlowLite.

## Qué probar antes de subir cambios

- Página: `npm test` en `04_Pagina_web`.
- ESP32: que compile (Arduino IDE, o `arduino-cli compile --fqbn esp32:esp32:esp32s3:CDCOnBoot=cdc`).
- IA: si cambian los datos, `python 02_IA/entrenar_modelo.py` (5–10 min) y copiar `02_IA/resultados/modelo.h` al firmware.
- Que no vaya ninguna clave: `config.ini`, `credenciales.h`, `secretos.h` y `.dev.vars` están en `.gitignore`.

## Derechos de autor

© 2026 Jeremías Villegas Flores y Sebastián Gutierrez Cerda. Todos los derechos reservados (ver `LICENSE`).
