// Semáforo de la sílica: un "ciclo de secado" son los ventiladores prendidos seguidos hasta que la HR baja a 52 %.
// Con sílica nueva duran pocos minutos; cuando se cansa, duran horas (datos del 26-11 al 30-11).
const MIN = 60000;
const SALTO_APERTURA = 1.5;   // %HR: un ciclo que parte con un salto así es tapa abierta, no sílica cansada

// filas: [{t (ms), hum, fan}] ordenadas por tiempo (normalmente el máximo de cada minuto).
export function ciclosSecado(filas) {
  const ciclos = [];
  let c = null;
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i], prev = filas[i - 1];
    const corte = !prev || f.t - prev.t > 2 * MIN;
    if (c && (corte || !(f.fan > 0))) { ciclos.push(c); c = null; }
    if (!(f.fan > 0)) continue;
    if (!c) c = { inicio: f.t, fin: f.t, base: corte ? null : prev.hum, max: f.hum, n: 1, abierto: false };
    else {
      c.fin = f.t;
      if (c.n < 2) { c.max = Math.max(c.max, f.hum); c.n++; }
    }
  }
  if (c) { c.abierto = true; ciclos.push(c); }
  return ciclos.map(({ inicio, fin, base, max, abierto }) => ({
    inicio, fin, abierto,
    minutos: Math.round((fin - inicio) / MIN) + 1,
    apertura: base != null && max - base > SALTO_APERTURA,
  }));
}

// cambioMs: cuándo se puso sílica nueva (botón de la vista admin). Los ciclos de antes ya no cuentan.
export function semaforoSilica(filas, { amarillo = 30, rojo = 60, cambioMs = null } = {}) {
  if (!filas.length) return { color: "sin_datos", texto: "sin datos", ultimoCicloMin: null, cicloActualMin: null };
  if (cambioMs != null) filas = filas.filter((f) => f.t >= cambioMs);
  // Una tapa abierta no cuenta, salvo que siga secando más del doble del rojo (ahí la sílica no da abasto).
  const ciclos = ciclosSecado(filas).filter((c) => !c.apertura || c.minutos > 2 * rojo);
  if (!ciclos.length && cambioMs != null) {
    return { color: "verde", texto: "bien (recién cambiada, sin secados desde entonces)", ultimoCicloMin: null, cicloActualMin: null };
  }
  const actual = ciclos.length && ciclos[ciclos.length - 1].abierto ? ciclos[ciclos.length - 1] : null;
  const ultimo = [...ciclos].reverse().find((c) => !c.abierto) || null;
  const um = ultimo ? ultimo.minutos : null, am = actual ? actual.minutos : null;
  const peor = Math.max(um ?? 0, am ?? 0);
  const detalle = am != null && am >= (um ?? 0) && am >= amarillo ? `secando hace ${am} min`
    : um != null ? `último secado ${um} min` : "sin secados recientes";
  const color = peor > rojo ? "rojo" : peor >= amarillo ? "amarillo" : "verde";
  const palabra = { rojo: "cambiarla", amarillo: "revisar pronto", verde: "bien" }[color];
  return { color, texto: `${palabra} (${detalle})`, ultimoCicloMin: um, cicloActualMin: am };
}
