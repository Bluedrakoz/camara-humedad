"""
Modelo predictivo de humedad: entrena la IA y genera modelo.h para el ESP32-S3.

Hace todo en orden, sin intervención:
  1. Carga todos los CSV de 03_Datos (monitor web e InfluxDB) y las intervenciones.
  2. Promedia por minuto, corta en tramos sin huecos y arma ventanas de 30 min.
  3. Entrena la red convolucional (separando por tiempo: entrenamiento / validación / prueba).
  4. Evalúa contra el modelo "tonto" (la humedad no cambia), también dejando un día fuera cada vez.
  5. Exporta a TensorFlow Lite int8 y escribe modelo.h para el ESP32-S3.
  6. Guarda gráficos e informe en la carpeta "resultados".

Ejecutar:  python entrenar_modelo.py        (o en VS Code: Run Python File)
Tarda unos 5-10 minutos (la evaluación por días entrena un modelo por cada día).
Cuando haya CSV nuevos, cópialos a 03_Datos/mediciones y vuelve a ejecutarlo.
"""
import json
import os
import re
import shutil
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")   # menos mensajes de TensorFlow

import matplotlib
matplotlib.use("Agg")                                 # guarda los gráficos como imagen, sin ventanas
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import tensorflow as tf
from tensorflow import keras
from tensorflow.keras import layers, regularizers

from datos_util import CARPETA_DATOS, COLUMNAS, cargar_datos

VENTANA = 30              # minutos de historia que mira el modelo
HORIZONTE = 10            # minutos hacia adelante que predice
DIAS_EXCLUIDOS = []       # p. ej. ["2026-10-24"] para dejar fuera un día anómalo (gel saturada)
EVALUAR_POR_DIAS = os.environ.get("EVALUAR_POR_DIAS", "1") == "1"   # "0" = más rápido (solo la separación por tiempo)
SEMILLA = 1
OPTIMO = (50.0, 53.0)     # banda de trabajo 50-53 %HR
# Salida tanh (-1..1) × ESCALA_Y: en int8, tanh tiene rango fijo y así el modelo predice cambios de hasta
# ±ESCALA_Y %HR en 10 min (con salida lineal, la cuantización lo topaba en +0,1 %HR).
ESCALA_Y = 4.0
# Comparación del 30-11 (prueba 27-11 01:20 → 30-11 02:33, error medio %HR): tonto 0,314 · conv_promedio 0,286 ·
# conv_plana 0,334 · ultimos_10 0,314 · tendencia 0,36-0,51 · regresión lineal 0,332. Gana conv_promedio.
ARQUITECTURA = "conv_promedio"   # "conv_promedio", "conv_plana" o "ultimos_10"
# Intervenciones: se excluye desde MARGEN_ANTES antes del inicio hasta MARGEN_DESPUES después del fin.
MARGEN_ANTES, MARGEN_DESPUES = 2, 10   # minutos
# Eventos raros sin anotar en intervenciones.txt (no se usan para entrenar ni para evaluar).
EXCLUIR_EXTRA = [
    ("2026-11-27 07:00", "2026-11-27 09:30", "27-11: HR hasta 77 % y reinicio, causa sin confirmar"),
]

SALIDA = Path(__file__).resolve().parent / "resultados"
SALIDA.mkdir(exist_ok=True)
TENSORBOARD = SALIDA / "tensorboard"           # curvas de cada entrenamiento: se abren con TensorBoard (ver LEEME.txt)
shutil.rmtree(TENSORBOARD, ignore_errors=True)  # cada ejecución parte limpia
try:
    import tensorboard  # noqa: F401  solo para saber si está instalado
    HAY_TENSORBOARD = True
except ImportError:
    HAY_TENSORBOARD = False
    print("Aviso: TensorBoard no está instalado, se entrena sin guardar sus curvas "
          "(instálalo con: python -m pip install tensorboard)")
VARIABLES = COLUMNAS + ["variacion_humedad"]   # 4 medidas + cambio de humedad minuto a minuto
informe = []


def anotar(texto=""):
    print(texto)
    informe.append(texto)


def cargar_intervenciones():
    """Lee intervenciones.txt: líneas que empiezan con fecha, hora de inicio, hora de fin y descripción."""
    ruta = CARPETA_DATOS / "intervenciones.txt"
    eventos = []
    if not ruta.exists():
        return eventos
    en_ejemplo = False
    for linea in ruta.read_text(encoding="utf-8", errors="ignore").splitlines():
        # El bloque "Como_anotarlo" del inicio son ejemplos, no eventos reales.
        if "Como_anotarlo" in linea:
            en_ejemplo = True
            continue
        if en_ejemplo:
            en_ejemplo = not linea.strip().startswith("---")
            continue
        # fecha  inicio  [DD-MM] fin  descripción   (las horas pueden llevar "~"; las líneas con "?" no se pueden ubicar)
        m = re.match(r"\s*(\d{4})-(\d{2})-(\d{2})\s+~?(\d{1,2}:\d{2})\s+(?:(\d{1,2})-(\d{1,2})\s+)?~?(\d{1,2}:\d{2})\s+(.*)", linea)
        if m:
            ini = pd.Timestamp(f"{m[1]}-{m[2]}-{m[3]} {m[4]}")
            dia_fin = f"{m[1]}-{int(m[6]):02d}-{int(m[5]):02d}" if m[5] else f"{m[1]}-{m[2]}-{m[3]}"
            fin = pd.Timestamp(f"{dia_fin} {m[7]}")
            eventos.append((ini, fin if fin > ini else ini + pd.Timedelta(minutes=5), m[8].strip()[:40]))
    for ini, fin, txt in EXCLUIR_EXTRA:
        eventos.append((pd.Timestamp(ini), pd.Timestamp(fin), txt[:40]))
    return eventos


def preparar_tramos(df, eventos=()):
    por_minuto = df.set_index("tiempo")[COLUMNAS].resample("1min").mean()
    por_minuto = por_minuto.interpolate(limit=3, limit_area="inside")
    # Las intervenciones (tapa abierta, soplar el sensor, silicona...) no son el comportamiento normal: se cortan.
    excluidos = 0
    for ini, fin, _ in eventos:
        tramo = (por_minuto.index >= ini - pd.Timedelta(minutes=MARGEN_ANTES)) & \
                (por_minuto.index <= fin + pd.Timedelta(minutes=MARGEN_DESPUES))
        excluidos += int(por_minuto.loc[tramo, "humedad"].notna().sum())
        por_minuto.loc[tramo] = np.nan
    vacio = por_minuto["humedad"].isna()
    tramos = [t.dropna() for _, t in por_minuto[~vacio].groupby(vacio.cumsum()[~vacio])]
    return [t for t in tramos if len(t) >= VENTANA + HORIZONTE], excluidos


def armar_ventanas(tramos):
    X, y, actual, tiempo = [], [], [], []
    for t in tramos:
        v = t[COLUMNAS].to_numpy("float32")
        h = t["humedad"].to_numpy("float32")
        dh = np.diff(h, prepend=h[0])[:, None]                  # canal extra: variación por minuto
        v = np.concatenate([v, dh], axis=1)
        for i in range(len(t) - VENTANA - HORIZONTE + 1):
            fin = i + VENTANA - 1
            X.append(v[i : i + VENTANA])
            y.append(h[fin + HORIZONTE] - h[fin])               # cambio de humedad en HORIZONTE min
            actual.append(h[fin])
            tiempo.append(t.index[fin])
    orden = np.argsort(np.array(tiempo))
    return (np.array(X)[orden], np.array(y, "float32")[orden],
            np.array(actual, "float32")[orden], pd.DatetimeIndex(np.array(tiempo)[orden]))


def crear_modelo(arquitectura=None, lote=None):
    """Redes pequeñas: con pocos datos, una red grande memoriza en vez de aprender.
    conv_promedio: promedia los 30 min (la elegida: ganó la comparación del 30-11).
    conv_plana:    misma convolución pero sin promediar (mantiene el orden en el tiempo).
    ultimos_10:    red densa que mira solo los últimos 10 minutos."""
    arquitectura = arquitectura or ARQUITECTURA
    reg = regularizers.l2(1e-3)
    capas = [keras.Input(shape=(VENTANA, len(VARIABLES)), batch_size=lote)]
    if arquitectura == "conv_promedio":
        capas += [layers.Conv1D(8, 5, activation="relu", kernel_regularizer=reg, name="convolucion"),
                  layers.GlobalAveragePooling1D(name="promedio"), layers.Dense(8, activation="relu", name="capa_oculta")]
    elif arquitectura == "conv_plana":
        capas += [layers.Conv1D(8, 5, strides=2, activation="relu", kernel_regularizer=reg, name="convolucion"),
                  layers.Flatten(name="aplanar"), layers.Dense(16, activation="relu", kernel_regularizer=reg, name="capa_oculta")]
    elif arquitectura == "ultimos_10":
        capas += [layers.Cropping1D((VENTANA - 10, 0), name="ultimos_10_min"), layers.Flatten(name="aplanar"),
                  layers.Dense(16, activation="relu", kernel_regularizer=reg, name="capa_oculta")]
    else:
        raise ValueError(arquitectura)
    capas.append(layers.Dense(1, activation="tanh", name="salida"))   # cambio / ESCALA_Y, entre -1 y 1
    return keras.Sequential(capas)


class RegistroTensorBoard(keras.callbacks.Callback):
    """Curvas para TensorBoard con nombres en español y el error del modelo tonto como referencia."""

    def __init__(self, nombre, error_tonto):
        super().__init__()
        self.carpeta = TENSORBOARD / nombre
        self.error_tonto = float(error_tonto)

    def on_train_begin(self, logs=None):
        self.escritores = {k: tf.summary.create_file_writer(str(self.carpeta / k))
                           for k in ("entrenamiento", "validacion", "modelo_tonto")}

    def on_epoch_end(self, epoca, logs=None):
        curvas = {
            "1_error_medio_en_HR": {"entrenamiento": logs["mae"] * ESCALA_Y, "validacion": logs["val_mae"] * ESCALA_Y,
                                    "modelo_tonto": self.error_tonto},
            "2_error_cuadratico_MSE": {"entrenamiento": logs["loss"], "validacion": logs["val_loss"]},
        }
        for etiqueta, series in curvas.items():
            for serie, valor in series.items():
                with self.escritores[serie].as_default():
                    tf.summary.scalar(etiqueta, valor, step=epoca)
        with self.escritores["entrenamiento"].as_default():
            for capa in self.model.layers:
                for w in capa.weights:
                    tipo = {"kernel": "pesos", "bias": "sesgos"}.get(w.name, w.name)
                    tf.summary.histogram(f"3_{capa.name}/{tipo}", w, step=epoca)

    def on_train_end(self, logs=None):
        for e in self.escritores.values():
            e.flush()


def entrenar(X_tr, y_tr, X_va, y_va, nombre="principal", arquitectura=None):
    """Aprende el cambio dividido por ESCALA_Y (la salida tanh va de -1 a 1)."""
    keras.utils.set_random_seed(SEMILLA)
    m = crear_modelo(arquitectura)
    m.compile(optimizer=keras.optimizers.Adam(0.001), loss="mse", metrics=["mae"])
    avisos = [keras.callbacks.EarlyStopping("val_loss", patience=15, restore_best_weights=True)]
    if HAY_TENSORBOARD:
        avisos.append(RegistroTensorBoard(nombre, np.abs(y_va).mean()))
    hist = m.fit(X_tr, y_tr / ESCALA_Y, validation_data=(X_va, y_va / ESCALA_Y), epochs=200, batch_size=64,
                 verbose=0, callbacks=avisos)
    return m, hist


def predecir(modelo, X):
    """Cambio de humedad previsto en %HR."""
    return modelo.predict(X, verbose=0).ravel() * ESCALA_Y


def normalizar(X, media, desv):
    return ((X - media) / desv).astype("float32")


def evaluar_salidas(actual, y_real, y_pred):
    """¿Anticipa cuándo la humedad va a salir del rango óptimo dentro de HORIZONTE minutos?"""
    real = actual + y_real
    pred = actual + y_pred
    sale_r = (real < OPTIMO[0]) | (real > OPTIMO[1])
    sale_p = (pred < OPTIMO[0]) | (pred > OPTIMO[1])
    return int(sale_r.sum()), int((sale_r & sale_p).sum()), int((~sale_r & sale_p).sum())


# Operaciones de TensorFlow Lite → función de TFLite Micro que las registra en el ESP32
OPS_TFLM = {"CONV_2D": "AddConv2D", "EXPAND_DIMS": "AddExpandDims", "RESHAPE": "AddReshape", "MEAN": "AddMean",
            "FULLY_CONNECTED": "AddFullyConnected", "TANH": "AddTanh", "STRIDED_SLICE": "AddStridedSlice",
            "RELU": "AddRelu", "QUANTIZE": "AddQuantize", "DEQUANTIZE": "AddDequantize", "SLICE": "AddSlice"}


# Rango de confianza y alerta
COBERTURA = 0.90                     # el rango debe contener lo real 9 de cada 10 veces
BORDE_ALTO, BORDE_BAJO = 52.5, 50.5  # "cerca de un borde": el control está por actuar
GRUPOS = ["actuadores apagados", "cerca de un borde", "algún actuador prendido"]


def grupo(X_crudo):
    """Situación en el último minuto de cada ventana (el ESP32 calcula lo mismo con hist[HIST-1])."""
    h, fan, hum = X_crudo[:, -1, 1], X_crudo[:, -1, 2], X_crudo[:, -1, 3]
    g = np.zeros(len(X_crudo), int)
    g[(h >= BORDE_ALTO) | (h <= BORDE_BAJO)] = 1
    g[(fan > 0) | (hum > 0)] = 2
    return g


def calibrar_margenes(err_abs, grupos):
    """Predicción conforme: por grupo, el error que no se supera en el 90 % de los casos de calibración."""
    margen = []
    for k in range(len(GRUPOS)):
        e = np.sort(err_abs[grupos == k])
        if len(e) < 30:   # muy pocos casos: se usa el de todos
            e = np.sort(err_abs)
        i = min(len(e) - 1, int(np.ceil((len(e) + 1) * COBERTURA)) - 1)
        margen.append(float(e[i]))
    return np.array(margen)


def alertas(actual, pred, d):
    """Alerta: está dentro de 50-53 y la predicción pasa 53 - d o baja de 50 + d."""
    dentro = (actual >= OPTIMO[0]) & (actual <= OPTIMO[1])
    p = actual + pred
    return dentro & ((p > OPTIMO[1] - d) | (p < OPTIMO[0] + d))


def salidas_reales(actual, y):
    dentro = (actual >= OPTIMO[0]) & (actual <= OPTIMO[1])
    r = actual + y
    return dentro & ((r > OPTIMO[1]) | (r < OPTIMO[0]))


def elegir_margen_alerta(actual, y, pred):
    """Con datos de calibración: el margen d con mejor equilibrio entre anticipar salidas y no molestar (F1)."""
    sale = salidas_reales(actual, y)
    mejor = (0.0, -1.0)
    for d in np.arange(-0.3, 0.51, 0.05):
        a = alertas(actual, pred, d)
        tp = (a & sale).sum()
        f1 = 2 * tp / (a.sum() + sale.sum()) if (a.sum() + sale.sum()) else 0
        if f1 > mejor[1]:
            mejor = (round(float(d), 2), f1)
    return mejor[0]


def exportar_esp32(modelo, X_rep, media, desv):
    def representativos():
        for i in range(0, len(X_rep), max(1, len(X_rep) // 300)):
            yield [X_rep[i : i + 1]]

    # Copia con lote fijo de 1 (así el ESP32 no necesita operaciones de forma dinámica)
    inferencia = crear_modelo(lote=1)
    inferencia.set_weights(modelo.get_weights())
    conv = tf.lite.TFLiteConverter.from_keras_model(inferencia)
    conv.optimizations = [tf.lite.Optimize.DEFAULT]
    conv.representative_dataset = representativos
    conv.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS_INT8]
    conv.inference_input_type = tf.int8
    conv.inference_output_type = tf.int8
    tfl = conv.convert()
    (SALIDA / "modelo_int8.tflite").write_bytes(tfl)

    # Sin el acelerador XNNPACK del PC: así se ven las operaciones reales y calcula como el ESP32 (int8 de referencia)
    interp = tf.lite.Interpreter(model_content=tfl,
                                 experimental_op_resolver_type=tf.lite.experimental.OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES)
    interp.allocate_tensors()
    ent, sal = interp.get_input_details()[0], interp.get_output_details()[0]
    (ei, ci), (eo, co) = ent["quantization"], sal["quantization"]
    ops = sorted({o["op_name"] for o in interp._get_ops_details()})
    faltan = [o for o in ops if o not in OPS_TFLM]
    if faltan:
        raise SystemExit(f"El modelo usa operaciones que el ESP32 no tiene registradas: {faltan}")

    def predecir_int8(x):
        q = np.clip(np.round(x / ei + ci), -128, 127).astype(np.int8)
        interp.set_tensor(ent["index"], q[None])
        interp.invoke()
        return (interp.get_tensor(sal["index"])[0, 0].astype(np.float32) - co) * eo * ESCALA_Y

    filas = ",\n  ".join(",".join(f"0x{b:02x}" for b in tfl[i : i + 16]) for i in range(0, len(tfl), 16))
    f = lambda v: ", ".join(f"{x:.6f}f" for x in v)
    (SALIDA / "modelo.h").write_text(f"""// Modelo predictivo de humedad · generado por entrenar_modelo.py
// Entrada: {VENTANA} minutos x {len(VARIABLES)} variables ({", ".join(VARIABLES)})
//   variacion_humedad = humedad(minuto) - humedad(minuto anterior); el primero usa el minuto previo a la ventana
// Salida: tanh (-1..1) = cambio de humedad (%HR) en los próximos {HORIZONTE} minutos / MODELO_ESCALA_Y
// Red: {ARQUITECTURA}, {modelo.count_params()} pesos. Operaciones: {", ".join(ops)}
#pragma once
#include <stdint.h>

const int MODELO_VENTANA = {VENTANA};
const int MODELO_VARIABLES = {len(VARIABLES)};
const int MODELO_HORIZONTE_MIN = {HORIZONTE};
const float MODELO_ESCALA_Y = {ESCALA_Y:.1f}f;   // cambio (%HR) = salida descuantizada * MODELO_ESCALA_Y
#define MODELO_N_OPS {len(ops)}
#define MODELO_REGISTRAR_OPS(r) {{ {" ".join(f"r.{OPS_TFLM[o]}();" for o in ops)} }}
const float MODELO_MEDIA[{len(VARIABLES)}] = {{{f(media)}}};
const float MODELO_DESV[{len(VARIABLES)}] = {{{f(desv)}}};
// entero = x_norm / ESCALA_IN + CERO_IN ;  cambio = (salida - CERO_OUT) * ESCALA_OUT
const float MODELO_ESCALA_IN = {ei:.9f}f;
const int MODELO_CERO_IN = {ci};
const float MODELO_ESCALA_OUT = {eo:.9f}f;
const int MODELO_CERO_OUT = {co};

alignas(16) const unsigned char modelo_tflite[] = {{
  {filas}
}};
const unsigned int modelo_tflite_len = {len(tfl)};
""", encoding="utf-8")
    return len(tfl), predecir_int8, ops


def main():
    anotar("MODELO PREDICTIVO DE HUMEDAD · resultados")
    anotar("=" * 44)
    df = cargar_datos(mostrar=False)
    eventos = cargar_intervenciones()
    anotar(f"Lecturas: {len(df)} · desde {df.tiempo.min():%d-%m %H:%M} hasta {df.tiempo.max():%d-%m %H:%M}")
    en_opt = df.humedad.between(*OPTIMO).mean() * 100
    anotar(f"Humedad en el óptimo {OPTIMO[0]:.0f}-{OPTIMO[1]:.0f} %: {en_opt:.1f} % del tiempo (control actual)")
    anotar(f"Temperatura: {df.temperatura.min():.1f} a {df.temperatura.max():.1f} °C · "
           f"días con datos: {df.tiempo.dt.date.nunique()}")
    tramos, excluidos = preparar_tramos(df, eventos)
    anotar(f"Intervenciones y eventos excluidos: {len(eventos)} ({excluidos} minutos fuera del entrenamiento)")
    X, y, actual, tiempo = armar_ventanas(tramos)
    dias = np.array([str(t.date()) for t in tiempo])
    usar = ~np.isin(dias, DIAS_EXCLUIDOS)
    X, y, actual, tiempo, dias = X[usar], y[usar], actual[usar], tiempo[usar], dias[usar]
    anotar(f"Ventanas de {VENTANA} min (predicción a {HORIZONTE} min): {len(X)}"
           + (f" · días excluidos: {', '.join(DIAS_EXCLUIDOS)}" if DIAS_EXCLUIDOS else ""))

    # Separación por tiempo (70/15/15 %): se aprende del pasado y se prueba con lo más reciente.
    n = len(X)
    a, b = int(n * 0.70), int(n * 0.85)
    media = X[:a].reshape(-1, len(VARIABLES)).mean(0)
    desv = X[:a].reshape(-1, len(VARIABLES)).std(0) + 1e-6
    Xn = normalizar(X, media, desv)
    modelo, hist = entrenar(Xn[:a], y[:a], Xn[a:b], y[a:b])
    pred = predecir(modelo, Xn[b:])
    mae_t, mae_r = np.abs(y[b:]).mean(), np.abs(y[b:] - pred).mean()
    anotar()
    anotar(f"PRUEBA (lo más reciente, {tiempo[b]:%d-%m %H:%M} -> {tiempo[-1]:%d-%m %H:%M}, {n - b} ventanas)")
    anotar(f"  Modelo tonto (no cambia): error medio {mae_t:.3f} %HR")
    anotar(f"  Red neuronal:             error medio {mae_r:.3f} %HR  ({(1 - mae_r / mae_t) * 100:+.0f} %)")
    rmse_t, rmse_r = np.sqrt((y[b:] ** 2).mean()), np.sqrt(((y[b:] - pred) ** 2).mean())
    r2 = 1 - ((y[b:] - pred) ** 2).sum() / ((y[b:] - y[b:].mean()) ** 2).sum()
    anotar(f"  Raíz del error cuadrático (RMSE): tonto {rmse_t:.3f} · red {rmse_r:.3f} %HR · R² de la red: {r2:.2f}")
    anotar(f"  Predicciones a menos de ±0,25 %HR de lo real: tonto {(np.abs(y[b:]) < 0.25).mean() * 100:.0f} % · "
           f"red {(np.abs(y[b:] - pred) < 0.25).mean() * 100:.0f} %")
    salidas, anticipa, falsas = evaluar_salidas(actual[b:], y[b:], pred)
    anotar(f"  Salidas del óptimo en la prueba: {salidas} · anticipadas: {anticipa} · falsas alarmas: {falsas}")

    # Un día completo fuera cada vez: mide si generaliza a días que nunca vio.
    if EVALUAR_POR_DIAS:
        anotar()
        anotar("EVALUACIÓN DEJANDO UN DÍA FUERA (se entrena con los demás días y se prueba en ese)")
        tot_t = tot_r = cuenta = 0
        filas_dia = []
        for d in sorted(set(dias)):
            te = dias == d
            tr = ~te
            va = tr & (np.arange(n) % 10 == 0)      # 1 de cada 10 ventanas, solo para el EarlyStopping
            tr2 = tr & ~va
            m_, s_ = X[tr2].reshape(-1, len(VARIABLES)).mean(0), X[tr2].reshape(-1, len(VARIABLES)).std(0) + 1e-6
            Xd = normalizar(X, m_, s_)
            mod, _ = entrenar(Xd[tr2], y[tr2], Xd[va], y[va], nombre=f"sin_dia_{d}")
            p = predecir(mod, Xd[te])
            et, er = np.abs(y[te]).mean(), np.abs(y[te] - p).mean()
            tot_t += np.abs(y[te]).sum(); tot_r += np.abs(y[te] - p).sum(); cuenta += te.sum()
            filas_dia.append((d, et, er))
            anotar(f"  {d}: tonto {et:.3f} · red {er:.3f}  {'GANA la red' if er < et else 'gana el tonto'}")
        anotar(f"  TOTAL: tonto {tot_t / cuenta:.3f} · red {tot_r / cuenta:.3f} ({(1 - tot_r / tot_t) * 100:+.0f} %)")

        fig, ax = plt.subplots(figsize=(10, 4))
        xs = np.arange(len(filas_dia))
        ax.bar(xs - 0.2, [f[1] for f in filas_dia], 0.4, label="Modelo tonto")
        ax.bar(xs + 0.2, [f[2] for f in filas_dia], 0.4, label="Red neuronal")
        ax.set_xticks(xs, [f[0][5:] for f in filas_dia])
        ax.set_ylabel(f"Error medio a {HORIZONTE} min (%HR)")
        ax.set_title("Error por día (entrenando con los demás días)")
        ax.legend()
        fig.tight_layout(); fig.savefig(SALIDA / "04_error_por_dia.png", dpi=130); plt.close(fig)
    elif (SALIDA / "evaluacion_dia_fuera.txt").exists():
        anotar()
        anotar("(de la última corrida completa, guardada en evaluacion_dia_fuera.txt)")
        for linea in (SALIDA / "evaluacion_dia_fuera.txt").read_text(encoding="utf-8-sig").splitlines():
            anotar(linea)

    tam, predecir_int8, ops = exportar_esp32(modelo, Xn[:a], media, desv)
    p8 = np.array([predecir_int8(x) for x in Xn[b:]])
    anotar()
    anotar(f"ESP32: red {ARQUITECTURA}, modelo int8 de {tam} bytes ({tam / 1024:.1f} KB), {modelo.count_params()} pesos")
    anotar(f"  Operaciones TFLite: {', '.join(ops)} · salida tanh × {ESCALA_Y:.0f} (predice hasta ±{ESCALA_Y:.0f} %HR)")
    anotar(f"  Error del modelo int8 en la prueba: {np.abs(y[b:] - p8).mean():.3f} %HR "
           f"(float: {mae_r:.3f}) · diferencia media {np.abs(pred - p8).mean():.4f}")

    # Rango de confianza: se calibra con la validación (datos que la red no usó para aprender), con las
    # predicciones int8 (las mismas del ESP32), y se comprueba en la prueba (datos que tampoco vio).
    p8_cal = np.array([predecir_int8(x) for x in Xn[a:b]])
    g_cal, g_pru = grupo(X[a:b]), grupo(X[b:])
    margen = calibrar_margenes(np.abs(y[a:b] - p8_cal), g_cal)
    dentro_rango = np.abs(y[b:] - p8) <= margen[g_pru]
    anotar()
    anotar(f"RANGO DE CONFIANZA {COBERTURA * 100:.0f} % (predicción conforme, calibrado en {tiempo[a]:%d-%m} → {tiempo[b - 1]:%d-%m})")
    for k, nom in enumerate(GRUPOS):
        s = g_pru == k
        if s.any():
            anotar(f"  {nom:<24} ±{margen[k]:.2f} %HR · en la prueba se cumplió {dentro_rango[s].mean() * 100:.0f} % ({s.sum()} casos)")
    anotar(f"  TOTAL en la prueba: el valor real quedó dentro del rango el {dentro_rango.mean() * 100:.1f} % de las veces "
           f"(ancho medio ±{margen[g_pru].mean():.2f} %HR)")

    d_alerta = elegir_margen_alerta(actual[a:b], y[a:b], p8_cal)
    al, sale = alertas(actual[b:], p8, d_alerta), salidas_reales(actual[b:], y[b:])
    horas = (n - b) / 60
    anotar(f"ALERTA DE SALIDA de 50-53 en {HORIZONTE} min (margen {d_alerta:+.2f} %HR elegido en la calibración)")
    anotar(f"  Salidas reales en la prueba: {sale.sum()} · anticipadas: {(al & sale).sum()} "
           f"({(al & sale).sum() / max(1, sale.sum()) * 100:.0f} %) · alertas: {al.sum()} · "
           f"acertadas: {(al & sale).sum() / max(1, al.sum()) * 100:.0f} % · falsas por día: {(al & ~sale).sum() / horas * 24:.1f}")
    with open(SALIDA / "modelo.h", "a", encoding="utf-8") as f:
        f.write(f"""
// Rango de confianza {COBERTURA * 100:.0f} % (predicción conforme): prevista ± MODELO_MARGEN[grupo]
// grupo 0: {GRUPOS[0]} · 1: {GRUPOS[1]} (HR >= {BORDE_ALTO} o <= {BORDE_BAJO}) · 2: {GRUPOS[2]}
const float MODELO_BORDE_ALTO = {BORDE_ALTO:.2f}f;
const float MODELO_BORDE_BAJO = {BORDE_BAJO:.2f}f;
const float MODELO_MARGEN[3] = {{{", ".join(f"{m:.4f}f" for m in margen)}}};
// Alerta: HR dentro de {OPTIMO[0]:.0f}-{OPTIMO[1]:.0f} y la prevista pasa {OPTIMO[1]:.0f} - d o baja de {OPTIMO[0]:.0f} + d
const float MODELO_ALERTA_MARGEN = {d_alerta:.2f}f;
""")

    # Gráfico del rango en la prueba
    fig, ax = plt.subplots(figsize=(13, 4))
    real_f, pred_f = actual[b:] + y[b:], actual[b:] + p8
    ax.fill_between(tiempo[b:], pred_f - margen[g_pru], pred_f + margen[g_pru], color="tab:orange", alpha=0.25,
                    label=f"Rango {COBERTURA * 100:.0f} % de la IA")
    ax.plot(tiempo[b:], real_f, lw=1, color="tab:blue", label=f"Humedad real ({HORIZONTE} min después)")
    ax.scatter(tiempo[b:][al], pred_f[al], s=12, color="red", zorder=3, label="Alerta de salida")
    ax.axhspan(*OPTIMO, color="green", alpha=0.08)
    ax.set_ylabel("%HR"); ax.legend(loc="upper left")
    ax.set_title(f"Rango de confianza en la prueba: lo real quedó dentro el {dentro_rango.mean() * 100:.0f} % de las veces")
    fig.tight_layout(); fig.savefig(SALIDA / "07_rango_confianza.png", dpi=130); plt.close(fig)
    modelo.save(SALIDA / "modelo_final.keras")
    json.dump({"variables": VARIABLES, "media": media.tolist(), "desv": desv.tolist(),
               "ventana_min": VENTANA, "horizonte_min": HORIZONTE, "escala_y": ESCALA_Y, "arquitectura": ARQUITECTURA},
              open(SALIDA / "normalizacion.json", "w", encoding="utf-8"), indent=2)

    serie = df.set_index("tiempo").humedad.resample("1min").mean()
    fig, ax = plt.subplots(figsize=(13, 4))
    ax.plot(serie.index, serie.values, lw=0.8, label="Humedad (promedio por minuto)")
    ax.axhspan(*OPTIMO, color="green", alpha=0.12, label="Óptimo 50-53 %")
    for ini, fin, txt in eventos:
        ax.axvspan(ini, fin, color="orange", alpha=0.35)
        ax.text(ini, ax.get_ylim()[1], txt[:18], rotation=90, va="top", fontsize=7)
    ax.set_ylabel("%HR"); ax.set_title("Datos usados (naranjo: intervenciones excluidas)"); ax.legend(loc="lower left")
    fig.tight_layout(); fig.savefig(SALIDA / "01_datos_semana.png", dpi=130); plt.close(fig)

    # Curvas de aprendizaje: si las dos bajan juntas, aprende; si entrenamiento baja y validación sube, memoriza.
    tr_mae = np.array(hist.history["mae"]) * ESCALA_Y
    va_mae = np.array(hist.history["val_mae"]) * ESCALA_Y
    mejor = int(np.argmin(hist.history["val_loss"]))
    fig, ax = plt.subplots(figsize=(8, 4.5))
    ax.plot(np.arange(1, len(tr_mae) + 1), tr_mae, label="Entrenamiento (datos que ve)")
    ax.plot(np.arange(1, len(va_mae) + 1), va_mae, label="Validación (datos que no ve)")
    ax.axhline(np.abs(y[a:b]).mean(), color="gray", ls="--", label="Modelo tonto en validación")
    ax.axvline(mejor + 1, color="green", ls=":", label=f"Mejor época ({mejor + 1}): se guarda esta")
    ax.set_xlabel("Época (una pasada por todos los datos de entrenamiento)"); ax.set_ylabel(f"Error medio a {HORIZONTE} min (%HR)")
    ax.set_title("Curvas de aprendizaje: ¿aprende o memoriza?"); ax.legend()
    fig.tight_layout(); fig.savefig(SALIDA / "02_curvas_aprendizaje.png", dpi=130); plt.close(fig)

    # Dispersión: cada punto es una predicción. Sobre la diagonal = acierto perfecto.
    lim = max(1.0, float(np.percentile(np.abs(np.r_[y[b:], pred]), 99.5)) * 1.1)
    fig, ax = plt.subplots(figsize=(5.5, 5.5))
    ax.scatter(y[b:], pred, s=4, alpha=0.35)
    ax.plot([-lim, lim], [-lim, lim], color="gray", ls="--", label="Acierto perfecto")
    ax.axhline(0, color="red", lw=0.8, label="Modelo tonto (predice 0)")
    ax.set_xlim(-lim, lim); ax.set_ylim(-lim, lim)
    ax.set_xlabel(f"Cambio real en {HORIZONTE} min (%HR)"); ax.set_ylabel("Cambio predicho (%HR)")
    ax.set_title(f"Predicho contra real (prueba) · R² = {r2:.2f}"); ax.legend(loc="upper left")
    fig.tight_layout(); fig.savefig(SALIDA / "05_predicho_vs_real.png", dpi=130); plt.close(fig)

    # Error según qué tan grande fue el cambio real: ahí se ve dónde ayuda la IA.
    rangos = [(0, 0.2), (0.2, 0.5), (0.5, 1.0), (1.0, 99)]
    etiquetas, e_t, e_r, cuantos = [], [], [], []
    for lo, hi in rangos:
        sel = (np.abs(y[b:]) >= lo) & (np.abs(y[b:]) < hi)
        if sel.sum() == 0:
            continue
        etiquetas.append(f"{lo}–{hi}" if hi < 99 else f"> {lo}")
        e_t.append(np.abs(y[b:][sel]).mean()); e_r.append(np.abs(y[b:][sel] - pred[sel]).mean()); cuantos.append(int(sel.sum()))
    fig, ax = plt.subplots(figsize=(8, 4))
    xs = np.arange(len(etiquetas))
    ax.bar(xs - 0.2, e_t, 0.4, label="Modelo tonto"); ax.bar(xs + 0.2, e_r, 0.4, label="Red neuronal")
    ax.set_xticks(xs, [f"{e} %HR\n({c} casos)" for e, c in zip(etiquetas, cuantos)])
    ax.set_xlabel(f"Tamaño del cambio real en {HORIZONTE} min"); ax.set_ylabel("Error medio (%HR)")
    ax.set_title("¿Dónde ayuda la IA? Error según el tamaño del cambio"); ax.legend()
    fig.tight_layout(); fig.savefig(SALIDA / "06_error_por_tamano_cambio.png", dpi=130); plt.close(fig)

    fig, ax = plt.subplots(figsize=(13, 4))
    ax.plot(tiempo[b:], actual[b:] + y[b:], lw=1, label=f"Humedad real ({HORIZONTE} min después)")
    ax.plot(tiempo[b:], actual[b:] + pred, lw=1, alpha=0.8, label="Predicción de la red")
    ax.axhspan(*OPTIMO, color="green", alpha=0.12)
    ax.set_ylabel("%HR"); ax.set_title("Periodo de prueba: predicción contra realidad"); ax.legend()
    fig.tight_layout(); fig.savefig(SALIDA / "03_prediccion_prueba.png", dpi=130); plt.close(fig)

    anotar()
    anotar("Archivos en la carpeta resultados: modelo_final.keras, modelo_int8.tflite, modelo.h,")
    anotar("normalizacion.json y los gráficos 01 a 07.")
    (SALIDA / "informe_resultados.txt").write_text("\n".join(informe) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
