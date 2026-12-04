// Vigilante de la cámara: un Worker de Cloudflare que corre solo cada 2 minutos (Cron Trigger) y manda las
// alertas por Telegram (humedad fuera de la banda, temperatura preocupante, ESP32 sin datos).
// No necesita ningún PC prendido. La lógica está en functions/_lib/alertas.js (con pruebas).
import { consultar } from "../functions/_lib/influx.js";
import { condiciones, decidir } from "../functions/_lib/alertas.js";
import { destinatarios, enviarTelegram, pausaGeneral, estadoAlertas } from "../functions/_lib/avisos.js";
import { infoMaterial } from "../functions/_lib/materiales_kv.js";

// La última medición de las últimas 24 h (una sola consulta liviana a InfluxDB)
export async function ultimaLectura(env) {
  const filas = await consultar(env, `from(bucket: "${env.INFLUX_BUCKET}") |> range(start: -24h) ` +
    `|> filter(fn: (r) => r._measurement == "Camara") |> last() ` +
    `|> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value") |> group() ` +
    `|> sort(columns: ["_time"], desc: true) |> limit(n: 1)`);
  const u = filas[0];
  return u && u.humedad != null ? { t: Date.parse(u._time), temp: u.temperatura, hum: u.humedad,
    bmin: u.banda_min ?? 50, bmax: u.banda_max ?? 53, material: u.material ?? "original" } : null;
}

export async function revisar(env, ahora = Date.now(), { leer = ultimaLectura, enviar = enviarTelegram } = {}) {
  let lectura;
  try { lectura = await leer(env); } catch (e) { console.log("InfluxDB no respondió:", String(e).slice(0, 120)); return []; }
  const info = await infoMaterial(env, lectura?.material);
  const { mensajes, estado, cambio } = decidir(await estadoAlertas(env), condiciones(lectura, ahora, info), ahora);
  if (cambio) await env.ESTADO.put("alertas_estado", JSON.stringify(estado));
  if (!mensajes.length) return [];
  if (ahora < (await pausaGeneral(env))) { console.log("Avisos en pausa:", mensajes.length, "sin mandar"); return []; }
  const texto = mensajes.join("\n");
  const chats = await destinatarios(env, ahora);
  for (const c of chats) await enviar(env, c, texto);
  console.log(`Aviso a ${chats.length} chat(s): ${mensajes[0].slice(0, 60)}`);
  return mensajes;
}

export default {
  async scheduled(evento, env, ctx) { ctx.waitUntil(revisar(env)); },
  async fetch() { return new Response("Vigilante de la cámara de humedad: corre solo cada 2 minutos.\n"); },
};
