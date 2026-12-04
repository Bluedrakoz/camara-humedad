// Webhook de WhatsApp: responde el estado de la cámara solo cuando alguien escribe (nunca manda mensajes solo).
// GET: verificación de Meta al configurar el webhook. POST: mensajes (firmados por Meta con WA_APP_SECRET).
import { leerAhora } from "./ahora.js";
import { respuesta } from "../_lib/bots.js";
import { igualSeguro } from "../_lib/seguridad.js";
import { enviarWhatsApp, estadosEntrega, firmaMetaValida, mensajesEntrantes, puedeResponder } from "../_lib/whatsapp.js";

export function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams;
  if (q.get("hub.mode") === "subscribe" && env.WA_VERIFY && igualSeguro(q.get("hub.verify_token") || "", env.WA_VERIFY)) {
    return new Response(q.get("hub.challenge") || "", { headers: { "Content-Type": "text/plain" } });
  }
  return new Response("prohibido", { status: 403 });
}

export async function atenderWhatsApp(cuerpo, env, { ahora = Date.now(), leer = leerAhora, enviar = enviarWhatsApp } = {}) {
  const todos = mensajesEntrantes(cuerpo);
  const msgs = todos.filter((m) => !m.phoneId || !env.WA_PHONE_ID || m.phoneId === String(env.WA_PHONE_ID));
  if (todos.length > msgs.length) console.log("WhatsApp: mensaje para otro número de bot, se ignora");
  if (!msgs.length) return 0;
  let datos = null;
  try {
    datos = await leer(env, ahora);
  } catch (e) {
    console.log("WhatsApp: no se pudo leer InfluxDB", String(e).slice(0, 200));
  }
  let n = 0;
  for (const m of msgs) {
    const fin = `…${m.de.slice(-4)}`;
    if (!(await puedeResponder(env.ESTADO, m.de, ahora))) {
      console.log(`WhatsApp: ${fin} escribió de nuevo antes de 10 s, no se responde`);
      continue;
    }
    const ok = await enviar(env, m.de, respuesta(m.texto, datos, ahora));
    console.log(`WhatsApp: respuesta a ${fin} ${ok ? "aceptada por Meta" : "rechazada por Meta"}`);
    if (ok) n++;
  }
  return n;
}

export async function onRequestPost({ request, env, waitUntil }) {
  const crudo = await request.text();
  if (!(await firmaMetaValida(env.WA_APP_SECRET, crudo, request.headers.get("X-Hub-Signature-256")))) {
    return new Response("firma inválida", { status: 401 });
  }
  let cuerpo;
  try {
    cuerpo = JSON.parse(crudo);
  } catch {
    return new Response("ok");
  }
  for (const s of estadosEntrega(cuerpo)) console.log(`WhatsApp entrega: ${s.estado}${s.error ? " — " + s.error : ""}`);
  const n = mensajesEntrantes(cuerpo).length;
  if (n) console.log(`WhatsApp: llegaron ${n} mensaje(s)`);
  // Meta espera un 200 rápido; la respuesta al usuario se manda después.
  waitUntil(atenderWhatsApp(cuerpo, env).catch((e) => console.log("WhatsApp:", String(e).slice(0, 200))));
  return new Response("ok");
}
