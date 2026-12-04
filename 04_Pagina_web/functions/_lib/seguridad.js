// Login de admin (cookie firmada) y firma de comandos para el ESP32. Usa Web Crypto (Cloudflare y Node).
const DURACION_SESION = 12 * 3600000;
const enc = new TextEncoder();

export async function hmacHex(clave, texto) {
  const k = await crypto.subtle.importKey("raw", enc.encode(clave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(texto)));
  return [...firma].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function igualSeguro(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const deHex = (h) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));

async function pbkdf2Hex(clave, salHex, iteraciones) {
  const k = await crypto.subtle.importKey("raw", enc.encode(clave), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: deHex(salHex), iterations: iteraciones }, k, 256));
}

// usuarios = "usuario:iteraciones:sal_hex:hash_hex;..." (lo arma herramientas/crear_usuario.py; no guarda contraseñas).
// Devuelve el nombre del usuario si la contraseña calza, o null.
export async function verificarUsuario(usuarios, usuario, clave) {
  const lista = String(usuarios || "").split(";").map((e) => e.trim().split(":")).filter((p) => p.length === 4);
  const u = String(usuario || "").trim().toLowerCase();
  const e = lista.find((p) => p[0].toLowerCase() === u);
  // Si el usuario no existe igual se calcula un hash, para que la respuesta tarde lo mismo.
  const [nombre, iter, sal, hash] = e || ["", "10000", "00", "x"];
  const calc = await pbkdf2Hex(String(clave || ""), sal, Math.min(Number(iter) || 10000, 100000));
  return e && u && clave && igualSeguro(calc, hash) ? nombre : null;
}

export async function firmarSesion(secreto, ahoraMs, usuario) {
  const vence = ahoraMs + DURACION_SESION;
  return `${vence}.${usuario}.${await hmacHex(secreto, `sesion|${vence}|${usuario}`)}`;
}

// Devuelve el usuario de la sesión, o null si no es válida o venció.
export async function verificarSesion(secreto, token, ahoraMs) {
  const [vence, usuario, firma, ...resto] = String(token || "").split(".");
  const v = Number(vence);
  if (resto.length || !v || !usuario || !firma || v <= ahoraMs || v > ahoraMs + DURACION_SESION + 60000) return null;
  return igualSeguro(firma, await hmacHex(secreto, `sesion|${vence}|${usuario}`)) ? usuario : null;
}

// Mismo cálculo que comandoFirmadoValido() en el ESP32: HMAC-SHA256("<COMANDO>|<ms>") en hex.
export async function firmarComando(clave, comando, ms) {
  return `${comando}|${ms}|${await hmacHex(clave, `${comando}|${ms}`)}`;
}

const SIMPLES = new Set(["AUTO", "PRUEBA", "SINAGUA", "CONAGUA", "IA", "RED", "DETENER", "BANDA"]);
export function comandoPermitido(c) {
  if (SIMPLES.has(c)) return true;
  const m = /^(FAN|HUM) (\d{1,3})$/.exec(c || "");
  if (m) return +m[2] <= 100;
  // BANDA <min> <max> <MATERIAL>: la misma validación que hace el ESP32 (20 a 75 %HR, al menos 2 de ancho)
  const b = /^BANDA (\d{2}(?:\.\d)?) (\d{2}(?:\.\d)?) ([A-Z0-9_]{1,16})$/.exec(c || "");
  return !!b && +b[1] >= 20 && +b[2] <= 75 && +b[2] - +b[1] >= 2;
}

export function leerCookie(request, nombre) {
  const c = request.headers.get("Cookie") || "";
  const m = c.match(new RegExp(`(?:^|;\\s*)${nombre}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}
