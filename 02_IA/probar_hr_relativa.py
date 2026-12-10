"""Reproduce en el PC la IA del ESP32 (mismo .tflite int8, misma cuantización) y prueba darle la HR
corrida al centro de la banda de entrenamiento (51,5 %) cuando la cámara trabaja con otra banda."""
from pathlib import Path
import numpy as np, pandas as pd, tensorflow as tf
RAIZ = str(Path(__file__).resolve().parent.parent) + "/"
# Igual que modelo.h y el firmware (MODELO_MEDIA, MODELO_DESV, MODELO_MARGEN, MODELO_ALERTA_MARGEN)
MEDIA = np.array([19.069426, 51.373547, 2.797400, 0.869115, 0.000113], "float32")
DESV = np.array([2.359202, 1.480087, 13.477602, 4.310208, 0.368878], "float32")
MARGEN = [0.6417, 1.2242, 0.7392]; ALERTA_M = -0.30; VENT = 30; HOR = 10; C_ENTRENO = 51.5
# Cambios de banda leídos de InfluxDB (hora de Chile)
BANDAS = [("2026-12-03 23:46", 25, 35, "metales"), ("2026-12-04 00:42", 30, 40, "fotografías"),
          ("2026-12-04 10:05", 45, 55, "textiles"), ("2026-12-05 19:54", 50, 60, "pergamino"),
          ("2026-12-07 14:49", 25, 35, "metales"), ("2026-12-07 18:02", 20, 22, "prueba"),
          ("2026-12-07 18:14", 25, 35, "metales")]

d = pd.read_csv(RAIZ + "03_Datos/respaldos_influxdb/camara_2026-11-17_1613_a_2026-12-07_2304.csv", parse_dates=["hora_chile"])
d = d.set_index("hora_chile").loc["2026-12-03 23:00":]
m = d[["temperatura", "humedad", "ventilador_pct", "humidificador_pct"]].resample("1min").mean()
m["prev_esp32"] = d["humedad_prevista"].resample("1min").last()
m["banda"] = None
for ini, a, b, nom in BANDAS:
    m.loc[ini:, "banda"] = pd.Series([(a, b, nom)] * len(m.loc[ini:]), index=m.loc[ini:].index)
# minutos desde el último cambio de banda (la ventana de 31 min + 10 min de horizonte no debe cruzar un cambio)
cambio = pd.Series(np.nan, index=m.index)
for ini, *_ in BANDAS: cambio.loc[ini:] = (m.loc[ini:].index - pd.Timestamp(ini)).total_seconds() / 60

it = tf.lite.Interpreter(model_path=RAIZ + "02_IA/resultados/modelo_int8.tflite"); it.allocate_tensors()
ent, sal = it.get_input_details()[0], it.get_output_details()[0]
esc_in, cero_in = ent["quantization"]; esc_out, cero_out = sal["quantization"]

def red(vent):
    q = np.clip(np.round((vent - MEDIA) / DESV / esc_in) + cero_in, -128, 127).astype(np.int8)
    it.set_tensor(ent["index"], q.reshape(ent["shape"])); it.invoke()
    return (int(it.get_tensor(sal["index"]).ravel()[0]) - cero_out) * esc_out * 4.0

v = m[["temperatura", "humedad", "ventilador_pct", "humidificador_pct"]].to_numpy("float32")
filas = []
for k in range(VENT, len(m) - HOR):
    bloque = v[k - VENT:k + 1]
    if np.isnan(bloque).any() or np.isnan(v[k + HOR, 1]) or not (cambio.iloc[k - VENT] >= 0) or cambio.iloc[k] < VENT + 5:
        continue
    if m.index[k + HOR] - m.index[k] != pd.Timedelta(minutes=HOR): continue
    a, b, nom = m["banda"].iloc[k]
    c = (a + b) / 2; am = min(1.5, (b - a) / 2); hi = min(1.0, 2 * am / 3)
    fila = {"t": m.index[k], "material": nom, "h": v[k, 1], "real": v[k + HOR, 1], "prev_esp32": m["prev_esp32"].iloc[k]}
    for nombre, corr in (("actual", 0.0), ("corrida", C_ENTRENO - c)):
        x = np.column_stack([bloque[1:, 0], bloque[1:, 1] + corr, bloque[1:, 2], bloque[1:, 3], np.diff(bloque[:, 1])])
        p = v[k, 1] + red(x)
        u = bloque[-1]
        g = 2 if (u[2] > 0 or u[3] > 0) else 1 if (u[1] >= c + am - 0.5 or u[1] <= c - am + 0.5) else 0
        fila[nombre] = p
        fila[nombre + "_dentro"] = (p - MARGEN[g]) <= v[k + HOR, 1] <= (p + MARGEN[g])
        fila[nombre + "_alerta"] = (a <= u[1] <= b) and (p > b - ALERTA_M or p < a + ALERTA_M)
    filas.append(fila)
r = pd.DataFrame(filas)

ok = r.dropna(subset=["prev_esp32"])
print(f"Reproducción del ESP32: diferencia media |PC - ESP32| = {np.abs(ok.actual - ok.prev_esp32).mean():.3f} %HR "
      f"(mediana {np.abs(ok.actual - ok.prev_esp32).median():.3f}) en {len(ok)} minutos\n")
print(f"{'material':12} {'banda':>7} {'min':>5} {'h':>5} | {'sin cambio':>10} | {'red actual':>10} {'sesgo':>6} {'rango':>6} {'alertas':>7} | "
      f"{'red corrida':>11} {'sesgo':>6} {'rango':>6} {'alertas':>7}")
for nom, g in r.groupby("material", sort=False):
    a, b, _ = m.loc[g.t.iloc[0], "banda"]
    e0 = np.abs(g.real - g.h).mean()
    linea = f"{nom:12} {a:>3}-{b:<3} {len(g):>5} {g.h.mean():5.1f} | {e0:10.3f} |"
    for n in ("actual", "corrida"):
        e = np.abs(g.real - g[n]).mean()
        linea += f" {e:6.3f} ({(1 - e / e0) * 100:+4.0f} %) {(g[n] - g.real).mean():+6.2f} {g[n + '_dentro'].mean() * 100:5.0f}% {int(g[n + '_alerta'].sum()):>7} |"
    print(linea)
r.to_csv(RAIZ + "02_IA/resultados/prueba_hr_relativa_07-12.csv", index=False)
