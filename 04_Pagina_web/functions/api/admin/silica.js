// POST → "Sílica cambiada ahora" (el semáforo ignora los secados de antes). DELETE → deshacer.
export async function onRequestPost({ env }) {
  if (!env.ESTADO) return Response.json({ error: "Falta el KV ESTADO" }, { status: 500 });
  const ms = Date.now();
  await env.ESTADO.put("silica_cambio", String(ms));
  return Response.json({ cambioMs: ms });
}

export async function onRequestDelete({ env }) {
  await env.ESTADO?.delete("silica_cambio");
  return Response.json({ cambioMs: null });
}
