// Vista pública: historial desde InfluxDB (vía /api) + datos en vivo por MQTT (solo lectura).
import { $, json, f1, n0, nivelHum, bandaDe, hace, horaChile, hoyChile, sumarDias, unir, puntoDeMqtt, conectarMqtt, grafico } from "./comun.js";
import { bajarDatos, mostrarTabla, descargarExcel, descargarCsv, fijarBanda } from "./descarga.js";
import { nombreMaterial, tempPreocupante, rangoTemp } from "./materiales.js";

const HUECO = { 6: 3 * 60000, 24: 6 * 60000, 168: 45 * 60000 };   // más separados que esto = corte de datos
let rangoH = 6, historial = { 6: [], 24: [], 168: [] }, vivo = [];
let ahora = null, ultimoVivo = 0, mqttOk = false, espDesconectado = null;

// Datos
async function cargarHistorial(h) {
  try { historial[h] = (await json(`/api/historial?horas=${h}`)).filas; } catch (e) { /* se reintenta */ }
  render();
}
async function cargarAhora() {
  try { ahora = await json(`/api/ahora?t=${Math.floor(Date.now() / 15000)}`); } catch (e) { /* se reintenta */ }
  render();
}

// Pantalla
function ultimaLectura() {
  const v = vivo[vivo.length - 1], a = ahora?.lectura;
  return v && (!a || v.t >= a.t) ? v : a;
}

function renderEstado() {
  const el = $("estado"), u = ultimaLectura(), s = u ? (Date.now() - u.t) / 1000 : Infinity;
  let nivel, txt;
  if (espDesconectado && (!u || u.t < espDesconectado)) {
    nivel = "critical"; txt = `Cámara sin conexión desde las ${horaChile(espDesconectado)}`;
  } else if (Date.now() - ultimoVivo < 30000) {
    nivel = "good"; txt = `En vivo · último dato hace ${hace(s)}`;
  } else if (u && s < 180) {
    nivel = "warning"; txt = `Datos con ~1 min de retraso · ${horaChile(u.t)}`;
  } else if (u) {
    nivel = "critical"; txt = `Sin datos hace ${hace(s)} (último ${horaChile(u.t)})`;
  } else {
    nivel = ""; txt = "Cargando…";
  }
  el.classList.toggle("vivo", nivel === "good");
  el.querySelector(".punto").className = "punto " + nivel;
  el.querySelector("span:last-child").textContent = txt;
}

function renderBanda() {
  const u = ultimaLectura(), [bmin, bmax] = bandaDe(u), r = `${n0(bmin)}–${n0(bmax)} %`;
  fijarBanda([bmin, bmax]);
  const info = ahora?.material && (!u?.material || ahora.material.id === u.material) ? ahora.material : null;
  $("sub-banda").textContent = `Guardando: ${info?.nombre || nombreMaterial(u?.material || "original")} · se mantiene entre ${n0(bmin)} y ${n0(bmax)} % de humedad relativa`;
  $("aviso-rango").textContent = r;
  $("nota-banda").textContent = `Franja verde: rango óptimo ${r} · líneas naranjas: límites críticos (${n0(bmin - 2)} y ${n0(bmax + 2)} %)`;
}

function renderTiles() {
  const u = ultimaLectura();
  if (u) {
    $("v-hum").innerHTML = `${f1(u.hum)} <small>%</small>`;
    const [n, txt] = nivelHum(u.hum, bandaDe(u));
    $("e-hum").className = "etiqueta " + n; $("e-hum").textContent = txt;
    $("v-temp").innerHTML = `${f1(u.temp)} <small>°C</small>`;
    const info = ahora?.material, mal = tempPreocupante(u.temp, info);
    $("d-temp").textContent = mal ? `⚠️ Preocupante: lo recomendado es ${rangoTemp(info)}` : `Recomendado ${rangoTemp(info)} · solo se mide, no se controla`;
    $("d-temp").classList.toggle("alerta-t", mal);
    const hayRango = u.pmin != null && u.pmax != null;
    $("d-prev").textContent = hayRango ? `En 10 min (IA): ${f1(u.pmin)} a ${f1(u.pmax)} %` : "";
    $("aviso-ia").hidden = !(hayRango && u.alerta);
  }
  const s = ahora?.silica;
  if (s) {
    const titulo = { verde: "Bien", amarillo: "Revisar pronto", rojo: "Cambiarla", sin_datos: "Sin datos" }[s.color];
    $("v-sil").textContent = titulo;
    $("d-sil").textContent = s.texto.replace(/^[^(]*\(|\)$/g, "");
    document.querySelectorAll(".luz").forEach((l) => l.classList.toggle("on", l.classList.contains(s.color)));
  }
}

function renderGraficos() {
  const fin = Date.now(), ini = fin - rangoH * 3600000;
  const filas = unir(historial[rangoH], vivo);
  const base = { x0: ini, x1: fin, hueco: HUECO[rangoH] }, [bmin, bmax] = bandaDe(ultimaLectura());
  grafico($("g-hum"), filas, { ...base, alto: 240, series: [["hum", "var(--hum)"]], banda: [bmin, bmax],
    lineas: [[bmin - 2, "crit", `crítico ${n0(bmin - 2)} %`], [bmax + 2, "crit", `crítico ${n0(bmax + 2)} %`]] });
  grafico($("g-temp"), filas, { ...base, alto: 150, series: [["temp", "var(--temp)"]],
    banda: [ahora?.material?.tmin ?? 15, ahora?.material?.tmax ?? 25] });
}

function render() { renderEstado(); renderBanda(); renderTiles(); renderGraficos(); }

// En vivo
async function iniciar() {
  render();
  const [cfg] = await Promise.all([json("/api/config"), cargarAhora(), cargarHistorial(6)]);
  try {
    conectarMqtt(cfg, ["datos", "estado"], {
      alDato: (d) => {
        const p = puntoDeMqtt(d);
        if (!p) return;
        vivo.push(p); ultimoVivo = Date.now(); espDesconectado = null;
        vivo = vivo.filter((p) => p.t > Date.now() - 24 * 3600000);
        render();
      },
      alEstado: (txt, retenido) => { if (txt === "desconectado" && !retenido) { espDesconectado = Date.now(); render(); } },
      alCambio: (ok) => { mqttOk = ok; renderEstado(); },
    });
  } catch (e) { mqttOk = false; }
  // El último minuto todavía no está en InfluxDB (la cámara sube cada 60 s): se completa a los 70 s.
  setTimeout(() => cargarHistorial(rangoH), 70000);
  // Sin MQTT (red que lo bloquea): leer InfluxDB cada 30 s. El semáforo se refresca cada 5 min.
  setInterval(() => { if (!mqttOk || Date.now() - ultimoVivo > 40000) cargarAhora(); }, 30000);
  setInterval(cargarAhora, 5 * 60000);
  setInterval(() => cargarHistorial(rangoH), 10 * 60000);
  setInterval(renderEstado, 5000);
}

document.querySelectorAll(".rangos button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".rangos button").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
  rangoH = +b.dataset.h;
  renderGraficos();
  cargarHistorial(rangoH);
}));
window.addEventListener("resize", renderGraficos);

// Descarga
let datos = null, clave = "";
const hoy = hoyChile();
$("desde").min = $("hasta").min = sumarDias(hoy, -30);
$("desde").max = $("hasta").max = hoy;
$("desde").value = $("hasta").value = hoy;
const nombre = () => `camara_humedad_${$("desde").value}_a_${$("hasta").value}_cada_${$("cada").value}`;

function pedido() {
  const d = $("desde").value, h = $("hasta").value, c = $("cada").value;
  if (!d || !h) throw new Error("Elige las dos fechas");
  if (d > h) throw new Error("La fecha 'desde' es después de 'hasta'");
  return [d, h, c];
}

async function asegurarDatos() {
  const [d, h, c] = pedido();
  if (datos && clave === `${d}|${h}|${c}`) return datos;
  $("btn-ver").disabled = $("btn-xlsx").disabled = $("btn-csv").disabled = true;
  try {
    datos = await bajarDatos(d, h, c, (i, n) => { $("info-tabla").textContent = n > 1 ? `Cargando parte ${i} de ${n}…` : "Cargando…"; });
    clave = `${d}|${h}|${c}`;
    return datos;
  } finally { $("btn-ver").disabled = false; }
}

async function accion(fn) {
  try {
    const filas = await asegurarDatos();
    mostrarTabla($("filas"), filas);
    $("tabla").hidden = !filas.length;
    $("info-tabla").textContent = filas.length
      ? `${filas.length.toLocaleString("es-CL")} filas${filas.length > 50 ? " · la tabla muestra las primeras 50; el archivo trae todas" : ""}`
      : "No hay datos en ese rango.";
    $("btn-xlsx").disabled = $("btn-csv").disabled = !filas.length;
    if (fn && filas.length) await fn(filas, nombre());
  } catch (e) {
    $("info-tabla").textContent = "No se pudo: " + e.message;
  }
}

$("btn-ver").addEventListener("click", () => accion());
$("btn-xlsx").addEventListener("click", () => accion(descargarExcel));
$("btn-csv").addEventListener("click", () => accion(descargarCsv));
for (const id of ["desde", "hasta", "cada"]) $(id).addEventListener("change", () => { $("btn-xlsx").disabled = $("btn-csv").disabled = true; });
document.querySelectorAll("[data-atajo]").forEach((b) => b.addEventListener("click", () => {
  $("desde").value = sumarDias(hoy, -b.dataset.atajo); $("hasta").value = hoy;
  if (+b.dataset.atajo >= 29 && $("cada").value === "1m") $("cada").value = "10m";
  accion();
}));

iniciar();
