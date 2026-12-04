// Materiales de museo: humedad relativa (HR) recomendada y fórmulas para pasar nuestros datos a cada material.
// Lo usan la vista admin (selector), la página pública y los bots (functions/ lo importa desde aquí).
// Fuentes completas y explicación: 07_Documentos/Materiales_HR_y_formulas.pdf

// min/max: rango recomendado (%HR). modelo: cálculo extra que aplica ("madera" = contenido de humedad de
// equilibrio, "papel" = vida relativa por isopermas). Los códigos (id) van en el comando BANDA del ESP32.
// tmin/tmax: temperatura recomendada (°C). La cámara NO controla la temperatura: es el rango que, si se sale,
// se avisa como "preocupante" (página, /estado y alertas de Telegram). tfuente: de dónde sale.
const T_GENERAL = { tmin: 15, tmax: 25, tfuente: "IIC e ICOM-CC (2014): 15–25 °C; Bizot (2023): 16–25 °C." };
const T_FRESCO = { tmin: 15, tmax: 20, tfuente: "IPI (RIT): sobre 20 °C ya es alto para papel y cuero; mientras más frío, más dura (CCI; Strlič et al., 2015)." };

export const MATERIALES = [
  // Banda de prueba del proyecto, respaldada con la clase AA de ASHRAE (control de precisión) que publica la CCI.
  { id: "original", nombre: "Colección de precisión (ASHRAE clase AA)", min: 50, max: 53, modelo: null,
    fuente: "ASHRAE, clase AA (control de precisión), según la CCI (Gobierno de Canadá): consigna 50 % con fluctuaciones cortas de ±5 % y sin cambio estacional. La banda 50–53 % queda dentro y es más estrecha.",
    tmin: 17, tmax: 23, tfuente: "Criterio del proyecto (17–23 °C), dentro de 15–25 °C (IIC e ICOM-CC, 2014); ASHRAE AA admite ±2 °C de fluctuación corta." },
  { id: "general", nombre: "Colección mixta (general)", min: 45, max: 55, modelo: null,
    fuente: "IIC e ICOM-CC (2014): 45–55 % ±5 %; Bizot Green Protocol (2023): 40–60 %.", ...T_GENERAL },
  { id: "papel", nombre: "Papel y documentos de archivo", min: 35, max: 45, modelo: "papel",
    fuente: "ISO 11799: 30–45 % para papel; Strlič et al. (2015, Heritage Science): menos HR, más vida.", ...T_FRESCO },
  { id: "pergamino", nombre: "Pergamino y vitela", min: 50, max: 60, modelo: null,
    fuente: "ISO 11799: 50–60 % para pergamino y cuero; Hansen et al. (1992, JAIC): lo usual 50–65 %.", ...T_FRESCO },
  { id: "cuero", nombre: "Cuero y pieles", min: 50, max: 60, modelo: null,
    fuente: "ISO 11799: 50–60 % para cuero y pergamino; CCI: moho en cuero con 70 % por 100 días.", ...T_FRESCO },
  { id: "madera", nombre: "Madera (esculturas, muebles)", min: 45, max: 55, modelo: "madera",
    fuente: "IIC e ICOM-CC (2014): 45–55 %; CCI: sin daño con ±5 % aun en objetos muy sensibles.", ...T_GENERAL },
  { id: "pintura_tabla", nombre: "Pintura sobre tabla", min: 45, max: 55, modelo: "madera",
    fuente: "Bratasz et al. (2020, Heritage Science): 40–60 % seguro para pinturas; por ser muy sensible se usa el centro, 45–55 %.", ...T_GENERAL },
  { id: "pintura_tela", nombre: "Pintura sobre tela (lienzo)", min: 40, max: 60, modelo: null,
    fuente: "Bizot (2023): 40–60 % para pinturas en tela; Bratasz et al. (2020): 40–60 % seguro.", ...T_GENERAL },
  { id: "mascaras", nombre: "Máscaras y objetos etnográficos", min: 45, max: 55, modelo: "madera",
    fuente: "Madera pintada, fibras, plumas y cuero: rango de orgánicos (IIC e ICOM-CC, 2014); CCI: incrustaciones sensibles.", ...T_GENERAL },
  { id: "textiles", nombre: "Textiles", min: 45, max: 55, modelo: null,
    fuente: "IIC e ICOM-CC (2014): 45–55 %; CCI: textiles sucios o almidonados se enmohecen desde ~70 %.", ...T_GENERAL },
  { id: "hueso_marfil", nombre: "Hueso, marfil, dientes y conchas", min: 30, max: 55, modelo: null,
    fuente: "NPS Museum Handbook (2016): 30–55 % (bajo 30 % hay daño mecánico).", ...T_GENERAL },
  { id: "fotografias", nombre: "Fotografías", min: 30, max: 40, modelo: null,
    fuente: "NPS Museum Handbook (2016): 30–40 %; ISO 18920: copias en papel 30–50 %.",
    tmin: 10, tmax: 18, tfuente: "NARA: copias en blanco y negro 10–18 °C (50–65 °F); Library of Congress: 21 °C o menos. Películas y color: en frío (NPS)." },
  { id: "plasticos", nombre: "Plásticos", min: 30, max: 45, modelo: null,
    fuente: "NPS Museum Handbook (2016): 30–45 %.",
    tmin: 15, tmax: 20, tfuente: "IPI (RIT): los plásticos se degradan rápido con calor (12 °C ya es alto para los más inestables); NARA: según el tipo." },
  { id: "vidrio", nombre: "Vidrio inestable (cuentas, vidrio antiguo)", min: 40, max: 55, modelo: null,
    fuente: "CCI: bajo ~40 % se cuartea (crizzling) y sobre ~55 % \"suda\".", ...T_GENERAL },
  { id: "minerales", nombre: "Minerales con pirita (estables)", min: 35, max: 45, modelo: null,
    fuente: "NPS Museum Handbook (2016): pirita estable bajo 45 % (inestable bajo 20 %).", ...T_GENERAL },
  { id: "metales", nombre: "Metales estables", min: 25, max: 35, modelo: null,
    fuente: "NPS Museum Handbook (2016): metal estable bajo 35 % (con corrosión activa bajo 15 %).", ...T_GENERAL },
];

export const POR_DEFECTO = MATERIALES[0];

// Rango general de temperatura (si un material no trae el suyo)
export const TEMP_MIN = 15, TEMP_MAX = 25;
// Se compara con 1 decimal (lo que se muestra): 25,04 °C se ve "25,0" y no debe salir como preocupante.
export const tempPreocupante = (t, m) => {
  const r = Math.round(t * 10) / 10;
  return r < (m?.tmin ?? TEMP_MIN) || r > (m?.tmax ?? TEMP_MAX);
};
export const rangoTemp = (m) => `${m?.tmin ?? TEMP_MIN}–${m?.tmax ?? TEMP_MAX} °C`;

// Materiales agregados o editados en la vista admin (KV "materiales_custom": {id: {...}}). Un id del catálogo con
// valores propios es una edición; un id nuevo es un material agregado.
export function listaMateriales(custom = {}) {
  const base = MATERIALES.map((m) => (custom[m.id] ? { ...m, ...custom[m.id], editado: true } : m));
  const nuevos = Object.entries(custom).filter(([id]) => !MATERIALES.some((m) => m.id === id))
    .map(([id, v]) => ({ modelo: null, fuente: "Agregado en la vista admin.", tfuente: "Agregado en la vista admin.", ...v, id, nuevo: true }));
  return [...base, ...nuevos];
}
export const buscarMaterial = (id, custom) => listaMateriales(custom).find((m) => m.id === id) || null;
export const nombreMaterial = (id, custom) => buscarMaterial(id, custom)?.nombre || (id ? id.replace(/_/g, " ") : POR_DEFECTO.nombre);

// Código para el ESP32 a partir de un nombre: "Monedas de plata" -> "monedas_de_plata" (máx. 16, a-z 0-9 _)
export function codigoDe(nombre) {
  return String(nombre).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "").slice(0, 16).replace(/_+$/, "") || "material";
}

// Revisa los valores de un material editado o nuevo. Devuelve un texto con el problema, o null si está bien.
export function validarMaterial(m) {
  const n = (k) => Number(m?.[k]);
  if (!String(m?.nombre || "").trim()) return "Falta el nombre.";
  if (!(n("min") >= 20 && n("max") <= 75 && n("max") - n("min") >= 2)) return "La HR debe estar entre 20 y 75 % y tener al menos 2 de ancho.";
  if (!(n("tmin") >= -10 && n("tmax") <= 40 && n("tmax") > n("tmin"))) return "La temperatura debe estar entre -10 y 40 °C (mínima menor que máxima).";
  return null;
}

// Fórmula 1: umbrales del control a partir de la banda del material
// c = consigna (centro), a = semiancho de la banda de control (máx. 1,5 %HR), h = histéresis (máx. 1 %HR).
// La cámara trabaja en una franja angosta (3 %HR) en el centro del rango del material: así las fluctuaciones
// son pequeñas y queda margen hasta los límites. Con 50–53 da los umbrales originales (50 / 51 / 53 / 52).
export function umbrales(min, max) {
  const c = (min + max) / 2, a = Math.min(1.5, (max - min) / 2), h = Math.min(1, (2 * a) / 3);
  return { c, a, h, humOn: c - a, humOff: c - a + h, secarOn: c + a, secarOff: c + a - h, margen: (max - min) / 2 - a };
}

// Fórmula 2: contenido de humedad de equilibrio de la madera (Hailwood–Horrobin, Wood Handbook)
// T en °C, hr en %. Devuelve el % de agua que tendrá la madera en equilibrio con ese aire.
export function emcMadera(T, hr) {
  const h = hr / 100;
  const W = 349 + 1.29 * T + 0.0135 * T * T;
  const K = 0.805 + 0.000736 * T - 0.00000273 * T * T;
  const K1 = 6.27 - 0.00938 * T - 0.000303 * T * T;
  const K2 = 1.91 + 0.0407 * T - 0.000293 * T * T;
  const Kh = K * h;
  return (1800 / W) * (Kh / (1 - Kh) + (K1 * Kh + 2 * K1 * K2 * Kh * Kh) / (1 + K1 * Kh + K1 * K2 * Kh * Kh));
}

// Fórmula 3: vida relativa del papel (isopermas, Sebera 1994; base Arrhenius)
// Cuántas veces más dura el papel respecto de 20 °C y 50 % HR. Ea ≈ 100 kJ/mol (celulosa).
export const EA_PAPEL = 100000, R_GAS = 8.314;
export function vidaRelativaPapel(T, hr) {
  if (!(hr > 0)) return null;
  return (50 / hr) * Math.exp((EA_PAPEL / R_GAS) * (1 / (T + 273.15) - 1 / 293.15));
}

// Fórmula 4: punto de rocío (Magnus)
// Bajo esta temperatura una superficie (vidrio, metal) se moja: riesgo de condensación.
export function puntoRocio(T, hr) {
  const a = 17.62, b = 243.12, g = Math.log(hr / 100) + (a * T) / (b + T);
  return (b * g) / (a - g);
}

// Fórmula 5: % del tiempo dentro de la banda
export function porcentajeDentro(filas, min, max) {
  const v = filas.filter((f) => f.hum != null);
  return v.length ? (100 * v.filter((f) => f.hum >= min && f.hum <= max).length) / v.length : null;
}

// Fórmula 6: sílica necesaria (estimado)
// Modelo de fuga: entra humedad por las rendijas (proporcional a O − HR) y la sílica saca (proporcional a sus gramos
// y a HR − S). Se equilibran en   piso(m) = S + (O − S) / (1 + ρ·m)   →   m = [(O − S)/(meta − S) − 1] / ρ
// m = gramos de sílica, meta = centro de la banda, O = HR de la pieza, S = HR más baja que puede dejar esa sílica.
// Ajustado con la prueba de metales del 03→04-12-2026 (ventilador 100 %): 30 g → 41,4 %; 30 g + 56 g = 86 g → 37,3 %.
// Con la pieza a ~53 % da S = 33,6 % (con 50–56 % da 33–34 %: la sílica usada ya estaba cargada) y ρ = 0,0498 por gramo.
// Más de 86 g es extrapolar (no se midió). S_HORNO = sílica recién regenerada en el horno: supuesto de ~10 % (no medido).
// Es un estimado: repetir la prueba cuando cambie la sílica o la caja.
export const SILICA = { O: 53, S: 33.6, S_HORNO: 10, rho: 0.0498, BOLSA: 56, MEDIDO: 86, MAX: 450,
  prueba: "prueba de metales 03→04-12-2026: 30 g → 41,4 %; 30 g + 56 g = 86 g → 37,3 %" };
export const pisoConGramos = (m, S = SILICA.S, O = SILICA.O, rho = SILICA.rho) => S + (O - S) / (1 + rho * m);
// Gramos para que la caja pueda bajar hasta "meta". 0 = no hace falta secar; Infinity = no alcanza con esa sílica
// (meta bajo S, o más de MAX gramos, que no caben).
export function gramosSilica(meta, S = SILICA.S, O = SILICA.O, rho = SILICA.rho) {
  if (meta >= O) return 0;
  if (meta <= S) return Infinity;
  const g = ((O - S) / (meta - S) - 1) / rho;
  return g > SILICA.MAX ? Infinity : g;
}
// Bolsas de 56 g (entero): 0, 1, 2… o Infinity.
export function bolsasSilica(meta, S = SILICA.S) {
  const g = gramosSilica(meta, S);
  return g === 0 || g === Infinity ? g : Math.max(1, Math.ceil(g / SILICA.BOLSA - 1e-9));
}

// Comando para el ESP32: "BANDA 45 55 MADERA" (el ESP32 lo pasa a minúsculas)
export const comandoBanda = (m) => `BANDA ${m.min} ${m.max} ${m.id.toUpperCase()}`;
