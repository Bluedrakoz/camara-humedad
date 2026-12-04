// Pausa general de los avisos de Telegram (por ejemplo, mientras se recopilan datos con la tapa abierta).
// GET → estado · POST {horas} → pausa (sin horas: hasta reactivar) · DELETE → reactivar.
import { PARA_SIEMPRE, pausaGeneral, estadoAlertas } from "../../_lib/avisos.js";

export async function onRequestGet({ env }) {
  return Response.json({ pausaHasta: await pausaGeneral(env), alertas: await estadoAlertas(env) });
}

export async function onRequestPost({ env, request }) {
  if (!env.ESTADO) return Response.json({ error: "Falta el KV ESTADO" }, { status: 500 });
  const { horas } = await request.json().catch(() => ({}));
  const h = Number(horas);
  const hasta = h > 0 && h <= 720 ? Date.now() + h * 3600000 : PARA_SIEMPRE;
  await env.ESTADO.put("avisos_pausa_hasta", String(hasta));
  return Response.json({ pausaHasta: hasta });
}

export async function onRequestDelete({ env }) {
  await env.ESTADO?.delete("avisos_pausa_hasta");
  return Response.json({ pausaHasta: 0 });
}
