// Texto de estado para WhatsApp y Telegram (hora de Chile).
import { nombreMaterial, tempPreocupante, rangoTemp } from "../../public/materiales.js";
const FMT = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

// "DD-MM HH:MM" en hora de Chile
export function fechaChile(ms) {
  const p = Object.fromEntries(FMT.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const d2 = (x) => String(x).padStart(2, "0");
  return `${d2(p.day)}-${d2(p.month)} ${d2(p.hour)}:${d2(p.minute)}`;
}

const uno = (v) => v.toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const entero = (v) => v.toLocaleString("es-CL", { maximumFractionDigits: 1 });
export const EMOJI = { verde: "🟢", amarillo: "🟡", rojo: "🔴", sin_datos: "⚪" };

// info = datos del material (nombre, temperatura recomendada); si no viene, se busca en el catálogo.
export function textoEstado(lectura, semaforo, enLinea, ahoraMs, info = null) {
  const l = [`Cámara de humedad · ${fechaChile(ahoraMs)}`];
  if (!lectura) {
    l.push("Sin datos de la cámara en las últimas 24 h.");
    return l.join("\n");
  }
  const bmin = lectura.bmin ?? 50, bmax = lectura.bmax ?? 53, rango = `${entero(bmin)}–${entero(bmax)} %`;
  const nivel = lectura.hum > bmax ? "alta; " : lectura.hum < bmin ? "baja; " : "";
  l.push(`🏛️ Material: ${info?.nombre || nombreMaterial(lectura.material || "original")}`);
  l.push(`💧 Humedad: ${uno(lectura.hum)} % (${nivel}óptimo ${rango})`);
  l.push(`🌡️ Temperatura: ${uno(lectura.temp)} °C` +
    (tempPreocupante(lectura.temp, info) ? ` (⚠️ preocupante: fuera de ${rangoTemp(info)})` : ` (recomendado ${rangoTemp(info)})`));
  if (lectura.pmin != null && lectura.pmax != null) {
    l.push(`🔮 En 10 min (IA): entre ${uno(lectura.pmin)} y ${uno(lectura.pmax)} % (90 % de confianza)`);
    if (lectura.alerta) l.push(`⚠️ La IA avisa que la humedad podría salir de ${rango} en los próximos 10 min`);
  }
  l.push(`${EMOJI[semaforo.color] ?? "⚪"} Sílica: ${semaforo.texto}`);
  l.push(enLinea ? "ESP32 en línea" : `⚠️ ESP32 sin conexión desde ${fechaChile(lectura.t)} (los datos son de esa hora)`);
  return l.join("\n");
}
