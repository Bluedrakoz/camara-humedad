// Historial para los gráficos al abrir la página: ?horas=6|24|168.
import { serieAgregada } from "../_lib/influx.js";
import { conCache, error } from "../_lib/respuesta.js";

const AGRUPA = { 6: "1m", 24: "2m", 168: "15m" };

export function onRequestGet({ env, request }) {
  const horas = Number(new URL(request.url).searchParams.get("horas") || 6);
  if (!(horas in AGRUPA)) return error(400, "horas debe ser 6, 24 o 168");
  return conCache(request, 60, async () => {
    const fin = Date.now();
    return { cada: AGRUPA[horas], filas: await serieAgregada(env, fin - horas * 3600000, fin, AGRUPA[horas],
      ["temperatura", "humedad", "ventilador_pct", "humidificador_pct", "humedad_prevista", "humedad_min", "humedad_max"]) };
  });
}
