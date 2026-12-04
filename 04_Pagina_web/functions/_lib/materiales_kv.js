// Materiales agregados o editados en la vista admin: se guardan en el KV "ESTADO", clave "materiales_custom".
import { buscarMaterial, POR_DEFECTO } from "../../public/materiales.js";

export async function personalizados(env) {
  try { return JSON.parse((await env.ESTADO?.get("materiales_custom")) || "{}"); } catch { return {}; }
}

// Datos completos del material (catálogo + lo editado). Si el código no se conoce, usa los valores por defecto.
export async function infoMaterial(env, id) {
  const codigo = id || POR_DEFECTO.id;
  return buscarMaterial(codigo, await personalizados(env)) || { ...POR_DEFECTO, id: codigo, nombre: codigo.replace(/_/g, " ") };
}
