// Materiales editados o agregados en la vista admin (KV "materiales_custom"). Protegido por el login (_middleware).
// GET → lista completa · POST {id?, nombre, min, max, tmin, tmax, fuente?, tfuente?} → guarda · DELETE {id} → borra
// (un material del catálogo vuelve a los valores de su fuente; uno agregado desaparece).
import { MATERIALES, listaMateriales, codigoDe, validarMaterial } from "../../../public/materiales.js";
import { personalizados } from "../../_lib/materiales_kv.js";

const respuesta = async (env, extra = {}) => Response.json({ lista: listaMateriales(await personalizados(env)), ...extra });

export const onRequestGet = ({ env }) => respuesta(env);

export async function onRequestPost({ env, request }) {
  if (!env.ESTADO) return Response.json({ error: "Falta el KV ESTADO" }, { status: 500 });
  const b = await request.json().catch(() => ({}));
  const problema = validarMaterial(b);
  if (problema) return Response.json({ error: problema }, { status: 400 });
  const custom = await personalizados(env);
  let id = String(b.id || "");
  if (!/^[a-z0-9_]{1,16}$/.test(id) || !(MATERIALES.some((m) => m.id === id) || custom[id])) {
    id = codigoDe(b.nombre);                                          // material nuevo: código a partir del nombre
    for (let i = 2; MATERIALES.some((m) => m.id === id) || (custom[id] && custom[id].nombre !== b.nombre); i++) {
      id = codigoDe(b.nombre).slice(0, 13) + "_" + i;
    }
  }
  const texto = (v, max) => String(v || "").trim().slice(0, max);
  const r1 = (v) => Math.round(Number(v) * 10) / 10;
  custom[id] = { nombre: texto(b.nombre, 60), min: r1(b.min), max: r1(b.max), tmin: r1(b.tmin), tmax: r1(b.tmax),
    ...(b.fuente ? { fuente: texto(b.fuente, 300) } : {}), ...(b.tfuente ? { tfuente: texto(b.tfuente, 300) } : {}) };
  await env.ESTADO.put("materiales_custom", JSON.stringify(custom));
  return respuesta(env, { id });
}

export async function onRequestDelete({ env, request }) {
  const { id } = await request.json().catch(() => ({}));
  const custom = await personalizados(env);
  delete custom[String(id)];
  await env.ESTADO?.put("materiales_custom", JSON.stringify(custom));
  return respuesta(env);
}
