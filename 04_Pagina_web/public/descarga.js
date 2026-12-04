// Descarga de datos: pide /api/datos por partes, arma la tabla y genera Excel (.xlsx) o CSV para Excel en español.
import { json, sumarDias, fechaChile, horaChile, f1, nivelHum } from "./comun.js";

const DIAS_POR_PARTE = { "1m": 1, "5m": 3, "10m": 7, "1h": 30 };   // cada parte queda bajo 5 000 filas
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";

export async function bajarDatos(desde, hasta, cada, progreso) {
  const partes = [];
  for (let d = desde; d <= hasta;) {
    const h = sumarDias(d, DIAS_POR_PARTE[cada] - 1) < hasta ? sumarDias(d, DIAS_POR_PARTE[cada] - 1) : hasta;
    partes.push([d, h]);
    d = sumarDias(h, 1);
  }
  let filas = [];
  for (let i = 0; i < partes.length; i++) {
    progreso?.(i + 1, partes.length);
    const j = await json(`/api/datos?desde=${partes[i][0]}&hasta=${partes[i][1]}&cada=${cada}`);
    filas = filas.concat(j.filas);
  }
  return filas;
}

// "Estado" de cada fila respecto de la banda del material vigente (la página la fija con fijarBanda)
let banda = [50, 53];
export const fijarBanda = (b) => { banda = b; };
const estado = (h) => (h == null ? "" : h > banda[1] ? "Alta" : h < banda[0] ? "Baja" : "Óptima");
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
export const filasTabla = (datos) => datos.map((f) => [fechaChile(f.t), horaChile(f.t), r2(f.temp), r2(f.hum), estado(f.hum)]);
const ENCABEZADO = ["Fecha", "Hora", "Temperatura (°C)", "Humedad (%)", "Estado"];

export function mostrarTabla(tbody, datos, max = 50) {
  tbody.replaceChildren(...datos.slice(0, max).map((f) => {
    const tr = document.createElement("tr");
    const celdas = [fechaChile(f.t), horaChile(f.t), f.temp == null ? "–" : f1(f.temp), f.hum == null ? "–" : f1(f.hum), estado(f.hum)];
    celdas.forEach((v, i) => {
      const td = document.createElement("td"); td.textContent = v;
      if (i === 4 && f.hum != null) td.className = nivelHum(f.hum, banda)[0];
      tr.append(td);
    });
    return tr;
  }));
}

function bajarArchivo(blob, nombre) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function cargarScript(src) {
  return new Promise((ok, mal) => {
    if (window.XLSX) return ok();
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => mal(new Error("No se pudo cargar el generador de Excel"));
    document.head.append(s);
  });
}

export async function descargarExcel(datos, nombre) {
  await cargarScript(XLSX_URL);
  const hoja = XLSX.utils.aoa_to_sheet([ENCABEZADO, ...filasTabla(datos)]);
  hoja["!cols"] = [{ wch: 12 }, { wch: 7 }, { wch: 17 }, { wch: 13 }, { wch: 9 }];
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, "Datos");
  XLSX.writeFile(libro, nombre + ".xlsx");
}

// CSV con punto y coma y coma decimal: así lo abre bien Excel configurado en español.
export function descargarCsv(datos, nombre) {
  const num = (v) => (v == null ? "" : String(v).replace(".", ","));
  const txt = [ENCABEZADO.join(";"), ...filasTabla(datos).map((r) => [r[0], r[1], num(r[2]), num(r[3]), r[4]].join(";"))].join("\r\n");
  bajarArchivo(new Blob(["﻿" + txt + "\r\n"], { type: "text/csv;charset=utf-8" }), nombre + ".csv");
}
