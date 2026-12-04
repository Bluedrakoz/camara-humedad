import { test } from "node:test";
import assert from "node:assert/strict";
import { condiciones, decidir, CONFIRMAR_MS, CADA_MS } from "./alertas.js";
import { comando, atenderTelegram } from "../api/telegram.js";
import { revisar } from "../../alertas/worker.js";
import { textoEstado } from "./mensaje.js";

const T0 = Date.parse("2026-12-03T18:00:00Z");      // 15:00 en Chile
const MIN = 60000;
const lect = (o) => ({ t: T0, temp: 21, hum: 51, bmin: 50, bmax: 53, material: "original", ...o });

function kvFalso(inicial = {}) {
  const m = new Map(Object.entries(inicial));
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}

test("condiciones: humedad fuera de banda, temperatura y ESP32 sin datos", () => {
  assert.deepEqual(Object.keys(condiciones(lect({}), T0)), []);
  assert.equal(condiciones(lect({ hum: 54.2 }), T0).hr.lado, "sobre");
  assert.equal(condiciones(lect({ hum: 44, bmin: 45, bmax: 55 }), T0).hr.lado, "bajo");
  assert.ok(condiciones(lect({ temp: 26.4 }), T0).temp);
  assert.ok(condiciones(lect({ temp: 14 }), T0).temp);
  const sin = condiciones(lect({ hum: 60 }), T0 + 11 * MIN);       // datos viejos: solo "sin datos"
  assert.deepEqual(Object.keys(sin), ["esp"]);
  assert.deepEqual(condiciones(null, T0), { esp: { desde: null } });
});

test("decidir: espera 3 min, avisa, recuerda cada 10 min y avisa cuando se arregla", () => {
  const c = condiciones(lect({ hum: 54.2 }), T0);
  let r = decidir({}, c, T0);                                    // recién empieza: todavía no avisa
  assert.equal(r.mensajes.length, 0); assert.equal(r.cambio, true);
  r = decidir(r.estado, c, T0 + 2 * MIN);                         // 2 min: tampoco (y no hay que guardar)
  assert.equal(r.mensajes.length, 0); assert.equal(r.cambio, false);
  r = decidir(r.estado, c, T0 + CONFIRMAR_MS);                    // 3 min: primer aviso
  assert.match(r.mensajes[0], /ALERTA: la humedad está en 54,2 %, sobre la banda \(Colección de precisión \(ASHRAE clase AA\): 50–53 %\)/);
  assert.match(r.mensajes.at(-1), /\/silenciar/);
  const avisado = r.estado.hr.avisado;
  r = decidir(r.estado, c, avisado + CADA_MS - MIN);              // 9 min después: nada
  assert.equal(r.mensajes.length, 0);
  r = decidir(r.estado, condiciones(lect({ hum: 54.6 }), T0), avisado + CADA_MS);   // 10 min: recordatorio
  assert.match(r.mensajes[0], /Sigue la humedad fuera de rango: 54,6 %/);
  r = decidir(r.estado, {}, avisado + CADA_MS + 5 * MIN);         // se arregló
  assert.match(r.mensajes[0], /volvió a su banda \(duró 18 min\)/);
  assert.deepEqual(r.estado, {});
});

test("decidir: un salto corto (abrir la tapa 2 min) no avisa nada", () => {
  let r = decidir({}, condiciones(lect({ hum: 58 }), T0), T0);
  r = decidir(r.estado, {}, T0 + 2 * MIN);
  assert.equal(r.mensajes.length, 0);
  assert.deepEqual(r.estado, {});
});

test("decidir: ESP32 sin datos avisa al tiro y dice desde cuándo", () => {
  const r = decidir({}, condiciones(lect({}), T0 + 25 * MIN), T0 + 25 * MIN);
  assert.match(r.mensajes[0], /el ESP32 no manda datos desde las 15:00 del 03-12 \(hace 25 min\)/);
});

test("mensaje de /estado: temperatura preocupante", () => {
  assert.match(textoEstado(lect({ temp: 26.4 }), { color: "verde", texto: "bien" }, true, T0), /26,4 °C \(⚠️ preocupante: fuera de 15–25 °C\)/);
  assert.doesNotMatch(textoEstado(lect({}), { color: "verde", texto: "bien" }, true, T0), /preocupante/);
});

test("comandos: /silenciar, /silenciar 2, /avisos y /alertas", async () => {
  const env = { ESTADO: kvFalso(), TG_PERMITIDOS: "111" };
  assert.match(await comando("/silenciar", 111, env, T0), /hasta que escribas \/avisos/);
  assert.ok(JSON.parse(env.ESTADO.m.get("tg_avisos"))["111"].silencioHasta > 8e15);
  assert.match(await comando("/silenciar 2", 111, env, T0), /por 2 h/);
  assert.equal(JSON.parse(env.ESTADO.m.get("tg_avisos"))["111"].silencioHasta, T0 + 2 * 3600000);
  assert.match(await comando("/alertas", 111, env, T0), /Sin alertas activas[\s\S]*silenciados hasta/);
  assert.match(await comando("/avisos", 111, env, T0), /Avisos activados/);
  assert.deepEqual(JSON.parse(env.ESTADO.m.get("tg_avisos")), {});
  assert.equal(await comando("estado", 111, env, T0), null);       // no es comando de avisos
});

test("comandos de administración: solo el dueño aprueba solicitudes", async () => {
  const env = { ESTADO: kvFalso({ tg_solicitudes: JSON.stringify({ 222: { nombre: "Seba", usuario: "seba_g", t: T0 } }) }), TG_PERMITIDOS: "111" };
  assert.match(await comando("/solicitudes", 222, env, T0), /solo para el administrador/);
  assert.match(await comando("/solicitudes", 111, env, T0), /Seba \(@seba_g\)[\s\S]*\/autorizar_222/);
  assert.match(await comando("/autorizar_222", 111, env, T0), /Autorizado: Seba/);
  assert.deepEqual(Object.keys(JSON.parse(env.ESTADO.m.get("tg_permitidos"))), ["222"]);
  assert.deepEqual(JSON.parse(env.ESTADO.m.get("tg_solicitudes")), {});
  // ya autorizado: recibe el estado
  const r = await atenderTelegram({ message: { chat: { id: 222, type: "private" }, text: "/estado" } }, env,
    { ahora: T0, leer: async () => ({ lectura: lect({}), silica: { color: "verde", texto: "bien" }, enLinea: true }) });
  assert.match(r.text, /Humedad: 51,0 %/);
  assert.match(await comando("/autorizados", 111, env, T0), /\/quitar_222/);
  assert.match(await comando("/quitar_222", 111, env, T0), /Quitado: Seba/);
  assert.deepEqual(JSON.parse(env.ESTADO.m.get("tg_permitidos")), {});
});

test("vigilante: manda a los no silenciados, respeta la pausa general y guarda lo avisado", async () => {
  const kv = kvFalso({ tg_permitidos: JSON.stringify({ 222: {}, 333: {} }), tg_avisos: JSON.stringify({ 333: { silencioHasta: 9e15 } }) });
  const env = { ESTADO: kv, TG_PERMITIDOS: "111" };
  const enviados = [];
  const deps = { leer: async () => null, enviar: async (e, chat, txt) => enviados.push([chat, txt]) };
  await revisar(env, T0, deps);                                   // sin datos en 24 h: alerta inmediata
  assert.deepEqual(enviados.map((e) => e[0]).sort(), ["111", "222"]);
  assert.match(enviados[0][1], /no manda datos hace más de 24 h/);
  await revisar(env, T0 + 2 * MIN, deps);                         // 2 min después: no repite
  assert.equal(enviados.length, 2);
  kv.m.set("avisos_pausa_hasta", String(T0 + 3600000));          // pausa general
  await revisar(env, T0 + 12 * MIN, deps);
  assert.equal(enviados.length, 2);
  assert.ok(JSON.parse(kv.m.get("alertas_estado")).esp);
});
