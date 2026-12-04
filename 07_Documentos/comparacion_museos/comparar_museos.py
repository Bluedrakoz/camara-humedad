"""
Compara la estabilidad de HR de la maqueta con datos reales de museos (CollectionCare, Zenodo 4749658, CC BY 4.0).

Métricas por sensor (los CSV repetidos del zip se cuentan una sola vez):
  - % del tiempo en 50–53 % (nuestra banda), 45–55 % (papel 50 ± 5) y 40–60 % (Bizot)
  - variación diaria = máx − mín de HR en un día (solo días con ≥ 80 % de lecturas)
  - % de días con variación < 5 % (criterio NPS)
La maqueta se pasa a una lectura cada 30 min (como un registrador de museo) y solo se usa el funcionamiento normal
(sin eventos anotados).

Ejecutar:  python comparar_museos.py   -> resultados.csv, resumen.txt, comparacion_museos.png
"""
import hashlib
import re
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parents[1]
MUSEOS = next((AQUI.parent / "datos_museos_CollectionCare" / "extraido").glob("D1.2*"))
MEDICIONES = RAIZ / "03_Datos" / "mediciones" / "Mediciones_2026-10-19_a_2026-11-25.txt"
PASO = "30min"


def metricas(serie, nombre, grupo):
    """serie: HR indexada por tiempo, ya con lecturas puntuales."""
    s = serie.dropna()
    s = s[(s > 0) & (s < 100)]
    paso = s.index.to_series().diff().median()
    esperadas = pd.Timedelta("1D") / paso
    por_dia = s.groupby(s.index.date)
    completos = por_dia.count() >= 0.8 * esperadas
    rango = (por_dia.max() - por_dia.min())[completos]
    return {
        "sensor": nombre, "grupo": grupo,
        "desde": s.index.min().date(), "hasta": s.index.max().date(),
        "dias": round((s.index.max() - s.index.min()) / pd.Timedelta("1D"), 1),
        "paso_min": round(paso / pd.Timedelta("1min")),
        "HR_media": round(s.mean(), 1), "HR_desv": round(s.std(), 2),
        "pct_50_53": round(100 * s.between(50, 53).mean(), 1),
        "pct_45_55": round(100 * s.between(45, 55).mean(), 1),
        "pct_40_60": round(100 * s.between(40, 60).mean(), 1),
        "var_diaria_mediana": round(rango.median(), 2) if len(rango) else None,
        "var_diaria_p95": round(rango.quantile(0.95), 2) if len(rango) else None,
        "pct_dias_var_menor_5": round(100 * (rango < 5).mean(), 1) if len(rango) else None,
        "dias_completos": int(len(rango)),
    }


def museos():
    filas, vistos = [], set()
    for f in sorted(MUSEOS.glob("CC_*_T_RH*.csv")):
        h = hashlib.md5(f.read_bytes()).hexdigest()
        if h in vistos:          # el mismo registrador asignado a varias obras
            continue
        vistos.add(h)
        df = pd.read_csv(f, parse_dates=[0], index_col=0)
        if len(df) < 48 * 7:     # menos de ~1 semana de datos
            continue
        filas.append(metricas(df.iloc[:, 1], f.stem, "Museo " + f.stem[3]))
    return filas


def maqueta():
    filas = []
    patron = re.compile(r"^\d{4}-\d{2}-\d{2} ")
    for linea in MEDICIONES.read_text(encoding="utf-8-sig").splitlines():
        if patron.match(linea):
            c = linea.split("\t")
            filas.append((c[0], float(c[2].replace(",", ".")), c[6] if len(c) > 6 else ""))
    df = pd.DataFrame(filas, columns=["tiempo", "HR", "evento"])
    df["tiempo"] = pd.to_datetime(df["tiempo"])
    df = df.set_index("tiempo")
    normal = df["HR"].where(df["evento"].str.strip() == "")
    # Una lectura puntual cada 30 min (la primera de cada tramo), como un registrador de museo
    puntual = normal.resample(PASO).first()
    tramos = {
        "Maqueta v2 (21–27 oct)": ("2026-10-21", "2026-10-27 23:59"),
        "Maqueta v3 (17–25 nov)": ("2026-11-17", "2026-11-25 23:59"),
        "Maqueta v3 (21–24 nov)": ("2026-11-21", "2026-11-24 23:59"),
    }
    return [metricas(puntual[a:b], n, "Maqueta") for n, (a, b) in tramos.items()]


def grafico(r, ruta):
    plt.rcParams.update({"font.size": 10, "axes.spines.top": False, "axes.spines.right": False})
    fig, ax = plt.subplots(figsize=(8, 5), facecolor="#fcfcfb")
    ax.set_facecolor("#fcfcfb")
    m = r[r.grupo != "Maqueta"].dropna(subset=["var_diaria_mediana"])
    q = r[r.grupo == "Maqueta"]
    ax.scatter(m.var_diaria_mediana, m.pct_45_55, s=36, color="#a3a29c", edgecolor="#fcfcfb", lw=1.5,
               label=f"Registradores de museos reales (n = {len(m)})", zorder=2)
    ax.scatter(q.var_diaria_mediana, q.pct_45_55, s=70, color="#2a78d6", edgecolor="#fcfcfb", lw=2,
               label="Maqueta (lectura cada 30 min, sin eventos)", zorder=3)
    ax.annotate("Maqueta: 3 períodos (oct v2, nov v3)\n99–100 % en 45–55, variación ~3 %/día",
                (q.var_diaria_mediana.mean(), q.pct_45_55.mean()), xytext=(5.4, 92),
                textcoords="data", fontsize=9, color="#0b0b0b",
                arrowprops={"arrowstyle": "-", "color": "#52514e", "lw": 0.8})
    ax.axvline(5, color="#52514e", lw=1, ls=(0, (3, 3)), zorder=1)
    ax.text(5.15, 3, "límite NPS: < 5 % en 24 h", fontsize=8.5, color="#52514e")
    ax.set_xlabel("Variación diaria típica de HR (máx − mín en un día, mediana, %HR)")
    ax.set_ylabel("Tiempo dentro de 45–55 %HR (%)")
    ax.set_xlim(left=0)
    ax.set_ylim(0, 102)
    ax.grid(color="#e8e7e2", lw=0.8, zorder=0)
    ax.legend(frameon=False, loc="lower right", fontsize=9)
    ax.set_title("Estabilidad de la humedad: maqueta vs 61 registradores de museos europeos",
                 loc="left", fontsize=11, color="#0b0b0b")
    fig.text(0.01, 0.01, "Datos de museos: CollectionCare D1.2 (Zenodo 4749658, CC BY 4.0)", fontsize=7.5,
             color="#52514e")
    fig.tight_layout(rect=(0, 0.03, 1, 1))
    fig.savefig(ruta, dpi=160)


def main():
    r = pd.DataFrame(maqueta() + museos())
    r.to_csv(AQUI / "resultados.csv", index=False, encoding="utf-8-sig")
    m = r[r.grupo != "Maqueta"]
    cols = ["pct_50_53", "pct_45_55", "pct_40_60", "var_diaria_mediana", "pct_dias_var_menor_5"]
    lineas = ["MAQUETA", r[r.grupo == "Maqueta"][["sensor", "dias"] + cols].to_string(index=False), "",
              f"MUSEOS: {len(m)} registradores distintos", "Mediana por colección:",
              m.groupby("grupo")[cols + ["HR_media"]].median().round(1).to_string(),
              "", "Todos los museos (mediana):", m[cols + ["HR_media"]].median().round(1).to_string(),
              "", "Museos con ≥ 95 % del tiempo en 45–55: "
              f"{(m.pct_45_55 >= 95).sum()} de {len(m)}",
              f"Museos con variación diaria mediana ≤ la de la maqueta v3 21–24 nov: "
              f"{(m.var_diaria_mediana <= r.set_index('sensor').loc['Maqueta v3 (21–24 nov)', 'var_diaria_mediana']).sum()}"
              f" de {m.var_diaria_mediana.notna().sum()}"]
    texto = "\n".join(lineas)
    (AQUI / "resumen.txt").write_text(texto, encoding="utf-8")
    print(texto)
    grafico(r, AQUI / "comparacion_museos.png")


if __name__ == "__main__":
    main()
