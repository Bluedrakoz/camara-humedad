// Último estado técnico del ESP32 (medición esp32_estado: WiFi, señal, memoria, cortes, arranque).
import { consultar } from "../../_lib/influx.js";

export async function onRequestGet({ env }) {
  const [u] = await consultar(env, `from(bucket: "${env.INFLUX_BUCKET}") |> range(start: -24h) ` +
    `|> filter(fn: (r) => r._measurement == "esp32_estado") |> last() ` +
    `|> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value") |> group() ` +
    `|> sort(columns: ["_time"], desc: true) |> limit(n: 1)`);
  return Response.json({ estado: u ? { ...u, t: Date.parse(u._time) } : null });
}
