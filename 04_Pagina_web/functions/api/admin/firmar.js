// POST {comando} → {mensaje} firmado para publicar en <prefijo>/comandos (el ESP32 lo verifica).
import { firmarComando, comandoPermitido } from "../../_lib/seguridad.js";
import { error } from "../../_lib/respuesta.js";

export async function onRequestPost({ env, request }) {
  const { comando } = await request.json().catch(() => ({}));
  if (!comandoPermitido(comando)) return error(400, "Comando no permitido");
  return Response.json({ mensaje: await firmarComando(env.CLAVE_FIRMA, comando, Date.now()) });
}
