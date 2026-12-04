// Todo /api/admin/* exige la cookie de sesión del login. El usuario queda en data.usuario.
import { verificarSesion, leerCookie } from "../../_lib/seguridad.js";
import { error } from "../../_lib/respuesta.js";

export async function onRequest({ env, request, next, data }) {
  const usuario = await verificarSesion(env.ADMIN_SECRETO, leerCookie(request, "sesion"), Date.now());
  if (!usuario) return error(401, "Inicia sesión");
  data.usuario = usuario;
  const res = await next();
  const r = new Response(res.body, res);
  r.headers.set("Cache-Control", "no-store");
  return r;
}
