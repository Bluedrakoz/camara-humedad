// Webhook del bot de Telegram (privado). Contesta solo a los autorizados: el dueño (secreto TG_PERMITIDOS) y los
// que el dueño aprueba con /autorizar (quedan en el KV "tg_permitidos"; no hay que publicar la página de nuevo).
// Telegram manda TG_SECRETO en la cabecera X-Telegram-Bot-Api-Secret-Token (se fija al registrar el webhook).
// Las respuestas van en la misma contestación del webhook (sendMessage). TG_TOKEN solo se usa para avisarle a
// alguien que fue autorizado (mensaje a otro chat).
import { leerAhora } from "./ahora.js";
import { respuesta } from "../_lib/bots.js";
import { igualSeguro } from "../_lib/seguridad.js";
import { fechaChile } from "../_lib/mensaje.js";
import { PARA_SIEMPRE, autorizados, esDueno, permitidosExtra, silencios, solicitudes, estadoAlertas, pausaGeneral,
  enviarTelegram } from "../_lib/avisos.js";

const SOLICITUD_DIAS = 7;
const guardar = (env, clave, valor) => env.ESTADO.put(clave, JSON.stringify(valor));
const nombreDe = (d) => (d?.nombre || "sin nombre") + (d?.usuario ? ` (@${d.usuario})` : "");

export async function permitidos(env) { return autorizados(env); }

// Comandos de avisos y de administración. Devuelve el texto de respuesta, o null si no es uno de estos.
export async function comando(texto, chatId, env, ahora) {
  const t = String(texto || "").trim().toLowerCase().replace(/@\w+$/, "");
  const id = String(chatId);

  let m = /^\/?silenciar(?:\s+(\d{1,3}))?$/.exec(t);
  if (m) {
    const horas = m[1] ? Math.min(+m[1], 720) : null;
    const s = await silencios(env);
    s[id] = { silencioHasta: horas ? ahora + horas * 3600000 : PARA_SIEMPRE };
    await guardar(env, "tg_avisos", s);
    return horas ? `🔕 Avisos silenciados por ${horas} h (hasta las ${fechaChile(s[id].silencioHasta)}). /avisos los vuelve a activar.`
      : "🔕 Avisos silenciados hasta que escribas /avisos. Igual puedes pedir /estado cuando quieras.";
  }
  if (/^\/?avisos$/.test(t)) {
    const s = await silencios(env);
    delete s[id];
    await guardar(env, "tg_avisos", s);
    return "🔔 Avisos activados: te escribo si la humedad sale de su banda, si la temperatura es preocupante o si el ESP32 deja de mandar datos (y te recuerdo cada 10 min mientras siga).";
  }
  if (/^\/?alertas$/.test(t)) {
    const [e, s, pausa] = [await estadoAlertas(env), (await silencios(env))[id], await pausaGeneral(env)];
    const nombres = { esp: "ESP32 sin datos", hr: "humedad fuera de banda", temp: "temperatura preocupante" };
    const activas = Object.entries(e).map(([k, v]) => `• ${nombres[k]} desde las ${fechaChile(v.desde)}`);
    return [activas.length ? "⚠️ Alertas activas:\n" + activas.join("\n") : "✅ Sin alertas activas.",
      s?.silencioHasta > ahora ? (s.silencioHasta >= PARA_SIEMPRE ? "🔕 Tus avisos están silenciados (/avisos para activarlos)."
        : `🔕 Tus avisos están silenciados hasta las ${fechaChile(s.silencioHasta)}.`) : "🔔 Tus avisos están activos (/silenciar para pausarlos).",
      pausa > ahora ? `⏸️ Pausa general (vista admin) hasta las ${fechaChile(pausa)}.` : ""].filter(Boolean).join("\n");
  }

  // Solo el dueño del bot
  const esAdmin = /^\/?(solicitudes|autorizados|autorizar_-?\d+|quitar_-?\d+)$/.test(t);
  if (!esAdmin) return null;
  if (!esDueno(env, id)) return "Ese comando es solo para el administrador del bot.";
  if (t.endsWith("solicitudes")) {
    const s = Object.entries(await solicitudes(env)).filter(([, d]) => ahora - d.t < SOLICITUD_DIAS * 86400000);
    return s.length ? "Solicitudes (toca para aprobar):\n" + s.map(([cid, d]) => `• ${nombreDe(d)} · ${fechaChile(d.t)}\n   /autorizar_${cid}`).join("\n")
      : "No hay solicitudes. La persona tiene que escribirle algo al bot primero.";
  }
  if (t.endsWith("autorizados")) {
    const p = Object.entries(await permitidosExtra(env));
    return p.length ? "Autorizados (además de ti):\n" + p.map(([cid, d]) => `• ${nombreDe(d)}\n   /quitar_${cid}`).join("\n")
      : "Solo tú estás autorizado. /solicitudes muestra quién pidió entrar.";
  }
  m = /^\/?(autorizar|quitar)_(-?\d+)$/.exec(t);
  const [accion, cid] = [m[1], m[2]];
  const [p, s] = [await permitidosExtra(env), await solicitudes(env)];
  if (accion === "autorizar") {
    const d = s[cid] || p[cid];
    if (!d) return "No encontré esa solicitud (quizás ya pasaron 7 días). Que vuelva a escribirle al bot.";
    p[cid] = { nombre: d.nombre || "", usuario: d.usuario || "", desde: ahora };
    delete s[cid];
    await guardar(env, "tg_permitidos", p);
    await guardar(env, "tg_solicitudes", s);
    await enviarTelegram(env, cid, "✅ Ya tienes acceso al bot de la cámara de humedad. Escribe /estado para ver cómo está.").catch(() => {});
    return `✅ Autorizado: ${nombreDe(d)}. En 1 minuto ya le contesta.`;
  }
  if (!p[cid]) return "Esa persona no estaba en la lista.";
  const d = p[cid];
  delete p[cid];
  await guardar(env, "tg_permitidos", p);
  return `✖ Quitado: ${nombreDe(d)}.`;
}

export async function atenderTelegram(update, env, { ahora = Date.now(), leer = leerAhora } = {}) {
  const m = update?.message || update?.edited_message;
  if (!m?.chat) return null;
  if (!(await permitidos(env)).includes(String(m.chat.id))) {
    if (m.chat.type !== "private") return null;
    // Queda anotado quién pidió entrar (KV "tg_solicitudes", 7 días); el dueño lo aprueba con /solicitudes.
    // Va todo en una sola clave porque el listado de claves de KV tarda en ver las nuevas.
    if (env.ESTADO) {
      const lista = await solicitudes(env);
      for (const [id, s] of Object.entries(lista)) if (!(ahora - s.t < SOLICITUD_DIAS * 86400000)) delete lista[id];
      const nombre = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ");
      const nueva = !lista[String(m.chat.id)];
      lista[String(m.chat.id)] = { nombre, usuario: m.from?.username || "", t: ahora };
      await guardar(env, "tg_solicitudes", lista);
      if (nueva) {                                   // le avisa al dueño (una vez por persona)
        for (const d of String(env.TG_PERMITIDOS || "").split(/[\s,;]+/).filter(Boolean)) {
          await enviarTelegram(env, d, `🙋 ${nombre || "Alguien"}${m.from?.username ? ` (@${m.from.username})` : ""} pidió usar el bot.\nPara aprobarlo: /autorizar_${m.chat.id}`).catch(() => {});
        }
      }
    }
    return { method: "sendMessage", chat_id: m.chat.id,
      text: "Hola, este bot de la cámara de humedad es privado. Tu solicitud quedó anotada: avísale al administrador para que te autorice." };
  }
  const txt = m.text || m.caption || "";
  if (env.ESTADO) {
    const r = await comando(txt, m.chat.id, env, ahora);
    if (r) return { method: "sendMessage", chat_id: m.chat.id, text: r };
  }
  let datos = null;
  try {
    datos = await leer(env, ahora);
  } catch (e) {
    console.log("Telegram: no se pudo leer InfluxDB", String(e).slice(0, 200));
  }
  return { method: "sendMessage", chat_id: m.chat.id, text: respuesta(txt, datos, ahora) };
}

export async function onRequestPost({ request, env }) {
  const secreto = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (!env.TG_SECRETO || !igualSeguro(secreto, env.TG_SECRETO)) return new Response("prohibido", { status: 403 });
  let update;
  try {
    update = await request.json();
  } catch {
    return new Response("ok");
  }
  const r = await atenderTelegram(update, env);
  return r ? Response.json(r) : new Response("ok");
}
