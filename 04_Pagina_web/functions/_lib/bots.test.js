import { test } from "node:test";
import assert from "node:assert/strict";
import { respuesta, tipoPregunta } from "./bots.js";
import { firmaMetaValida, mensajesEntrantes, puedeResponder } from "./whatsapp.js";
import { hmacHex } from "./seguridad.js";
import { atenderTelegram, onRequestPost as telegramPost } from "../api/telegram.js";
import { atenderWhatsApp, onRequestGet as whatsappGet } from "../api/whatsapp.js";

const AHORA = Date.parse("2026-11-30T04:45:00Z");
const DATOS = {
  lectura: { t: AHORA - 20000, temp: 22.6, hum: 51.9 },
  silica: { color: "rojo", texto: "cambiarla (último secado 95 min)" },
  enLinea: true,
};

test("qué preguntan", () => {
  assert.equal(tipoPregunta("/start"), "ayuda");
  assert.equal(tipoPregunta("Hola!"), "ayuda");
  assert.equal(tipoPregunta("Sílica"), "silica");
  assert.equal(tipoPregunta("/silica@camara_bot"), "silica");
  assert.equal(tipoPregunta("estado"), "estado");
  assert.equal(tipoPregunta("cualquier cosa"), "estado");
});

test("respuestas", () => {
  assert.match(respuesta("estado", DATOS, AHORA), /Humedad: 51,9 %/);
  const s = respuesta("silica", DATOS, AHORA);
  assert.match(s, /🔴 cambiarla/);
  assert.match(s, /Hay que cambiarla/);
  assert.doesNotMatch(s, /Humedad/);
  const a = respuesta("/start", DATOS, AHORA);
  assert.match(a, /Escríbeme/);
  assert.match(a, /Humedad: 51,9 %/);
  assert.match(respuesta("estado", null, AHORA), /No pude leer los datos/);
});

test("firma de Meta: correcta pasa, cambiada o sin clave no", async () => {
  const cuerpo = JSON.stringify({ entry: [] });
  const firma = "sha256=" + (await hmacHex("clave-app", cuerpo));
  assert.equal(await firmaMetaValida("clave-app", cuerpo, firma), true);
  assert.equal(await firmaMetaValida("clave-app", cuerpo + " ", firma), false);
  assert.equal(await firmaMetaValida("otra", cuerpo, firma), false);
  assert.equal(await firmaMetaValida("", cuerpo, firma), false);
  assert.equal(await firmaMetaValida("clave-app", cuerpo, null), false);
});

const aviso = (texto, de = "56912345678", phone = "111") => ({
  entry: [{ changes: [{ value: { metadata: { phone_number_id: phone },
    messages: [{ id: "wamid.1", from: de, type: "text", text: { body: texto } }] } }] }],
});

test("lee los mensajes del aviso y no los de 'entregado'", () => {
  assert.deepEqual(mensajesEntrantes(aviso("estado")), [{ id: "wamid.1", de: "56912345678", texto: "estado", phoneId: "111" }]);
  assert.deepEqual(mensajesEntrantes({ entry: [{ changes: [{ value: { statuses: [{ status: "read" }] } }] }] }), []);
});

function kvFalso() {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
}

test("antispam: 1 respuesta cada 10 s por número", async () => {
  const kv = kvFalso();
  assert.equal(await puedeResponder(kv, "569", AHORA), true);
  assert.equal(await puedeResponder(kv, "569", AHORA + 3000), false);
  assert.equal(await puedeResponder(kv, "568", AHORA + 3000), true);
  assert.equal(await puedeResponder(kv, "569", AHORA + 10001), true);
});

test("WhatsApp contesta al que escribe, una vez, y solo a su número de bot", async () => {
  const enviados = [];
  const env = { ESTADO: kvFalso(), WA_PHONE_ID: "111" };
  const deps = { ahora: AHORA, leer: async () => DATOS, enviar: async (e, para, texto) => enviados.push({ para, texto }) };
  assert.equal(await atenderWhatsApp(aviso("sílica"), env, deps), 1);
  assert.equal(enviados[0].para, "56912345678");
  assert.match(enviados[0].texto, /Sílica/);
  assert.equal(await atenderWhatsApp(aviso("estado"), env, deps), 0);            // antispam
  assert.equal(await atenderWhatsApp(aviso("estado", "569999", "222"), env, deps), 0);   // otro número de bot
});

test("WhatsApp: verificación del webhook", async () => {
  const env = { WA_VERIFY: "palabra-secreta" };
  const ok = whatsappGet({ env, request: new Request("https://x/api/whatsapp?hub.mode=subscribe&hub.verify_token=palabra-secreta&hub.challenge=42") });
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "42");
  const mal = whatsappGet({ env, request: new Request("https://x/api/whatsapp?hub.mode=subscribe&hub.verify_token=otra&hub.challenge=42") });
  assert.equal(mal.status, 403);
});

test("Telegram: solo chats permitidos; los demás quedan como solicitud", async () => {
  const kv = kvFalso();
  const env = { TG_PERMITIDOS: "123, 456", ESTADO: kv };
  let leidas = 0;
  const deps = { ahora: AHORA, leer: async () => { leidas++; return DATOS; } };
  const r = await atenderTelegram({ message: { chat: { id: 456, type: "private" }, text: "/estado" } }, env, deps);
  assert.equal(r.method, "sendMessage");
  assert.equal(r.chat_id, 456);
  assert.match(r.text, /Humedad: 51,9 %/);
  const otro = await atenderTelegram({ message: { chat: { id: 789, type: "private" }, from: { first_name: "Seba", username: "seba_g" }, text: "hola" } }, env, deps);
  assert.match(otro.text, /es privado/);
  assert.doesNotMatch(otro.text, /Humedad/);
  await kv.put("tg_solicitudes", JSON.stringify({ 555: { nombre: "Viejo", usuario: "", t: AHORA - 8 * 86400000 } }));
  await atenderTelegram({ message: { chat: { id: 789, type: "private" }, from: { first_name: "Seba", username: "seba_g" }, text: "hola" } }, env, deps);
  assert.deepEqual(JSON.parse(await kv.get("tg_solicitudes")), { 789: { nombre: "Seba", usuario: "seba_g", t: AHORA } });   // la vieja se borra
  assert.equal(leidas, 1);                                                      // a un no autorizado no se le leen datos
  assert.equal(await atenderTelegram({ message: { chat: { id: -100, type: "group" }, text: "x" } }, env, deps), null);
  // autorizado después (lista del KV): ya recibe los datos
  await kv.put("tg_permitidos", JSON.stringify({ 789: { nombre: "Seba" } }));
  const ya = await atenderTelegram({ message: { chat: { id: 789, type: "private" }, text: "/estado" } }, env, deps);
  assert.match(ya.text, /Humedad: 51,9 %/);
});

test("Telegram: sin la cabecera secreta, 403", async () => {
  const env = { TG_SECRETO: "s3creto", TG_PERMITIDOS: "1" };
  const req = (h) => new Request("https://x/api/telegram", { method: "POST", headers: h, body: "{}" });
  assert.equal((await telegramPost({ env, request: req({}) })).status, 403);
  assert.equal((await telegramPost({ env, request: req({ "X-Telegram-Bot-Api-Secret-Token": "otro" }) })).status, 403);
  assert.equal((await telegramPost({ env: {}, request: req({ "X-Telegram-Bot-Api-Secret-Token": "" }) })).status, 403);
  assert.equal((await telegramPost({ env, request: req({ "X-Telegram-Bot-Api-Secret-Token": "s3creto" }) })).status, 200);
});
