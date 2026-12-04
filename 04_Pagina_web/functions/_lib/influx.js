// Lectura de InfluxDB Cloud desde Cloudflare. El token vive en los secretos (env.INFLUX_TOKEN), nunca en la página.

const NUMERO = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;

function separarLinea(linea) {
  const out = [];
  let campo = "", comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (comillas) {
      if (c === '"' && linea[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === ",") { out.push(campo); campo = ""; }
    else campo += c;
  }
  out.push(campo);
  return out;
}

// CSV de /api/v2/query (header sí, sin anotaciones). Cada tabla trae su encabezado y se separa con una línea vacía.
export function parsearCsvFlux(texto) {
  const filas = [];
  let cols = null;
  for (const linea of texto.split(/\r?\n/)) {
    if (!linea.trim()) { cols = null; continue; }
    const v = separarLinea(linea);
    if (!cols) { cols = v; continue; }
    const f = {};
    cols.forEach((c, i) => {
      if (!c || c === "result" || c === "table") return;
      const x = v[i] ?? "";
      f[c] = x === "" ? null : !c.startsWith("_") && NUMERO.test(x) ? Number(x) : x;
    });
    filas.push(f);
  }
  return filas;
}

export async function consultar(env, flux) {
  const r = await fetch(`${env.INFLUX_URL}/api/v2/query?org=${encodeURIComponent(env.INFLUX_ORG)}`, {
    method: "POST",
    headers: { Authorization: "Token " + env.INFLUX_TOKEN, "Content-Type": "application/json", Accept: "application/csv" },
    body: JSON.stringify({ query: flux, type: "flux", dialect: { header: true, annotations: [] } }),
  });
  if (!r.ok) throw new Error(`InfluxDB respondió ${r.status}`);
  return parsearCsvFlux(await r.text());
}

// Rango Flux con fechas en ms (UTC).
export const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const NOMBRES = { temperatura: "temp", humedad: "hum", ventilador_pct: "fan", humidificador_pct: "humi", humedad_prevista: "prev",
  humedad_min: "pmin", humedad_max: "pmax" };
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);

// Promedio de cada intervalo (cada = "1m", "1h"...). La hora de cada fila es el inicio del intervalo.
export async function serieAgregada(env, inicioMs, finMs, cada, campos) {
  const filtro = campos.map((c) => `r._field == "${c}"`).join(" or ");
  const filas = await consultar(env,
    `from(bucket: "${env.INFLUX_BUCKET}") |> range(start: ${iso(inicioMs)}, stop: ${iso(finMs)}) ` +
    `|> filter(fn: (r) => r._measurement == "Camara" and (${filtro})) |> group(columns: ["_field"]) ` +
    `|> aggregateWindow(every: ${cada}, fn: mean, createEmpty: false, timeSrc: "_start") ` +
    `|> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value") |> group() |> sort(columns: ["_time"])`);
  return filas.filter((f) => f._time).map((f) => {
    const o = { t: Date.parse(f._time) };
    for (const c of campos) o[NOMBRES[c] || c] = r2(f[c]);
    return o;
  });
}

export function fluxMedicion(env, medicion, inicioMs, finMs, extra = "") {
  return `from(bucket: "${env.INFLUX_BUCKET}") |> range(start: ${iso(inicioMs)}, stop: ${iso(finMs)}) ` +
    `|> filter(fn: (r) => r._measurement == "${medicion}") ${extra}` +
    `|> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value") |> group() |> sort(columns: ["_time"])`;
}
