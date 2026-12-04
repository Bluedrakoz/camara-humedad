// Avisos automáticos de Telegram: quiénes los reciben, silencios y envío (lo usan el bot y el vigilante).
// KV "ESTADO":
//   tg_permitidos       {chatId: {nombre, usuario, desde}}   autorizados además del dueño (TG_PERMITIDOS)
//   tg_avisos           {chatId: {silencioHasta}}            silencio de cada persona (/silenciar, /avisos)
//   avisos_pausa_hasta  ms                                    pausa para todos (vista admin, "recopilando datos")
//   alertas_estado      {hr|temp|esp: {desde, avisado}}       lo que el vigilante ya avisó
export const PARA_SIEMPRE = 8.64e15;

const leerJson = async (kv, clave) => {
  try { return JSON.parse((await kv?.get(clave)) || "{}"); } catch { return {}; }
};

export const duenos = (env) => String(env.TG_PERMITIDOS || "").split(/[\s,;]+/).filter(Boolean);
export const esDueno = (env, chatId) => duenos(env).includes(String(chatId));
export const permitidosExtra = (env) => leerJson(env.ESTADO, "tg_permitidos");
export const silencios = (env) => leerJson(env.ESTADO, "tg_avisos");
export const solicitudes = (env) => leerJson(env.ESTADO, "tg_solicitudes");
export const estadoAlertas = (env) => leerJson(env.ESTADO, "alertas_estado");

export async function autorizados(env) {
  return [...new Set([...duenos(env), ...Object.keys(await permitidosExtra(env))])];
}

export async function pausaGeneral(env) {
  return Number(await env.ESTADO?.get("avisos_pausa_hasta")) || 0;
}

// Autorizados que no se silenciaron (la pausa general la revisa el vigilante aparte)
export async function destinatarios(env, ahoraMs) {
  const s = await silencios(env);
  return (await autorizados(env)).filter((id) => !(s[id]?.silencioHasta > ahoraMs));
}

export async function enviarTelegram(env, chatId, texto, f = fetch) {
  if (!env.TG_TOKEN) return false;
  const r = await f(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: texto, disable_web_page_preview: true }),
  });
  if (!r.ok) console.log("Telegram no envió a …" + String(chatId).slice(-3), r.status);
  return r.ok;
}
