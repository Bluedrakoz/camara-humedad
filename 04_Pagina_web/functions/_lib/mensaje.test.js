import { test } from "node:test";
import assert from "node:assert/strict";
import { textoEstado } from "./mensaje.js";

const AHORA = Date.parse("2026-11-30T04:45:00Z");           // 01:45 en Chile (UTC-3 en verano)
const verde = { color: "verde", texto: "bien (último secado 6 min)" };

test("mensaje con el ESP32 en línea", () => {
  const m = textoEstado({ t: AHORA - 20000, temp: 22.6, hum: 51.9 }, verde, true, AHORA);
  assert.match(m, /30-11 01:45/);
  assert.match(m, /Humedad: 51,9 % \(óptimo 50–53 %\)/);
  assert.match(m, /Temperatura: 22,6 °C/);
  assert.match(m, /🟢 Sílica: bien \(último secado 6 min\)/);
  assert.match(m, /ESP32 en línea/);
});

test("humedad alta lo dice", () => {
  assert.match(textoEstado({ t: AHORA, temp: 23, hum: 54.2 }, verde, true, AHORA), /54,2 % \(alta; óptimo 50–53 %\)/);
});

test("ESP32 sin conexión dice desde cuándo", () => {
  const m = textoEstado({ t: Date.parse("2026-11-30T04:20:00Z"), temp: 22.6, hum: 51.9 }, verde, false, AHORA);
  assert.match(m, /sin conexión desde 30-11 01:20/);
});

test("con rango de la IA lo muestra, y la alerta si la hay", () => {
  const l = { t: AHORA, temp: 22.6, hum: 52.6, pmin: 52.81, pmax: 53.62, alerta: 1 };
  const m = textoEstado(l, verde, true, AHORA);
  assert.match(m, /En 10 min \(IA\): entre 52,8 y 53,6 %/);
  assert.match(m, /podría salir de 50–53 %/);
  const sin = textoEstado({ ...l, alerta: 0 }, verde, true, AHORA);
  assert.doesNotMatch(sin, /podría salir/);
  assert.doesNotMatch(textoEstado({ t: AHORA, temp: 22, hum: 51 }, verde, true, AHORA), /En 10 min/);
});

test("sin ninguna lectura", () => {
  assert.match(textoEstado(null, { color: "sin_datos", texto: "sin datos" }, false, AHORA), /Sin datos de la cámara/);
});
