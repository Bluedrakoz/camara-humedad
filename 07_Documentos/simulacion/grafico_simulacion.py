"""Gráfico de la simulación: un día completo en 4 escenarios + la temperatura supuesta."""
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from simular_caja import simular, resumen, VALIDACION

SUP, TXT, TXT2, MUTED = "#fcfcfb", "#0b0b0b", "#52514e", "#8a8984"
AZUL, NARANJO, BANDA, GRILLA = "#2a78d6", "#eb6834", "#e6efe3", "#e4e3df"

ESC = [("A", "Ayer: con sílica y sin goma EVA", dict(silica=1.0), "pieza"),
       ("B", "Sin sílica, sin sellar (como anoche)", {}, "pieza"),
       ("C", "Goma EVA + burlete + prensaestopas, sin sílica", dict(fuga=0.5), "pieza"),
       ("D", "Todo lo anterior + caja en un lugar de temperatura pareja", dict(fuga=0.5, T_media=20.5, T_amp=1.5), "parejo")]

def coma(x, d=0):
    return f"{x:.{d}f}".replace(".", ",")

plt.rcParams.update({"font.size": 10, "axes.edgecolor": GRILLA, "axes.labelcolor": TXT2,
                     "xtick.color": TXT2, "ytick.color": TXT2, "text.color": TXT})
fig, axs = plt.subplots(5, 1, figsize=(11, 13.5), sharex=True,
                        gridspec_kw={"height_ratios": [1, 1, 1, 1, 0.8], "hspace": 0.55})
fig.patch.set_facecolor(SUP)
temps = {}
for ax, (letra, nombre, kw, tipo) in zip(axs, ESC):
    t, T, hr, hum, vent = simular(**kw)
    m = t >= 24
    x = t[m] - 24
    r = resumen(t, T, hr, hum, vent, 24, 48)
    temps[tipo] = (x, T[m])
    ax.set_facecolor(SUP)
    ax.axhspan(50, 53, color=BANDA, zorder=0, lw=0)
    ax.plot(x, hr[m], color=AZUL, lw=1.6, zorder=3)
    ini = hum[m] & ~np.r_[False, hum[m][:-1]]
    ax.plot(x[ini], np.full(ini.sum(), 48.55), "|", color=TXT2, ms=7, mew=1.1, zorder=3)
    ax.set_ylim(48.2, 54.2); ax.set_yticks([49, 50, 51, 52, 53, 54])
    ax.grid(axis="y", color=GRILLA, lw=0.7); ax.set_axisbelow(True)
    for s in ("top", "right"): ax.spines[s].set_visible(False)
    ax.set_ylabel("%HR")
    ax.set_title(f"{letra} · {nombre}", loc="left", fontsize=11.5, fontweight="bold", color=TXT, pad=20)
    ax.text(0, 1.035, f"Humidificador: se enciende cada {coma(60 / r['pulsos_h'])} min en promedio "
            f"({coma(r['pulsos_h'] * 24)} veces al día) · humidificando {coma(r['hum_on'], 1)} % del tiempo",
            transform=ax.transAxes, fontsize=9.5, color=TXT2, va="bottom")
axs[0].text(24.1, 51.5, "óptimo\n50–53 %", fontsize=8.5, color=TXT2, va="center")
axs[0].text(24.1, 48.55, "encendidos\ndel humidificador", fontsize=8, color=TXT2, va="center")

ax = axs[4]; ax.set_facecolor(SUP)
x, T = temps["pieza"]; ax.plot(x, T, color=TXT2, lw=1.6)
ax.text(16.3, T.max() + 0.3, "pieza como hoy (19–25 °C), escenarios A, B y C", fontsize=9, color=TXT2)
x, T = temps["parejo"]; ax.plot(x, T, color=NARANJO, lw=1.6)
ax.text(11.5, 18.4, "lugar parejo (19–22 °C), escenario D", fontsize=9, color=NARANJO)
ax.set_ylim(17.5, 26.5); ax.set_yticks([18, 20, 22, 24, 26]); ax.set_ylabel("°C"); ax.grid(axis="y", color=GRILLA, lw=0.7); ax.set_axisbelow(True)
for s in ("top", "right"): ax.spines[s].set_visible(False)
ax.set_title("Temperatura supuesta en la simulación", loc="left", fontsize=11.5, fontweight="bold", pad=8)
ax.set_xticks(range(0, 25, 3)); ax.set_xticklabels([f"{h:02d}:00" for h in range(0, 25, 3)])
ax.set_xlim(0, 24)

fig.suptitle("Simulación de un día de la cámara: cómo cambiaría la humedad con las mejoras",
             x=0.075, ha="left", fontsize=14, fontweight="bold", y=0.975)
fig.text(0.075, 0.952, "Modelo calibrado con los datos reales del 19 y 20 de noviembre de 2026 (InfluxDB). "
         "Supuesto: el sellado deja la mitad de las fugas.", fontsize=9.5, color=TXT2)
val = []
for nombre, kw, Tf, (iv, on) in VALIDACION:
    t, T, hr, hum, vent = simular(horas=6, T_media=Tf, T_amp=0, **kw)
    r = resumen(t, T, hr, hum, vent, 2, 6)
    val.append(f"{nombre}: cada {coma(60 / r['pulsos_h'], 1)} min (real {coma(iv, 1)})")
fig.text(0.075, 0.018, "Validación contra la caja real (mismo control que el ESP32: humidifica bajo 50 % hasta 51 %):\n"
         +" · ".join(val), fontsize=8.5, color=TXT2, linespacing=1.5)
fig.subplots_adjust(left=0.075, right=0.86, top=0.91, bottom=0.085)
fig.savefig("simulacion_mejoras.png", dpi=150, facecolor=SUP)
print("ok")
