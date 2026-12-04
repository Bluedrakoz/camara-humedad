// Respuestas JSON con caché corta (Cache API de Cloudflare: si no está disponible, simplemente consulta siempre).
export async function conCache(request, segundos, crear) {
  const cache = globalThis.caches?.default;
  const clave = new Request(new URL(request.url).toString(), { method: "GET" });
  if (cache) {
    const hit = await cache.match(clave);
    if (hit) return hit;
  }
  let res;
  try {
    res = Response.json(await crear(), { headers: { "Cache-Control": `public, max-age=${segundos}` } });
  } catch (e) {
    return Response.json({ error: "No se pudo leer InfluxDB" }, { status: 502 });
  }
  if (cache) await cache.put(clave, res.clone());
  return res;
}

export const error = (status, mensaje) => Response.json({ error: mensaje }, { status });
