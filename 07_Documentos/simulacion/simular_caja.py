"""Simulación de la humedad de la cámara (modelo simple calibrado con datos del 19/20-11-2026).

El modelo trabaja con la humedad absoluta AH (g/m3) y la convierte a %HR con la temperatura:
  dAH/dt = -k_fuga*(AH - AH_pieza) - k_sil*AH*(hay sílica) - k_vent*AH*(ventilador soplando por la sílica) + niebla que llega
- La niebla del humidificador llega al aire DEMORA segundos después de salir.
- Cerca del sensor pasa primero como una "nube" local (P), que se mezcla en TAU_P segundos.
  Por eso el sensor sube hasta ~53 % y baja rápido a ~52 %.

Control igual al del ESP32 (maqueta_mqtt_ia.ino):
- Humidifica bajo 50 % hasta 51 %, con potencia (51 - HR) / 5 y mínimo 15 %.
- Seca (ventilador) sobre 53 % hasta 52 %.
- Nunca hace las dos cosas a la vez.
"""
from collections import deque

import numpy as np


def ah_sat(T):
    """g/m3 de agua en aire saturado a T °C."""
    return 6.112 * np.exp(17.67 * T / (T + 243.5)) * 100 * 2.1674 / (273.15 + T)


# Fugas: pérdida medida en reposo sin sílica (g/m3/h) a cada temperatura.
Tm = np.array([24.1, 22.4, 20.5, 19.6])
perd = np.array([3.6, 2.9, 1.5, 0.8])
_A = np.c_[ah_sat(Tm) * 0.505, -np.ones(4)]
K_FUGA, _c = np.linalg.lstsq(_A, perd, rcond=None)[0]    # perd = k*(AH - AH_pieza)
AH_PIEZA = _c / K_FUGA

# Sílica sin EVA: -12 g/m3/h con la bolsa grande (24,8 °C) y -10 con las 2 bolsitas (23,4 °C).
K_SIL = float(np.mean([(12 - K_FUGA * (ah_sat(24.8) * .505 - AH_PIEZA)) / (ah_sat(24.8) * .505),
                       (10 - K_FUGA * (ah_sat(23.4) * .505 - AH_PIEZA)) / (ah_sat(23.4) * .505)]))
K_VENT = 6.0     # 1/h: secado extra cuando el ventilador sopla por la sílica

DEMORA = 20.0    # s que tarda la niebla en llegar al aire
R_FULL = 5.5     # g/m3/min con el humidificador al 100 %
BETA = 0.0       # fracción de la niebla que pasa como nube local por el sensor
TAU_P = 30.0     # s que tarda esa nube en mezclarse
TAU_S = 10.0     # s de respuesta del sensor


def simular(horas=48, T_media=22.0, T_amp=3.2, fuga=1.0, silica=0.0, semilla=1, dt=5.0):
    """Simula la cámara y devuelve (t, T, HR del sensor, humidificador on, ventilador on).

    fuga: factor sobre K_FUGA (0,5 = la mitad de las fugas).
    silica: factor sobre K_SIL (1 = sílica sin EVA).
    """
    rng = np.random.default_rng(semilla)
    n = int(horas * 3600 / dt)
    t = np.arange(n) * dt / 3600.0
    T = T_media + T_amp * np.cos(2 * np.pi * (t - 16) / 24)    # máximo a las 16:00, mínimo a las 04:00
    AH = ah_sat(T[0]) * 0.515
    P = 0.0
    hr_sens = 51.5
    humid = vent = False
    cola = deque([0.0] * max(int(DEMORA / dt), 1))
    out_hr = np.empty(n)
    out_hum = np.zeros(n, bool)
    out_vent = np.zeros(n, bool)
    kf, ks, kv = K_FUGA * fuga / 3600, K_SIL * silica / 3600, K_VENT / 3600
    for i in range(n):
        if hr_sens > 53.0:
            vent = True
        elif hr_sens < 52.0:
            vent = False
        if hr_sens < 50.0:
            humid = True
        elif hr_sens >= 51.0:
            humid = False
        if vent:
            humid = False
        e = 0.0
        if humid:
            duty = min(max((51.0 - hr_sens) / 5.0, 0.15), 1.0)
            e = R_FULL * duty * ah_sat(T[i]) / ah_sat(22.4) / 60    # g/m3/s
        cola.append(e)
        a = cola.popleft()
        d = -kf * (AH - AH_PIEZA) - ks * AH
        if vent and silica > 0:
            d -= kv * AH
        AH += (d + a) * dt
        P += (BETA * a - P / TAU_P) * dt
        hr_real = (AH + P) / ah_sat(T[i]) * 100
        hr_sens += (hr_real - hr_sens) * dt / TAU_S
        out_hr[i] = hr_sens + rng.normal(0, 0.04)
        out_hum[i] = humid
        out_vent[i] = vent
    return t, T, out_hr, out_hum, out_vent


def resumen(t, T, hr, hum, vent, desde, hasta):
    m = (t >= desde) & (t < hasta)
    ini = hum[m] & ~np.r_[False, hum[m][:-1]]
    horas = hasta - desde
    return dict(pulsos_h=ini.sum() / horas, hum_on=hum[m].mean() * 100, vent_on=vent[m].mean() * 100,
                hr_min=hr[m].min(), hr_max=hr[m].max(),
                en_banda=((hr[m] >= 50) & (hr[m] <= 53)).mean() * 100, sobre53=(hr[m] > 53).mean() * 100)


VALIDACION = [("bolsa grande, 24,8 °C", dict(silica=1.0), 24.8, (3.9, 20.6)),
              ("2 bolsitas, 23,4 °C", dict(silica=0.85), 23.4, (4.3, 18.1)),
              ("sin sílica, 24,1 °C", {}, 24.1, (11.6, 7.5))]

if __name__ == "__main__":
    print(f"K_FUGA={K_FUGA:.3f}/h  AH_pieza={AH_PIEZA:.2f} g/m3  K_SIL={K_SIL:.3f}/h")
    for nombre, kw, Tf, (iv, on) in VALIDACION:
        t, T, hr, hum, vent = simular(horas=6, T_media=Tf, T_amp=0, **kw)
        r = resumen(t, T, hr, hum, vent, 2, 6)
        print(f"{nombre:22s} cada {60 / r['pulsos_h']:4.1f} min (real {iv})  "
              f"humidificando {r['hum_on']:4.1f} % (real {on})  máx {r['hr_max']:.1f}")
