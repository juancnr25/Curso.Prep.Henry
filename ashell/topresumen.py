"""
Resumen de TOP para a-Shell (iPhone / iPad) · Logística Selva S.A.C.

Lee la matriz Excel de registro de TOP (hoja "REGISTRO TOP", 23 columnas)
y arma el resumen de un mes: totales, cierre, conteos por tipo, áreas,
gerencias, TOP abiertas con sus días y comparación con el mes anterior.

Uso en a-Shell:
  python topresumen.py instalar          # instala openpyxl (una sola vez)
  python topresumen.py                   # último mes con datos, último Excel de Documents
  python topresumen.py 11 2026           # noviembre 2026
  python topresumen.py anual 2026        # tabla mes a mes del año
  python topresumen.py Matriz.xlsx 12    # archivo y mes específicos

El resumen se muestra en pantalla, se guarda en Documents/TOP/ y se copia
al portapapeles para pegarlo en WhatsApp o en un correo.
"""

import datetime as dt
import glob
import os
import re
import subprocess
import sys
import unicodedata
from collections import Counter

DOCS = os.path.expanduser("~/Documents")
SALIDA = os.path.join(DOCS, "TOP")
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
         "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
DIAS_ALERTA = 7   # TOP abiertas con más días que esto se marcan

# Columna -> palabras clave del encabezado (y letra por defecto si no se reconoce)
COLUMNAS = {
    "codigo": (("n top", "codigo", "n° top"), "B"),
    "dia": (("dia",), "C"),
    "mes": (("mes",), "D"),
    "anio": (("ano", "año"), "E"),
    "area": (("area geografica",), "F"),
    "lugar": (("lugar especifico",), "G"),
    "detalle": (("detalle de la observacion",), "H"),
    "gerencia": (("gerencia",), "J"),
    "categoria": (("categorizacion",), "N"),
    "buenas": (("buenas practicas",), "O"),
    "actos": (("actos inseguros",), "P"),
    "condiciones": (("condiciones inseguras",), "Q"),
    "desvios": (("desvios",), "R"),
    "regla": (("regla de vida",), "S"),
    "proceso": (("origen por proceso",), "T"),
    "estado": (("estado",), "V"),
    "cierre": (("fecha de cierre",), "W"),
}


def instalar():
    subprocess.call([sys.executable, "-m", "pip", "install", "-U", "openpyxl"])
    print("Listo. Ahora corre:  python topresumen.py")


def norm(t):
    t = unicodedata.normalize("NFKD", str(t or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9 ]+", " ", t).strip()


def letra_a_indice(letra):
    return ord(letra.upper()) - ord("A")


def a_numero(v):
    if v is None or v == "":
        return 0
    if isinstance(v, (int, float)):
        return int(v)
    m = re.search(r"\d+", str(v))
    return int(m.group()) if m else 0


def a_mes(v):
    if isinstance(v, (int, float)):
        return int(v)
    t = norm(v)
    if t.isdigit():
        return int(t)
    for i, m in enumerate(MESES, 1):
        if t.startswith(m[:3]):
            return i
    return 0


def a_fecha(v):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    t = str(v or "").strip()
    m = re.match(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})", t)
    if m:
        d, mo, a = (int(x) for x in m.groups())
        a = a + 2000 if a < 100 else a
        try:
            return dt.date(a, mo, d)
        except ValueError:
            return None
    return None


def buscar_excel(args):
    for a in args:
        if a.lower().endswith((".xlsx", ".xlsm")):
            ruta = a if os.path.isabs(a) else os.path.join(os.getcwd(), a)
            if not os.path.exists(ruta):
                ruta = os.path.join(DOCS, a)
            return ruta
    candidatos = [f for f in glob.glob(os.path.join(DOCS, "**", "*.xls[xm]"), recursive=True)
                  if not os.path.basename(f).startswith("~$")]
    con_top = [f for f in candidatos if "top" in os.path.basename(f).lower()]
    lista = con_top or candidatos
    return max(lista, key=os.path.getmtime) if lista else None


def leer_matriz(ruta):
    from openpyxl import load_workbook
    wb = load_workbook(ruta, read_only=True, data_only=True)
    ws = wb["REGISTRO TOP"] if "REGISTRO TOP" in wb.sheetnames else wb.worksheets[0]
    filas = list(ws.iter_rows(values_only=True))
    if not filas:
        return [], ws.title

    # Fila de encabezados: la primera que menciona "TOP" y "Item" en las 10 primeras
    fila_enc = 0
    for i, f in enumerate(filas[:10]):
        textos = [norm(c) for c in f]
        if any("top" in t for t in textos) and any(t.startswith("item") for t in textos):
            fila_enc = i
            break
    enc = [norm(c) for c in filas[fila_enc]]

    idx = {}
    for campo, (claves, letra) in COLUMNAS.items():
        pos = next((j for j, t in enumerate(enc) if any(t == norm(k) or t.startswith(norm(k)) for k in claves)), None)
        idx[campo] = pos if pos is not None else letra_a_indice(letra)

    def val(f, campo):
        j = idx[campo]
        return f[j] if j < len(f) else None

    registros = []
    for f in filas[fila_enc + 1:]:
        codigo = str(val(f, "codigo") or "").strip()
        if not codigo:
            continue
        dia, mes, anio = a_numero(val(f, "dia")), a_mes(val(f, "mes")), a_numero(val(f, "anio"))
        anio = anio + 2000 if 0 < anio < 100 else anio
        try:
            fecha = dt.date(anio, mes, max(1, dia))
        except ValueError:
            fecha = None
        estado = norm(val(f, "estado")).upper() or "SIN ESTADO"
        registros.append({
            "codigo": codigo, "fecha": fecha,
            "area": str(val(f, "area") or "Sin área").strip(),
            "lugar": str(val(f, "lugar") or "Sin lugar").strip(),
            "detalle": str(val(f, "detalle") or "").strip(),
            "gerencia": str(val(f, "gerencia") or "Sin gerencia").strip(),
            "categoria": str(val(f, "categoria") or "").strip(),
            "buenas": a_numero(val(f, "buenas")), "actos": a_numero(val(f, "actos")),
            "condiciones": a_numero(val(f, "condiciones")), "desvios": a_numero(val(f, "desvios")),
            "regla": a_numero(val(f, "regla")),
            "proceso": str(val(f, "proceso") or "").strip(),
            "abierta": "ABIERT" in estado, "cerrada": "CERRAD" in estado,
            "cierre": a_fecha(val(f, "cierre")),
        })
    return registros, ws.title


def del_mes(regs, mes, anio):
    return [r for r in regs if r["fecha"] and r["fecha"].month == mes and r["fecha"].year == anio]


def pct(a, b):
    return f"{(100 * a / b):.0f} %" if b else "-"


def ranking(regs, campo, n=5):
    return Counter(r[campo] for r in regs).most_common(n)


def resumen_mes(regs, mes, anio, archivo):
    hoy = dt.date.today()
    m = del_mes(regs, mes, anio)
    pm, pa = (mes - 1, anio) if mes > 1 else (12, anio - 1)
    ant = del_mes(regs, pm, pa)
    L = []
    titulo = f"RESUMEN TOP · {MESES[mes - 1].upper()} {anio}"
    L += [titulo, "Logística Selva S.A.C. · Lote 88", "=" * len(titulo), ""]
    if not m:
        L.append(f"No hay TOP registradas en {MESES[mes - 1]} {anio}.")
        return "\n".join(L)

    abiertas = [r for r in m if r["abierta"]]
    cerradas = [r for r in m if r["cerrada"]]
    dif = len(m) - len(ant)
    tend = f"{'+' if dif > 0 else ''}{dif} vs {MESES[pm - 1]} ({len(ant)})" if ant else "sin datos del mes anterior"
    L += [f"TOP registradas: {len(m)}  ({tend})",
          f"Cerradas: {len(cerradas)} ({pct(len(cerradas), len(m))})   Abiertas: {len(abiertas)}"]
    dias_cierre = [(r["cierre"] - r["fecha"]).days for r in cerradas if r["cierre"] and r["fecha"] and r["cierre"] >= r["fecha"]]
    if dias_cierre:
        L.append(f"Tiempo promedio de cierre: {sum(dias_cierre) / len(dias_cierre):.1f} días")
    L.append("")

    tot = {k: sum(r[k] for r in m) for k in ("buenas", "actos", "condiciones", "desvios", "regla")}
    L += ["OBSERVACIONES POR TIPO",
          f"  Buenas prácticas ......... {tot['buenas']}",
          f"  Actos inseguros .......... {tot['actos']}",
          f"  Condiciones inseguras .... {tot['condiciones']}",
          f"  Desvíos de procesos ...... {tot['desvios']}",
          f"  Reglas de vida ........... {tot['regla']}"]
    inseguros = tot["actos"] + tot["condiciones"] + tot["desvios"]
    if inseguros:
        mayor = max(("actos inseguros", tot["actos"]), ("condiciones inseguras", tot["condiciones"]),
                    ("desvíos de procesos", tot["desvios"]), key=lambda x: x[1])
        L.append(f"  → Predominan {mayor[0]}: {pct(mayor[1], inseguros)} de lo inseguro")
    L.append("")

    for titulo_r, campo in (("POR ÁREA GEOGRÁFICA", "area"), ("POR LUGAR ESPECÍFICO", "lugar"),
                            ("POR GERENCIA RESPONSABLE", "gerencia")):
        L.append(titulo_r)
        for nombre, n in ranking(m, campo):
            L.append(f"  {nombre[:34]:<34} {n:>3}  ({pct(n, len(m))})")
        L.append("")

    if abiertas:
        L.append(f"TOP ABIERTAS ({len(abiertas)})")
        for r in sorted(abiertas, key=lambda r: r["fecha"] or hoy):
            dias = (hoy - r["fecha"]).days if r["fecha"] else 0
            marca = "  ⚠" if dias > DIAS_ALERTA else ""
            L.append(f"  {r['codigo']} · {r['lugar'][:22]} · {r['gerencia'][:20]} · {dias} días{marca}")
        vencidas = sum(1 for r in abiertas if r["fecha"] and (hoy - r["fecha"]).days > DIAS_ALERTA)
        if vencidas:
            L.append(f"  ⚠ {vencidas} con más de {DIAS_ALERTA} días sin cerrar: conviene reiterar a su gerencia.")
        L.append("")

    # Abiertas de meses anteriores (arrastre)
    arrastre = [r for r in regs if r["abierta"] and r["fecha"] and (r["fecha"].year, r["fecha"].month) < (anio, mes)]
    if arrastre:
        L.append(f"ARRASTRE: {len(arrastre)} TOP abiertas de meses anteriores")
        for r in sorted(arrastre, key=lambda r: r["fecha"])[:8]:
            L.append(f"  {r['codigo']} · {r['fecha']:%d/%m/%Y} · {r['lugar'][:22]} · {(hoy - r['fecha']).days} días")
        if len(arrastre) > 8:
            L.append(f"  … y {len(arrastre) - 8} más")
        L.append("")

    L.append(f"Fuente: {os.path.basename(archivo)} · generado el {hoy:%d/%m/%Y}")
    return "\n".join(L)


def resumen_anual(regs, anio, archivo):
    L = [f"TOP POR MES · {anio}", "Logística Selva S.A.C. · Lote 88", ""]
    L.append(f"{'Mes':<11}{'TOP':>5}{'Cerr.':>7}{'%':>6}{'Actos':>7}{'Cond.':>7}{'Desv.':>7}{'BP':>5}")
    tot = Counter()
    for mes in range(1, 13):
        m = del_mes(regs, mes, anio)
        if not m:
            continue
        c = sum(1 for r in m if r["cerrada"])
        fila = Counter(top=len(m), cerr=c, actos=sum(r["actos"] for r in m),
                       cond=sum(r["condiciones"] for r in m), desv=sum(r["desvios"] for r in m),
                       bp=sum(r["buenas"] for r in m))
        tot.update(fila)
        L.append(f"{MESES[mes - 1].capitalize():<11}{fila['top']:>5}{c:>7}{pct(c, len(m)):>6}"
                 f"{fila['actos']:>7}{fila['cond']:>7}{fila['desv']:>7}{fila['bp']:>5}")
    if not tot:
        return f"No hay TOP registradas en {anio}."
    L.append("-" * 55)
    L.append(f"{'TOTAL':<11}{tot['top']:>5}{tot['cerr']:>7}{pct(tot['cerr'], tot['top']):>6}"
             f"{tot['actos']:>7}{tot['cond']:>7}{tot['desv']:>7}{tot['bp']:>5}")
    L += ["", f"Fuente: {os.path.basename(archivo)}"]
    return "\n".join(L)


def copiar(texto):
    try:
        p = subprocess.run(["pbcopy"], input=texto, text=True, timeout=10)
        return p.returncode == 0
    except Exception:
        try:
            f = os.popen("pbcopy", "w")
            f.write(texto)
            return f.close() is None   # None = el comando terminó bien
        except Exception:
            return False


def main():
    args = sys.argv[1:]
    if args and args[0].lower() in ("instalar", "actualizar"):
        instalar()
        return 0
    try:
        import openpyxl  # noqa: F401
    except ImportError:
        print("Falta openpyxl. Corre primero:  python topresumen.py instalar")
        return 1

    archivo = buscar_excel(args)
    if not archivo or not os.path.exists(archivo):
        print("No encontré la matriz de TOP. Copia el Excel a Archivos → a-Shell (Documents)")
        print("o indica el nombre:  python topresumen.py Matriz_TOP_LGS.xlsx")
        return 1

    regs, hoja = leer_matriz(archivo)
    if not regs:
        print(f"La hoja '{hoja}' de {os.path.basename(archivo)} no tiene TOP registradas.")
        return 1

    numeros = [int(a) for a in args if a.isdigit()]
    anual = any(a.lower() == "anual" for a in args)
    con_fecha = [r["fecha"] for r in regs if r["fecha"]]
    ultima = max(con_fecha) if con_fecha else dt.date.today()
    anio = next((n for n in numeros if n > 1999), ultima.year)

    if anual:
        texto = resumen_anual(regs, anio, archivo)
        nombre = f"Resumen_TOP_{anio}.txt"
    else:
        mes = next((n for n in numeros if 1 <= n <= 12), ultima.month)
        texto = resumen_mes(regs, mes, anio, archivo)
        nombre = f"Resumen_TOP_{anio}-{mes:02d}.txt"

    print(texto)
    os.makedirs(SALIDA, exist_ok=True)
    with open(os.path.join(SALIDA, nombre), "w", encoding="utf-8") as f:
        f.write(texto + "\n")
    print(f"\nGuardado en Archivos → a-Shell → TOP → {nombre}")
    if copiar(texto):
        print("Copiado al portapapeles: pégalo en WhatsApp o en un correo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
