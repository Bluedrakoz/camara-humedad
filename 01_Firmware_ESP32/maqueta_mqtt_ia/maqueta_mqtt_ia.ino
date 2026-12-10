/*
 * Cámara de humedad para objetos de museo · ESP32-S3 (core 3.x) + sensor SHT31
 *
 *  - Cada 10 s lee T° y %HR y mantiene la banda de HR del material guardado (por defecto 50-53 %HR):
 *      %HR > 53 -> secador (2 ventiladores con sílica, PWM proporcional) hasta %HR <= 52
 *      %HR < 50 -> humidificador proporcional en ventanas de 20 s hasta %HR >= 51
 *    Con otro material los umbrales salen de su banda (comando BANDA). Nunca seca y humidifica a la vez.
 *    La T° solo se vigila (alarma fuera de 17-23 °C).
 *  - Por USB imprime una línea por muestra: DATA,ms,temperatura,humedad,ventilador_pct,humidificador_pct,modo
 *  - Comandos (Monitor Serie sin firma; MQTT firmado):
 *      AUTO | PRUEBA | DETENER | FAN <0-100> | HUM <0-100> | SINAGUA | CONAGUA
 *      BANDA [<min> <max> <material>] | IA (estado de la predicción) | RED (estado de la conexión)
 *  - MQTT: cada muestra va en JSON a <prefijo>/datos y los avisos a <prefijo>/eventos. Los comandos llegan a
 *    <prefijo>/comandos como "<COMANDO>|<ms>|<firma>", con firma = HMAC-SHA256 de "<COMANDO>|<ms>" y CLAVE_FIRMA.
 *    Se rechazan si la firma no calza, si la hora difiere en más de 60 s o si repiten uno ya usado.
 *    Si el ESP32 desaparece, el broker publica "desconectado" en <prefijo>/estado. Sin WiFi el control sigue igual.
 *  - IA (solo observa, no controla): cada minuto el modelo TFLite int8 de modelo.h mira los últimos 30 min y
 *    predice la HR a 10 min con un rango de confianza del 90 %. La primera predicción sale a los 31 min.
 *  - Vigilante de la conexión: sin WiFi reintenta cada 30 s; con 2 min sin internet reinicia la radio WiFi y
 *    con 10 min reinicia el ESP32 (máx. 3 seguidos, sin olvidar SINAGUA).
 *
 * Librerías: Adafruit SHT31, PubSubClient y Chirale_TensorFlowLite.
 */

#include <Wire.h>
#include <Adafruit_SHT31.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <time.h>
#include <stdarg.h>
#include <esp_system.h>
#include <esp_attr.h>
#include <Chirale_TensorFlowLite.h>
#include "tensorflow/lite/micro/micro_mutable_op_resolver.h"
#include "tensorflow/lite/micro/micro_interpreter.h"
#include "tensorflow/lite/schema/schema_generated.h"
#include "modelo.h"
#include "mbedtls/md.h"
#include <Preferences.h>
#include "secretos.h"   // CLAVE_FIRMA (lo genera 04_Pagina_web/herramientas/generar_secretos_h.py)
#include "credenciales.h"   // WIFI_SSID, WIFI_PASS, MQTT_PREFIJO, INFLUX_URL/ORG/TOKEN (no se sube a GitHub)

// Configuración

// Pines (en el Arduino IDE, placa "ESP32S3 Dev Module")
const int PIN_SDA = 38;
const int PIN_SCL = 39;
const int PIN_HUM = 4;               // base del 2N2222A (o EN del LM2596)
const int PIN_FAN = 5;               // PWM/TRIG del módulo MOSFET de los ventiladores

// true  = 2N2222A en el negativo del humidificador (HIGH = encendido)
// false = pin ON/OFF del LM2596                     (HIGH = apagado)
const bool HUM_CON_TRANSISTOR = true;

// Ventiladores
const int  FAN_FREQ    = 20000;       // el módulo MOSFET admite hasta ~20 kHz
const int  FAN_RES     = 8;           // 0..255
const int  FAN_MIN_PCT = 40;          // bajo esto los ventiladores de 2/3 cables se detienen
const unsigned long FAN_ARRANQUE_MS = 1000;   // 100 % durante 1 s al arrancar

// Banda de HR del material guardado: se guarda en la flash (Preferences) y sobrevive a cortes de luz.
// Fórmula de los umbrales (ver 07_Documentos/Materiales_HR_y_formulas):
//   consigna c = (min + max) / 2 · semiancho a = mín(1,5; (max - min) / 2) · histéresis h = mín(1; 2a/3)
//   humidificar bajo c - a hasta c - a + h · secar sobre c + a hasta c + a - h
//   Con 50-53 da los umbrales 50 / 51 / 53 / 52.
float bandaMin = 50.0, bandaMax = 53.0;           // rango recomendado del material (%HR)
char  material[17] = "original";                  // código del material (lo elige la vista admin)
float hrSecarOn = 53.0, hrSecarOff = 52.0, hrHumOn = 50.0, hrHumOff = 51.0;
const float BANDA_PROP   = 5.0;       // %HR fuera del umbral para llegar al 100 %
const float T_MIN = 17.0, T_MAX = 23.0;       // solo alarma

// Tiempos
const unsigned long MUESTRA_MS      = 10000;  // una muestra cada 10 s
const unsigned long VENTANA_HUM_MS  = 20000;  // "PWM lento" del humidificador
const unsigned long HUM_MIN_ON_MS   = 3000;   // pulsos más cortos no alcanzan a echar neblina

// WiFi + MQTT
#define USAR_MQTT true                   // publica por WiFi (y sigue saliendo todo por USB)
const char* MQTT_SERVIDOR = "broker.hivemq.com";
const int   MQTT_PUERTO   = 1883;

// InfluxDB directo desde el ESP32 (no necesita el PC encendido)
#define USAR_INFLUX true
const char* INFLUX_BUCKET   = "Camara";
const char* INFLUX_MEDICION = "Camara";
const unsigned long INFLUX_CADA_MS = 60000;   // envía en lotes cada 1 minuto
const int INFLUX_COLA_MAX = 210;              // guarda hasta 30 min (180 lecturas + 30 de estado) si se corta internet

// Vigilante de la conexión
const unsigned long VIG_REINTENTO_MS = 30000;   // sin WiFi: vuelve a conectarse cada 30 s
const unsigned long VIG_RADIO_MS     = 120000;  // 2 min sin internet: apaga y prende la radio WiFi
const unsigned long VIG_REINICIO_MS  = 600000;  // 10 min sin internet: reinicia el ESP32
const uint32_t      VIG_MAX_REINICIOS = 3;      // reinicios seguidos sin recuperar internet (después solo reintenta)
const unsigned long ESTADO_CADA_MS   = 60000;   // estado de la conexión a InfluxDB cada 1 min


Adafruit_SHT31 sht31 = Adafruit_SHT31();
WiFiClient wifiCliente;
PubSubClient mqtt(wifiCliente);
unsigned long ultimoIntentoMqtt = 0;

// Estado del vigilante
// Esta memoria sobrevive a un reinicio por programa (no a un corte de luz): así el ESP32 no olvida SINAGUA.
struct Persistente { uint32_t magia; bool humBloqueado; uint32_t reiniciosSeguidos; uint32_t segSinInternet; };
RTC_NOINIT_ATTR Persistente mem;
const uint32_t MAGIA = 0xCA3A0002;
bool reinicioPorVigilante = false;

bool wifiAntes = false, huboWifi = false, avisoInicio = true;
unsigned long sinWifiDesde = 0, sinInternetDesde = 0, ultimoReintento = 0, ultimoRadio = 0;
unsigned long ultimoInfluxOk = 0, ultimoEstado = 0, segUltimoCorte = 0;
bool avisoVuelta = false;
uint32_t cortesWifi = 0, reiniciosRadio = 0;
volatile uint8_t motivoCorte = 0;          // motivo que dio el WiFi en la última desconexión
extern int nCola;                          // lecturas esperando para InfluxDB (más abajo)

const char* motivoInicio() {               // por qué arrancó el ESP32 (para saber si se reinicia solo)
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "encendido o boton RST";
    case ESP_RST_SW:       return "reinicio por programa";
    case ESP_RST_PANIC:    return "fallo del programa";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "programa pegado (watchdog)";
    case ESP_RST_BROWNOUT: return "baja tension de la fuente";
    case ESP_RST_USB:      return "puerto USB";
    default:               return "otro";
  }
}

const char* textoMotivo(uint8_t r) {       // motivos de desconexión más comunes del WiFi
  switch (r) {
    case WIFI_REASON_BEACON_TIMEOUT:         return "dejo de oir al router (senal debil o interferencia)";
    case WIFI_REASON_NO_AP_FOUND:            return "no encuentra la red";
    case WIFI_REASON_AUTH_EXPIRE:
    case WIFI_REASON_AUTH_LEAVE:
    case WIFI_REASON_ASSOC_EXPIRE:
    case WIFI_REASON_ASSOC_LEAVE:            return "el router lo desconecto";
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_HANDSHAKE_TIMEOUT:      return "fallo la conexion con el router";
    case WIFI_REASON_AUTH_FAIL:              return "clave rechazada";
    case 0:                                  return "sin dato";
    default:                                 return "otro";
  }
}

void alEventoWiFi(WiFiEvent_t e, WiFiEventInfo_t info) {
  if (e == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) motivoCorte = info.wifi_sta_disconnected.reason;
}

String topico(const char* sufijo) { return String(MQTT_PREFIJO) + "/" + sufijo; }
bool mqttListo() { return USAR_MQTT && WiFi.status() == WL_CONNECTED && mqtt.connected(); }

// Avisos: salen por USB ("EVT,...") y, si hay MQTT, también a <prefijo>/eventos
void evt(const String& m) {
  Serial.println("EVT," + m);
  if (mqttListo()) mqtt.publish(topico("eventos").c_str(), m.c_str());
}
void evtf(const char* fmt, ...) {
  char b[260];
  va_list a; va_start(a, fmt); vsnprintf(b, sizeof(b), fmt, a); va_end(a);
  evt(String(b));
}

enum Modo { AUTO, MANUAL, PRUEBA };
Modo modo = AUTO;

bool secando = false, humidificando = false;
int  fanPct = 0;            // 0..100
int  humPct = 0;            // 0..100 (porcentaje de la ventana de 20 s)
int  fanPctAnterior = 0;
unsigned long fanArranqueHasta = 0;
unsigned long ultimaMuestra = 0;
unsigned long inicioPrueba = 0;
float tUlt = NAN, hUlt = NAN;
bool  sensorOk = false;
String entrada;
bool humBloqueado = false;  // SINAGUA: el humidificador no se enciende aunque la humedad baje
float humPrevista = NAN;    // predicción de la IA a 10 min (NAN mientras junta 31 minutos)
float humMin = NAN, humMax = NAN;   // rango de confianza 90 % de esa predicción
bool alertaSalida = false;          // la IA cree que la HR va a salir de la banda en 10 min
void estadoIA();
void estadoRed();

const char* nombreModo() {
  if (modo == AUTO) return humBloqueado ? "AUTO_SIN_AGUA" : "AUTO";
  return modo == MANUAL ? "MANUAL" : "PRUEBA";
}

// Actuadores
void setHumidificador(bool on) {
  digitalWrite(PIN_HUM, (on == HUM_CON_TRANSISTOR) ? HIGH : LOW);
}

void aplicarVentiladores() {
  int pct = constrain(fanPct, 0, 100);
  if (pct > 0 && fanPctAnterior == 0) fanArranqueHasta = millis() + FAN_ARRANQUE_MS;
  fanPctAnterior = pct;
  int pwm = (pct > 0 && millis() < fanArranqueHasta) ? 255 : map(pct, 0, 100, 0, 255);
  ledcWrite(PIN_FAN, pwm);
}

void aplicarHumidificador() {
  if (humBloqueado) { humPct = 0; setHumidificador(false); return; }   // sin agua: nunca encender
  unsigned long onMs = (unsigned long)humPct * VENTANA_HUM_MS / 100;
  if (onMs > 0 && onMs < HUM_MIN_ON_MS) onMs = HUM_MIN_ON_MS;
  setHumidificador(onMs > 0 && (millis() % VENTANA_HUM_MS) < onMs);
}

// Banda del material
Preferences prefs;

void calcularUmbrales() {
  float c = (bandaMin + bandaMax) / 2, a = min(1.5f, (bandaMax - bandaMin) / 2), hi = min(1.0f, 2 * a / 3);
  hrHumOn = c - a;  hrHumOff = c - a + hi;
  hrSecarOn = c + a; hrSecarOff = c + a - hi;
}

bool bandaValida(float mn, float mx) { return mn >= 20 && mx <= 75 && mx - mn >= 2; }

void cargarBanda() {
  prefs.begin("camara", true);
  float mn = prefs.getFloat("bmin", 50.0), mx = prefs.getFloat("bmax", 53.0);
  String m = prefs.getString("mat", "original");
  prefs.end();
  if (!bandaValida(mn, mx)) { mn = 50.0; mx = 53.0; m = "original"; }
  bandaMin = mn; bandaMax = mx;
  strlcpy(material, m.c_str(), sizeof(material));
  calcularUmbrales();
}

void guardarBanda() {
  prefs.begin("camara", false);
  prefs.putFloat("bmin", bandaMin); prefs.putFloat("bmax", bandaMax); prefs.putString("mat", material);
  prefs.end();
}

void avisarBanda() {
  evtf("Material %s: banda %.1f-%.1f %%HR. Control: humidifica bajo %.1f (hasta %.1f), seca sobre %.1f (hasta %.1f)",
       material, bandaMin, bandaMax, hrHumOn, hrHumOff, hrSecarOn, hrSecarOff);
}

// Control automático
void controlAutomatico(float h) {
  if (h > hrSecarOn) secando = true;
  else if (h < hrSecarOff) secando = false;

  if (h < hrHumOn) humidificando = true;
  else if (h >= hrHumOff) humidificando = false;

  if (secando || humBloqueado) humidificando = false;   // nunca los dos a la vez, ni sin agua

  fanPct = 0;
  if (secando) {
    float p = FAN_MIN_PCT + (h - hrSecarOff) / BANDA_PROP * (100 - FAN_MIN_PCT);   // más húmedo = más rápido
    fanPct = constrain((int)p, FAN_MIN_PCT, 100);
  }
  humPct = 0;
  if (humidificando) {
    float d = (hrHumOff - h) / BANDA_PROP * 100.0;                              // más seco = más neblina
    humPct = constrain((int)d, 15, 100);
  }
}

// Secuencia de prueba (para mostrar los actuadores)
struct Paso { unsigned long hasta; int fan; int hum; const char* texto; };
const Paso PASOS[] = {
  { 10000,   0,   0, "Todo apagado" },
  { 20000, 100,   0, "Ventiladores 100 %" },
  { 30000,  50,   0, "Ventiladores 50 %" },
  { 40000,   0,   0, "Ventiladores 0 % (deben detenerse)" },
  { 60000,   0, 100, "Humidificador encendido" },
  { 70000,   0,   0, "Humidificador apagado" },
};
const int N_PASOS = sizeof(PASOS) / sizeof(PASOS[0]);
int pasoActual = -1;

void controlPrueba() {
  unsigned long t = millis() - inicioPrueba;
  for (int i = 0; i < N_PASOS; i++) {
    if (t < PASOS[i].hasta) {
      if (i != pasoActual) {
        pasoActual = i;
        evtf("Prueba %d/%d: %s", i + 1, N_PASOS, PASOS[i].texto);
      }
      fanPct = PASOS[i].fan;
      humPct = PASOS[i].hum;
      return;
    }
  }
  modo = AUTO;
  pasoActual = -1;
  evt("Prueba terminada. Vuelve a modo AUTO");
}

// Comandos (por USB o MQTT)
void procesarComando(String c) {
  c.trim();
  c.toUpperCase();
  if (c.length() == 0) return;
  if (c == "AUTO") {
    modo = AUTO;
    evt("Modo AUTO");
  } else if (c == "PRUEBA") {
    modo = PRUEBA; inicioPrueba = millis(); pasoActual = -1;
    evt("Inicia prueba de actuadores (70 s)");
  } else if (c == "SINAGUA") {
    humBloqueado = true; humPct = 0; mem.humBloqueado = true;
    evt("Humidificador bloqueado (sin agua). El secador sigue en automatico");
  } else if (c == "CONAGUA") {
    humBloqueado = false; mem.humBloqueado = false;
    evt("Humidificador desbloqueado (con agua)");
  } else if (c == "IA") {
    estadoIA();
  } else if (c == "RED") {
    estadoRed();
  } else if (c == "DETENER") {
    modo = MANUAL; fanPct = 0; humPct = 0;
    evt("Todo detenido (modo MANUAL)");
  } else if (c.startsWith("FAN ")) {
    modo = MANUAL; fanPct = constrain(c.substring(4).toInt(), 0, 100);
    if (fanPct > 0) humPct = 0;
    evtf("Ventiladores %d %% (modo MANUAL)", fanPct);
  } else if (c.startsWith("HUM ")) {
    modo = MANUAL; humPct = constrain(c.substring(4).toInt(), 0, 100);
    if (humPct > 0) fanPct = 0;
    evtf("Humidificador %d %% (modo MANUAL)", humPct);
  } else if (c == "BANDA") {
    avisarBanda();
  } else if (c.startsWith("BANDA ")) {
    float mn = NAN, mx = NAN; char cod[17] = "";
    int n = sscanf(c.c_str() + 6, "%f %f %16s", &mn, &mx, cod);
    if (n >= 2 && bandaValida(mn, mx)) {
      String m = n == 3 ? String(cod) : String("personalizado");
      m.toLowerCase();
      for (unsigned int i = 0; i < m.length(); i++)      // solo a-z, 0-9 y _ (va dentro de JSON y de InfluxDB)
        if (!isalnum((unsigned char)m[i]) && m[i] != '_') m.setCharAt(i, '_');
      bandaMin = mn; bandaMax = mx;
      strlcpy(material, m.c_str(), sizeof(material));
      calcularUmbrales(); guardarBanda();
      secando = false; humidificando = false;          // parte de cero con los umbrales nuevos
      avisarBanda();
    } else {
      evt("BANDA invalida: use BANDA <min> <max> [material], entre 20 y 75 %HR y al menos 2 de ancho");
    }
  } else {
    evt("Comando no reconocido: " + c);
  }
}

void leerComandos() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\n' || ch == '\r') { procesarComando(entrada); entrada = ""; }
    else if (entrada.length() < 40) entrada += ch;
  }
}

// MQTT
// El broker es público: cualquiera puede publicar en /comandos. Solo se obedece lo que viene firmado
// con CLAVE_FIRMA (la tiene la página, detrás del login), con hora reciente y sin repetir.
const long FIRMA_VENTANA_S = 60;
uint64_t ultimoMsAceptado = 0;           // se pierde al reiniciar: un comando de < 60 s podría repetirse 1 vez
unsigned long ultimoAvisoRechazo = 0;

bool firmaHex(const String& msg, char out[65]) {
  uint8_t h[32];
  const mbedtls_md_info_t* info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  if (mbedtls_md_hmac(info, (const unsigned char*)CLAVE_FIRMA, strlen(CLAVE_FIRMA),
                      (const unsigned char*)msg.c_str(), msg.length(), h) != 0) return false;
  for (int i = 0; i < 32; i++) sprintf(out + 2 * i, "%02x", h[i]);
  out[64] = 0;
  return true;
}

// "<COMANDO>|<ms>|<firma hex>" -> true y deja el comando en "comando" si se puede obedecer.
bool comandoFirmadoValido(const String& msg, String& comando, const char*& motivo) {
  int b2 = msg.lastIndexOf('|'), b1 = b2 > 0 ? msg.lastIndexOf('|', b2 - 1) : -1;
  if (b1 <= 0 || msg.length() - b2 - 1 != 64) { motivo = "formato"; return false; }
  String firmado = msg.substring(0, b2), firma = msg.substring(b2 + 1);
  char calc[65];
  if (!firmaHex(firmado, calc)) { motivo = "error al calcular"; return false; }
  uint8_t dif = 0;                                     // comparación de tiempo constante
  for (int i = 0; i < 64; i++) dif |= (uint8_t)tolower(firma[i]) ^ (uint8_t)calc[i];
  if (dif) { motivo = "firma"; return false; }
  time_t ahora = time(nullptr);
  if (ahora < 1700000000) { motivo = "sin hora de internet"; return false; }
  uint64_t ms = strtoull(msg.substring(b1 + 1, b2).c_str(), nullptr, 10);
  long dif_s = (long)((int64_t)(ms / 1000) - (int64_t)ahora);
  if (dif_s > FIRMA_VENTANA_S || dif_s < -FIRMA_VENTANA_S) { motivo = "hora vieja"; return false; }
  if (ms <= ultimoMsAceptado) { motivo = "repetido"; return false; }
  ultimoMsAceptado = ms;
  comando = msg.substring(0, b1);
  return true;
}

void alRecibirMqtt(char* topic, byte* payload, unsigned int largo) {
  String txt, comando;
  for (unsigned int i = 0; i < largo && i < 120; i++) txt += (char)payload[i];
  txt.trim();
  const char* motivo = "";
  if (!comandoFirmadoValido(txt, comando, motivo)) {
    if (millis() - ultimoAvisoRechazo > 10000) {      // como mucho 1 aviso cada 10 s (para que no lo saturen)
      ultimoAvisoRechazo = millis();
      evtf("Comando MQTT rechazado (%s)", motivo);
    }
    return;
  }
  procesarComando(comando);
}

void mantenerMqtt() {
  if (!USAR_MQTT) return;
  if (WiFi.status() != WL_CONNECTED) return;          // WiFi se reconecta solo (setAutoReconnect)
  if (mqtt.connected()) { mqtt.loop(); return; }
  if (millis() - ultimoIntentoMqtt < 10000) return;   // reintenta cada 10 s sin frenar el control
  ultimoIntentoMqtt = millis();
  String id = "esp32-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  String tEstado = topico("estado");
  // "Testamento": si el ESP32 desaparece sin despedirse, el broker publica "desconectado" por él
  if (mqtt.connect(id.c_str(), tEstado.c_str(), 1, true, "desconectado")) {
    mqtt.publish(tEstado.c_str(), "conectado", true);
    mqtt.subscribe(topico("comandos").c_str());
    evtf("MQTT conectado a %s (IP %s, senal %d dBm)", MQTT_SERVIDOR, WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
  } else {
    Serial.printf("EVT,MQTT sin conexion (estado %d), reintento en 10 s\n", mqtt.state());
  }
}

void publicarMuestra(float t, float h) {
  if (!mqttListo()) return;
  char prev[96] = "null";
  if (!isnan(humPrevista))
    snprintf(prev, sizeof(prev), "%.2f,\"humedad_min\":%.2f,\"humedad_max\":%.2f,\"alerta_ia\":%d",
             humPrevista, humMin, humMax, alertaSalida ? 1 : 0);
  char json[520];
  snprintf(json, sizeof(json),
           "{\"temperatura\":%.2f,\"humedad\":%.2f,\"ventilador_pct\":%d,\"humidificador_pct\":%d,\"modo\":\"%s\",\"humedad_prevista\":%s,\"ms\":%lu,"
           "\"rssi\":%d,\"heap_kb\":%u,\"heap_bloque_kb\":%u,\"cortes_wifi\":%lu,\"cola_influx\":%d,"
           "\"banda_min\":%.1f,\"banda_max\":%.1f,\"material\":\"%s\"}",
           t, h, fanPct, humPct, nombreModo(), prev, millis(),
           (int)WiFi.RSSI(), (unsigned)(ESP.getFreeHeap() / 1024), (unsigned)(ESP.getMaxAllocHeap() / 1024),
           (unsigned long)cortesWifi, nCola, bandaMin, bandaMax, material);
  mqtt.publish(topico("datos").c_str(), json);
}

// InfluxDB (HTTPS, line protocol)
String colaInflux[INFLUX_COLA_MAX];
int nCola = 0;
unsigned long ultimoEnvioInflux = 0;
int fallosInflux = 0;

const char* nivelHumedad(float h) {      // relativo a la banda del material (con 50-53: 45 / 48 / 55)
  if (h <= bandaMin - 5) return "emergencia_baja";
  if (h <= bandaMin - 2) return "critico_bajo";
  if (h >= bandaMax + 2) return "critico_alto";
  if (h < bandaMin) return "preocupante_baja";
  if (h > bandaMax) return "preocupante_alta";
  return "optimo";
}

void encolarInflux(float t, float h) {
  if (!USAR_INFLUX) return;
  time_t ahora = time(nullptr);
  if (ahora < 1700000000) return;                 // todavía no hay hora de internet (NTP)
  if (nCola >= INFLUX_COLA_MAX) {                 // cola llena: se descarta la lectura más antigua
    for (int i = 1; i < nCola; i++) colaInflux[i - 1] = colaInflux[i];
    nCola--;
  }
  char prev[96] = "";
  if (!isnan(humPrevista))
    snprintf(prev, sizeof(prev), ",humedad_prevista=%.2f,humedad_min=%.2f,humedad_max=%.2f,alerta_ia=%di",
             humPrevista, humMin, humMax, alertaSalida ? 1 : 0);
  char linea[400];
  snprintf(linea, sizeof(linea),
           "%s,dispositivo=esp32-camara-v2,modo=%s temperatura=%.2f,humedad=%.2f,ventilador_pct=%di,humidificador_pct=%di,nivel_humedad=\"%s\""
           ",banda_min=%.1f,banda_max=%.1f,material=\"%s\"%s %lu",
           INFLUX_MEDICION, nombreModo(), t, h, fanPct, humPct, nivelHumedad(h), bandaMin, bandaMax, material, prev, (unsigned long)ahora);
  colaInflux[nCola++] = String(linea);
}

bool hayInternet() {        // MQTT conectado o InfluxDB recibió datos en los últimos 3 min
  return mqttListo() || (ultimoInfluxOk && millis() - ultimoInfluxOk < 3 * INFLUX_CADA_MS);
}

// Una línea por minuto en la medición esp32_estado (aparte de "Camara": no cambia los datos de la IA)
void encolarEstado() {
  if (!USAR_INFLUX) return;
  time_t ahora = time(nullptr);
  if (ahora < 1700000000) return;
  if (nCola >= INFLUX_COLA_MAX) {
    for (int i = 1; i < nCola; i++) colaInflux[i - 1] = colaInflux[i];
    nCola--;
  }
  bool wifi = WiFi.status() == WL_CONNECTED;
  unsigned long sinInt = sinInternetDesde ? (millis() - sinInternetDesde) / 1000 : 0;
  char linea[300];
  snprintf(linea, sizeof(linea),
           "esp32_estado,dispositivo=esp32-camara-v2 wifi=%di,internet=%di,rssi=%di,heap_libre=%lui,heap_bloque=%lui,"
           "cortes_wifi=%lui,motivo_corte=%ui,sin_internet_s=%lui,encendido_min=%lui,inicio=\"%s\" %lu",
           wifi ? 1 : 0, hayInternet() ? 1 : 0, wifi ? (int)WiFi.RSSI() : 0,
           (unsigned long)ESP.getFreeHeap(), (unsigned long)ESP.getMaxAllocHeap(), (unsigned long)cortesWifi,
           (unsigned)motivoCorte, sinInt, millis() / 60000, reinicioPorVigilante ? "vigilante" : motivoInicio(),
           (unsigned long)ahora);
  colaInflux[nCola++] = String(linea);
}

void mantenerInflux() {
  if (!USAR_INFLUX || nCola == 0 || WiFi.status() != WL_CONNECTED) return;
  if (millis() - ultimoEnvioInflux < INFLUX_CADA_MS) return;
  ultimoEnvioInflux = millis();

  String cuerpo;
  for (int i = 0; i < nCola; i++) { cuerpo += colaInflux[i]; cuerpo += '\n'; }

  WiFiClientSecure cliente;
  cliente.setInsecure();                          // prototipo: no se verifica el certificado del servidor
  cliente.setHandshakeTimeout(10);                // s: con mala señal no frena el control más de ~20 s
  HTTPClient http;
  String url = String(INFLUX_URL) + "/api/v2/write?org=" + INFLUX_ORG + "&bucket=" + INFLUX_BUCKET + "&precision=s";
  http.begin(cliente, url);
  http.setConnectTimeout(5000);
  http.setTimeout(8000);
  http.addHeader("Authorization", String("Token ") + INFLUX_TOKEN);
  http.addHeader("Content-Type", "text/plain; charset=utf-8");
  int codigo = http.POST(cuerpo);
  http.end();

  if (codigo == 204) {
    if (fallosInflux > 0) evtf("InfluxDB OK de nuevo: %d lecturas enviadas", nCola);
    else Serial.printf("EVT,InfluxDB: %d lecturas guardadas\n", nCola);
    nCola = 0;
    fallosInflux = 0;
    ultimoInfluxOk = millis();
  } else {
    fallosInflux++;
    evtf("InfluxDB no recibio los datos (codigo %d). %d lecturas en espera", codigo, nCola);
  }
}

// IA: predicción de humedad a 10 minutos (solo observa)
const int MUESTRAS_POR_MIN = 60000 / MUESTRA_MS;
const int HIST = MODELO_VENTANA + 1;          // un minuto extra para la variación del primer minuto

struct Minuto { float t, h, fan, hum; };
Minuto hist[HIST];
int nHist = 0;                                // minutos válidos seguidos (máx. HIST)
float sumT = 0, sumH = 0, sumFan = 0, sumHum = 0;
int nMin = 0, intentosMin = 0;

// Predicciones pendientes: la ranura k % 10 guarda la del minuto k hasta compararla en el minuto k + 10
float predPend[MODELO_HORIZONTE_MIN], basePend[MODELO_HORIZONTE_MIN];
float minPend[MODELO_HORIZONTE_MIN], maxPend[MODELO_HORIZONTE_MIN];
bool  hayPend[MODELO_HORIZONTE_MIN];
unsigned long minutoN = 0;
double errRed = 0, errTonto = 0;
int nEval = 0, nDentroRango = 0;     // cuántas veces lo real cayó dentro del rango de la IA

const tflite::Model* modeloIA = nullptr;
tflite::MicroInterpreter* interprete = nullptr;
TfLiteTensor* entradaIA = nullptr;
TfLiteTensor* salidaIA = nullptr;
constexpr int ARENA_BYTES = 12 * 1024;
alignas(16) uint8_t arena[ARENA_BYTES];
bool iaLista = false;

void iniciarIA() {
  modeloIA = tflite::GetModel(modelo_tflite);
  if (modeloIA->version() != TFLITE_SCHEMA_VERSION) { evt("IA: version del modelo incompatible"); return; }
  // Solo las operaciones que usa la red: la lista la escribe entrenar_modelo.py en modelo.h
  static tflite::MicroMutableOpResolver<MODELO_N_OPS> ops;
  MODELO_REGISTRAR_OPS(ops);
  static tflite::MicroInterpreter interp(modeloIA, ops, arena, ARENA_BYTES);
  interprete = &interp;
  if (interprete->AllocateTensors() != kTfLiteOk) { evt("IA: no alcanzo la memoria para el modelo"); return; }
  entradaIA = interprete->input(0);
  salidaIA = interprete->output(0);
  iaLista = true;
  evtf("IA lista: modelo de %u bytes, usa %u bytes de RAM. Primera prediccion en %d min",
       modelo_tflite_len, (unsigned)interprete->arena_used_bytes(), HIST);
}

int8_t cuantizar(float x, int j) {
  float n = (x - MODELO_MEDIA[j]) / MODELO_DESV[j];
  int q = (int)lroundf(n / entradaIA->params.scale) + entradaIA->params.zero_point;
  return (int8_t)constrain(q, -128, 127);
}

float predecir() {
  // La red se entrenó solo con la banda 50-53 (centro 51,5). Con otra banda se le entrega la HR corrida a ese
  // centro: los umbrales quedan a la misma distancia del centro y la red ve el ciclo que conoce. Con 50-53 la
  // corrección es 0. Probado con datos del 04 al 07-12 en 02_IA/probar_hr_relativa.py.
  float corrHR = 51.5f - (bandaMin + bandaMax) / 2;
  for (int i = 0; i < MODELO_VENTANA; i++) {
    const Minuto& m = hist[i + 1];
    float v[5] = { m.t, m.h + corrHR, m.fan, m.hum, m.h - hist[i].h };
    for (int j = 0; j < MODELO_VARIABLES; j++) entradaIA->data.int8[i * MODELO_VARIABLES + j] = cuantizar(v[j], j);
  }
  unsigned long t0 = micros();
  if (interprete->Invoke() != kTfLiteOk) { evt("IA: fallo la inferencia"); return NAN; }
  unsigned long us = micros() - t0;
  // La red entrega tanh (-1..1); por MODELO_ESCALA_Y queda en %HR (hasta ±4 %HR en 10 min)
  float cambio = (salidaIA->data.int8[0] - salidaIA->params.zero_point) * salidaIA->params.scale * MODELO_ESCALA_Y;
  // Rango de confianza 90 % (predicción conforme) según la situación del último minuto, y alerta de salida
  const Minuto& u = hist[HIST - 1];
  // "Cerca de un borde": a 0,5 %HR de donde el control actúa (con 50-53 da 52,5 y 50,5, los del entrenamiento)
  float bordeAlto = hrSecarOn - 0.5f, bordeBajo = hrHumOn + 0.5f;
  int g = (u.fan > 0 || u.hum > 0) ? 2 : (u.h >= bordeAlto || u.h <= bordeBajo) ? 1 : 0;
  float p = u.h + cambio;
  humMin = p - MODELO_MARGEN[g];
  humMax = p + MODELO_MARGEN[g];
  bool dentro = u.h >= bandaMin && u.h <= bandaMax;                            // banda del material (50-53 por defecto)
  bool alerta = dentro && (p > bandaMax - MODELO_ALERTA_MARGEN || p < bandaMin + MODELO_ALERTA_MARGEN);
  if (alerta && !alertaSalida)
    evtf("IA ALERTA: la humedad podria salir de %.1f-%.1f %%HR en %d min (prevista %.2f, rango %.2f a %.2f)",
         bandaMin, bandaMax, MODELO_HORIZONTE_MIN, p, humMin, humMax);
  alertaSalida = alerta;
  if (minutoN % 5 == 0)
    evtf("IA: ahora %.2f %%HR, en %d min se espera %.2f %%HR (%+.2f, rango %.2f a %.2f). Inferencia %lu us",
         u.h, MODELO_HORIZONTE_MIN, p, cambio, humMin, humMax, us);
  return p;
}

void evaluarPendiente(float hReal) {
  int k = minutoN % MODELO_HORIZONTE_MIN;
  if (!hayPend[k]) return;
  hayPend[k] = false;
  errRed += fabs(hReal - predPend[k]);
  errTonto += fabs(hReal - basePend[k]);
  if (hReal >= minPend[k] && hReal <= maxPend[k]) nDentroRango++;
  nEval++;
}

void cerrarMinuto() {
  if (nMin == 0) { nHist = 0; humPrevista = humMin = humMax = NAN; alertaSalida = false; return; }   // minuto sin lecturas: se parte de cero
  Minuto m = { sumT / nMin, sumH / nMin, sumFan / nMin, sumHum / nMin };
  sumT = sumH = sumFan = sumHum = 0; nMin = 0;
  minutoN++;

  if (nHist == HIST) { for (int i = 1; i < HIST; i++) hist[i - 1] = hist[i]; nHist--; }
  hist[nHist++] = m;
  evaluarPendiente(m.h);

  humPrevista = humMin = humMax = NAN;
  if (!iaLista || nHist < HIST) { alertaSalida = false; return; }
  humPrevista = predecir();
  if (isnan(humPrevista)) return;
  int k = minutoN % MODELO_HORIZONTE_MIN;
  predPend[k] = humPrevista; basePend[k] = m.h; minPend[k] = humMin; maxPend[k] = humMax; hayPend[k] = true;
  Serial.printf("IA,%lu,%.2f,%.2f\n", minutoN, m.h, humPrevista);
}

void registrarMinuto(bool ok, float t, float h) {
  if (ok) { sumT += t; sumH += h; sumFan += fanPct; sumHum += humPct; nMin++; }
  if (++intentosMin >= MUESTRAS_POR_MIN) { intentosMin = 0; cerrarMinuto(); }
}

void estadoIA() {
  if (!iaLista) { evt("IA: no esta activa"); return; }
  if (nHist < HIST) { evtf("IA: juntando datos, %d de %d minutos", nHist, HIST); return; }
  if (nEval == 0) { evtf("IA: prevista %.2f %%HR, aun sin predicciones comparadas", humPrevista); return; }
  evtf("IA: prevista %.2f %%HR (rango %.2f a %.2f). En %d predicciones: error red %.3f, sin cambio %.3f %%HR; "
       "lo real cayo dentro del rango el %.0f %% de las veces",
       humPrevista, humMin, humMax, nEval, errRed / nEval, errTonto / nEval, 100.0 * nDentroRango / nEval);
}

// Vigilante de la conexión
const char* calidadSenal(int rssi) { return rssi == 0 ? "sin WiFi" : rssi >= -67 ? "buena" : rssi >= -75 ? "regular" : "debil"; }

void reiniciarRadio() {                    // apaga y prende la radio WiFi (casi como reiniciar, sin perder datos)
  reiniciosRadio++;
  Serial.printf("EVT,Vigilante: %lu s sin internet, apago y prendo la radio WiFi\n", (millis() - sinInternetDesde) / 1000);
  mqtt.disconnect();
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  delay(200);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  ultimoReintento = millis();
}

void vigilarConexion() {
  if (!USAR_MQTT) return;
  unsigned long ahora = millis();

  // WiFi: anota los cortes y reintenta cada 30 s
  if (WiFi.status() == WL_CONNECTED) {
    if (sinWifiDesde && huboWifi) { segUltimoCorte = (ahora - sinWifiDesde) / 1000; avisoVuelta = true; }
    sinWifiDesde = 0;
    huboWifi = true;
  } else {
    if (!sinWifiDesde) {
      sinWifiDesde = ahora; ultimoReintento = ahora;
      if (huboWifi) {
        cortesWifi++;
        Serial.printf("EVT,Vigilante: se corto el WiFi (motivo %u: %s)\n", motivoCorte, textoMotivo(motivoCorte));
      }
    }
    if (ahora - ultimoReintento >= VIG_REINTENTO_MS) {
      ultimoReintento = ahora;
      Serial.printf("EVT,Vigilante: sin WiFi hace %lu s, reintento\n", (ahora - sinWifiDesde) / 1000);
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASS);
    }
  }

  // Avisos al panel, apenas hay MQTT
  if (mqttListo() && avisoInicio) {
    avisoInicio = false;
    if (reinicioPorVigilante)
      evtf("Vigilante: el ESP32 se reinicio tras %lu min sin internet%s", (unsigned long)mem.segSinInternet / 60,
           humBloqueado ? ". Sigue en SINAGUA" : "");
    else evtf("Inicio del ESP32: %s%s", motivoInicio(), humBloqueado ? ". Sigue en SINAGUA" : "");
    mem.segSinInternet = 0;
  }
  if (mqttListo() && avisoVuelta) {
    avisoVuelta = false;
    evtf("Vigilante: volvio el WiFi tras %lu s sin conexion (motivo %u: %s). Cortes desde el inicio: %lu",
         segUltimoCorte, motivoCorte, textoMotivo(motivoCorte), (unsigned long)cortesWifi);
  }

  // Internet: 2 min sin internet -> radio; 10 min -> reinicio (máx. 3 seguidos)
  if (hayInternet()) {
    sinInternetDesde = 0;
    mem.reiniciosSeguidos = 0;
    return;
  }
  if (!sinInternetDesde) { sinInternetDesde = ahora; ultimoRadio = ahora; }
  unsigned long t = ahora - sinInternetDesde;
  if (t >= VIG_REINICIO_MS && mem.reiniciosSeguidos < VIG_MAX_REINICIOS) {
    mem.magia = MAGIA;
    mem.humBloqueado = humBloqueado;
    mem.reiniciosSeguidos++;
    mem.segSinInternet = t / 1000;
    Serial.printf("EVT,Vigilante: %lu min sin internet, reinicio el ESP32\n", t / 60000);
    Serial.flush();
    setHumidificador(false);
    ledcWrite(PIN_FAN, 0);
    delay(100);
    ESP.restart();
  }
  if (ahora - ultimoRadio >= VIG_RADIO_MS) { ultimoRadio = ahora; reiniciarRadio(); }
}

void estadoRed() {
  int rssi = WiFi.status() == WL_CONNECTED ? (int)WiFi.RSSI() : 0;
  evtf("Red: senal %d dBm (%s), internet %s. Memoria libre %lu kB (bloque mayor %lu kB). "
       "Cortes de WiFi: %lu (ultimo motivo %u: %s). Radio reiniciada %lu veces. Encendido hace %lu min (%s)",
       rssi, calidadSenal(rssi), hayInternet() ? "si" : "no",
       (unsigned long)(ESP.getFreeHeap() / 1024), (unsigned long)(ESP.getMaxAllocHeap() / 1024),
       (unsigned long)cortesWifi, motivoCorte, textoMotivo(motivoCorte), (unsigned long)reiniciosRadio,
       millis() / 60000, reinicioPorVigilante ? "vigilante" : motivoInicio());
}

// Muestra y registro
void muestrear() {
  float t = sht31.readTemperature();
  float h = sht31.readHumidity();
  sensorOk = !isnan(t) && !isnan(h);
  if (!sensorOk) {
    evt("Error al leer el SHT31: actuadores apagados");
    sht31.begin(0x44);
    if (modo == AUTO) { fanPct = 0; humPct = 0; }
    registrarMinuto(false, t, h);
    return;
  }
  tUlt = t; hUlt = h;
  if (modo == AUTO) controlAutomatico(h);
  registrarMinuto(true, t, h);            // después del control, igual que en los CSV de entrenamiento
  if (t > T_MAX || t < T_MIN) evtf("Alarma: temperatura %.1f C fuera de %.0f-%.0f C", t, T_MIN, T_MAX);
  Serial.printf("DATA,%lu,%.2f,%.2f,%d,%d,%s\n", millis(), t, h, fanPct, humPct, nombreModo());
  publicarMuestra(t, h);
  encolarInflux(t, h);
}

void setup() {
  pinMode(PIN_HUM, OUTPUT);
  setHumidificador(false);
  ledcAttach(PIN_FAN, FAN_FREQ, FAN_RES);
  ledcWrite(PIN_FAN, 0);

  // Memoria que sobrevive a reinicios por programa: recupera SINAGUA si el reinicio no fue un encendido
  esp_reset_reason_t motivo = esp_reset_reason();
  if (motivo == ESP_RST_POWERON || mem.magia != MAGIA) {
    mem.magia = MAGIA; mem.humBloqueado = false; mem.reiniciosSeguidos = 0; mem.segSinInternet = 0;
  } else {
    humBloqueado = mem.humBloqueado;
    reinicioPorVigilante = (motivo == ESP_RST_SW && mem.segSinInternet > 0);
  }

  Serial.begin(115200);
  delay(800);
  evtf("Maqueta camara v2 iniciando (%s)", motivoInicio());

  // WiFi y MQTT primero: así, si falta el sensor, el aviso también llega al panel web
  if (USAR_MQTT) {
    WiFi.onEvent(alEventoWiFi);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASS);     // no bloquea: el control parte aunque no haya WiFi
    mqtt.setServer(MQTT_SERVIDOR, MQTT_PUERTO);
    mqtt.setCallback(alRecibirMqtt);
    mqtt.setBufferSize(768);              // la muestra con IA y banda del material pasa de 512 bytes
    mqtt.setSocketTimeout(3);
    mqtt.setKeepAlive(30);                // si el ESP32 desaparece, el broker avisa en ~45 s
    if (USAR_INFLUX) configTime(0, 0, "pool.ntp.org", "time.google.com");   // hora UTC desde internet
    evtf("Conectando a la red WiFi %s...", WIFI_SSID);
  }

  Wire.begin(PIN_SDA, PIN_SCL);
  while (!sht31.begin(0x44)) {
    evtf("No se encontro el SHT31 (revisa SDA=%d, SCL=%d, 3V3, GND). WiFi %s. Reintento en 2 s",
         PIN_SDA, PIN_SCL, WiFi.status() == WL_CONNECTED ? "conectado" : "sin conexion");
    for (int i = 0; i < 100; i++) { mantenerMqtt(); delay(20); }
  }
  evt("SHT31 OK. Modo AUTO");
  cargarBanda();
  avisarBanda();
  iniciarIA();
  Serial.println("DATA,ms,temperatura,humedad,ventilador_pct,humidificador_pct,modo");
  ultimaMuestra = millis() - MUESTRA_MS;   // primera muestra inmediata
}

void loop() {
  leerComandos();
  mantenerMqtt();
  mantenerInflux();
  vigilarConexion();
  if (millis() - ultimoEstado >= ESTADO_CADA_MS) { ultimoEstado = millis(); encolarEstado(); }
  if (modo == PRUEBA) controlPrueba();
  if (millis() - ultimaMuestra >= MUESTRA_MS) {
    ultimaMuestra += MUESTRA_MS;
    muestrear();
  }
  aplicarVentiladores();
  aplicarHumidificador();
  delay(20);
}