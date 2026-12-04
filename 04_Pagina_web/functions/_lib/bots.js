// Lo que contestan los bots de WhatsApp y Telegram según lo que les escriban (el mismo texto en los dos).
import { textoEstado, fechaChile, EMOJI } from "./mensaje.js";

const PAGINA = "https://camara-humedad.pages.dev";

// "ayuda" (primer mensaje o /start), "silica" (solo el semáforo) o "estado" (todo lo demás).
export function tipoPregunta(texto) {
  const t = String(texto || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/^\/?(start|ayuda|help|menu|hola)\b/.test(t)) return "ayuda";
  if (/silica/.test(t)) return "silica";
  return "estado";
}

export function textoAyuda() {
  return [
    "Hola, soy el bot de la cámara de humedad (proyecto de título INACAP).",
    "Escríbeme:",
    "• estado → humedad, temperatura, predicción de la IA y sílica",
    "• sílica → solo el semáforo de la sílica",
    "• /alertas → si hay algún problema ahora",
    "• /silenciar (o /silenciar 2 para 2 horas) → pausa los avisos automáticos · /avisos → los vuelve a activar",
    `Página en vivo: ${PAGINA}`,
  ].join("\n");
}

const CONSEJO = {
  rojo: "Hay que cambiarla (30 g de sílica seca).",
  amarillo: "Tenerla lista para cambiarla pronto.",
  verde: "No hay que hacer nada.",
  sin_datos: "No hay datos de las últimas 24 h.",
};

export function textoSilica(silica, ahoraMs) {
  const s = silica || { color: "sin_datos", texto: "sin datos" };
  return [`Sílica · ${fechaChile(ahoraMs)}`, `${EMOJI[s.color] ?? "⚪"} ${s.texto}`, CONSEJO[s.color] ?? ""]
    .filter(Boolean).join("\n");
}

// datos = lo que entrega leerAhora() ({ lectura, silica, enLinea }), o null si InfluxDB no respondió.
export function respuesta(texto, datos, ahoraMs) {
  const tipo = tipoPregunta(texto);
  if (!datos) {
    const aviso = "No pude leer los datos de la cámara en este momento. Prueba de nuevo en un minuto.";
    return tipo === "ayuda" ? `${textoAyuda()}\n\n${aviso}` : aviso;
  }
  const estado = textoEstado(datos.lectura, datos.silica, datos.enLinea, ahoraMs, datos.material);
  if (tipo === "silica") return textoSilica(datos.silica, ahoraMs);
  if (tipo === "ayuda") return `${textoAyuda()}\n\n${estado}`;
  return estado;
}
