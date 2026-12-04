import { test } from "node:test";
import assert from "node:assert/strict";
import { validarRango, medianocheChile } from "./rango.js";

const AHORA = Date.parse("2026-11-30T05:00:00Z");   // 30-11 02:00 en Chile
const iso = (ms) => new Date(ms).toISOString();

test("un día normal de noviembre (UTC-3)", () => {
  const r = validarRango("2026-11-29", "2026-11-29", "1h", AHORA);
  assert.equal(r.ok, true);
  assert.equal(iso(r.inicio), "2026-11-29T03:00:00.000Z");
  assert.equal(iso(r.fin), "2026-11-30T03:00:00.000Z");
  assert.equal(r.filas, 24);
});

test("hoy termina en este momento, no a medianoche", () => {
  const r = validarRango("2026-11-30", "2026-11-30", "1h", AHORA);
  assert.equal(r.fin, AHORA);
});

test("fin del horario de verano (5-4-2026): el día dura 25 h", () => {
  assert.equal(iso(medianocheChile("2026-04-04")), "2026-04-04T03:00:00.000Z");
  assert.equal(iso(medianocheChile("2026-04-05")), "2026-04-05T04:00:00.000Z");
  const r = validarRango("2026-04-04", "2026-04-04", "1h", Date.parse("2026-04-10T12:00:00Z"), { diasAtras: 9999 });
  assert.equal(r.filas, 25);
});

test("fechas al revés → error", () => {
  const r = validarRango("2026-11-29", "2026-11-28", "1h", AHORA);
  assert.equal(r.ok, false);
  assert.match(r.error, /después/);
});

test("más de 30 días atrás → error", () => {
  assert.equal(validarRango("2026-10-30", "2026-11-01", "1h", AHORA).ok, false);
  assert.equal(validarRango("2026-10-31", "2026-11-01", "1h", AHORA).ok, true);
});

test("intervalo que no existe → error", () => {
  assert.equal(validarRango("2026-11-29", "2026-11-29", "7m", AHORA).ok, false);
});

test("fecha mal escrita → error", () => {
  assert.equal(validarRango("29-11-2026", "2026-11-29", "1h", AHORA).ok, false);
});

test("1 min durante 30 días pasa (≤ 50 000 filas), pero no en una sola consulta de 5 000", () => {
  assert.equal(validarRango("2026-10-31", "2026-11-30", "1m", AHORA).ok, true);
  const r = validarRango("2026-10-31", "2026-11-30", "1m", AHORA, { maxFilas: 5000 });
  assert.equal(r.ok, false);
  assert.match(r.error, /por partes/);
});
