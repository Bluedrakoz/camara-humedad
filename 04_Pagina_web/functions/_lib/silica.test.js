import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ciclosSecado, semaforoSilica } from "./silica.js";

// Datos reales (max por minuto) bajados de InfluxDB.
const real = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf-8"));
const MIN = 60000;

// Tapa abierta: 30 min quieta, salto de 52,3 a 57,3 % y ventiladores prendidos `largo` min, luego 10 min apagados.
function apertura(largo) {
  const f = [], t0 = Date.UTC(2026, 10, 30, 3, 0);
  for (let i = 0; i < 30; i++) f.push({ t: t0 + i * MIN, hum: 52.3, fan: 0 });
  for (let i = 0; i < largo; i++) f.push({ t: t0 + (30 + i) * MIN, hum: 57.3 - 4.4 * i / largo, fan: 100 - 50 * i / largo });
  for (let i = 0; i < 10; i++) f.push({ t: t0 + (30 + largo + i) * MIN, hum: 52.0, fan: 0 });
  return f;
}

test("26-11 tarde (sílica nueva, secados de 4 a 13 min) → verde", () => {
  assert.equal(semaforoSilica(real("verde_2611")).color, "verde");
});

test("29-11 tarde (secados de 57 y 47 min) → amarillo", () => {
  const s = semaforoSilica(real("amarillo_2911"));
  assert.equal(s.color, "amarillo");
  assert.ok(s.ultimoCicloMin >= 45 && s.ultimoCicloMin <= 50, `último ciclo ${s.ultimoCicloMin}`);
});

test("29-11 noche a 30-11 01:35 (secando hace más de 2 h) → rojo", () => {
  const s = semaforoSilica(real("rojo_3011"));
  assert.equal(s.color, "rojo");
  assert.ok(s.cicloActualMin > 120, `ciclo actual ${s.cicloActualMin}`);
});

test("tapa abierta: el ciclo de 65 min es apertura y no pone rojo", () => {
  const f = apertura(65);
  const c = ciclosSecado(f);
  assert.equal(c.length, 1);
  assert.equal(c[0].apertura, true);
  assert.equal(semaforoSilica(f).color, "verde");
});

test("tapa abierta pero secando más de 120 min → cuenta igual (rojo)", () => {
  assert.equal(semaforoSilica(apertura(130)).color, "rojo");
});

test("un hueco de datos de más de 2 min corta el ciclo", () => {
  const t0 = Date.UTC(2026, 10, 30, 3, 0);
  const f = [0, 1, 2, 10, 11].map((m) => ({ t: t0 + m * MIN, hum: 53, fan: 50 }));
  assert.equal(ciclosSecado(f).length, 2);
});

test("sílica cambiada (30-11 01:36): ignora los ciclos de antes → verde", () => {
  const s = semaforoSilica(real("rojo_3011"), { cambioMs: Date.parse("2026-11-30T04:36:00Z") });
  assert.equal(s.color, "verde");
  assert.match(s.texto, /cambiada/);
});

test("sílica cambiada pero después vuelve a secar 70 min → rojo", () => {
  const f = apertura(0).slice(0, 30);   // 30 min quieta desde 03:00
  for (let i = 0; i < 70; i++) f.push({ t: f[29].t + (i + 1) * MIN, hum: 53 - i / 70, fan: 45 });
  assert.equal(semaforoSilica(f, { cambioMs: f[0].t }).color, "rojo");
});

test("secando hace pocos minutos (sin secados antes) → lo dice, no «sin secados recientes»", () => {
  const f = apertura(0).slice(0, 30);
  for (let i = 0; i < 5; i++) f.push({ t: f[29].t + (i + 1) * MIN, hum: 53 - i / 10, fan: 65 });
  const s = semaforoSilica(f, { cambioMs: f[0].t });
  assert.equal(s.color, "verde");
  assert.match(s.texto, /secando hace 5 min/);
});

test("sin filas → sin_datos", () => {
  assert.equal(semaforoSilica([]).color, "sin_datos");
});
