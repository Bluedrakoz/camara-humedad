import { test } from "node:test";
import assert from "node:assert/strict";
import { listaMateriales, codigoDe, validarMaterial, tempPreocupante, rangoTemp, MATERIALES, comandoBanda,
  SILICA, bolsasSilica, gramosSilica, pisoConGramos, umbrales } from "../../public/materiales.js";
import { onRequestGet, onRequestPost, onRequestDelete } from "../api/admin/materiales.js";
import { infoMaterial } from "./materiales_kv.js";
import { textoEstado } from "./mensaje.js";
import { condiciones } from "./alertas.js";
import { comandoPermitido } from "./seguridad.js";

function kvFalso() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}
const pedir = (cuerpo, method = "POST") => new Request("https://x/api/admin/materiales", { method, body: JSON.stringify(cuerpo) });

test("cada material trae temperatura recomendada y su fuente", () => {
  for (const m of MATERIALES) {
    assert.ok(Number.isFinite(m.tmin) && Number.isFinite(m.tmax) && m.tmin < m.tmax, m.id);
    assert.ok(m.tfuente, m.id);
  }
  const foto = MATERIALES.find((m) => m.id === "fotografias");
  assert.equal(rangoTemp(foto), "10–18 °C");
  assert.equal(tempPreocupante(19, foto), true);
  assert.equal(tempPreocupante(19, MATERIALES.find((m) => m.id === "madera")), false);
  assert.equal(tempPreocupante(26, null), true);                    // sin material: 15–25 °C
  assert.equal(tempPreocupante(25.04, null), false);                // se ve "25,0": no es preocupante
});

test("código para el ESP32 a partir del nombre", () => {
  assert.equal(codigoDe("Monedas de plata"), "monedas_de_plata");
  assert.equal(codigoDe("Vidrio Ñuble (siglo XIX)"), "vidrio_nuble_sig");
  assert.ok(comandoPermitido(comandoBanda({ id: codigoDe("Monedas de plata"), min: 30.5, max: 40 })));
});

test("validación de un material", () => {
  assert.equal(validarMaterial({ nombre: "X", min: 30, max: 40, tmin: 15, tmax: 25 }), null);
  assert.match(validarMaterial({ nombre: "", min: 30, max: 40, tmin: 15, tmax: 25 }), /nombre/);
  assert.match(validarMaterial({ nombre: "X", min: 30, max: 31, tmin: 15, tmax: 25 }), /2 de ancho/);
  assert.match(validarMaterial({ nombre: "X", min: 30, max: 40, tmin: 25, tmax: 15 }), /temperatura/);
});

test("vista admin: editar, agregar y volver a la fuente", async () => {
  const env = { ESTADO: kvFalso() };
  let r = await (await onRequestPost({ env, request: pedir({ id: "metales", nombre: "Metales estables", min: 30, max: 38, tmin: 15, tmax: 25 }) })).json();
  assert.equal(r.id, "metales");
  const ed = r.lista.find((m) => m.id === "metales");
  assert.deepEqual([ed.min, ed.max, ed.editado], [30, 38, true]);
  assert.match(ed.fuente, /NPS/);                                    // conserva la fuente original

  r = await (await onRequestPost({ env, request: pedir({ nombre: "Monedas de plata", min: 30, max: 40, tmin: 15, tmax: 22 }) })).json();
  assert.equal(r.id, "monedas_de_plata");
  assert.equal(r.lista.at(-1).nuevo, true);
  assert.equal((await infoMaterial(env, "monedas_de_plata")).tmax, 22);

  const mal = await onRequestPost({ env, request: pedir({ nombre: "Malo", min: 10, max: 90, tmin: 15, tmax: 25 }) });
  assert.equal(mal.status, 400);

  r = await (await onRequestDelete({ env, request: pedir({ id: "metales" }, "DELETE") })).json();
  assert.equal(r.lista.find((m) => m.id === "metales").max, 35);    // volvió a 25–35
  r = await (await onRequestGet({ env })).json();
  assert.equal(r.lista.filter((m) => m.nuevo).length, 1);
});

test("/estado y las alertas usan la temperatura del material", async () => {
  const env = { ESTADO: kvFalso() };
  const foto = await infoMaterial(env, "fotografias");
  const T0 = Date.parse("2026-12-04T15:00:00Z");
  const l = { t: T0, temp: 19.5, hum: 35, bmin: 30, bmax: 40, material: "fotografias" };
  assert.match(textoEstado(l, { color: "verde", texto: "bien" }, true, T0, foto), /19,5 °C \(⚠️ preocupante: fuera de 10–18 °C\)/);
  assert.match(textoEstado({ ...l, temp: 16 }, { color: "verde", texto: "bien" }, true, T0, foto), /16,0 °C \(recomendado 10–18 °C\)/);
  assert.equal(condiciones(l, T0, foto).temp.rango, "10–18 °C");
  assert.equal(condiciones({ ...l, temp: 16 }, T0, foto).temp, undefined);
  assert.equal(listaMateriales().length, MATERIALES.length);
});

test("Fórmula 6: el modelo de sílica repite la prueba de metales", () => {
  assert.ok(Math.abs(pisoConGramos(30) - 41.4) < 0.1);              // medido: bolsa de 30 g
  assert.ok(Math.abs(pisoConGramos(86) - 37.3) < 0.1);              // medido: 30 g + 56 g
  assert.ok(pisoConGramos(1e6) > 33.5);                              // con esta sílica no baja de ~33,6 %
});

test("Fórmula 6: sílica por material", () => {
  const c = (id) => umbrales(...["min", "max"].map((k) => MATERIALES.find((m) => m.id === id)[k])).c;
  const actual = (id) => bolsasSilica(c(id)), horno = (id) => bolsasSilica(c(id), SILICA.S_HORNO);
  assert.equal(actual("pergamino"), 0);                              // 55 % > pieza 53 %: solo humidificador
  assert.equal(actual("original"), 1);
  assert.equal(actual("papel"), 1);
  assert.ok(Math.abs(gramosSilica(c("papel")) - 41) < 1);
  assert.equal(actual("plasticos"), 2);
  assert.equal(actual("fotografias"), 5);
  assert.equal(actual("metales"), Infinity);                         // centro 30 % < S: no alcanza
  assert.equal(horno("metales"), 1);
  assert.equal(gramosSilica(30, 34, 53, 0.05), Infinity);
  assert.equal(gramosSilica(34.1), Infinity);                        // más de 450 g: no cabe
});
