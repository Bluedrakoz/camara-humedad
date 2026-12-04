import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, pbkdf2Sync } from "node:crypto";
import { firmarSesion, verificarSesion, firmarComando, comandoPermitido, igualSeguro, verificarUsuario } from "./seguridad.js";

const SECRETO = "secreto-de-prueba-123";
const AHORA = Date.parse("2026-11-30T05:00:00Z");
const H = 3600000;

// Mismo formato que escribe herramientas/crear_usuario.py: usuario:iteraciones:sal_hex:hash_hex
function entrada(usuario, clave, sal = "00112233445566778899aabbccddeeff", iter = 10000) {
  return `${usuario}:${iter}:${sal}:${pbkdf2Sync(clave, Buffer.from(sal, "hex"), iter, 32, "sha256").toString("hex")}`;
}
const USUARIOS = [entrada("ana", "clave-ana-1"), entrada("beto", "otra clave 2", "ffeeddccbbaa99887766554433221100")].join(";");

test("usuario y contraseña correctos → devuelve el usuario", async () => {
  assert.equal(await verificarUsuario(USUARIOS, "ana", "clave-ana-1"), "ana");
  assert.equal(await verificarUsuario(USUARIOS, "Beto", "otra clave 2"), "beto");   // el usuario no distingue mayúsculas
});

test("contraseña mala, usuario que no existe o datos vacíos → null", async () => {
  assert.equal(await verificarUsuario(USUARIOS, "ana", "clave-ana-2"), null);
  assert.equal(await verificarUsuario(USUARIOS, "ana", "otra clave 2"), null);      // la de otro usuario no sirve
  assert.equal(await verificarUsuario(USUARIOS, "carla", "clave-ana-1"), null);
  assert.equal(await verificarUsuario(USUARIOS, "", ""), null);
  assert.equal(await verificarUsuario("", "ana", "clave-ana-1"), null);
});

test("sesión recién firmada es válida y dice quién es", async () => {
  const t = await firmarSesion(SECRETO, AHORA, "ana");
  assert.equal(await verificarSesion(SECRETO, t, AHORA + H), "ana");
});

test("sesión alterada, con otro secreto o con otro usuario no vale", async () => {
  const t = await firmarSesion(SECRETO, AHORA, "ana");
  const [vence, usuario, firma] = t.split(".");
  assert.equal(await verificarSesion(SECRETO, `${Number(vence) + H}.${usuario}.${firma}`, AHORA), null);
  assert.equal(await verificarSesion(SECRETO, `${vence}.beto.${firma}`, AHORA), null);
  assert.equal(await verificarSesion("otro", t, AHORA), null);
  assert.equal(await verificarSesion(SECRETO, "basura", AHORA), null);
  assert.equal(await verificarSesion(SECRETO, undefined, AHORA), null);
});

test("sesión de hace 13 h ya venció", async () => {
  const t = await firmarSesion(SECRETO, AHORA - 13 * H, "ana");
  assert.equal(await verificarSesion(SECRETO, t, AHORA), null);
});

test("firma de comando = HMAC-SHA256 hex de 'COMANDO|ms' (lo mismo que calcula el ESP32)", async () => {
  const clave = "a1b2c3d4e5f6", ms = 1796016445000;
  const esperado = createHmac("sha256", clave).update(`RED|${ms}`).digest("hex");
  assert.equal(await firmarComando(clave, "RED", ms), `RED|${ms}|${esperado}`);
});

test("solo comandos de la lista", () => {
  for (const c of ["AUTO", "PRUEBA", "SINAGUA", "CONAGUA", "IA", "RED", "DETENER", "FAN 0", "FAN 50", "FAN 100", "HUM 100"]) {
    assert.equal(comandoPermitido(c), true, c);
  }
  for (const c of ["FAN 150", "HUM -1", "BORRAR", "", "RED|1|x", "fan 50"]) assert.equal(comandoPermitido(c), false, c);
});

test("igualSeguro compara textos", () => {
  assert.equal(igualSeguro("abc", "abc"), true);
  assert.equal(igualSeguro("abc", "abd"), false);
  assert.equal(igualSeguro("abc", "abcd"), false);
});
