// Prueba los webhooks de Telegram y WhatsApp contra la página local (iniciar_local.cmd) con los valores de
// prueba de .dev.vars. Uso: node herramientas/probar_bots.mjs [http://127.0.0.1:8788]
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";

const BASE = process.argv[2] || "http://127.0.0.1:8788";
const vars = Object.fromEntries(readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").split(/\r?\n/)
  .map((l) => l.match(/^(\w+)="(.*)"$/)).filter(Boolean).map((m) => [m[1], m[2]]));
let fallas = 0;
const ver = (ok, texto) => { console.log(`${ok ? "✔" : "✖"} ${texto}`); if (!ok) fallas++; };

// Telegram
const update = { update_id: 1, message: { message_id: 1, chat: { id: 1, type: "private" }, text: "/estado" } };
const tg = (h, cuerpo = update) => fetch(`${BASE}/api/telegram`, { method: "POST", headers: { "Content-Type": "application/json", ...h }, body: JSON.stringify(cuerpo) });
let r = await tg({ "X-Telegram-Bot-Api-Secret-Token": vars.TG_SECRETO });
const j = await r.json().catch(() => ({}));
ver(r.status === 200 && j.method === "sendMessage" && /Humedad: \d/.test(j.text || ""), "Telegram: chat permitido recibe el estado");
console.log("   " + (j.text || "").split("\n").join("\n   "));
r = await tg({ "X-Telegram-Bot-Api-Secret-Token": vars.TG_SECRETO }, { ...update, message: { ...update.message, text: "/silica" } });
ver(/Sílica ·/.test((await r.json().catch(() => ({}))).text || ""), "Telegram: /silica responde solo la sílica");
r = await tg({ "X-Telegram-Bot-Api-Secret-Token": vars.TG_SECRETO }, { ...update, message: { ...update.message, chat: { id: 999 } } });
ver(r.status === 200 && (await r.text()) === "ok", "Telegram: chat no permitido no recibe nada");
r = await tg({});
ver(r.status === 403, "Telegram: sin la clave del webhook → 403");

// WhatsApp
r = await fetch(`${BASE}/api/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(vars.WA_VERIFY)}&hub.challenge=12345`);
ver(r.status === 200 && (await r.text()) === "12345", "WhatsApp: verificación del webhook con la palabra correcta");
r = await fetch(`${BASE}/api/whatsapp?hub.mode=subscribe&hub.verify_token=mala&hub.challenge=12345`);
ver(r.status === 403, "WhatsApp: palabra incorrecta → 403");
const aviso = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: vars.WA_PHONE_ID },
  messages: [{ id: "wamid.prueba", from: "56900000000", type: "text", text: { body: "estado" } }] } }] }] });
const firma = "sha256=" + createHmac("sha256", vars.WA_APP_SECRET).update(aviso).digest("hex");
r = await fetch(`${BASE}/api/whatsapp`, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": firma }, body: aviso });
ver(r.status === 200, "WhatsApp: aviso firmado → 200 (en el PC el envío falla a propósito: token de prueba)");
r = await fetch(`${BASE}/api/whatsapp`, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": "sha256=00" }, body: aviso });
ver(r.status === 401, "WhatsApp: firma falsa → 401");

console.log(fallas ? `\n${fallas} prueba(s) fallaron` : "\nTodo bien");
process.exit(fallas ? 1 : 0);
