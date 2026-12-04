// Descarga pública: ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&cada=1m|5m|10m|1h (hora de Chile, promedio de cada intervalo).
// Máximo 5 000 filas por consulta (CPU del plan gratis); la página pide los rangos largos por partes.
import { serieAgregada } from "../_lib/influx.js";
import { validarRango } from "../_lib/rango.js";
import { conCache, error } from "../_lib/respuesta.js";

export function onRequestGet({ env, request }) {
  const q = new URL(request.url).searchParams;
  const r = validarRango(q.get("desde"), q.get("hasta"), q.get("cada"), Date.now(), { maxFilas: 5000 });
  if (!r.ok) return error(400, r.error);
  return conCache(request, 60, async () => ({ filas: await serieAgregada(env, r.inicio, r.fin, r.cada, ["temperatura", "humedad"]) }));
}
