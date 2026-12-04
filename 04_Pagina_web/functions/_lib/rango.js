// Rangos de descarga en hora de Chile (America/Santiago, con horario de verano).
export const CADA_MS = { "1m": 60000, "5m": 300000, "10m": 600000, "1h": 3600000 };
const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIA = 86400000;
const PARTES = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Santiago", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

// La hora que marca un reloj en Chile en ese instante, escrita como si fuera UTC (para comparar fechas).
function paredChile(ms) {
  const p = Object.fromEntries(PARTES.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
}

const aFecha = (msUtc) => new Date(msUtc).toISOString().slice(0, 10);
const sumarDias = (fecha, n) => aFecha(Date.parse(fecha + "T00:00:00Z") + n * DIA);
export const hoyChile = (ahoraMs) => aFecha(paredChile(ahoraMs));

// Instante (ms UTC) en que empieza ese día en Chile.
export function medianocheChile(fecha) {
  const objetivo = Date.parse(fecha + "T00:00:00Z");
  let t = objetivo + 3 * 3600000;
  for (let i = 0; i < 3; i++) {
    const dif = paredChile(t) - objetivo;
    if (dif === 0) break;
    t -= dif;
  }
  return t;
}

export function validarRango(desde, hasta, cada, ahoraMs, { maxFilas = 50000, diasAtras = 30 } = {}) {
  const mal = (error) => ({ ok: false, error });
  if (!FECHA.test(desde || "") || !FECHA.test(hasta || "")) return mal("Fecha inválida: usa AAAA-MM-DD");
  if (!(cada in CADA_MS)) return mal("Intervalo inválido: usa 1m, 5m, 10m o 1h");
  if (desde > hasta) return mal("La fecha 'desde' es después de 'hasta'");
  const hoy = hoyChile(ahoraMs);
  if (desde > hoy) return mal("La fecha 'desde' está en el futuro");
  if (desde < sumarDias(hoy, -diasAtras)) return mal(`Solo hay datos de los últimos ${diasAtras} días`);
  const inicio = medianocheChile(desde);
  const fin = Math.min(medianocheChile(sumarDias(hasta, 1)), ahoraMs);
  const filas = Math.ceil((fin - inicio) / CADA_MS[cada]);
  if (filas > maxFilas) return mal(`Son ${filas} filas: pídelo por partes (máximo ${maxFilas})`);
  return { ok: true, inicio, fin, cada, filas };
}
