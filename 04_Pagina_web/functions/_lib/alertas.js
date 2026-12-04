// Lógica de las alertas automáticas (la corre el vigilante cada 2 min). Funciones puras: fáciles de probar.
//  - Primer aviso cuando el problema dura al menos 3 min (abrir la tapa un momento no alcanza a avisar).
//  - Mientras siga, un recordatorio cada 10 min con el valor de ahora.
//  - Cuando se arregla, un aviso de "volvió a la normalidad" con cuánto duró.
import { fechaChile } from "./mensaje.js";
import { nombreMaterial, tempPreocupante, rangoTemp } from "../../public/materiales.js";

export const CONFIRMAR_MS = 3 * 60000;
export const CADA_MS = 10 * 60000;
export const SIN_DATOS_MS = 10 * 60000;

const uno = (v) => v.toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ent = (v) => v.toLocaleString("es-CL", { maximumFractionDigits: 1 });
const hora = (ms) => fechaChile(ms).slice(6);
export function duracion(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

// lectura = la última medición en InfluxDB (o null si no hay en 24 h); info = datos del material (temperatura).
// Devuelve los problemas de ahora.
export function condiciones(lectura, ahora, info = null) {
  const c = {};
  if (!lectura || ahora - lectura.t > SIN_DATOS_MS) {
    c.esp = { desde: lectura ? lectura.t : null };
    return c;                                     // sin datos frescos no se juzga la humedad ni la temperatura
  }
  const bmin = lectura.bmin ?? 50, bmax = lectura.bmax ?? 53;
  if (lectura.hum < bmin || lectura.hum > bmax) {
    c.hr = { valor: lectura.hum, bmin, bmax, material: info?.nombre || nombreMaterial(lectura.material || "original"),
      lado: lectura.hum > bmax ? "sobre" : "bajo" };
  }
  if (tempPreocupante(lectura.temp, info)) c.temp = { valor: lectura.temp, rango: rangoTemp(info) };
  return c;
}

function texto(k, c, primero, desde, ahora) {
  if (k === "esp") {
    const cuando = c.desde ? `desde las ${hora(c.desde)} del ${fechaChile(c.desde).slice(0, 5)} (hace ${duracion(ahora - c.desde)})` : "hace más de 24 h";
    return primero ? `📡 ALERTA: el ESP32 no manda datos ${cuando}. Revisa la corriente y el WiFi de la cámara.`
      : `⏰ Sigue sin datos el ESP32 (${cuando}).`;
  }
  if (k === "hr") {
    const banda = `${c.material}: ${ent(c.bmin)}–${ent(c.bmax)} %`;
    return primero ? `💧 ALERTA: la humedad está en ${uno(c.valor)} %, ${c.lado} la banda (${banda}).`
      : `⏰ Sigue la humedad fuera de rango: ${uno(c.valor)} % (banda ${ent(c.bmin)}–${ent(c.bmax)} %), hace ${duracion(ahora - desde)}.`;
  }
  return primero ? `🌡️ ALERTA: temperatura preocupante, ${uno(c.valor)} °C (fuera de ${c.rango}, lo recomendado para el material).`
    : `⏰ Sigue la temperatura preocupante: ${uno(c.valor)} °C, hace ${duracion(ahora - desde)}.`;
}

const ARREGLADO = { esp: "📡 El ESP32 volvió a mandar datos", hr: "💧 La humedad volvió a su banda", temp: "🌡️ La temperatura volvió a su rango" };

// estado = {k: {desde, avisado}}. Devuelve los mensajes a mandar, el estado nuevo y si hay que guardarlo.
export function decidir(estado, conds, ahora) {
  const nuevo = {}, mensajes = [];
  let cambio = false;
  for (const k of ["esp", "hr", "temp"]) {
    const c = conds[k], s = estado?.[k];
    if (c) {
      const desde = s?.desde ?? (k === "esp" && c.desde ? c.desde : ahora);
      let avisado = s?.avisado ?? null;
      const yaConfirmado = ahora - desde >= (k === "esp" ? 0 : CONFIRMAR_MS);
      if (!avisado && yaConfirmado) { mensajes.push(texto(k, c, true, desde, ahora)); avisado = ahora; }
      else if (avisado && ahora - avisado >= CADA_MS) { mensajes.push(texto(k, c, false, desde, ahora)); avisado = ahora; }
      nuevo[k] = { desde, avisado };
      if (!s || s.avisado !== avisado) cambio = true;
    } else if (s) {
      if (s.avisado) mensajes.push(`✅ ${ARREGLADO[k]} (duró ${duracion(ahora - s.desde)}).`);
      cambio = true;
    }
  }
  if (mensajes.some((m) => m.includes("ALERTA"))) mensajes.push("Para no recibir estos avisos: /silenciar (o /silenciar 2 para 2 horas).");
  return { mensajes, estado: nuevo, cambio };
}
