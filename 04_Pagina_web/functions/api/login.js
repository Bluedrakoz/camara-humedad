// POST {usuario, clave} → cookie de sesión de 12 h. GET → quién tiene la sesión. DELETE → cerrar sesión.
import { firmarSesion, verificarSesion, verificarUsuario, leerCookie } from "../_lib/seguridad.js";
import { error } from "../_lib/respuesta.js";

const COOKIE = "sesion";

export async function onRequestPost({ env, request }) {
  const { usuario, clave } = await request.json().catch(() => ({}));
  const nombre = await verificarUsuario(env.ADMIN_USUARIOS, usuario, clave);
  if (!nombre) {
    await new Promise((r) => setTimeout(r, 1000));   // frena a quien pruebe claves
    return error(401, "Usuario o contraseña incorrectos");
  }
  const token = await firmarSesion(env.ADMIN_SECRETO, Date.now(), nombre);
  return Response.json({ usuario: nombre }, {
    headers: { "Set-Cookie": `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200` },
  });
}

export async function onRequestGet({ env, request }) {
  const usuario = await verificarSesion(env.ADMIN_SECRETO, leerCookie(request, COOKIE), Date.now());
  return usuario ? Response.json({ usuario }) : error(401, "Inicia sesión");
}

export const onRequestDelete = () =>
  Response.json({ ok: true }, { headers: { "Set-Cookie": `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0` } });
