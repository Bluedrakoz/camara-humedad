// WhatsApp (API oficial de Meta, "Cloud API"): firma de los avisos de Meta, mensajes que llegan y respuesta.
import { hmacHex, igualSeguro } from "./seguridad.js";

// Meta firma cada aviso con la "clave secreta de la app": cabecera X-Hub-Signature-256 = "sha256=<hex>".
export async function firmaMetaValida(appSecret, cuerpo, cabecera) {
  if (!appSecret || typeof cabecera !== "string" || !cabecera.startsWith("sha256=")) return false;
  return igualSeguro(cabecera.slice(7).toLowerCase(), await hmacHex(appSecret, cuerpo));
}

// Los mensajes de personas dentro del aviso (los avisos de "entregado" o "leído" no traen mensajes).
export function mensajesEntrantes(cuerpo) {
  const out = [];
  for (const e of cuerpo?.entry || []) {
    for (const c of e?.changes || []) {
      const v = c?.value || {};
      for (const m of v.messages || []) {
        if (!m?.from) continue;
        const texto = m.type === "text" ? m.text?.body : m.type === "button" ? m.button?.text
          : m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
        out.push({ id: m.id, de: String(m.from), texto: texto || "", phoneId: v.metadata?.phone_number_id ?? null });
      }
    }
  }
  return out;
}

// Avisos de entrega de lo que mandó el bot (enviado, entregado, leído o fallido, con el motivo).
export function estadosEntrega(cuerpo) {
  const out = [];
  for (const e of cuerpo?.entry || []) {
    for (const c of e?.changes || []) {
      for (const s of c?.value?.statuses || []) {
        const err = (s.errors || [])[0];
        out.push({ estado: s.status, error: err ? `${err.code} ${err.title || ""} ${err.error_data?.details || ""}`.trim() : null });
      }
    }
  }
  return out;
}

// Antispam: máximo 1 respuesta cada 10 s por número (se guarda en el KV ESTADO; dura 60 s, el mínimo de KV).
export async function puedeResponder(kv, numero, ahoraMs, ventanaMs = 10000) {
  if (!kv) return true;
  const clave = `wa_ultimo:${numero}`;
  const ultimo = Number(await kv.get(clave)) || 0;
  if (ahoraMs - ultimo < ventanaMs) return false;
  await kv.put(clave, String(ahoraMs), { expirationTtl: 60 });
  return true;
}

export async function enviarWhatsApp(env, para, texto, f = fetch) {
  const url = `https://graph.facebook.com/${env.WA_VERSION || "v25.0"}/${env.WA_PHONE_ID}/messages`;
  const r = await f(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "text", text: { preview_url: false, body: texto } }),
  });
  if (!r.ok) console.log("WhatsApp no envió:", r.status, (await r.text()).slice(0, 300));
  return r.ok;
}
