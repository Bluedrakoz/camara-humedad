// Datos crudos (cada 10 s) entre ?inicio=ms&fin=ms, máximo 6 h por consulta (la página pide por partes).
import { consultar, fluxMedicion } from "../../_lib/influx.js";
import { error } from "../../_lib/respuesta.js";

const MAX = 6 * 3600000;

export async function onRequestGet({ env, request }) {
  const q = new URL(request.url).searchParams;
  const inicio = Number(q.get("inicio")), fin = Number(q.get("fin"));
  if (!inicio || !fin || fin <= inicio || fin - inicio > MAX) return error(400, "Rango inválido (máximo 6 h)");
  const filas = await consultar(env, fluxMedicion(env, "Camara", inicio, fin));
  return Response.json({
    filas: filas.filter((f) => f._time).map((f) => ({
      t: Date.parse(f._time), temp: f.temperatura, hum: f.humedad, fan: f.ventilador_pct, humi: f.humidificador_pct,
      prev: f.humedad_prevista ?? null, modo: f.modo ?? "",
    })),
  });
}
