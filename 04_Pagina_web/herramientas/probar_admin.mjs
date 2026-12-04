// Prueba la API de admin contra el servidor local (npx wrangler pages dev). Lee .dev.vars; imprime solo resultados.
// Uso: node herramientas/probar_admin.mjs [http://127.0.0.1:8788]
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";

const BASE = process.argv[2] || "http://127.0.0.1:8788";
const vars = Object.fromEntries(readFileSync(new URL("../.dev.vars", import.meta.url), "utf-8").split(/\r?\n/)
  .filter((l) => l.includes("=")).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }));

let ok = 0, mal = 0;
const revisar = (nombre, cond, extra = "") => { cond ? ok++ : mal++; console.log(`${cond ? "✔" : "✖"} ${nombre}${extra ? "  " + extra : ""}`); };
const pedir = (ruta, op = {}) => fetch(BASE + ruta, op);
const conJson = (cuerpo, cookie, method = "POST") => ({ method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });

revisar("sin login, /api/admin/estado da 401", (await pedir("/api/admin/estado")).status === 401);
revisar("sin login, /api/admin/firmar da 401", (await pedir("/api/admin/firmar", conJson({ comando: "RED" }))).status === 401);
revisar("contraseña mala da 401", (await pedir("/api/login", conJson({ usuario: "prueba", clave: "no-es" }))).status === 401);
revisar("usuario que no existe da 401", (await pedir("/api/login", conJson({ usuario: "nadie", clave: vars.PRUEBA_CLAVE }))).status === 401);
revisar("sin usuario da 401", (await pedir("/api/login", conJson({ clave: vars.PRUEBA_CLAVE }))).status === 401);
const r = await pedir("/api/login", conJson({ usuario: "Prueba", clave: vars.PRUEBA_CLAVE }));
const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
revisar("usuario y contraseña buenos dan 200 y cookie HttpOnly", r.status === 200 && /HttpOnly/i.test(r.headers.get("set-cookie") || ""));
const quien = await (await pedir("/api/login", { headers: { Cookie: cookie } })).json();
revisar("la sesión sabe quién es", quien.usuario === "prueba", quien.usuario);
revisar("cookie alterada da 401", (await pedir("/api/admin/estado", { headers: { Cookie: cookie.slice(0, -2) + "00" } })).status === 401);
const usuarios = String(vars.ADMIN_USUARIOS).split(";").map((e) => e.split(":")[0]);
revisar("están los usuarios de la web (sin contraseñas guardadas)", ["jere", "seba", "admin"].every((u) => usuarios.includes(u)),
  usuarios.join(", "));

const e = await pedir("/api/admin/estado", { headers: { Cookie: cookie } });
const ej = await e.json();
revisar("con login, estado del ESP32", e.status === 200 && ej.estado && ej.estado.rssi != null, ej.estado ? `rssi ${ej.estado.rssi}, heap ${Math.round(ej.estado.heap_libre / 1024)} kB` : "");

const f = await (await pedir("/api/admin/firmar", conJson({ comando: "RED" }, cookie))).json();
const [cmd, ms, firma] = String(f.mensaje).split("|");
const esperada = createHmac("sha256", vars.CLAVE_FIRMA).update(`${cmd}|${ms}`).digest("hex");
revisar("comando firmado con la clave del ESP32", cmd === "RED" && firma === esperada && Math.abs(Date.now() - ms) < 5000);
revisar("comando fuera de la lista da 400", (await pedir("/api/admin/firmar", conJson({ comando: "FAN 150" }, cookie))).status === 400);

const fin = Date.now(), ini = fin - 3600000;
const c = await (await pedir(`/api/admin/crudos?inicio=${ini}&fin=${fin}`, { headers: { Cookie: cookie } })).json();
revisar("crudos de 1 h (~360 filas cada 10 s)", c.filas && c.filas.length > 300, `${c.filas?.length} filas`);
revisar("crudos de más de 6 h da 400", (await pedir(`/api/admin/crudos?inicio=${fin - 7 * 3600000}&fin=${fin}`, { headers: { Cookie: cookie } })).status === 400);

const s = await (await pedir("/api/admin/silica", conJson(null, cookie))).json();
const a = await (await pedir(`/api/ahora?t=${Date.now()}`)).json();
revisar("botón sílica cambiada → semáforo verde", s.cambioMs && a.silica.color === "verde" && a.silica.cambioMs === s.cambioMs, a.silica.texto);
await pedir("/api/admin/silica", conJson(null, cookie, "DELETE"));
const b = await (await pedir(`/api/ahora?t=${Date.now() + 1}`)).json();
revisar("deshacer → vuelve a contar los secados de antes", b.silica.cambioMs === null, b.silica.texto);

console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
