"""Compara las redes candidatas contra el modelo "tonto" (la humedad no cambia) y una regla simple de tendencia.

Usa los mismos datos que entrenar_modelo.py (intervenciones excluidas). Evalúa de dos formas:
  - prueba: el último 15 % del tiempo (lo más reciente)
  - dejando un día fuera: se entrena con los demás días y se prueba en ese, para cada día
Escribe resultados/comparacion_arquitecturas.txt. Tarda varios minutos.
"""
import numpy as np

import entrenar_modelo as E
from datos_util import cargar_datos

CANDIDATAS = ["conv_promedio", "conv_plana", "ultimos_10"]


def tendencia(X, minutos=5):
    """Regla sin IA: sigue la variación de los últimos minutos (canal variacion_humedad) por 10 min."""
    return X[:, -minutos:, -1].mean(axis=1) * E.HORIZONTE


def main():
    df = cargar_datos(mostrar=False)
    tramos, _ = E.preparar_tramos(df, E.cargar_intervenciones())
    X, y, actual, tiempo = E.armar_ventanas(tramos)
    dias = np.array([str(t.date()) for t in tiempo])
    n = len(X); a, b = int(n * 0.70), int(n * 0.85)
    nv = len(E.VARIABLES)
    lineas = [f"Ventanas: {n} · días: {len(set(dias))}", ""]

    media, desv = X[:a].reshape(-1, nv).mean(0), X[:a].reshape(-1, nv).std(0) + 1e-6
    Xn = E.normalizar(X, media, desv)
    lineas.append(f"PRUEBA (último 15 %, {tiempo[b]:%d-%m %H:%M} → {tiempo[-1]:%d-%m %H:%M})")
    lineas.append(f"  tonto      {np.abs(y[b:]).mean():.3f}")
    lineas.append(f"  tendencia  {np.abs(y[b:] - tendencia(X[b:])).mean():.3f}")
    for arq in CANDIDATAS:
        m, _ = E.entrenar(Xn[:a], y[:a], Xn[a:b], y[a:b], nombre=f"cmp_{arq}", arquitectura=arq)
        lineas.append(f"  {arq:<11}{np.abs(y[b:] - E.predecir(m, Xn[b:])).mean():.3f}  ({m.count_params()} pesos)")
        print(lineas[-1], flush=True)

    lineas += ["", "DEJANDO UN DÍA FUERA (error medio total, %HR)"]
    tot = {k: 0.0 for k in ["tonto", "tendencia"] + CANDIDATAS}
    gana = {k: 0 for k in CANDIDATAS}
    for d in sorted(set(dias)):
        te = dias == d; tr = ~te
        va = tr & (np.arange(n) % 10 == 0); tr2 = tr & ~va
        m_, s_ = X[tr2].reshape(-1, nv).mean(0), X[tr2].reshape(-1, nv).std(0) + 1e-6
        Xd = E.normalizar(X, m_, s_)
        et = np.abs(y[te]).sum()
        tot["tonto"] += et
        tot["tendencia"] += np.abs(y[te] - tendencia(X[te])).sum()
        fila = [f"{d}: tonto {et / te.sum():.3f}"]
        for arq in CANDIDATAS:
            mod, _ = E.entrenar(Xd[tr2], y[tr2], Xd[va], y[va], nombre=f"cmp_{arq}_{d}", arquitectura=arq)
            er = np.abs(y[te] - E.predecir(mod, Xd[te])).sum()
            tot[arq] += er; gana[arq] += er < et
            fila.append(f"{arq} {er / te.sum():.3f}")
        print("  " + " · ".join(fila), flush=True)
        lineas.append("  " + " · ".join(fila))
    lineas.append("")
    for k, v in tot.items():
        extra = f"  gana al tonto en {gana[k]} de {len(set(dias))} días" if k in gana else ""
        lineas.append(f"  {k:<13}{v / n:.3f}  ({(1 - v / tot['tonto']) * 100:+.0f} % vs tonto){extra}")
    texto = "\n".join(lineas)
    print(texto)
    (E.SALIDA / "comparacion_arquitecturas.txt").write_text(texto + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
