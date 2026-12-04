// Funciones compartidas por la vista pública y la admin. Todo en hora de Chile.
export const TZ = "America/Santiago";
const F_HORA = new Intl.DateTimeFormat("es-CL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const F_DIA = new Intl.DateTimeFormat("es-CL", { timeZone: TZ, day: "2-digit", month: "2-digit" });
const F_FECHA = new Intl.DateTimeFormat("es-CL", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const F_ISO = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });   // AAAA-MM-DD

export const $ = (id) => document.getElementById(id);
export const horaChile = (ms) => F_HORA.format(ms);
export const diaChile = (ms) => F_DIA.format(ms);
export const fechaChile = (ms) => F_FECHA.format(ms);
export const hoyChile = () => F_ISO.format(Date.now());
export const sumarDias = (fecha, n) => new Date(Date.parse(fecha + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
// Instante (ms) en que empieza ese día (AAAA-MM-DD) en Chile, con horario de verano.
export function medianocheChile(fecha) {
  const P = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const pared = (ms) => { const p = Object.fromEntries(P.formatToParts(ms).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second); };
  const objetivo = Date.parse(fecha + "T00:00:00Z");
  let t = objetivo + 3 * 3600000;
  for (let i = 0; i < 3; i++) { const d = pared(t) - objetivo; if (!d) break; t -= d; }
  return t;
}
export const f1 = (v) => v.toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// Nivel de la humedad respecto de la banda del material (por defecto 50–53: críticos 48 y 55, emergencia 45).
export const n0 = (v) => v.toLocaleString("es-CL", { maximumFractionDigits: 1 });
export function nivelHum(h, [bmin, bmax] = [50, 53]) {
  if (h <= bmin - 5) return ["critical", `Emergencia (≤ ${n0(bmin - 5)} %)`];
  if (h <= bmin - 2) return ["critical", "Crítica: muy baja"];
  if (h >= bmax + 2) return ["critical", "Crítica: muy alta"];
  if (h < bmin) return ["warning", `Baja (bajo ${n0(bmin)} %)`];
  if (h > bmax) return ["warning", `Alta (sobre ${n0(bmax)} %)`];
  return ["good", `Óptima (${n0(bmin)}–${n0(bmax)} %)`];
}
// Banda vigente: la de la última lectura (MQTT o InfluxDB); 50–53 si el ESP32 todavía no la manda.
export const bandaDe = (u) => [u?.bmin ?? 50, u?.bmax ?? 53];

export function hace(seg) {
  seg = Math.max(0, Math.round(seg));
  if (seg < 90) return `${seg} s`;
  const m = Math.round(seg / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

export async function json(url, opciones) {
  const r = await fetch(url, opciones);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}

// Une el historial (InfluxDB) con lo que llegó en vivo por MQTT después del último punto del historial.
export function unir(historial, vivo) {
  const fin = historial.length ? historial[historial.length - 1].t : 0;
  return historial.concat(vivo.filter((p) => p.t > fin));
}

// Lectura del ESP32 por MQTT (JSON de <prefijo>/datos) → punto del gráfico, o null si no es una lectura válida
// (el broker es público: cualquiera podría publicar basura en ese tema).
export function puntoDeMqtt(d) {
  const p = {
    t: Date.now(), temp: +d?.temperatura, hum: +d?.humedad, fan: +d?.ventilador_pct || 0, humi: +d?.humidificador_pct || 0,
    prev: d?.humedad_prevista == null || !Number.isFinite(+d.humedad_prevista) ? null : +d.humedad_prevista,
    pmin: Number.isFinite(+d?.humedad_min) && d?.humedad_min != null ? +d.humedad_min : null,
    pmax: Number.isFinite(+d?.humedad_max) && d?.humedad_max != null ? +d.humedad_max : null,
    alerta: +d?.alerta_ia === 1 ? 1 : 0,
    modo: String(d?.modo || "").slice(0, 12),
  };
  const bmin = +d?.banda_min, bmax = +d?.banda_max;
  if (Number.isFinite(bmin) && Number.isFinite(bmax) && bmin >= 20 && bmax <= 75 && bmax > bmin) {
    p.bmin = bmin; p.bmax = bmax; p.material = String(d?.material || "").replace(/[^a-z0-9_]/g, "").slice(0, 16);
  }
  const ok = Number.isFinite(p.temp) && Number.isFinite(p.hum) && p.hum >= 0 && p.hum <= 100 && p.temp > -40 && p.temp < 85;
  return ok ? p : null;
}

export function conectarMqtt(cfg, temas, { alDato, alEstado, alMensaje, alCambio } = {}) {
  const c = mqtt.connect(cfg.mqttWss, {
    clientId: "web-" + Math.random().toString(16).slice(2, 10), reconnectPeriod: 5000, connectTimeout: 10000,
  });
  c.on("connect", () => { c.subscribe(temas.map((t) => `${cfg.prefijo}/${t}`)); alCambio?.(true); });
  c.on("close", () => alCambio?.(false));
  c.on("message", (topic, payload, paquete) => {
    const txt = payload.toString();
    if (topic.endsWith("/estado")) return alEstado?.(txt.trim(), !!paquete?.retain);
    if (topic.endsWith("/datos")) { try { alDato?.(JSON.parse(txt)); } catch (e) { /* mensaje que no es JSON */ } return; }
    alMensaje?.(topic, txt);
  });
  return c;
}

// Gráfico de líneas en SVG. x0/x1 en ms; "hueco" = ms máximos entre puntos para unirlos con una línea.
export function grafico(svg, filas, { series, banda = null, lineas = [], alto, fijo = null, x0, x1, hueco, pred = false }) {
  const NS = "http://www.w3.org/2000/svg", W = svg.clientWidth || 700, M = { l: 40, r: 56, t: 8, b: 22 };
  svg.setAttribute("viewBox", `0 0 ${W} ${alto}`); svg.replaceChildren();
  const el = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e; };
  const d = filas.filter((f) => f.t >= x0 && f.t <= x1);
  if (!d.length) { el("text", { x: W / 2, y: alto / 2, "text-anchor": "middle" }).textContent = "Sin datos en este rango"; return; }
  const ADELANTE = 10 * 60000;
  const pr = pred ? d.filter((f) => f.prev != null) : [];
  if (pr.length) x1 = Math.max(x1, pr[pr.length - 1].t + ADELANTE);
  const vals = d.flatMap((p) => series.map(([k]) => p[k])).filter((v) => v != null)
    .concat(banda || [], lineas.map((l) => l[0]), pr.map((f) => f.prev),
      pr.flatMap((f) => (f.pmin != null && f.pmax != null ? [f.pmin, f.pmax] : [])));
  const lo = fijo ? fijo[0] : Math.floor(Math.min(...vals) - 0.5);
  let hi = fijo ? fijo[1] : Math.ceil(Math.max(...vals) + 0.5);
  if (!fijo) hi = lo + 4 * Math.max(1, Math.ceil((hi - lo) / 4));   // 4 divisiones con números enteros
  const sx = (t) => M.l + (t - x0) / (x1 - x0) * (W - M.l - M.r), sy = (v) => M.t + (1 - (v - lo) / (hi - lo)) * (alto - M.t - M.b);
  for (let i = 0; i <= 4; i++) {
    const v = lo + (hi - lo) * i / 4;
    el("line", { class: "grid", x1: M.l, x2: W - M.r, y1: sy(v), y2: sy(v) });
    el("text", { x: M.l - 6, y: sy(v) + 4, "text-anchor": "end" }).textContent = Math.round(v).toLocaleString("es-CL");
  }
  const largo = x1 - x0 > 36 * 3600000, nx = W < 480 ? 3 : 5;
  for (let i = 0; i <= nx; i++) {
    const t = x0 + (x1 - x0) * i / nx;
    el("text", { x: sx(t), y: alto - 4, "text-anchor": i === 0 ? "start" : i === nx ? "end" : "middle" }).textContent =
      largo ? diaChile(t) : horaChile(t);
  }
  if (banda) el("rect", { x: M.l, y: sy(banda[1]), width: W - M.l - M.r, height: sy(banda[0]) - sy(banda[1]), fill: "var(--good)", "fill-opacity": 0.12 });
  for (const [v, c, txt] of lineas) {
    if (v < lo || v > hi) continue;
    el("line", { class: c, x1: M.l, x2: W - M.r, y1: sy(v), y2: sy(v) });
    el("text", { class: "etq", x: M.l + 4, y: sy(v) - 4 }).textContent = txt;
  }
  el("line", { class: "base", x1: M.l, x2: W - M.r, y1: alto - M.b, y2: alto - M.b });
  // Une puntos seguidos con línea; un dato faltante o un hueco de tiempo empieza un tramo nuevo ("M").
  const camino = (puntos, k, dt = 0) => {
    let p = "", anterior = null;
    for (const f of puntos) {
      if (f[k] == null) { anterior = null; continue; }
      p += (anterior && f.t - anterior.t <= hueco ? "L" : "M") + sx(f.t + dt).toFixed(1) + "," + sy(f[k]).toFixed(1);
      anterior = f;
    }
    return p;
  };
  if (pr.length) {
    // Rango de confianza 90 % de la IA (v2), dibujado 10 min adelante como franja
    const conRango = pr.filter((f) => f.pmin != null && f.pmax != null);
    let franja = "";
    for (let i = 0, ini = 0; i <= conRango.length; i++) {
      if (i === conRango.length || (i > ini && conRango[i].t - conRango[i - 1].t > hueco)) {
        const tramo = conRango.slice(ini, i);
        if (tramo.length > 1) {
          franja += "M" + tramo.map((f) => `${sx(f.t + ADELANTE).toFixed(1)},${sy(f.pmax).toFixed(1)}`).join("L") +
            "L" + tramo.slice().reverse().map((f) => `${sx(f.t + ADELANTE).toFixed(1)},${sy(f.pmin).toFixed(1)}`).join("L") + "Z";
        }
        ini = i;
      }
    }
    if (franja) el("path", { d: franja, fill: "var(--ink-2)", "fill-opacity": 0.13, stroke: "none" });
    el("path", { d: camino(pr, "prev", ADELANTE), fill: "none", stroke: "var(--ink-2)", "stroke-width": 2, "stroke-dasharray": "5 4" });
    const u = pr[pr.length - 1];
    el("text", { x: sx(u.t + ADELANTE) + 7, y: sy(u.prev) + 4, fill: "var(--ink-2)" }).textContent = "IA " + f1(u.prev);
  }
  for (const [k, color] of series) {
    el("path", { d: camino(d, k), fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round" });
    const u = [...d].reverse().find((f) => f[k] != null);
    if (!u) continue;
    el("circle", { cx: sx(u.t), cy: sy(u[k]), r: 4, fill: color });
    el("text", { x: sx(u.t) + 7, y: sy(u[k]) + 4, fill: "var(--ink)" }).textContent = fijo ? Math.round(u[k]) + " %" : f1(u[k]);
  }
}
