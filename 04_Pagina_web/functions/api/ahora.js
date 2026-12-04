// Última lectura + semáforo de la sílica (últimas 24 h, máximo por minuto) + si el ESP32 está en línea.
import { consultar } from "../_lib/influx.js";
import { semaforoSilica } from "../_lib/silica.js";
import { conCache } from "../_lib/respuesta.js";
import { infoMaterial } from "../_lib/materiales_kv.js";

const EN_LINEA_MS = 3 * 60000;   // el ESP32 sube a InfluxDB cada 60 s

export async function leerAhora(env, ahoraMs = Date.now()) {
  const b = env.INFLUX_BUCKET;
  const [ultimas, minutos] = await Promise.all([
    consultar(env, `from(bucket: "${b}") |> range(start: -24h) |> filter(fn: (r) => r._measurement == "Camara") ` +
      `|> last() |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value") |> group() ` +
      `|> sort(columns: ["_time"], desc: true) |> limit(n: 1)`),
    consultar(env, `from(bucket: "${b}") |> range(start: -24h) ` +
      `|> filter(fn: (r) => r._measurement == "Camara" and (r._field == "humedad" or r._field == "ventilador_pct")) ` +
      `|> group(columns: ["_field"]) |> aggregateWindow(every: 1m, fn: max, createEmpty: false) ` +
      `|> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value") |> group() |> sort(columns: ["_time"])`),
  ]);
  const u = ultimas[0];
  const lectura = u && u.humedad != null ? {
    t: Date.parse(u._time), temp: u.temperatura, hum: u.humedad, fan: u.ventilador_pct ?? 0,
    humi: u.humidificador_pct ?? 0, prev: u.humedad_prevista ?? null, modo: u.modo ?? "",
    pmin: u.humedad_min ?? null, pmax: u.humedad_max ?? null, alerta: u.alerta_ia ?? 0,   // rango 90 % y alerta (IA v2)
    bmin: u.banda_min ?? 50, bmax: u.banda_max ?? 53, material: u.material ?? "original",   // banda del material
  } : null;
  const filas = minutos.filter((f) => f.humedad != null && f.ventilador_pct != null)
    .map((f) => ({ t: Date.parse(f._time), hum: f.humedad, fan: f.ventilador_pct }));
  // Botón "Sílica cambiada" de la vista admin (KV "ESTADO", clave "silica_cambio" = ms).
  const cambioMs = Number(await env.ESTADO?.get("silica_cambio")) || null;
  return {
    lectura, silica: { ...semaforoSilica(filas, { cambioMs }), cambioMs },
    enLinea: !!lectura && ahoraMs - lectura.t < EN_LINEA_MS,
    material: await infoMaterial(env, lectura?.material),     // nombre, HR y temperatura recomendadas
  };
}

export const onRequestGet = ({ env, request }) => conCache(request, 15, () => leerAhora(env));
