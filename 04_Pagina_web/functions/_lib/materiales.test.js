import { test } from "node:test";
import assert from "node:assert/strict";
import { MATERIALES, umbrales, emcMadera, vidaRelativaPapel, puntoRocio, porcentajeDentro, comandoBanda } from "../../public/materiales.js";
import { comandoPermitido } from "./seguridad.js";
import { textoEstado } from "./mensaje.js";

const cerca = (a, b, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} no es ≈ ${b}`);

test("Fórmula 1: con 50–53 da los umbrales originales del ESP32", () => {
  const u = umbrales(50, 53);
  assert.deepEqual([u.humOn, u.humOff, u.secarOn, u.secarOff], [50, 51, 53, 52]);
  const m = umbrales(45, 55);                       // banda ancha: trabaja en el centro, 48,5–51,5
  assert.deepEqual([m.humOn, m.humOff, m.secarOn, m.secarOff, m.margen], [48.5, 49.5, 51.5, 50.5, 3.5]);
  const angosta = umbrales(50, 52);                 // banda de 2: semiancho 1, histéresis 0,67
  cerca(angosta.humOff, 50.67, 0.01);
});

test("Fórmula 2: humedad de equilibrio de la madera (Wood Handbook: 21 °C y 50 % → ~9,2 %)", () => {
  cerca(emcMadera(21.1, 50), 9.2, 0.1);
  cerca(emcMadera(60, 55), 8.4, 0.1);               // valor de control de la fuente (140 °F, 55 %)
  assert.ok(emcMadera(20, 60) > emcMadera(20, 40));
});

test("Fórmula 3: vida relativa del papel (1 en 20 °C y 50 %; +5 °C la acorta a la mitad aprox.)", () => {
  cerca(vidaRelativaPapel(20, 50), 1, 1e-9);
  cerca(vidaRelativaPapel(20, 25), 2, 1e-9);
  cerca(vidaRelativaPapel(25, 50), 0.5, 0.03);
});

test("Fórmula 4: punto de rocío (20 °C y 50 % → ~9,3 °C)", () => cerca(puntoRocio(20, 50), 9.26, 0.05));

test("Fórmula 5: % del tiempo dentro de la banda", () => {
  assert.equal(porcentajeDentro([{ hum: 49 }, { hum: 51 }, { hum: 52 }, { hum: 54 }], 50, 53), 50);
  assert.equal(porcentajeDentro([], 50, 53), null);
});

test("cada material da un comando BANDA que la página acepta", () => {
  const ids = new Set();
  for (const m of MATERIALES) {
    assert.ok(!ids.has(m.id)); ids.add(m.id);
    assert.ok(comandoPermitido(comandoBanda(m)), comandoBanda(m));
  }
  assert.equal(comandoPermitido("BANDA 10 90 X"), false);
  assert.equal(comandoPermitido("BANDA 50 51 X"), false);           // menos de 2 de ancho
  assert.equal(comandoPermitido("BANDA 45 55 MAL\"NOMBRE"), false);
  assert.equal(comandoPermitido("BANDA"), true);                    // solo pregunta la banda
});

test("el mensaje de los bots usa la banda y el material", () => {
  const AHORA = Date.parse("2026-12-03T15:00:00Z");
  const m = textoEstado({ t: AHORA, temp: 21, hum: 56.4, bmin: 45, bmax: 55, material: "madera" },
    { color: "verde", texto: "bien" }, true, AHORA);
  assert.match(m, /Material: Madera \(esculturas, muebles\)/);
  assert.match(m, /56,4 % \(alta; óptimo 45–55 %\)/);
});
