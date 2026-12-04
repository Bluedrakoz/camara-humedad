// Vista admin: login, todo en vivo, comandos firmados, estado del ESP32, sílica y datos crudos.
import { $, json, f1, n0, nivelHum, bandaDe, hace, horaChile, fechaChile, hoyChile, sumarDias, medianocheChile, unir, puntoDeMqtt,
  conectarMqtt, grafico } from "./comun.js";
import { listaMateriales, nombreMaterial, umbrales, emcMadera, vidaRelativaPapel, puntoRocio, porcentajeDentro,
  comandoBanda, validarMaterial, tempPreocupante, rangoTemp, SILICA, bolsasSilica, gramosSilica, pisoConGramos } from "./materiales.js";

const HUECO = { 6: 3 * 60000, 24: 6 * 60000, 168: 45 * 60000 };
let cfg = null, cliente = null, rangoH = 6, historial = { 6: [], 24: [], 168: [] }, vivo = [];
let ahora = null, esp = null, espVivo = null, ultimoVivo = 0, mqttOk = false, eventos = [];

const enviar = (url, cuerpo, method = "POST") =>
  json(url, { method, headers: { "Content-Type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });

// Login
let usuario = "";
async function arrancar() {
  try { usuario = (await json("/api/login")).usuario; abrirPanel(); }
  catch (e) { $("login").hidden = false; $("usuario").focus(); }
}
$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-msg").textContent = "Revisando…";
  try {
    usuario = (await enviar("/api/login", { usuario: $("usuario").value, clave: $("clave").value })).usuario;
    $("clave").value = ""; $("login-msg").textContent = ""; $("login").hidden = true; abrirPanel();
  } catch (err) { $("login-msg").textContent = err.message; $("clave").select(); }
});
$("salir").addEventListener("click", async (e) => {
  e.preventDefault();
  await json("/api/login", { method: "DELETE" }).catch(() => {});
  location.reload();
});

// Datos
async function cargarHistorial(h) {
  try { historial[h] = (await json(`/api/historial?horas=${h}`)).filas; } catch (e) { /* reintenta */ }
  render();
}
async function cargarAhora(forzar) {
  try { ahora = await json(`/api/ahora?t=${forzar ? Date.now() : Math.floor(Date.now() / 15000)}`); } catch (e) { /* reintenta */ }
  render();
}
async function cargarEsp() {
  try { esp = (await json("/api/admin/estado")).estado; } catch (e) { if (/sesión/i.test(e.message)) location.reload(); }
  renderEsp();
}

function log(txt) {
  eventos.push(`${horaChile(Date.now())}  ${txt}`); eventos = eventos.slice(-150);
  $("log").textContent = eventos.slice().reverse().join("\n");
}

// Pantalla
const ultima = () => { const v = vivo[vivo.length - 1], a = ahora?.lectura; return v && (!a || v.t >= a.t) ? v : a; };

function renderEstado() {
  const u = ultima(), s = u ? (Date.now() - u.t) / 1000 : Infinity, el = $("estado");
  const [n, txt] = Date.now() - ultimoVivo < 30000 ? ["good", `En vivo · hace ${hace(s)}`]
    : u && s < 180 ? ["warning", `Sin MQTT · InfluxDB ${horaChile(u.t)}`]
    : u ? ["critical", `Sin datos hace ${hace(s)}`] : ["", mqttOk ? "Esperando datos…" : "Conectando…"];
  el.classList.toggle("vivo", n === "good");
  el.querySelector(".punto").className = "punto " + n;
  el.querySelector("span:last-child").textContent = txt;
}

function renderTiles() {
  const u = ultima();
  if (u) {
    $("v-hum").textContent = f1(u.hum) + " %";
    const [n, t] = nivelHum(u.hum, bandaDe(u)); $("e-hum").className = "etiqueta " + n; $("e-hum").textContent = t;
    $("v-temp").textContent = f1(u.temp) + " °C";
    $("v-fan").textContent = u.fan ? Math.round(u.fan) + " %" : "Apagados";
    $("v-humi").textContent = u.humi ? Math.round(u.humi) + " %" : "Apagado";
    $("v-modo").textContent = u.modo || "–";
    $("v-ia").textContent = u.prev == null ? "–" : f1(u.prev) + " %";
    $("d-ia").textContent = u.prev == null ? "juntando 31 min de datos"
      : u.pmin != null ? `rango 90 %: ${f1(u.pmin)} a ${f1(u.pmax)}${u.alerta ? ` · ⚠️ podría salir de ${bandaDe(u).map(n0).join("–")}` : ""}`
      : `${u.prev - u.hum >= 0 ? "+" : ""}${f1(u.prev - u.hum)} respecto a ahora`;
  }
  const s = ahora?.silica;
  if (s) {
    $("v-sil").textContent = { verde: "Bien", amarillo: "Revisar pronto", rojo: "Cambiarla", sin_datos: "Sin datos" }[s.color];
    $("d-sil").textContent = s.texto.replace(/^[^(]*\(|\)$/g, "") + (s.cambioMs ? ` · cambiada el ${fechaChile(s.cambioMs)} ${horaChile(s.cambioMs)}` : "");
    document.querySelectorAll(".luz").forEach((l) => l.classList.toggle("on", l.classList.contains(s.color)));
  }
}

const calidad = (r) => (r >= -67 ? "buena" : r >= -75 ? "regular" : "débil");
function renderEsp() {
  const filas = [];
  const e = esp, v = espVivo;
  if (v?.rssi != null) filas.push(["Señal WiFi (en vivo)", `${v.rssi} dBm (${calidad(v.rssi)})`]);
  if (e) {
    if (e.rssi != null) filas.push(["Señal WiFi (InfluxDB)", `${e.rssi} dBm (${calidad(e.rssi)})`]);
    filas.push(["Internet", e.internet ? "sí" : `no (hace ${hace(e.sin_internet_s || 0)})`]);
    if (e.heap_libre != null) filas.push(["Memoria libre", `${Math.round(e.heap_libre / 1024)} kB (bloque más grande ${Math.round(e.heap_bloque / 1024)} kB)`]);
    filas.push(["Cortes de WiFi", `${e.cortes_wifi ?? "–"}${e.motivo_corte ? ` · último motivo: código ${e.motivo_corte}` : ""}`]);
    if (e.encendido_min != null) filas.push(["Encendido hace", hace(e.encendido_min * 60)]);
    if (e.inicio) filas.push(["Por qué arrancó", e.inicio]);
    filas.push(["Último estado", `${fechaChile(e.t)} ${horaChile(e.t)}`]);
  }
  if (!filas.length) filas.push(["Sin estado", "el ESP32 no ha mandado su estado en 24 h"]);
  $("esp").replaceChildren(...filas.flatMap(([a, b]) => {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = a; dd.textContent = b; return [dt, dd];
  }));
}

function renderGraficos() {
  const fin = Date.now(), base = { x0: fin - rangoH * 3600000, x1: fin, hueco: HUECO[rangoH] };
  const filas = unir(historial[rangoH], vivo), [bmin, bmax] = bandaDe(ultima());
  grafico($("g-hum"), filas, { ...base, alto: 230, series: [["hum", "var(--hum)"]], banda: [bmin, bmax], pred: true,
    lineas: [[bmin - 2, "crit", `crítico ${n0(bmin - 2)} %`], [bmax + 2, "crit", `crítico ${n0(bmax + 2)} %`]] });
  grafico($("g-act"), filas, { ...base, alto: 130, fijo: [0, 100], series: [["fan", "var(--fan)"], ["humi", "var(--humi)"]] });
  const mT = lista.find((x) => x.id === (ultima()?.material || "original")) || ahora?.material;
  grafico($("g-temp"), filas, { ...base, alto: 130, series: [["temp", "var(--temp)"]], banda: [mT?.tmin ?? 15, mT?.tmax ?? 25] });
}

// Material guardado: elegir, editar, agregar y fórmulas
let materialElegido = null, lista = listaMateriales();
const elegido = () => lista.find((m) => m.id === materialElegido) || null;
const valoresEditor = () => ({ min: +$("ed-min").value, max: +$("ed-max").value, tmin: +$("ed-tmin").value, tmax: +$("ed-tmax").value });
const distinto = (m, v) => !!m && (m.min !== v.min || m.max !== v.max || (m.tmin ?? 15) !== v.tmin || (m.tmax ?? 25) !== v.tmax);

function llenarSelector() {
  $("sel-material").replaceChildren(...lista.map((m) => {
    const o = document.createElement("option");
    o.value = m.id;
    o.textContent = `${m.nombre}${m.nuevo ? " (agregado)" : m.editado ? " (editado)" : ""} · ${n0(m.min)}–${n0(m.max)} % · ${rangoTemp(m)}`;
    return o;
  }));
  if (materialElegido) $("sel-material").value = materialElegido;
}
function llenarEditor() {
  const m = elegido();
  if (!m) return;
  $("ed-min").value = m.min; $("ed-max").value = m.max; $("ed-tmin").value = m.tmin ?? 15; $("ed-tmax").value = m.tmax ?? 25;
}
async function cargarMateriales() {
  try { lista = (await json("/api/admin/materiales")).lista; } catch (e) { /* queda el catálogo */ }
  llenarSelector(); llenarEditor(); renderMaterial();
}
$("sel-material").addEventListener("change", () => { materialElegido = $("sel-material").value; llenarEditor(); $("mat-msg").textContent = ""; renderMaterial(); });
for (const id of ["ed-min", "ed-max", "ed-tmin", "ed-tmax"]) $(id).addEventListener("input", () => renderMaterial());

async function guardarMaterial(cuerpo) {
  const problema = validarMaterial(cuerpo);
  if (problema) { $("mat-msg").textContent = problema; return null; }
  try {
    const r = await enviar("/api/admin/materiales", cuerpo);
    lista = r.lista; materialElegido = r.id;
    llenarSelector(); llenarEditor(); renderMaterial();
    $("mat-msg").textContent = "Guardado.";
    return elegido();
  } catch (e) { $("mat-msg").textContent = "No se pudo guardar: " + e.message; return null; }
}
$("btn-guardar-mat").addEventListener("click", async () => {
  const m = elegido();
  if (m && await guardarMaterial({ id: m.id, nombre: m.nombre, ...valoresEditor() })) log(`> valores de "${m.nombre}" guardados`);
});
$("btn-nuevo-mat").addEventListener("click", async () => {
  const m = await guardarMaterial({ nombre: $("ed-nombre").value.trim(), ...valoresEditor() });
  if (m) { $("ed-nombre").value = ""; log(`> material agregado: ${m.nombre} (${m.min}–${m.max} %, ${rangoTemp(m)})`); }
});
$("btn-restaurar-mat").addEventListener("click", async () => {
  const m = elegido();
  if (!m || !(m.editado || m.nuevo)) { $("mat-msg").textContent = "Este material ya tiene los valores de su fuente."; return; }
  if (!confirm(m.nuevo ? `¿Borrar el material "${m.nombre}"?` : `¿Volver "${m.nombre}" a los valores de su fuente?`)) return;
  try {
    lista = (await enviar("/api/admin/materiales", { id: m.id }, "DELETE")).lista;
    if (m.nuevo) materialElegido = "original";
    llenarSelector(); llenarEditor(); renderMaterial();
    log(m.nuevo ? `> material borrado: ${m.nombre}` : `> "${m.nombre}" volvió a los valores de su fuente`);
  } catch (e) { $("mat-msg").textContent = "No se pudo: " + e.message; }
});

const dl = (id, filas) => $(id).replaceChildren(...filas.flatMap(([a, b]) => {
  const dt = document.createElement("dt"), dd = document.createElement("dd");
  dt.textContent = a; dd.textContent = b; return [dt, dd];
}));

// Fórmula 6: cuánta sílica hace falta para que la caja pueda bajar hasta el centro de la banda.
const cuantas = (n) => n === Infinity ? "no alcanza" : `${n} bolsa${n === 1 ? "" : "s"} de ${SILICA.BOLSA} g`;
function resumenBolsas(c) {
  const a = bolsasSilica(c), h = bolsasSilica(c, SILICA.S_HORNO);
  return a === 0 ? "0: no hace falta secar (solo humidificador)"
    : `${cuantas(a)} con la sílica actual · ${cuantas(h)} con sílica recién sacada del horno`;
}
function textoBolsas(c) {
  const { O, S, S_HORNO, rho, MEDIDO } = SILICA;
  const x = (n, d = 2) => n.toLocaleString("es-CL", { maximumFractionDigits: d });
  const paso = (s) => {
    const g = gramosSilica(c, s);
    if (g === 0) return [`  c ${x(c)} % ≥ pieza ${O} %`, `  → 0 g: no hace falta secar (solo humidificador)`];
    if (c <= s) return [`  c ${x(c)} % ≤ S ${x(s)} %: no baja de ${x(s)} %`, `  → no alcanza con ninguna cantidad: secar la sílica en el horno`];
    const exacto = ((O - s) / (c - s) - 1) / rho;
    return [`  m = [(${O} − ${x(s)}) / (${x(c)} − ${x(s)}) − 1] / ${x(rho, 4)}`,
      `    = ${x(exacto, 0)} g → ` + (g === Infinity ? `más de ${SILICA.MAX} g: no cabe, secar la sílica en el horno`
        : `${cuantas(bolsasSilica(c, s))} (piso ${x(pisoConGramos(Math.ceil(g / SILICA.BOLSA) * SILICA.BOLSA, s), 1)} %)` +
          (exacto > MEDIDO ? `\n    ⚠️ más de ${MEDIDO} g no se midió: puede rendir menos` : ""))];
  };
  return [
    `piso(m) = S + (O − S) / (1 + ρ·m)`,
    `m = [(O − S) / (c − S) − 1] / ρ`,
    `m = gramos de sílica · piso = HR más baja`,
    `O = ${O} % pieza · ρ = ${x(rho, 4)} por g · c = ${x(c)} %`,
    ``,
    `Sílica actual (S = ${x(S)} %):`,
    ...paso(S),
    `Sílica del horno (S ≈ ${S_HORNO} %, supuesto):`,
    ...paso(S_HORNO),
    ``,
    `Ajustado con la ${SILICA.prueba}.`,
  ].join("\n");
}

function renderMaterial() {
  const u = ultima(), actual = u?.material || "original", [bmin, bmax] = bandaDe(u);
  const mActual = lista.find((x) => x.id === actual) || ahora?.material;
  $("mat-actual").textContent = `Ahora: ${mActual?.nombre || nombreMaterial(actual)} (${n0(bmin)}–${n0(bmax)} % · ${rangoTemp(mActual)})`;
  $("mat-actual").className = "etiqueta " + (u?.material ? "good" : "off");
  if (!materialElegido && (u || ahora)) {           // se espera a saber qué material tiene la cámara
    materialElegido = lista.some((x) => x.id === actual) ? actual : "original";
    $("sel-material").value = materialElegido; llenarEditor();
  }
  const m0 = elegido();
  if (!m0) return;
  const v = valoresEditor(), m = { ...m0, ...(Number.isFinite(v.min) && Number.isFinite(v.max) ? v : {}) };
  $("mat-fuente").textContent = `Humedad: ${m0.fuente} · Temperatura: ${m0.tfuente || "IIC e ICOM-CC (2014): 15–25 °C."}` +
    (distinto(m0, v) ? " · ✏️ Valores cambiados sin guardar." : "");
  const k = umbrales(m.min, m.max), x = (n) => n0(Math.round(n * 100) / 100);
  $("f-umbrales").textContent = [
    `Banda del material: ${x(m.min)}–${x(m.max)} %HR`,
    `c = (${x(m.min)} + ${x(m.max)}) / 2 = ${x(k.c)}            consigna`,
    `a = mín(1,5; (${x(m.max)} − ${x(m.min)}) / 2) = ${x(k.a)}      semiancho`,
    `h = mín(1; 2a/3) = ${x(k.h)}                   histéresis`,
    `Humidificar: bajo ${x(k.humOn)} % hasta ${x(k.humOff)} %`,
    `Secar:       sobre ${x(k.secarOn)} % hasta ${x(k.secarOff)} %`,
    `Margen hasta el límite del material: ${x(k.margen)} %HR`,
    `Temperatura recomendada: ${rangoTemp(m)} (no se controla, se avisa)`,
  ].join("\n");
  $("f-bolsas").textContent = textoBolsas(k.c);
  const filas = [["Bolsas de sílica (F6)", resumenBolsas(k.c)]];
  if (u) {
    filas.push(["Medición", `${f1(u.temp)} °C · ${f1(u.hum)} %HR`]);
    filas.push(["¿Humedad dentro?", u.hum >= m.min && u.hum <= m.max ? "sí" : `no (${u.hum < m.min ? "bajo" : "sobre"} ${n0(u.hum < m.min ? m.min : m.max)} %)`]);
    filas.push(["¿Temperatura bien?", tempPreocupante(u.temp, m) ? `⚠️ preocupante (fuera de ${rangoTemp(m)})` : `sí (${rangoTemp(m)})`]);
    const h24 = historial[24].length ? historial[24] : historial[6], pct = porcentajeDentro(h24, m.min, m.max);
    if (pct != null) filas.push([`HR dentro (${historial[24].length ? "24 h" : "6 h"})`, `${n0(Math.round(pct * 10) / 10)} % del tiempo`]);
    if (m.modelo === "madera") {
      filas.push(["Madera: humedad de equilibrio (F2)", `${f1(emcMadera(u.temp, u.hum))} % de agua`]);
      filas.push(["  en los límites de la banda", `${f1(emcMadera(u.temp, m.min))} a ${f1(emcMadera(u.temp, m.max))} %`]);
    }
    if (m.modelo === "papel") filas.push(["Papel: vida relativa (F3)", `${f1(vidaRelativaPapel(u.temp, u.hum))} × la de 20 °C y 50 %`]);
    filas.push(["Punto de rocío (F4)", `${f1(puntoRocio(u.temp, u.hum))} °C (bajo eso, una superficie se moja)`]);
  } else filas.push(["Esperando datos…", ""]);
  dl("f-calculos", filas);
}

$("btn-material").addEventListener("click", async () => {
  let m = elegido();
  if (!m) return;
  const v = valoresEditor(), problema = validarMaterial({ nombre: m.nombre, ...v });
  if (problema) { $("mat-msg").textContent = problema; return; }
  if (!confirm(`¿Cambiar la cámara a "${m.nombre}" (${v.min}–${v.max} %HR · ${v.tmin}–${v.tmax} °C)?` +
    (distinto(m, v) ? "\nTambién se guardan los valores cambiados." : "") + "\nEl ESP32 ajusta sus umbrales y lo guarda.")) return;
  if (distinto(m, v)) { m = await guardarMaterial({ id: m.id, nombre: m.nombre, ...v }); if (!m) return; }
  comando(comandoBanda(m));
});

function render() { renderEstado(); renderTiles(); renderGraficos(); renderMaterial(); }

// Comandos firmados
async function comando(c) {
  if (c === "DETENER" && !confirm("¿Apagar ventiladores y humidificador?")) return;
  if (!cliente?.connected) return log(`> no se envió ${c}: sin conexión al broker`);
  try {
    const { mensaje } = await enviar("/api/admin/firmar", { comando: c });
    cliente.publish(`${cfg.prefijo}/comandos`, mensaje, { qos: 1 });
    log(`> ${usuario} envió: ${c}`);
  } catch (e) {
    log(`> no se pudo enviar ${c}: ${e.message}`);
    if (/sesión/i.test(e.message)) location.reload();
  }
}

// Inicio
async function abrirPanel() {
  $("panel").hidden = false;
  $("quien").textContent = usuario;
  cfg = await json("/api/config");
  await Promise.all([cargarAhora(), cargarHistorial(6), cargarHistorial(24), cargarEsp(), cargarAvisos("GET"), cargarMateriales()]);
  setInterval(() => cargarAvisos("GET"), 60000);
  cliente = conectarMqtt(cfg, ["datos", "estado", "eventos"], {
    alDato: (d) => {
      const p = puntoDeMqtt(d);
      if (!p) return;
      vivo.push(p); ultimoVivo = Date.now();
      vivo = vivo.filter((p) => p.t > Date.now() - 24 * 3600000);
      if ("rssi" in d) { espVivo = d; renderEsp(); }
      render();
    },
    alEstado: (txt, retenido) => log(`estado del ESP32: ${txt}${retenido ? " (último conocido)" : ""}`),
    alMensaje: (topic, txt) => { if (topic.endsWith("/eventos")) log(txt); },
    alCambio: (ok) => { mqttOk = ok; document.querySelectorAll(".cmd, .cmd-mat").forEach((b) => (b.disabled = !ok)); renderEstado(); },
  });
  setTimeout(() => cargarHistorial(rangoH), 70000);
  setInterval(() => cargarAhora(), 60000);
  setInterval(cargarEsp, 60000);
  setInterval(() => cargarHistorial(rangoH), 10 * 60000);
  setInterval(renderEstado, 5000);
}

document.querySelectorAll(".cmd").forEach((b) => { b.disabled = true; b.addEventListener("click", () => comando(b.dataset.cmd)); });
document.querySelectorAll(".rangos button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".rangos button").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
  rangoH = +b.dataset.h; renderGraficos(); cargarHistorial(rangoH);
}));
window.addEventListener("resize", renderGraficos);

// Avisos de Telegram (pausa general)
const NOMBRE_ALERTA = { esp: "ESP32 sin datos", hr: "humedad fuera de banda", temp: "temperatura preocupante" };
async function cargarAvisos(metodo, cuerpo) {
  try {
    const r = await enviar("/api/admin/avisos", cuerpo, metodo);
    const activas = Object.entries(r.alertas || {}).map(([k, v]) => `${NOMBRE_ALERTA[k]} (desde ${horaChile(v.desde)})`);
    const pausa = r.pausaHasta > Date.now()
      ? (r.pausaHasta > 8e15 ? "⏸️ En pausa hasta que se reactiven." : `⏸️ En pausa hasta las ${horaChile(r.pausaHasta)} del ${fechaChile(r.pausaHasta)}.`)
      : "🔔 Activos: avisan si la humedad sale de la banda, si la temperatura sale del rango del material o si el ESP32 deja de mandar datos (recordatorio cada 10 min).";
    $("avisos-estado").textContent = pausa + (activas.length ? ` Alertas ahora: ${activas.join(", ")}.` : " Sin alertas ahora.");
  } catch (e) { $("avisos-estado").textContent = "No se pudo leer: " + e.message; }
}
$("btn-pausa-2").addEventListener("click", () => cargarAvisos("POST", { horas: 2 }).then(() => log("> avisos de Telegram en pausa por 2 h")));
$("btn-pausa").addEventListener("click", () => cargarAvisos("POST", {}).then(() => log("> avisos de Telegram en pausa")));
$("btn-reanudar").addEventListener("click", () => cargarAvisos("DELETE").then(() => log("> avisos de Telegram reactivados")));

$("btn-silica").addEventListener("click", async () => {
  if (!confirm("¿Pusiste sílica nueva recién? El semáforo dejará de contar los secados de antes.")) return;
  try { await enviar("/api/admin/silica"); log("> sílica marcada como cambiada"); } catch (e) { log("> no se pudo: " + e.message); }
  cargarAhora(true);
});
$("btn-silica-no").addEventListener("click", async () => {
  try { await enviar("/api/admin/silica", null, "DELETE"); log("> cambio de sílica deshecho"); } catch (e) { log("> no se pudo: " + e.message); }
  cargarAhora(true);
});

// Datos crudos
const hoy = hoyChile();
$("dia-crudo").value = $("dia-crudo").max = hoy;
$("dia-crudo").min = sumarDias(hoy, -30);
$("btn-crudo").addEventListener("click", async () => {
  const dia = $("dia-crudo").value;
  if (!dia) return;
  const ini = medianocheChile(dia), fin = Math.min(medianocheChile(sumarDias(dia, 1)), Date.now());
  let filas = [];
  try {
    for (let t = ini, i = 1; t < fin; t += 6 * 3600000, i++) {
      $("info-crudo").textContent = `Cargando parte ${i}…`;
      filas = filas.concat((await json(`/api/admin/crudos?inicio=${t}&fin=${Math.min(t + 6 * 3600000, fin)}`)).filas);
    }
  } catch (e) { $("info-crudo").textContent = "No se pudo: " + e.message; return; }
  const n = (v) => (v == null ? "" : String(v).replace(".", ","));
  const txt = ["fecha;hora;temperatura;humedad;ventilador_pct;humidificador_pct;humedad_prevista;modo",
    ...filas.map((f) => [fechaChile(f.t), new Date(f.t).toLocaleTimeString("es-CL", { timeZone: "America/Santiago", hourCycle: "h23" }),
      n(f.temp), n(f.hum), n(f.fan), n(f.humi), n(f.prev), f.modo].join(";"))].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + txt + "\r\n"], { type: "text/csv;charset=utf-8" }));
  a.download = `camara_crudos_${dia}.csv`; document.body.append(a); a.click(); a.remove();
  $("info-crudo").textContent = `${filas.length.toLocaleString("es-CL")} filas`;
});

arrancar();
