"""
Riesgo de moho y vida útil del papel: maqueta vs 61 registradores de museos (CollectionCare, CC BY 4.0).

Modelos del Canadian Conservation Institute (CCI), "Explanation of the mould and lifetime calculators" (2025):
  - Vida útil relativa del papel ácido (modelo n.º 3 del CCI, el por defecto):
        t ∝ exp(Ea / (R·T)) · (1/HR)^1.3,  Ea = 100 kJ/mol;  normalizado a 1 en 20 °C y 50 % HR.
    Con condiciones que cambian, las velocidades de deterioro se suman: vida efectiva = 1 / promedio(1/t)
    (misma idea que el TWPI del Image Permanence Institute).
    Se informa además el factor "solo HR" (a 20 °C fijos), para separar el efecto de la humedad del de la temperatura.
  - Moho: días hasta la germinación según la HR (tabla 1 del CCI, límite exterior de Strang 2012):
        65 % → 600 d · 70 % → 50 d · 75 % → 12 d · 80 % → 1,5 d · 85 % → 0,5 d · ≥ 90 % → 0,2 d;  < 65 % → no germina.
    Índice = Σ (horas / horas hasta germinar) dentro de cada episodio sobre 65 %; se reinicia tras 24 h bajo 65 %
    (regla del CCI: si la HR baja de 65 % lo suficiente, el moho que crecía muere). Índice ≥ 1 → se espera germinación.
    La tabla es para temperatura ambiente; no corrige por temperatura.

Ejecutar:  python -X utf8 riesgo_moho_vida_util.py   ->  riesgo_resultados.csv, riesgo_resumen.txt, riesgo_moho_vida_util.png
"""
import hashlib
import re

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from comparar_museos import AQUI, MUSEOS, MEDICIONES, PASO

EA, R = 100_000.0, 8.314
GERM = np.array([[65, 600], [70, 50], [75, 12], [80, 1.5], [85, 0.5], [90, 0.2], [100, 0.2]], float)


def vida_relativa(T, HR):
    """Multiplicador de vida útil (1 = 20 °C / 50 % HR) para cada lectura."""
    hr = np.clip(HR, 5, 95) / 100
    return np.exp(EA / R * (1 / (T + 273.15) - 1 / 293.15)) * (0.5 / hr) ** 1.3


def dias_germinar(HR):
    return np.exp(np.interp(HR, GERM[:, 0], np.log(GERM[:, 1])))


def indice_moho(s, paso_h):
    """Índice máximo de germinación (≥ 1 = germina) con reinicio tras 24 h bajo 65 %."""
    acum, bajo, maximo = 0.0, 0.0, 0.0
    for hr in s:
        if hr >= 65:
            acum += paso_h / (24 * dias_germinar(hr))
            bajo = 0.0
            maximo = max(maximo, acum)
        else:
            bajo += paso_h
            if bajo >= 24:
                acum = 0.0
    return maximo


def metricas(df, nombre, grupo):
    df = df.dropna()
    df = df[(df.HR > 0) & (df.HR < 100) & (df["T"] > -30) & (df["T"] < 50)]
    paso_h = df.index.to_series().diff().median() / pd.Timedelta("1h")
    v = vida_relativa(df["T"].to_numpy(), df.HR.to_numpy())
    v_hr = vida_relativa(np.full(len(df), 20.0), df.HR.to_numpy())
    return {"sensor": nombre, "grupo": grupo, "dias": round(len(df) * paso_h / 24, 1),
            "T_media": round(df["T"].mean(), 1), "HR_media": round(df.HR.mean(), 1),
            "vida_relativa": round(1 / np.mean(1 / v), 2),          # temperatura + HR
            "vida_relativa_solo_HR": round(1 / np.mean(1 / v_hr), 2),
            "pct_sobre_65": round(100 * (df.HR >= 65).mean(), 2),
            "pct_sobre_75": round(100 * (df.HR >= 75).mean(), 2),
            "indice_moho_max": round(indice_moho(df.HR.to_numpy(), paso_h), 3)}


def museos():
    filas, vistos = [], set()
    for f in sorted(MUSEOS.glob("CC_*_T_RH*.csv")):
        h = hashlib.md5(f.read_bytes()).hexdigest()
        if h in vistos:
            continue
        vistos.add(h)
        df = pd.read_csv(f, parse_dates=[0], index_col=0)
        if len(df) < 48 * 7:
            continue
        df.columns = ["T", "HR"]
        filas.append(metricas(df, f.stem, "Museo " + f.stem[3]))
    return filas


def maqueta():
    filas = []
    patron = re.compile(r"^\d{4}-\d{2}-\d{2} ")
    for linea in MEDICIONES.read_text(encoding="utf-8-sig").splitlines():
        if patron.match(linea):
            c = linea.split("\t")
            filas.append((c[0], float(c[1].replace(",", ".")), float(c[2].replace(",", ".")),
                          c[6] if len(c) > 6 else ""))
    df = pd.DataFrame(filas, columns=["tiempo", "T", "HR", "evento"])
    df["tiempo"] = pd.to_datetime(df["tiempo"])
    df = df.set_index("tiempo")
    normal = df[["T", "HR"]].where(df["evento"].str.strip() == "")
    puntual = normal.resample(PASO).first()
    tramos = {"Maqueta v2 (21–27 oct)": ("2026-10-21", "2026-10-27 23:59"),
              "Maqueta v3 (17–25 nov)": ("2026-11-17", "2026-11-25 23:59"),
              "Maqueta v3 (21–24 nov)": ("2026-11-21", "2026-11-24 23:59")}
    return [metricas(puntual[a:b], n, "Maqueta") for n, (a, b) in tramos.items()]


def grafico(r, ruta):
    plt.rcParams.update({"font.size": 10, "axes.spines.top": False, "axes.spines.right": False})
    fig, axs = plt.subplots(1, 2, figsize=(10, 4.6), facecolor="#fcfcfb")
    m, q = r[r.grupo != "Maqueta"], r[r.grupo == "Maqueta"]
    rng = np.random.default_rng(1)
    paneles = [("vida_relativa_solo_HR", "Vida útil del papel por la humedad\n(1 = papel a 50 % HR; mayor es mejor)", False),
               ("pct_sobre_65", "Tiempo con HR ≥ 65 % (zona de moho, %)\n(menor es mejor)", False)]
    for ax, (col, titulo, logx) in zip(axs, paneles):
        ax.set_facecolor("#fcfcfb")
        ax.scatter(m[col], rng.uniform(-.25, .25, len(m)) + 1, s=30, color="#a3a29c", edgecolor="#fcfcfb", lw=1.2,
                   label=f"Museos reales (n = {len(m)})", zorder=2)
        ax.scatter(q[col], np.zeros(len(q)), s=60, color="#2a78d6", edgecolor="#fcfcfb", lw=1.8,
                   label="Maqueta (3 períodos)", zorder=3)
        ax.set_yticks([0, 1], ["Maqueta", "Museos"])
        ax.set_ylim(-.7, 1.7)
        ax.set_title(titulo, loc="left", fontsize=10.5, color="#0b0b0b")
        ax.grid(axis="x", color="#e8e7e2", lw=.8, zorder=0)
        med = m[col].median()
        ax.axvline(med, color="#52514e", lw=1, ls=(0, (3, 3)))
        ax.text(med, 1.55, f" mediana museos: {med:.2f}".replace(".", ","), fontsize=8.5, color="#52514e")
    axs[0].axvline(1, color="#e8e7e2", lw=1)
    axs[1].legend(frameon=False, loc="lower right", fontsize=8.5)
    fig.text(0.01, 0.01, "Modelos del Canadian Conservation Institute (vida útil: modelo 3, Ea = 100 kJ/mol; moho: tabla de "
             "germinación). Museos: CollectionCare D1.2 (Zenodo 4749658, CC BY 4.0).", fontsize=7.5, color="#52514e")
    fig.tight_layout(rect=(0, .04, 1, 1))
    fig.savefig(ruta, dpi=160)


def main():
    r = pd.DataFrame(maqueta() + museos())
    r.to_csv(AQUI / "riesgo_resultados.csv", index=False, encoding="utf-8-sig")
    m, q = r[r.grupo != "Maqueta"], r[r.grupo == "Maqueta"]
    cols = ["T_media", "HR_media", "vida_relativa", "vida_relativa_solo_HR", "pct_sobre_65", "pct_sobre_75", "indice_moho_max"]
    lineas = ["MAQUETA", q[["sensor", "dias"] + cols].to_string(index=False), "",
              f"MUSEOS ({len(m)} registradores): mediana", m[cols].median().round(2).to_string(), "",
              "Mediana por colección:", m.groupby("grupo")[cols].median().round(2).to_string(), "",
              f"Registradores de museo con algún momento ≥ 65 % HR: {(m.pct_sobre_65 > 0).sum()} de {len(m)}",
              f"Registradores de museo con índice de moho ≥ 1 (germinación esperada): {(m.indice_moho_max >= 1).sum()} de {len(m)}",
              f"Registradores de museo con vida 'solo HR' mayor que la maqueta v3 21–24 nov: "
              f"{(m.vida_relativa_solo_HR > q.vida_relativa_solo_HR.iloc[2]).sum()} de {len(m)}",
              f"Registradores de museo con vida (T + HR) mayor que la maqueta v3 21–24 nov: "
              f"{(m.vida_relativa > q.vida_relativa.iloc[2]).sum()} de {len(m)}"]
    texto = "\n".join(lineas)
    (AQUI / "riesgo_resumen.txt").write_text(texto, encoding="utf-8")
    print(texto)
    grafico(r, AQUI / "riesgo_moho_vida_util.png")


if __name__ == "__main__":
    main()
