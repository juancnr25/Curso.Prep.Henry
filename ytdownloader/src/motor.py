"""
YT_DOWNLOADER para iPhone y iPad (a-Shell) · v4.1
Archivo generado por src/armar.py: edita src/motor.py y src/app.html, no este.

  ytdl                      abre la app dentro de a-Shell
  ytdl instalar             instala o actualiza yt-dlp y gallery-dl, y abre la app
  ytdl "LINK" 720           descarga desde la terminal: 1080 | 720 | 480 | 360 | mp3
  ytdl rescatar             saca todo lo de Privados a Archivos (pide la contraseña)

La app es una página que a-Shell muestra en su navegador. La sirve este mismo programa en 127.0.0.1,
una dirección que solo existe dentro del teléfono. Los archivos quedan en Archivos → a-Shell → YT_DOWNLOADER.
"""

import base64
import collections
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import select
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import unicodedata
import urllib.parse
import urllib.request
import uuid
import zlib
from http.server import BaseHTTPRequestHandler

VERSION = "4.1.3-ios"
CODIGO = "https://raw.githubusercontent.com/juancnr25/Curso.Prep.Henry/master/ytdownloader/ytdl.py"
NAVEGADOR = os.environ.get("YTDL_NAVEGADOR", "internalbrowser")   # "0" en las pruebas: no abre nada
CASA = os.environ.get("YTDL_CASA") or os.path.expanduser("~")
DOCS = os.path.join(CASA, "Documents")
CARPETA = os.path.join(DOCS, "YT_DOWNLOADER")
FOTOS = os.path.join(CARPETA, "fotos")
# Library no se ve en la app Archivos: aquí va todo lo que no es un video terminado
BASE = os.path.join(CASA, "Library", "YT_DOWNLOADER")
TMP = os.path.join(BASE, "tmp")
MINIS = os.path.join(BASE, "miniaturas")
PRIVADOS = os.path.join(BASE, "privados")
COMPARTIR = os.path.join(BASE, "compartir")
CACHE = os.path.join(BASE, "cache")
JS = os.path.join(BASE, "js")
COOKIES = os.path.join(BASE, "cookies.txt")
COOKIES_VIEJAS = os.path.join(DOCS, "cookies.txt")
PUERTO = int(os.environ.get("YTDL_PUERTO") or 8377)

VIDEO = {"mp4", "m4v", "mov", "mkv", "webm"}
AUDIO = {"mp3", "m4a", "opus", "ogg", "flac", "wav"}
FOTO = {"jpg", "jpeg", "png", "webp", "gif", "heic"}
MIME = {"mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/quicktime", "mkv": "video/x-matroska", "webm": "video/webm",
        "mp3": "audio/mpeg", "m4a": "audio/mp4", "opus": "audio/ogg", "ogg": "audio/ogg", "flac": "audio/flac", "wav": "audio/wav",
        "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "gif": "image/gif", "heic": "image/heic"}
CALIDADES = (2160, 1440, 1080, 720, 480, 360)

# Clientes de YouTube que se prueban en orden cuando aparece un bloqueo
CLIENTES = ("", "visionos,web_embedded,mweb", "android_vr,web_safari", "tv,ios")

# Facebook antepone las cuentas al título: "58K views · 2K reactions | Nombre del video"
CUENTAS = (r"(?i)^(?:[\d.,]+\s*(?:K|M|B|mil|mill?\.?)?\s*(?:de\s+)?"
           r"(?:views?|reactions?|shares?|comments?|likes?|plays?|vistas?|visualizaciones|reproducciones|reacciones|comentarios?|"
           r"veces compartido|compartidos?|me gusta)\s*[·•,]?\s*)+[|｜]\s*")


# ───────────────────────── Utilidades ─────────────────────────

registro = collections.deque(maxlen=400)


def anotar(m):
    linea = time.strftime("%H:%M:%S") + "  " + str(m).strip()
    registro.append(linea)
    print(linea, flush=True)


def carpetas():
    for d in (CARPETA, BASE, TMP, MINIS, PRIVADOS, COMPARTIR, CACHE, JS):
        os.makedirs(d, exist_ok=True)


def quitar(ruta):
    """Borra un archivo o una carpeta. shutil.rmtree cuelga a-Shell, así que se borra uno por uno."""
    try:
        if os.path.isdir(ruta) and not os.path.islink(ruta):
            for n in os.listdir(ruta):
                quitar(os.path.join(ruta, n))
            os.rmdir(ruta)
        else:
            os.remove(ruta)
        return True
    except FileNotFoundError:
        return True
    except OSError as e:
        anotar(f"No se pudo borrar un archivo: {e.strerror}")
        return False


def guardar_atomico(ruta, datos):
    tmp = ruta + ".nuevo"
    with open(tmp, "wb") as f:
        f.write(datos)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, ruta)


def leer_json(ruta, defecto):
    try:
        with open(ruta, "rb") as f:
            return json.loads(f.read())
    except (OSError, ValueError):
        return defecto


def titulo_limpio(s):
    return re.sub(CUENTAS, "", s or "") or (s or "")


def res_comercial(x):
    """Un video de 1278x718 se conoce como 720p."""
    return next((r for r in (4320, 2160, 1440, 1080, 720, 480, 360, 240, 144) if abs(x - r) * 100 <= r * 3), x)


def extension(ruta):
    return os.path.splitext(ruta)[1][1:].lower()


def es_youtube(url):
    return bool(re.search(r"(^|[/.])(youtube\.com|youtu\.be|youtube-nocookie\.com)/", url, re.I))


def host_de(url):
    try:
        return re.sub(r"^(www|m)\.", "", urllib.parse.urlsplit(url).hostname or "")
    except ValueError:
        return ""


def extraer_links(texto):
    return list(dict.fromkeys(m.rstrip(".,);") for m in re.findall(r"https?://[^\s\"'<>]+", texto or "") if m != CODIGO))


def nombre_archivo(titulo, limite=110):
    s = unicodedata.normalize("NFC", titulo or "video")
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', " ", s)
    s = re.sub(r"\s+", " ", s).strip(" .") or "video"
    while len(s.encode()) > limite:
        s = s[:-1]
    return s.strip()


def espacio_libre():
    try:
        return shutil.disk_usage(DOCS).free
    except OSError:
        return 1 << 40


def comando(*args, espera=15):
    """Un comando propio de a-Shell (internalbrowser, view, pbcopy, openurl). Fuera de a-Shell no hace nada."""
    c, _, e = ejecutar(list(args), espera)
    if c != 0:
        anotar(f"{args[0]}: {e.strip() or c}")
    return c == 0


# ───────────────────────── Errores ─────────────────────────

class Fallo(Exception):
    """Un error con un texto claro para la pantalla y el detalle técnico aparte."""
    def __init__(self, claro, detalle="", fotos=False):
        super().__init__(claro)
        self.claro, self.detalle, self.fotos = claro, detalle, fotos


def linea_error(e):
    t = re.sub(r"\x1b\[[0-9;]*m", "", str(e))
    ls = [l.strip() for l in t.splitlines() if l.strip()]
    u = next((l for l in reversed(ls) if l.startswith("ERROR")), ls[0] if ls else "error sin detalle")
    return u.replace("ERROR:", "", 1).strip()[:500]


def donde(e):
    """En qué línea nació un error que yt-dlp no explica: sin eso, el Registro no alcanza para arreglarlo."""
    tb = (getattr(e, "exc_info", None) or (0, 0, None))[2] or e.__traceback__
    p = traceback.extract_tb(tb)[-1:] if tb else []
    return "".join(f" ({type(e).__name__}, {os.path.basename(x.filename)}:{x.lineno} {x.name})" for x in p)


def es_bloqueo(m):
    s = (m or "").lower()
    return any(k in s for k in ("403", "forbidden", "po token", "requested format is not available", "not a bot",
                                "unable to download video data", "n challenge", "page needs to be reloaded"))


def edad_motor():
    try:
        a, m, d = (int(x) for x in app.motor["version"].split(".")[:3])
        return (time.time() - time.mktime((a, m, d, 0, 0, 0, 0, 0, -1))) / 86400
    except (ValueError, KeyError):
        return 0


def traducir(d, url):
    """Qué pasó y qué hacer, en vez del mensaje en inglés de yt-dlp."""
    s = d.lower()

    def hay(*k):
        return any(x in s for x in k)
    if hay("getaddrinfo", "nodename nor servname", "name resolution", "network is unreachable", "network is down", "timed out",
           "connection reset", "connection refused", "not connected to the internet"):
        return f"No hay conexión con {host_de(url) or 'el sitio'}. Revisa tu internet y reintenta."
    if hay("no space left"):
        return "No queda espacio en el teléfono. Libera espacio y reintenta."
    if hay("not a bot"):
        return "YouTube pide comprobar que no eres un robot. Reintenta en unos minutos o carga tus cookies en Ajustes."
    if hay("private video", "members-only", "login", "log in", "sign in", "cookies", "age-restricted", "registered users", "rate-limit"):
        return "Ese contenido pide iniciar sesión. Carga tus cookies en Ajustes y reintenta."
    if hay("no video formats", "there is no video", "no video could be found", "no media found", "does not contain"):
        return "Esa publicación no tiene video."
    if hay("premieres in", "will begin in", "live event"):
        return "Ese video todavía no empieza."
    if hay("not available in your country", "geo restrict", "geo-restrict"):
        return "El video está bloqueado en tu país."
    if hay("video unavailable", "has been removed", "404", "not available", "does not exist") and not hay("requested format"):
        return "El video ya no está disponible."
    if edad_motor() > 45:
        return f"El sitio cambió y tu motor es antiguo ({app.motor['version']}). Actualízalo en Ajustes y reintenta."
    if hay("unsupported url"):
        return "La app no reconoce un video en ese link."
    if es_bloqueo(d):
        q = "YouTube" if es_youtube(url) else "El sitio"
        return f"{q} rechazó la descarga. Actualiza el motor en Ajustes y reintenta, o prueba con 360p."
    if hay("ffmpeg", "postprocessing", "conversion failed"):
        return "El video bajó, pero falló al terminarlo. Reintenta o prueba con otra calidad."
    return "El motor no pudo con ese link. Actualízalo en Ajustes o prueba con otro."


# ───────────────────────── Estado de la app ─────────────────────────

ACTIVAS = ("leyendo", "bajando", "procesando")
AL_VUELO = ("bajados", "velocidad", "faltan", "paso")


class Estado:
    """Lo que ve la página. Cada cambio sube `rev` para que solo se envíe cuando hay algo nuevo."""
    def __init__(self):
        self.candado = threading.RLock()
        self.despertar = threading.Event()
        self.rev = 1
        self.motor = {"fase": "preparando", "version": "", "ffmpeg": False, "node": "", "nueva": ""}
        self.prefs = {"calidad": 1080, "audio": "mp3", "subtitulos": False, "sin_pat": False}
        self.tareas = []
        self.lectura = {"tipo": "vacia"}
        self.turno = 0
        self.foco = None
        self.aviso = {"n": 0, "texto": ""}
        self.pedidos = {}      # id → "pausar" | "quitar", para la descarga en curso
        self.encargos = collections.deque()  # trabajos para el hilo principal
        self.salir = False
        self.sucio = False

    def cambio(self, guardar=False):
        with self.candado:
            self.rev += 1
            self.sucio = self.sucio or guardar

    def avisar(self, texto):
        with self.candado:
            self.aviso = {"n": self.aviso["n"] + 1, "texto": texto}
        self.cambio()

    def cargar(self):
        self.prefs.update({k: v for k, v in leer_json(os.path.join(BASE, "ajustes.json"), {}).items() if k in self.prefs})
        for t in leer_json(os.path.join(BASE, "tareas.json"), []):
            # Si la app se cerró a mitad de una descarga, queda en pausa y se puede reanudar
            if t.get("fase") in ACTIVAS or t.get("fase") == "cola":
                t["fase"] = "pausa"
            self.tareas.append(t)
        self.sincronizar()

    def guardar(self):
        with self.candado:
            if not self.sucio:
                return
            self.sucio = False
            l = [{k: v for k, v in t.items() if k not in AL_VUELO} for t in self.tareas]
        try:
            guardar_atomico(os.path.join(BASE, "tareas.json"), json.dumps(l, ensure_ascii=False).encode())
        except OSError as e:
            anotar(f"No se guardó la lista: {e}")

    def guardar_prefs(self):
        guardar_atomico(os.path.join(BASE, "ajustes.json"), json.dumps(self.prefs).encode())

    def buscar(self, i):
        with self.candado:
            return next((t for t in self.tareas if t["id"] == i), None)

    def sincronizar(self):
        """Quita lo que borraste desde Archivos y suma lo que bajaste con versiones anteriores."""
        with self.candado:
            vivos = [t for t in self.tareas if t["fase"] != "lista" or os.path.exists(ruta_de(t))]
            for t in self.tareas:
                if t not in vivos:
                    quitar(os.path.join(MINIS, t["id"]))
            conocidos = {t.get("archivo") for t in vivos}
            for raiz, ds, fs in os.walk(CARPETA):
                ds[:] = [d for d in ds if not d.startswith(".")]
                for f in fs:
                    ruta = os.path.join(raiz, f)
                    rel = os.path.relpath(ruta, CARPETA)
                    ext = extension(f)
                    if rel in conocidos or f.startswith(".") or ext not in VIDEO | AUDIO | FOTO:
                        continue
                    try:
                        st = os.stat(ruta)
                    except OSError:
                        continue
                    if st.st_size == 0:
                        continue
                    nombre = re.sub(r"\s*\[[\w-]{6,15}\]$", "", os.path.splitext(f)[0])
                    vivos.append(nueva_tarea("", titulo=nombre, tipo="audio" if ext in AUDIO else "foto" if ext in FOTO else "video",
                                             contenedor=ext, fase="lista", archivo=rel, bytes=st.st_size, creada=st.st_mtime,
                                             terminada=st.st_mtime, completa=True, medir=ext in VIDEO | AUDIO))
            cambia = len(vivos) != len(self.tareas) or any(a is not b for a, b in zip(vivos, self.tareas))
            self.tareas = vivos
        if cambia:
            self.cambio(True)

    def recibir(self, tmp, nombre, t):
        """Pone en la carpeta un archivo que sale de Privados, sin pisar otro del mismo nombre."""
        with self.candado:
            sub = "fotos" if t["tipo"] == "foto" else ""
            os.makedirs(os.path.join(CARPETA, sub), exist_ok=True)
            base, ext = os.path.splitext(nombre)
            n = 1
            while True:
                rel = os.path.join(sub, nombre if n == 1 else f"{base} ({n}){ext}")
                if not os.path.exists(os.path.join(CARPETA, rel)):
                    break
                n += 1
            os.replace(tmp, os.path.join(CARPETA, rel))
            self.tareas = [x for x in self.tareas if x["id"] != t["id"]] + [dict(t, archivo=rel, fase="lista")]
        self.cambio(True)

    def descartar(self, t):
        with self.candado:
            self.tareas = [x for x in self.tareas if x["id"] != t["id"]]
        quitar(os.path.join(TMP, t["id"]))
        quitar(os.path.join(MINIS, t["id"]))
        self.cambio(True)


def ruta_de(t):
    # Se guarda la ruta relativa: iOS cambia la carpeta de a-Shell con cada actualización
    return os.path.join(CARPETA, t.get("archivo") or "\0falta")


def nueva_tarea(url, **k):
    t = {"id": uuid.uuid4().hex[:16], "url": url, "titulo": "", "autor": "", "sitio": "", "miniatura": "", "duracion": 0, "tipo": "video",
         "res": 1080, "etiqueta": "", "contenedor": "mp4", "idioma": "", "subs": "", "subs_auto": False, "sin_pat": False, "desde": 0,
         "hasta": 0, "fase": "cola", "bytes": 0, "archivo": "", "nombre": "", "error": "", "detalle": "", "creada": time.time(),
         "terminada": 0, "completa": False, "progreso": 0, "medir": False, "via": None}
    t.update(k)
    return t


app = Estado()


# ───────────────────────── yt-dlp ─────────────────────────

PASOS = ((r"Solving JS", "Resolviendo el código de YouTube. Puede tardar un minuto"), (r"player API", "Pidiendo los formatos a YouTube"),
         (r"m3u8|MPD|manifest", "Leyendo las calidades"), (r"[Ww]ebpage", "Abriendo la página"), (r"Extracting URL", "Conectando"),
         (r"player \w+", "Bajando el reproductor de YouTube"), (r"JSON|API", "Pidiendo los datos del video"))


class Bitacora:
    """yt-dlp escribe aquí. Se guardan los avisos y errores para Ajustes → Registro."""
    def __init__(self):
        self.errores = []

    def debug(self, m):
        # Los pasos de yt-dlp se muestran mientras se lee el link: si algo se demora, se ve en qué
        m = str(m)
        l = app.lectura
        if l["tipo"] == "leyendo" and m.startswith("[") and not m.startswith("[debug]"):
            l["paso"] = next((p for k, p in PASOS if re.search(k, m)), re.sub(r"^\[[^\]]*\] ?(?:[\w-]{6,}: )?", "", m)[:90])
            app.cambio()

    info = debug

    def warning(self, m):
        if "No supported JavaScript runtime" in str(m):
            return   # se lee sin JavaScript a propósito
        anotar("Aviso: " + linea_error(m))

    def error(self, m):
        self.errores.append(str(m))


def ejecutar(args, espera=60, **k):
    """
    Corre otro programa y devuelve (código, salida, errores). Si se pasa del tiempo, se abandona sin esperarlo:
    en a-Shell un programa trabado no se puede matar, y subprocess.run se quedaría esperando con él.
    """
    try:
        p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, **k)
        try:
            a, b = p.communicate(timeout=espera)
        except subprocess.TimeoutExpired:
            try:
                p.kill()
            except OSError:
                pass
            return -1, "", f"{args[0]} no respondió en {espera} s"
        return p.returncode, a.decode(errors="replace"), b.decode(errors="replace")
    except Exception as e:
        return -1, "", str(e)


# El node de a-Shell no acepta el permiso ni el "-" con que lo llama yt-dlp, y la lectura se queda esperando para siempre.
# Aquí recibe el programa en un archivo y deja el resultado en otro. Corre en un Worker porque ese hilo tiene 4 MB de pila:
# el de los programas de a-Shell tiene 512 KB, y al analizar el reproductor de YouTube podría cerrarla.
PRINCIPAL_JS = """const fs = require('fs'), { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
if (isMainThread) {
  const [, , guion, salida] = process.argv, w = new Worker(__filename, { workerData: guion });
  w.on('message', m => fs.writeFileSync(salida, m));
  w.on('error', e => fs.writeFileSync(salida + '.error', String(e && e.stack || e)));
} else {
  console.log = m => parentPort.postMessage(String(m));
  // Como guion global, igual que cuando yt-dlp lo manda por la entrada: define funciones que chocan con las de un módulo
  require('vm').runInThisContext(fs.readFileSync(workerData, 'utf8'), { filename: 'guion.js' });
}
"""


def resolver_js(_, guion):
    from yt_dlp.extractor.youtube.jsc.provider import JsChallengeProviderError
    principal, texto, salida, marca = (os.path.join(JS, n) for n in ("principal.cjs", "guion.js", "salida.json", "en_curso"))
    for f in (salida, salida + ".error"):
        quitar(f)
    guardar_atomico(principal, PRINCIPAL_JS.encode())
    guardar_atomico(texto, guion.encode())
    guardar_atomico(marca, b"1")   # si a-Shell se cierra a la mitad, la próxima vez no se intenta
    t0 = time.time()
    c, a, b = ejecutar(["node", "--no-warnings", principal, texto, salida], 75)
    quitar(marca)
    try:
        with open(salida, encoding="utf-8") as f:
            r = f.read()
        json.loads(r)
        anotar(f"JavaScript de YouTube resuelto en {time.time() - t0:.0f} s")
        return r
    except (OSError, ValueError):
        pass
    try:
        with open(salida + ".error", encoding="utf-8") as f:
            b = f.read()
    except OSError:
        pass
    app.motor["node"] = ""   # en esta sesión ya no se vuelve a intentar
    d = (b or a or f"node terminó con {c}").strip()[:300]
    anotar(f"JavaScript de YouTube: {d}")
    raise JsChallengeProviderError(d)


def preparar_js():
    """Devuelve la versión de node si sirve para YouTube."""
    marca = os.path.join(JS, "en_curso")
    if os.path.exists(marca):
        quitar(marca)
        guardar_atomico(os.path.join(JS, "no_usar"), VERSION.encode())
    try:
        with open(os.path.join(JS, "no_usar"), "rb") as f:
            if f.read().decode() == VERSION:
                anotar("JavaScript apagado: la vez pasada cerró a-Shell")
                return ""
    except OSError:
        pass
    _, a, _ = ejecutar(["node", "--version"], 25)
    m = re.match(r"v(\d+)\.\S+", a.strip())
    if not m or int(m.group(1)) < 22:
        return ""
    try:
        from yt_dlp.extractor.youtube.jsc._builtin.node import NodeJCP
        NodeJCP._run_js_runtime = resolver_js
    except (ImportError, AttributeError) as e:
        anotar(f"JavaScript: {e}")
        return ""
    return a.strip()


def preparar_motor():
    try:
        import yt_dlp
    except ImportError:
        app.motor.update(fase="falta")
        app.cambio()
        anotar("Falta yt-dlp: hay que instalar el motor")
        return False
    _, a, b = ejecutar(["ffmpeg", "-version"], 25)
    ff = "ffmpeg version" in a + b
    node = preparar_js()
    if ff:
        afirmar_ffmpeg()
    app.motor.update(fase="listo", version=yt_dlp.version.__version__, ffmpeg=ff, node=node)
    app.cambio()
    anotar(f"yt-dlp {yt_dlp.version.__version__}, ffmpeg {'sí' if ff else 'no'}, JavaScript {node or 'no'}, Python {sys.version.split()[0]}")
    return True


def afirmar_ffmpeg():
    """yt-dlp espera a ffmpeg sin límite y se cae si ffmpeg falla sin decir nada. Aquí tiene límite y deja dicho qué pasó."""
    from yt_dlp.postprocessor import ffmpeg as modulo

    class Firme(modulo.Popen):
        @classmethod
        def run(cls, args, *_, timeout=None, input=None, **k):
            c, a, b = ejecutar(args, timeout or 3600)
            nombre = os.path.basename(str(args[0]))
            if c and not b.strip():
                b = f"{nombre} terminó con {c} y no dijo por qué"
            if c:
                anotar(f"{nombre}: {b.strip().splitlines()[-1][:300]}")
            return (a, b, c) if k.get("text") or k.get("encoding") or k.get("universal_newlines") else (a.encode(), b.encode(), c)
    modulo.Popen = Firme


def intentos_de(url, primero=None):
    """
    Pares (clientes de YouTube, usar JavaScript) en el orden en que se prueban. Sin JavaScript es lo más rápido y no llama a
    ningún otro programa; con JavaScript queda para cuando YouTube no entrega los formatos de otra manera.
    """
    if not es_youtube(url):
        return [("", False)]
    js = bool(app.motor["node"])
    l = [("", False)] + ([("", True)] if js else []) + [(c, js) for c in CLIENTES[1:]]
    if primero and tuple(primero) in l:
        l.remove(tuple(primero))
        l.insert(0, tuple(primero))
    return l


def argumentos_base(js=False):
    a = ["--no-mtime", "--socket-timeout", "20", "--cache-dir", CACHE, "--remote-components", "ejs:github", "--no-warnings", "--no-js-runtimes"]
    if js and app.motor["node"]:
        a += ["--js-runtimes", "node"]
    galletas = next((c for c in (COOKIES, COOKIES_VIEJAS) if os.path.exists(c)), None)
    if galletas:
        # yt-dlp reescribe el archivo de cookies: trabaja sobre una copia
        copia = os.path.join(CACHE, "cookies.txt")
        try:
            shutil.copyfile(galletas, copia)
            a += ["--cookies", copia]
        except OSError:
            pass
    return a


def opciones(args):
    import yt_dlp
    o = yt_dlp.parse_options(args).ydl_opts
    o.update(quiet=True, noprogress=True, logger=Bitacora(), ignoreerrors=False)
    return o


def nombre_sitio(clave, url):
    if not clave or clave == "Generic":
        return host_de(url)
    for a, b in (("Youtube", "YouTube"), ("TikTok", "TikTok"), ("Twitter", "X"), ("archiveorg", "archive.org"), ("Ted", "TED")):
        if clave.lower().startswith(a.lower()):
            return b
    return clave


def analizar(url, como_lista=False, vigente=lambda: True):
    """Lee el link sin descargar. Devuelve {"tipo": "video" | "lista", …} o lanza Fallo."""
    import yt_dlp
    ultimo = reserva = None
    for clientes, js in intentos_de(url):
        if not vigente():
            return None
        if js and not app.motor["node"]:
            continue
        args = argumentos_base(js) + ["--flat-playlist", "--playlist-end", "200", "--yes-playlist" if como_lista else "--no-playlist"]
        if clientes:
            args += ["--extractor-args", f"youtube:player_client={clientes}"]
        try:
            with yt_dlp.YoutubeDL(opciones(args)) as y:
                info = y.sanitize_info(y.extract_info(url, download=False))
            if not info:
                raise Fallo("Esa publicación no tiene videos.", "respuesta vacía", True)
            if info.get("_type") == "playlist":
                return leer_lista(url, info)
            i = leer_video(url, info)
            i["via"] = [clientes, js]
            if es_youtube(url) and not i["bien"] and reserva is None:
                # YouTube solo dio el archivo de 360p: se busca algo mejor y, si no hay, queda este
                anotar("YouTube solo dio calidad baja: se prueba de otra manera")
                reserva = i
                continue
            return i if i["bien"] or not reserva else reserva
        except Fallo:
            if reserva:
                return reserva
            raise
        except Exception as e:
            d = linea_error(e)
            anotar(f"Leer {host_de(url)}{' [' + clientes + ']' if clientes else ''}{' con JavaScript' if js else ''}: {d}")
            ultimo = Fallo(traducir(d, url), d, not es_youtube(url) and any(
                k in d.lower() for k in ("no video", "no media", "unsupported url", "does not contain")))
            if not es_bloqueo(d) and not reserva:
                break
    if reserva:
        return reserva
    raise ultimo


def miniatura_de(o, ancho):
    l = [t for t in o.get("thumbnails") or [] if str(t.get("url", "")).startswith("http")]
    buenas = [t for t in l if (t.get("width") or 0) >= ancho]
    if buenas:
        return min(buenas, key=lambda t: t["width"])["url"]
    if any(t.get("width") for t in l):
        return max(l, key=lambda t: t.get("width") or 0)["url"]
    return o.get("thumbnail") or (l[-1]["url"] if l else "")


def leer_lista(url, o):
    es = [e for e in o.get("entries") or [] if e]
    if len(es) == 1 and es[0].get("formats"):
        return leer_video(url, es[0])
    ent = []
    for x in es:
        u = x.get("url") or x.get("webpage_url") or ""
        if u.startswith("http"):
            ent.append({"url": u, "titulo": titulo_limpio(x.get("title")) or host_de(u), "autor": x.get("channel") or x.get("uploader") or "",
                        "miniatura": miniatura_de(x, 480), "duracion": int(x.get("duration") or 0)})
    if not ent:
        raise Fallo("Esa publicación no tiene videos.", "lista sin entradas", True)
    return {"tipo": "lista", "url": url, "titulo": o.get("title") or "Lista", "autor": o.get("channel") or o.get("uploader") or "", "entradas": ent}


RAROS = ("ogv", "ogg", "avi", "wmv", "mpg", "mpeg", "rm", "divx")   # el iPhone no los reproduce


def orden_codec(v):
    """Primero lo que cualquier iPhone reproduce y guarda en Fotos."""
    v = (v or "").lower()
    if re.match(r"avc|h264|x264", v):
        return 0
    if re.match(r"hev|hvc|h265|x265", v):
        return 1
    if re.match(r"av0?1", v):
        return 3
    if re.match(r"vp", v):
        return 4
    return 2


def leer_video(url, o):
    dur = int(o.get("duration") or 0)
    fs = [f for f in (o.get("formats") or [o]) if f.get("ext") != "mhtml" and not (f.get("vcodec") == "none" and f.get("acodec") == "none")]

    def peso(f):
        b = f.get("filesize") or f.get("filesize_approx")
        return int(b) if b else int((f.get("tbr") or 0) * 125 * dur)

    if o.get("direct") and o.get("ext") == "unknown_video" and max((peso(f) for f in fs), default=0) < 3_000_000:
        raise Fallo("Ese link no lleva a un video.", f"el archivo es de otro tipo: {url}")
    fs = [f for f in fs if f.get("ext") not in RAROS] or fs
    audios = [f for f in fs if f.get("vcodec") == "none"]
    videos = [f for f in fs if f.get("vcodec") != "none"]
    por_idioma = {}
    for f in audios:
        if f.get("language"):
            por_idioma.setdefault(f["language"], []).append(f)

    def pref(f):
        p = f.get("language_preference")
        return -1 if p is None else p
    tope = max((pref(f) for l in por_idioma.values() for f in l), default=-1)
    idiomas = [] if len(por_idioma) < 2 else sorted(
        ({"codigo": c, "original": any(pref(f) == tope for f in l)} for c, l in por_idioma.items()),
        key=lambda i: (not i["original"], not i["codigo"].startswith("es"), i["codigo"]))
    buenos = [f for f in audios if len(por_idioma) < 2 or pref(f) == tope]
    mejor = max(buenos, key=lambda f: ((f.get("acodec") or "").startswith("mp4a"), f.get("tbr") or 0), default=None)
    b_audio = (peso(mejor) if mejor else 0) or dur * 16000

    grupos = {}
    for f in videos:
        lados = [x for x in (f.get("width"), f.get("height")) if x]
        res = min(lados) if lados else 0
        nota = re.match(r"(\d{3,4})p", f.get("format_note") or "")
        grupos.setdefault(int(nota.group(1)) if nota else res_comercial(res), []).append((res, f))
    cal = []
    for nominal, l in grupos.items():
        f = min(l, key=lambda x: (orden_codec(x[1].get("vcodec")), -(x[1].get("fps") or 0), -(x[1].get("tbr") or 0)))[1]
        b = peso(f)
        cal.append({"n": nominal, "res": max(r for r, _ in l), "etiqueta": f"{nominal}p" if nominal else "",
                    "bytes": b + (b_audio if b and f.get("acodec") == "none" else 0), "codec": orden_codec(f.get("vcodec"))})
    cal.sort(key=lambda c: -c["n"])
    cal = [c for c in cal if c["n"] >= 240] or cal

    def clave_es(k):
        s = o.get(k) or {}
        return next((c for c in ("es-419", "es-MX", "es-US", "es", "es-ES", "es-orig") if c in s), None) or next(
            (c for c in s if re.match(r"es[-_]", c)), None)
    subs = clave_es("subtitles")
    auto = None if subs else clave_es("automatic_captions")
    limpio = o.get("webpage_url") or url
    return {"tipo": "video", "url": limpio, "titulo": titulo_limpio(o.get("title")) or host_de(url), "autor": o.get("channel") or o.get("uploader") or "",
            "sitio": nombre_sitio(o.get("extractor_key"), url), "miniatura": miniatura_de(o, 1000), "duracion": dur, "calidades": cal,
            "bytes_audio": b_audio, "idiomas": idiomas, "subs": subs or auto or "", "subs_auto": bool(auto), "tiene_video": bool(videos),
            "bien": bool(audios) or max((c["n"] for c in cal), default=0) > 360, "url_lista": url if es_youtube(url) and re.search(r"[?&]list=", url) else ""}


def preferida(cal, tope):
    return next((c for c in cal if 0 < c["n"] <= tope), cal[-1] if cal else None)


def con_info(t, i):
    """Completa una tarea con lo que se leyó del link, según tus ajustes."""
    c = preferida(i["calidades"], t["res"])
    audio = t["tipo"] == "audio" or not i["tiene_video"]
    t.update(titulo=t["titulo"] or i["titulo"], autor=i["autor"] or t["autor"], sitio=i["sitio"], miniatura=i["miniatura"] or t["miniatura"],
             duracion=i["duracion"], tipo="audio" if audio else "video", res=c["res"] if c else 0,
             etiqueta="" if audio else (c["etiqueta"] if c else ""), contenedor=app.prefs["audio"] if audio else "mp4",
             bytes=i["bytes_audio"] if audio else (c["bytes"] if c else 0), completa=True, via=i.get("via"),
             subs=i["subs"] if app.prefs["subtitulos"] and not audio else "", subs_auto=i["subs_auto"])


# ───────────────────────── Descarga ─────────────────────────

class Lector:
    """Junta los avances de video y audio, que yt-dlp baja por separado, en uno solo de 0 a 1."""
    def __init__(self, t):
        self.t, self.previos, self.total, self.partes = t, 0, 0, 0

    def avance(self, d):
        t = self.t
        info = d.get("info_dict") or {}
        parar = app.pedidos.get(t["id"])
        if info.get("format_id"):  # los subtítulos también avisan, pero no cuentan
            self.contar(t, d, info, parar)
        if parar:
            from yt_dlp.utils import DownloadCancelled
            raise DownloadCancelled("detenida")
        # Mientras baja, el mismo hilo atiende un link nuevo: así no esperas a que termine
        atender_lectura()

    def contar(self, t, d, info, ya):
        bajados = int(d.get("downloaded_bytes") or 0)
        total = int(d.get("total_bytes") or d.get("total_bytes_estimate") or 0)
        self.total = total or self.total
        real = min(bajados / self.total, 1) if self.total else 0
        solo_video = info.get("acodec") == "none"
        if not solo_video and not self.partes:
            p = real
        elif t["bytes"]:
            p = min((self.previos + bajados) / max(t["bytes"], self.previos + self.total, 1), .995)
        else:
            p = real * .92 if not self.partes else .92 + real * .08
        fin = d.get("status") == "finished"
        ahora = time.time()
        if fin or ya or ahora - getattr(self, "ultimo", 0) > .3:
            self.ultimo = ahora
            with app.candado:
                t.update(fase="bajando", paso="", progreso=max(t["progreso"], round(p, 4)), bajados=self.previos + bajados,
                         velocidad=int(d.get("speed") or 0), faltan=int(d.get("eta") if d.get("eta") is not None else -1))
                if t["bytes"] < self.previos + self.total:
                    t["bytes"] = self.previos + self.total
            app.cambio()
        if fin:
            self.partes += 1
            self.previos += max(bajados, self.total)
            self.total = 0

    def proceso(self, d):
        if d.get("status") != "started":
            return
        paso = {"Merger": "Uniendo audio y video", "ExtractAudio": "Convirtiendo a " + self.t["contenedor"].upper(),
                "EmbedSubtitle": "Agregando subtítulos", "ModifyChapters": "Quitando patrocinios", "VideoRemuxer": "Preparando el MP4"}.get(d.get("postprocessor"))
        if paso:
            with app.candado:
                self.t.update(fase="procesando", paso=paso, velocidad=0, faltan=-1)
            app.cambio()


def argumentos_descarga(t, clientes, simple, js=False):
    ff = app.motor["ffmpeg"]
    a = argumentos_base(js) + [
        "-P", "home:" + CARPETA, "-P", "temp:" + os.path.join(TMP, t["id"]), "-o", t["nombre"].replace("%", "%%") + ".%(ext)s",
        "--no-playlist", "--playlist-items", "1", "--retries", "20", "--fragment-retries", "20", "--retry-sleep", "linear=1:10:2",
        "--concurrent-fragments", "1", "--replace-in-metadata", "title", CUENTAS, ""]
    i = t["idioma"]
    if t["tipo"] == "audio":
        a += ["-f", (f"ba[language={i}]/" if i else "") + "ba[ext=m4a]/ba/b", "-S", "acodec:aac"]
        if ff:
            a += ["-x", "--audio-format", t["contenedor"], "--audio-quality", "0"]
            if not simple:
                a += ["--embed-metadata", "--embed-thumbnail", "--convert-thumbnails", "jpg"]
    elif ff:
        # H.264 primero: es lo que Fotos acepta en cualquier iPhone. VP9 queda solo como último recurso
        aud = [f"[language={i}]", ""] if i else [""]
        no = "[vcodec!^=?vp]" + "".join(f"[ext!={x}]" for x in RAROS)
        f = "/".join([f"bv*{no}+ba{x}" for x in aud] + ["b" + no, "bv*+ba", "b"])
        a += ["-f", f, "-S", (f"res:{t['res']}," if t["res"] else "res,") + "vcodec:h264,fps,acodec:aac", "--merge-output-format", "mp4",
              "--remux-video", "webm>mp4/mkv>mp4/flv>mp4/ts>mp4/m4v>mp4/3gp>mp4"]
        if not simple:
            a += ["--embed-metadata"]
            if t["subs"]:
                a += (["--write-auto-subs"] if t["subs_auto"] else []) + ["--embed-subs", "--sub-langs", t["subs"], "--convert-subs", "srt"]
            if t["sin_pat"] and es_youtube(t["url"]) and not t["hasta"]:
                a += ["--sponsorblock-remove", "sponsor,selfpromo,interaction"]
    else:
        # Sin ffmpeg no se pueden unir video y audio: solo sirve un archivo único
        a += ["-f", "b[ext=mp4]/b", "-S", f"res:{t['res']},vcodec:h264" if t["res"] else "res,vcodec:h264"]
    if clientes:
        a += ["--extractor-args", f"youtube:player_client={clientes}"]
    return a


def cortar(t, ruta):
    """Corta el fragmento elegido sin volver a codificar."""
    with app.candado:
        t.update(fase="procesando", paso="Cortando el fragmento")
    app.cambio()
    salida = os.path.join(TMP, t["id"], "corte." + extension(ruta))
    os.makedirs(os.path.dirname(salida), exist_ok=True)
    c, _, e = ejecutar(["ffmpeg", "-y", "-v", "error", "-ss", str(t["desde"]), "-i", ruta, "-t", str(t["hasta"] - t["desde"]), "-map", "0:v?", "-map", "0:a?",
                        "-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", salida], 900)
    if not os.path.exists(salida) or os.path.getsize(salida) < 1000:
        raise Fallo("El video bajó, pero no se pudo cortar. Descárgalo completo.", e or f"ffmpeg terminó con {c}")
    os.replace(salida, ruta)


def unir_a_mano(t):
    """Último recurso: el video ya bajó, pero yt-dlp no pudo terminarlo. Une las partes con ffmpeg sin pasar por yt-dlp."""
    d = os.path.join(TMP, t["id"])
    fs = [os.path.join(d, f) for f in (os.listdir(d) if os.path.isdir(d) else []) if extension(f) in VIDEO | AUDIO and ".temp." not in f]
    suelto = [f for f in fs if os.path.splitext(os.path.basename(f))[0] == t["nombre"]]
    if t["tipo"] == "audio":
        listo, origen = None, max(fs, key=os.path.getsize, default=None)
        if origen:
            with app.candado:
                t.update(fase="procesando", paso="Convirtiendo a " + t["contenedor"].upper())
            app.cambio()
            salida = os.path.join(d, "audio." + t["contenedor"])
            codec = ["-c:a", "libmp3lame", "-q:a", "0"] if t["contenedor"] == "mp3" else ["-c:a", "copy" if extension(origen) in ("m4a", "mp4") else "aac"]
            c, _, e = ejecutar(["ffmpeg", "-y", "-v", "error", "-i", origen, "-vn", *codec, salida], 3600)
            if os.path.exists(salida) and os.path.getsize(salida) > 10_000 and c == 0:
                listo = salida
            else:
                anotar(f"Convertir a mano: ffmpeg terminó con {c}. {e.strip()[-300:]}")
                listo = origen if extension(origen) in ("m4a", "mp3") else None
    elif suelto:
        listo = max((f for f in suelto if extension(f) in VIDEO), key=os.path.getsize, default=None)
    else:
        listo, info = None, {}
        for f in fs:
            c, a, _ = ejecutar(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", f], 40)
            info[f] = a.split() if c == 0 else [["audio"], ["video"]][extension(f) in ("mp4", "webm")]
        v = max((f for f in fs if "video" in info[f]), key=os.path.getsize, default=None)
        a = max((f for f in fs if f != v and "audio" in info[f]), key=os.path.getsize, default=None)
        if v and a:
            with app.candado:
                t.update(fase="procesando", paso="Uniendo audio y video")
            app.cambio()
            salida = os.path.join(d, "union.mp4")
            c, _, e = ejecutar(["ffmpeg", "-y", "-v", "error", "-i", v, "-i", a, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", salida], 3600)
            if os.path.exists(salida) and os.path.getsize(salida) > (os.path.getsize(v) + os.path.getsize(a)) * .8:
                listo = salida
            else:
                anotar(f"Unir a mano: ffmpeg terminó con {c}. {e.strip()[-300:]}")
    if not listo:
        return None
    ruta = os.path.join(CARPETA, t["nombre"] + "." + extension(listo))
    os.replace(listo, ruta)
    anotar("Se terminó sin yt-dlp")
    return ruta


def nombre_libre(t):
    """Un nombre que no pise otro archivo: muchos sitios repiten el título ("Video by…")."""
    base = nombre_archivo(t["titulo"])
    if t["tipo"] == "video" and t["etiqueta"]:
        base += f" [{t['etiqueta']}]"
    usados = {os.path.splitext(f)[0].lower() for f in os.listdir(CARPETA)} | {x["nombre"].lower() for x in app.tareas if x["id"] != t["id"] and x["nombre"]}
    n, nombre = 2, base
    while nombre.lower() in usados:
        nombre = f"{base} ({n})"
        n += 1
    return nombre


def bajar(t):
    import yt_dlp
    from yt_dlp.utils import DownloadCancelled
    i = t["id"]

    def detenida():
        return app.pedidos.get(i)
    try:
        with app.candado:
            t.update(fase="leyendo", paso="Conectando", velocidad=0, faltan=-1, error="", detalle="")
        app.cambio(True)
        if not t["completa"]:
            info = analizar(t["url"], vigente=lambda: not detenida())
            if info is None:
                raise DownloadCancelled()
            if info["tipo"] != "video":
                raise Fallo("Ese link es una lista. Ábrelo en la app para elegir los videos.", "lista")
            with app.candado:
                con_info(t, info)
            app.cambio(True)
        if t["tipo"] == "audio" and not app.motor["ffmpeg"]:
            t["contenedor"] = "m4a"
        if not t["nombre"]:
            t["nombre"] = nombre_libre(t)
        threading.Thread(target=bajar_miniatura, args=(t,), daemon=True).start()
        anotar(f"Descargar de {t['sitio'] or host_de(t['url'])}: {' '.join(x for x in (t['etiqueta'], t['contenedor'].upper()) if x)}")
        ultimo, simple, ruta = None, False, None
        intentos = intentos_de(t["url"], t.get("via"))
        while intentos:
            clientes, js = intentos.pop(0)
            if detenida():
                raise DownloadCancelled()
            lector = Lector(t)
            o = opciones(argumentos_descarga(t, clientes, simple, js))
            o.update(progress_hooks=[lector.avance], postprocessor_hooks=[lector.proceso])
            try:
                with yt_dlp.YoutubeDL(o) as y:
                    info = y.extract_info(t["url"], download=True)
                if info and info.get("entries"):
                    info = list(info["entries"])[0]
                ruta = ((info or {}).get("requested_downloads") or [{}])[-1].get("filepath")
                if not ruta or not os.path.exists(ruta):
                    ruta = next((os.path.join(CARPETA, f) for f in os.listdir(CARPETA) if os.path.splitext(f)[0] == t["nombre"]), None)
                if not ruta:
                    raise Fallo("La descarga terminó, pero el archivo no aparece.", str(ruta))
                break
            except (DownloadCancelled, Fallo):
                raise
            except Exception as e:
                if detenida():
                    raise DownloadCancelled()
                d = linea_error(e)
                anotar(f"{t['sitio'] or host_de(t['url'])}: {d}{donde(e)}")
                claro = traducir(d, t["url"])
                if lector.partes and claro.startswith("El motor no pudo"):
                    claro = "El video bajó, pero falló al terminarlo. Reintenta o prueba con otra calidad."
                ultimo = Fallo(claro, d + donde(e))
                if not simple and (lector.partes or re.search(r"ffmpeg|postprocess|thumbnail|subtitle|conversion", d, re.I)) and not es_bloqueo(d):
                    # Segunda pasada sin portada, subtítulos ni datos: lo importante es el video
                    simple = True
                    intentos.insert(0, (clientes, js))
                elif lector.partes and not es_bloqueo(d):
                    ruta = unir_a_mano(t)
                    break
                elif not es_bloqueo(d):
                    break
        if not ruta:
            raise ultimo
        if t["hasta"] > t["desde"] and app.motor["ffmpeg"]:
            cortar(t, ruta)
        with app.candado:
            t.update(fase="lista", progreso=1, archivo=os.path.relpath(ruta, CARPETA), bytes=os.path.getsize(ruta), contenedor=extension(ruta),
                     terminada=time.time(), paso="", medir=not t["duracion"] or not (t["etiqueta"] or t["tipo"] != "video"))
        quitar(os.path.join(TMP, i))
        app.foco = i
        anotar(f"Listo: {extension(ruta).upper()}, {os.path.getsize(ruta) / 1e6:.1f} MB")
    except DownloadCancelled:
        if app.pedidos.get(i) == "quitar":
            app.descartar(t)
        else:
            with app.candado:
                t.update(fase="pausa", paso="", velocidad=0, faltan=-1)
            app.foco = i
    except Fallo as f:
        with app.candado:
            t.update(fase="error", error=f.claro, detalle=f.detalle, paso="", velocidad=0)
        app.foco = i
    except Exception as e:
        anotar(f"Falló: {e!r}")
        with app.candado:
            t.update(fase="error", error="Algo falló al descargar. Reintenta.", detalle=repr(e), paso="", velocidad=0)
        app.foco = i
    finally:
        app.pedidos.pop(i, None)
        app.cambio(True)


def bajar_miniatura(t):
    ruta = os.path.join(MINIS, t["id"])
    if not t["miniatura"] or os.path.exists(ruta):
        return
    try:
        p = urllib.request.Request(t["miniatura"], headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(p, timeout=20) as r:
            b = r.read(6_000_000)
        if b[:3] == b"\xff\xd8\xff" or b[:4] in (b"\x89PNG", b"RIFF"):
            guardar_atomico(ruta, b)
            app.cambio()
    except Exception:
        pass


def medir(t):
    """Duración, resolución y miniatura de un archivo que no las trae."""
    ruta = ruta_de(t)
    with app.candado:
        t["medir"] = False
    c, a, _ = ejecutar(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", ruta], 40)
    if c == 0:
        try:
            j = json.loads(a)
            lados = [min(s["width"], s["height"]) for s in j.get("streams", []) if s.get("width") and s.get("height")]
            with app.candado:
                t["duracion"] = t["duracion"] or int(float(j.get("format", {}).get("duration") or 0) + .5)
                if t["tipo"] == "video" and lados and not t["etiqueta"]:
                    t["etiqueta"] = f"{res_comercial(max(lados))}p"
        except (ValueError, KeyError):
            pass
    mini = os.path.join(MINIS, t["id"])
    if t["tipo"] == "video" and not os.path.exists(mini):
        ejecutar(["ffmpeg", "-y", "-v", "error", "-ss", str(min(t["duracion"] // 10, 8)), "-i", ruta, "-frames:v", "1", "-vf", "scale=640:-2", mini + ".jpg"], 60)
        if os.path.exists(mini + ".jpg"):
            os.replace(mini + ".jpg", mini)
    app.cambio(True)


def bajar_fotos(url):
    """Publicaciones sin video (carruseles de Instagram, imágenes de X o Pinterest) con gallery-dl."""
    try:
        import gallery_dl
    except ImportError:
        raise Fallo("Falta el componente de fotos. Toca Actualizar en Ajustes y reintenta.", "gallery-dl no está instalado")
    os.makedirs(FOTOS, exist_ok=True)

    def todas():
        return {os.path.join(r, f) for r, _, fs in os.walk(FOTOS) for f in fs}
    antes = todas()
    galletas = next((c for c in (COOKIES, COOKIES_VIEJAS) if os.path.exists(c)), None)
    viejo = sys.argv
    sys.argv = ["gallery-dl", "-d", FOTOS, "--no-mtime"] + (["--cookies", galletas] if galletas else []) + [url]
    try:
        gallery_dl.main()
    except SystemExit:
        pass
    except Exception as e:
        anotar(f"gallery-dl: {e}")
    finally:
        sys.argv = viejo
    return len(todas() - antes)


# ───────────────────────── Leer links y encargos del hilo principal ─────────────────────────

leyendo = threading.Lock()


def pedir_lectura(url, como_lista=False):
    with app.candado:
        app.turno += 1
        app.lectura = {"tipo": "leyendo", "url": url, "como_lista": como_lista, "turno": app.turno, "pendiente": True, "desde": time.time(), "paso": ""}
    app.cambio()
    app.despertar.set()


def eleccion_inicial(i):
    c = preferida(i["calidades"], app.prefs["calidad"])
    return {"tipo": "video" if i["tiene_video"] else "audio", "n": c["n"] if c else 0, "audio": app.prefs["audio"], "idioma": "",
            "subs": bool(app.prefs["subtitulos"] and i["subs"]), "corte": False, "desde": 0, "hasta": i["duracion"]}


def atender_lectura():
    """Corre en el hilo principal, también en medio de una descarga."""
    l = app.lectura
    if not l.get("pendiente") or app.motor["fase"] != "listo" or not leyendo.acquire(blocking=False):
        return
    try:
        l["pendiente"] = False
        turno, url = l["turno"], l["url"]
        try:
            i = analizar(url, l["como_lista"], lambda: app.turno == turno)
            if i is None:
                return
            if i["tipo"] == "video":
                r = {"tipo": "video", "info": i, "e": eleccion_inicial(i)}
            else:
                r = {"tipo": "lista", "info": i, "marcados": list(range(len(i["entradas"]))), "que": "video", "res": app.prefs["calidad"]}
        except Fallo as f:
            r = {"tipo": "fallo", "url": url, "claro": f.claro, "detalle": f.detalle, "como_lista": l["como_lista"], "fotos": f.fotos}
        except Exception as e:
            anotar(f"Leer: {e!r}")
            r = {"tipo": "fallo", "url": url, "claro": "No se pudo leer el link.", "detalle": repr(e), "como_lista": l["como_lista"], "fotos": False}
        with app.candado:
            if app.turno == turno:
                app.lectura = r
        app.cambio()
    finally:
        leyendo.release()


def peso_de(i, e):
    if e["tipo"] == "video":
        total = next((c["bytes"] for c in i["calidades"] if c["n"] == e["n"]), 0)
    else:
        total = i["duracion"] * 28000 if e["audio"] == "mp3" else i["bytes_audio"]
    if e["corte"] and i["duracion"]:
        return int(total * max(e["hasta"] - e["desde"], 0) / i["duracion"])
    return total


def encolar():
    """Pasa lo que está en pantalla a la cola."""
    with app.candado:
        l, p = app.lectura, app.prefs
        nuevas = []
        if l["tipo"] == "video":
            i, e = l["info"], l["e"]
            video = e["tipo"] == "video"
            c = next((c for c in i["calidades"] if c["n"] == e["n"]), None)
            corte = e["corte"] and e["hasta"] > e["desde"]
            nuevas.append(nueva_tarea(
                i["url"], titulo=i["titulo"], autor=i["autor"], sitio=i["sitio"], miniatura=i["miniatura"], tipo=e["tipo"],
                duracion=e["hasta"] - e["desde"] if corte else i["duracion"], res=c["res"] if c else 0, etiqueta=c["etiqueta"] if video and c else "",
                contenedor="mp4" if video else e["audio"], idioma=e["idioma"], subs=i["subs"] if video and e["subs"] else "", subs_auto=i["subs_auto"],
                sin_pat=p["sin_pat"] and not corte, desde=e["desde"] if corte else 0, hasta=e["hasta"] if corte else 0,
                bytes=peso_de(i, dict(e, corte=False)), completa=True, via=i.get("via")))
        elif l["tipo"] == "lista":
            for k, n in enumerate(sorted(l["marcados"])):
                x = l["info"]["entradas"][n]
                nuevas.append(nueva_tarea(x["url"], titulo=x["titulo"], autor=x["autor"], miniatura=x["miniatura"], duracion=x["duracion"],
                                          sitio="YouTube" if es_youtube(x["url"]) else host_de(x["url"]), tipo=l["que"], res=l["res"],
                                          etiqueta=f"{l['res']}p" if l["que"] == "video" else "", contenedor="mp4" if l["que"] == "video" else p["audio"],
                                          sin_pat=p["sin_pat"], creada=time.time() + k / 1000))
        if not nuevas:
            return
        app.tareas += nuevas
        app.lectura, app.foco = {"tipo": "vacia"}, None
        app.turno += 1
    app.cambio(True)
    app.despertar.set()


def encargar(f, *a):
    app.encargos.append((f, a))
    app.despertar.set()


def limpiar_copias():
    """Lo último que compartiste deja una copia sin bloquear: se borra."""
    for f in os.listdir(COMPARTIR):
        quitar(os.path.join(COMPARTIR, f))
    atajos = os.environ.get("SHORTCUTS")
    for e in ("mp4", "mp3", "m4a") if atajos else ():
        quitar(os.path.join(atajos, "ytdl_ultimo." + e))


def e_ver(i):
    """Vista previa de iOS: desde ahí se comparte o se guarda en Fotos."""
    t = app.buscar(i)
    if not t or not os.path.exists(ruta_de(t)):
        return app.avisar("Ese archivo ya no está en el teléfono")
    limpiar_copias()
    llano = unicodedata.normalize("NFD", tituloVisible(t)).encode("ascii", "ignore").decode()
    destino = os.path.join(COMPARTIR, (re.sub(r"[^A-Za-z0-9]+", "_", llano).strip("_")[:60] or "video") + "." + extension(ruta_de(t)))
    try:
        os.link(ruta_de(t), destino)
    except OSError:
        shutil.copyfile(ruta_de(t), destino)
    servidor.previa = "abierta"
    if not comando("view", destino):
        servidor.previa = ""
        app.avisar("No se abrió la vista previa. Compártelo desde Archivos, carpeta a-Shell.")


def actualizar_app():
    """Trae la última versión de este mismo archivo. Devuelve cuál instaló, o nada si ya estaba al día."""
    nuevo = os.path.join(BASE, "ytdl.nuevo")
    try:
        ejecutar(["curl", "-fsSL", CODIGO, "-o", nuevo], 90)
        with open(nuevo, "rb") as f:
            b = f.read()
        v = re.search(rb'^VERSION = "([\d.]+-ios)"', b, re.M)
        if not v or v.group(1).decode() == VERSION or len(b) < 100_000:
            return ""
        compile(b, "ytdl.py", "exec")   # una descarga a medias no reemplaza a la que funciona
        guardar_atomico(os.path.join(DOCS, "ytdl.py"), b)
        return v.group(1).decode().replace("-ios", "")
    except (OSError, SyntaxError, ValueError) as e:
        anotar(f"Actualizar la app: {e}")
        return ""
    finally:
        quitar(nuevo)


def e_actualizar():
    app.motor["fase"] = "actualizando"
    app.cambio()
    antes = app.motor["version"]
    c = subprocess.call([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-U", "yt-dlp[default]", "gallery-dl"])
    version_app = actualizar_app()
    nueva = ""
    try:
        import importlib.metadata as md
        nueva = md.version("yt-dlp")
    except Exception:
        pass
    norma = [".".join(str(int(x)) for x in v.split(".")[:3]) for v in (antes, nueva) if v]
    if not antes:
        preparar_motor()
        app.avisar("Motor instalado" if app.motor["fase"] == "listo" else "No se pudo instalar. Revisa tu conexión y reintenta.")
        return
    app.motor["fase"] = "listo"
    if version_app:
        app.motor.update(fase="reabrir", nueva="")
        app.avisar(f"YT_DOWNLOADER {version_app} instalado")
    elif c != 0 and not nueva:
        app.avisar("No se pudo actualizar. Revisa tu conexión.")
    elif len(norma) == 2 and norma[0] == norma[1]:
        app.avisar("El motor ya estaba al día")
    else:
        app.motor["fase"] = "reabrir"
        app.avisar(f"Motor {nueva} instalado")
    app.cambio()


def e_fotos(url):
    with app.candado:
        app.turno += 1
        app.lectura = {"tipo": "leyendo", "url": url, "fotos": True, "turno": app.turno}
        turno = app.turno
    app.cambio()
    try:
        n = bajar_fotos(url)
        app.sincronizar()
        r = {"tipo": "vacia"} if n else {"tipo": "fallo", "url": url, "claro": "Tampoco encontré fotos en ese link.", "detalle": "", "como_lista": False, "fotos": False}
        if n:
            app.avisar("1 foto guardada en Archivos" if n == 1 else f"{n} fotos guardadas en Archivos")
    except Fallo as f:
        r = {"tipo": "fallo", "url": url, "claro": f.claro, "detalle": f.detalle, "como_lista": False, "fotos": False}
    with app.candado:
        if app.turno == turno:
            app.lectura = r
    app.cambio()


INSTALADOR = "Tienes copiado el comando de instalación. Copia el link del video y toca Pegar."


def e_pegar():
    p = portapapeles()
    l = extraer_links(p)
    if l:
        pedir_lectura(l[0])
    elif CODIGO in p:
        app.avisar(INSTALADOR)
    else:
        app.avisar("No hay un link copiado")


def tituloVisible(t):
    return titulo_limpio(t["titulo"]) or t["sitio"] or host_de(t["url"])


def portapapeles():
    """Texto del portapapeles (a-Shell trae el comando pbpaste)."""
    c, a, _ = ejecutar(["pbpaste"], 20)
    if a.strip():
        return a
    try:
        return os.popen("pbpaste").read() or ""
    except Exception:
        return ""


def buscar_version():
    """Mira si hay una app más nueva. Solo avisa: se instala cuando tocas Actualizar."""
    try:
        import ssl
        try:
            import certifi
            cx = ssl.create_default_context(cafile=certifi.where())
        except ImportError:
            cx = ssl.create_default_context()
        with urllib.request.urlopen(urllib.request.Request(CODIGO, headers={"Range": "bytes=0-6000", "Accept-Encoding": "identity"}), timeout=20, context=cx) as f:
            m = re.search(rb'^VERSION = "([\d.]+)-ios"', f.read(6000), re.M)
        hay = tuple(int(x) for x in m.group(1).split(b"."))
        if hay > tuple(int(x) for x in VERSION[:-4].split(".")):
            app.motor["nueva"] = m.group(1).decode()
            app.cambio()
    except Exception as e:
        anotar(f"Buscar versión nueva: {e}")


def ciclo():
    """El hilo principal hace todo lo que llama a otros programas (ffmpeg, node): en a-Shell es lo más seguro."""
    preparar_motor()
    if NAVEGADOR != "0":
        threading.Thread(target=buscar_version, daemon=True).start()
    while not app.salir:
        app.despertar.clear()
        app.guardar()
        if app.encargos:
            f, a = app.encargos.popleft()
            try:
                f(*a)
            except Exception as e:
                anotar(f"{f.__name__}: {e!r}")
                app.avisar("Algo falló. Mira el Registro en Ajustes.")
            continue
        if app.motor["fase"] == "listo":
            atender_lectura()
            with app.candado:
                t = min((t for t in app.tareas if t["fase"] == "cola"), key=lambda t: t["creada"], default=None)
                m = next((t for t in app.tareas if t["fase"] == "lista" and t.get("medir")), None)
            if t:
                bajar(t)
                continue
            if m and app.motor["ffmpeg"]:
                medir(m)
                continue
        app.despertar.wait(1)
    app.sucio = True
    app.guardar()


# ───────────────────────── Privados ─────────────────────────

class Boveda:
    """
    Los archivos bloqueados se cifran y salen de la carpeta que se ve en Archivos.

    Una clave maestra al azar cifra todo y solo existe en disco envuelta con tu contraseña (PBKDF2, 210 000 vueltas).
    Se usa la biblioteca estándar de Python y nada más, para que Privados abra aunque a-Shell cambie sus componentes:
    el cifrado es SHAKE-256 con clave en modo contador, y HMAC-SHA256 detecta cualquier alteración.
    """
    BLOQUE = 1 << 16
    INTENTOS = 5

    def __init__(self):
        self.candado = threading.RLock()
        self.ruta = os.path.join(PRIVADOS, "llave.json")
        self.indice = os.path.join(PRIVADOS, "indice")
        self.maestra = None
        self.items = []
        self.abierta = False
        self.ocupada = False
        self.cerrar_al_final = False
        self.trabajo = None
        self.latido = 0

    # Cifrado

    @staticmethod
    def derivar(maestra, uso):
        return hmac.new(maestra, uso.encode(), hashlib.sha256).digest()

    @classmethod
    def mezclar(cls, clave, nonce, datos, desde=0):
        """Cifra o descifra `datos`, que empiezan en el byte `desde` del archivo."""
        fuera = []
        k, salto = divmod(desde, cls.BLOQUE)
        p = 0
        while p < len(datos):
            b = datos[p:p + cls.BLOQUE - salto]
            flujo = hashlib.shake_256(clave + nonce + k.to_bytes(8, "little")).digest(salto + len(b))[salto:]
            fuera.append((int.from_bytes(b, "little") ^ int.from_bytes(flujo, "little")).to_bytes(len(b), "little"))
            p += len(b)
            k, salto = k + 1, 0
        return b"".join(fuera)

    @classmethod
    def sellar(cls, clave, datos):
        n = os.urandom(16)
        c = cls.mezclar(cls.derivar(clave, "cifrar"), n, datos)
        return n + c + hmac.new(cls.derivar(clave, "firmar"), n + c, hashlib.sha256).digest()

    @classmethod
    def abrir_sello(cls, clave, b):
        n, c, f = b[:16], b[16:-32], b[-32:]
        if len(b) < 48 or not hmac.compare_digest(f, hmac.new(cls.derivar(clave, "firmar"), n + c, hashlib.sha256).digest()):
            return None
        return cls.mezclar(cls.derivar(clave, "cifrar"), n, c)

    @staticmethod
    def de_clave(clave, sal, vueltas):
        clave = unicodedata.normalize("NFC", clave).encode()
        if hasattr(hashlib, "pbkdf2_hmac"):
            return hashlib.pbkdf2_hmac("sha256", clave, sal, vueltas)
        u = acum = hmac.digest(clave, sal + b"\0\0\0\1", "sha256")
        x = int.from_bytes(acum, "big")
        for _ in range(vueltas - 1):
            u = hmac.digest(clave, u, "sha256")
            x ^= int.from_bytes(u, "big")
        return x.to_bytes(32, "big")

    # Abrir y cerrar

    @property
    def creada(self):
        return os.path.exists(self.ruta)

    def envolver(self, maestra, clave):
        sal = os.urandom(16)
        guardar_atomico(self.ruta, json.dumps({"v": 1, "vueltas": 210000, "sal": sal.hex(), "llave": self.sellar(self.de_clave(clave, sal, 210000), maestra).hex(),
                                               "fallos": 0, "hasta": 0}).encode())

    def crear(self, clave):
        with self.candado:
            if self.creada or len(clave) < 4:
                return False
            m = os.urandom(32)
            self.envolver(m, clave)
            self.entrar(m)
            return True

    def abrir(self, clave):
        with self.candado:
            j = leer_json(self.ruta, None)
            if not j:
                return {"error": "falta"}
            ahora = time.time()
            if ahora < j["hasta"]:
                return {"espera": int(min(j["hasta"] - ahora + 1, 3600))}
            m = self.abrir_sello(self.de_clave(clave, bytes.fromhex(j["sal"]), j["vueltas"]), bytes.fromhex(j["llave"]))
            if not m:
                j["fallos"] += 1
                r = {"quedan": self.INTENTOS - j["fallos"]}
                if j["fallos"] >= self.INTENTOS:
                    s = min(30 << min(j["fallos"] - self.INTENTOS, 7), 3600)
                    j["hasta"] = ahora + s
                    r = {"espera": s}
                guardar_atomico(self.ruta, json.dumps(j).encode())
                return r
            if j["fallos"]:
                j.update(fallos=0, hasta=0)
                guardar_atomico(self.ruta, json.dumps(j).encode())
            return {"ok": True} if self.entrar(m) else {"error": "indice"}

    def entrar(self, m):
        if not self.ocupada:
            items = []
            if os.path.exists(self.indice):
                with open(self.indice, "rb") as f:
                    b = self.abrir_sello(self.derivar(m, "indice"), f.read())
                if b is None:
                    anotar("Privados: la lista está dañada")
                    return False
                items = json.loads(b)
            self.items = items
            # Restos de un bloqueo interrumpido: el original sigue en su sitio porque se borra al final
            validos = {p["t"]["id"] for p in items}
            for n in os.listdir(PRIVADOS):
                base, ext = os.path.splitext(n)
                if ext == ".tmp" or (ext in (".bin", ".min") and base not in validos):
                    quitar(os.path.join(PRIVADOS, n))
        self.maestra, self.abierta, self.cerrar_al_final, self.latido = m, True, False, time.time()
        app.cambio()
        return True

    def cerrar(self):
        with self.candado:
            if not self.abierta and not self.maestra:
                return
            self.abierta = False
            if self.ocupada:
                self.cerrar_al_final = True
            else:
                self.maestra, self.items = None, []
        app.cambio()

    def cambiar(self, clave):
        with self.candado:
            if not self.abierta or len(clave) < 4:
                return False
            self.envolver(self.maestra, clave)
            return True

    def borrar_todo(self):
        with self.candado:
            if self.ocupada:
                return
            self.maestra, self.items, self.abierta = None, [], False
            for n in os.listdir(PRIVADOS):
                quitar(os.path.join(PRIVADOS, n))
        app.cambio()

    # Guardar, sacar y borrar

    def escribir_indice(self):
        guardar_atomico(self.indice, self.sellar(self.derivar(self.maestra, "indice"), json.dumps(self.items, ensure_ascii=False).encode()))

    def cifrar(self, origen, destino, avisar):
        n, c, h = os.urandom(16), self.derivar(self.maestra, "archivos"), hashlib.sha256()
        total, van = max(os.path.getsize(origen), 1), 0
        with open(origen, "rb") as e, open(destino, "wb") as s:
            s.write(n)
            while True:
                b = e.read(self.BLOQUE * 16)
                if not b:
                    break
                h.update(b)
                s.write(self.mezclar(c, n, b, van))
                van += len(b)
                avisar(van / total)
            s.flush()
            os.fsync(s.fileno())
        return h.hexdigest()

    def descifrar(self, origen, destino, avisar):
        """Con destino None solo comprueba. Devuelve el SHA-256 de lo descifrado."""
        c, h = self.derivar(self.maestra, "archivos"), hashlib.sha256()
        total, van = max(os.path.getsize(origen) - 16, 1), 0
        s = open(destino, "wb") if destino else None
        try:
            with open(origen, "rb") as e:
                n = e.read(16)
                while True:
                    b = e.read(self.BLOQUE * 16)
                    if not b:
                        break
                    d = self.mezclar(c, n, b, van)
                    h.update(d)
                    if s:
                        s.write(d)
                    van += len(b)
                    avisar(van / total)
            if s:
                s.flush()
                os.fsync(s.fileno())
        finally:
            if s:
                s.close()
        return h.hexdigest()

    def leer_tramo(self, i, desde, largo):
        with open(os.path.join(PRIVADOS, i + ".bin"), "rb") as f:
            n = f.read(16)
            f.seek(16 + desde)
            return self.mezclar(self.derivar(self.maestra, "archivos"), n, f.read(largo), desde)

    def miniatura(self, i):
        m = self.maestra
        try:
            with open(os.path.join(PRIVADOS, i + ".min"), "rb") as f:
                return self.abrir_sello(self.derivar(m, "indice"), f.read()) if m else None
        except OSError:
            return None

    def informar(self, texto, k, total, p):
        ahora = time.time()
        if p in (0, 1) or ahora - getattr(self, "_ult", 0) > .15:
            self._ult = ahora
            self.trabajo = {"texto": texto, "hechos": k + 1, "total": total, "avance": round((k + p) / total, 3)}
            app.cambio()

    def trabajar(self, f, *a):
        with self.candado:
            if self.ocupada:
                return app.avisar("Espera a que termine lo anterior")
            if not self.maestra:
                return app.avisar("Abre Privados primero")
            self.ocupada = True

        def correr():
            try:
                app.avisar(f(*a))
            except Exception as e:
                anotar(f"Privados: {e!r}")
                app.avisar("Algo falló. Mira el Registro en Ajustes.")
            finally:
                with self.candado:
                    self.ocupada, self.trabajo = False, None
                    if self.cerrar_al_final:
                        self.maestra, self.items, self.cerrar_al_final = None, [], False
                app.cambio()
        threading.Thread(target=correr, daemon=False).start()

    def guardar(self, ids):
        """El original se borra al final, después de releer la copia cifrada completa y comprobar que es idéntica."""
        bien = fallas = 0
        espacio = False
        limpiar_copias()
        for k, i in enumerate(ids):
            t = app.buscar(i)
            if not t or t["fase"] != "lista":
                continue
            origen = ruta_de(t)
            if not os.path.exists(origen):
                app.descartar(t)
                continue
            if espacio_libre() < os.path.getsize(origen) + 80_000_000:
                espacio = True
                continue
            tmp, fin, mini = (os.path.join(PRIVADOS, i + e) for e in (".tmp", ".bin", ".min"))
            try:
                self.informar("Bloqueando", k, len(ids), 0)
                sha = self.cifrar(origen, tmp, lambda p: self.informar("Bloqueando", k, len(ids), p * .6))
                if self.descifrar(tmp, None, lambda p: self.informar("Bloqueando", k, len(ids), .6 + p * .4)) != sha:
                    raise OSError("la copia cifrada no coincide")
                os.replace(tmp, fin)
                m = origen if t["tipo"] == "foto" and os.path.getsize(origen) < 8_000_000 else os.path.join(MINIS, i)
                if os.path.exists(m):
                    with open(m, "rb") as f:
                        guardar_atomico(mini, self.sellar(self.derivar(self.maestra, "indice"), f.read()))
                limpia = {a: b for a, b in t.items() if a not in AL_VUELO}
                limpia.update(archivo="", miniatura="")
                with self.candado:
                    self.items = [p for p in self.items if p["t"]["id"] != i] + [{"t": limpia, "nombre": os.path.basename(origen), "sha": sha}]
                    self.escribir_indice()
                if not quitar(origen):
                    raise OSError("no se pudo quitar el original")
                app.descartar(t)
                app.guardar()   # el título no espera en la lista de siempre
                bien += 1
            except Exception as e:
                quitar(tmp)
                fallas += 1
                anotar(f"Privados, guardar: {e!r}")
        r = [] if not bien else ["1 archivo bloqueado" if bien == 1 else f"{bien} archivos bloqueados"]
        r += ["Falta espacio para el resto"] if espacio else []
        r += [f"{fallas} no se pudieron bloquear"] if fallas else []
        return ". ".join(r) or "No había nada que bloquear"

    def sacar(self, ids):
        bien = fallas = 0
        espacio = False
        for k, i in enumerate(ids):
            p = next((p for p in self.items if p["t"]["id"] == i), None)
            if not p:
                continue
            origen, tmp = os.path.join(PRIVADOS, i + ".bin"), os.path.join(TMP, i + ".sacar")
            if espacio_libre() < os.path.getsize(origen) + 80_000_000:
                espacio = True
                continue
            texto = "Devolviendo a Archivos"
            try:
                self.informar(texto, k, len(ids), 0)
                if self.descifrar(origen, tmp, lambda x: self.informar(texto, k, len(ids), x)) != p["sha"]:
                    raise OSError("el archivo cifrado está dañado")
                m = self.miniatura(i)
                if m and p["t"]["tipo"] != "foto":
                    guardar_atomico(os.path.join(MINIS, i), m)
                app.recibir(tmp, p["nombre"], p["t"])
                with self.candado:
                    self.items = [x for x in self.items if x["t"]["id"] != i]
                    self.escribir_indice()
                quitar(origen)
                quitar(os.path.join(PRIVADOS, i + ".min"))
                bien += 1
            except Exception as e:
                quitar(tmp)
                fallas += 1
                anotar(f"Privados, sacar: {e!r}")
        r = [] if not bien else ["1 archivo devuelto" if bien == 1 else f"{bien} archivos devueltos"]
        r += ["Falta espacio para el resto"] if espacio else []
        r += [f"{fallas} no se pudieron sacar"] if fallas else []
        return ". ".join(r) or "No había nada que sacar"

    def borrar(self, ids):
        with self.candado:
            self.items = [p for p in self.items if p["t"]["id"] not in ids]
            self.escribir_indice()
        for i in ids:
            quitar(os.path.join(PRIVADOS, i + ".bin"))
            quitar(os.path.join(PRIVADOS, i + ".min"))
        return "Archivo borrado" if len(ids) == 1 else f"{len(ids)} archivos borrados"


boveda = Boveda()


# ───────────────────────── Servidor ─────────────────────────

def publica(t):
    r = {k: t.get(k) for k in ("id", "url", "autor", "sitio", "miniatura", "duracion", "tipo", "etiqueta", "contenedor", "fase", "bytes", "error", "detalle",
                               "creada", "terminada", "progreso", "bajados", "velocidad", "faltan", "paso", "desde", "hasta")}
    r["titulo"] = tituloVisible(t)
    r["mini"] = os.path.exists(os.path.join(MINIS, t["id"])) or t["tipo"] == "foto"
    return r


def estado_json():
    with app.candado:
        return {"rev": app.rev, "version": VERSION, "motor": app.motor, "prefs": app.prefs, "foco": app.foco, "aviso": app.aviso,
                "cookies": os.path.exists(COOKIES) or os.path.exists(COOKIES_VIEJAS),
                "lectura": dict({k: v for k, v in app.lectura.items() if k not in ("turno", "pendiente", "desde")},
                                **({"lleva": int(time.time() - app.lectura["desde"])} if "desde" in app.lectura else {})),
                "tareas": [publica(t) for t in app.tareas],
                "bov": {"creada": boveda.creada, "abierta": boveda.abierta, "trabajo": boveda.trabajo,
                        "items": [dict(publica(p["t"]), mini=os.path.exists(os.path.join(PRIVADOS, p["t"]["id"] + ".min"))) for p in boveda.items] if boveda.abierta else []}}


def accion(a, d):
    """Todo lo que la página puede pedir. Devuelve datos extra para esa petición, si los hay."""
    ids = [i for i in d.get("ids", []) if isinstance(i, str) and re.fullmatch(r"[0-9a-f]{16}", i)]
    t = app.buscar(ids[0]) if len(ids) == 1 else None
    if a == "leer":
        l = extraer_links(d["texto"] if "://" in d["texto"] else "https://" + d["texto"].strip())
        if l and "." in host_de(l[0]):
            pedir_lectura(l[0], bool(d.get("lista")))
        else:
            app.avisar(INSTALADOR if CODIGO in str(d.get("texto")) else "Eso no parece un link")
    elif a == "pegar":
        encargar(e_pegar)
    elif a == "cerrar_lectura":
        with app.candado:
            app.turno += 1
            app.lectura = {"tipo": "vacia"}
        app.cambio()
    elif a == "elegir":
        with app.candado:
            l = app.lectura
            if l["tipo"] == "video":
                l["e"].update({k: v for k, v in d["e"].items() if k in l["e"] and type(v) is type(l["e"][k])})
            elif l["tipo"] == "lista":
                l.update({k: v for k, v in d["e"].items() if k in ("marcados", "que", "res")})
        app.cambio()
    elif a == "descargar":
        encolar()
    elif a == "fotos":
        encargar(e_fotos, app.lectura.get("url") or "")
    elif a in ("pausar", "quitar") and t:
        if t["fase"] in ACTIVAS:
            app.pedidos[t["id"]] = a
            with app.candado:
                t.update(paso="Deteniendo", velocidad=0, faltan=-1)
        elif a == "quitar":
            app.descartar(t)
        elif t["fase"] == "cola":
            t["fase"] = "pausa"
        app.cambio(True)
    elif a == "reanudar" and t and t["fase"] in ("pausa", "error"):
        with app.candado:
            t.update(fase="cola", error="", detalle="", paso="")
        app.cambio(True)
        app.despertar.set()
    elif a == "cerrar_portada":
        app.foco = None
        app.cambio()
    elif a == "ver" and t:
        if app.buscar(ids[0]) and any(x["fase"] in ACTIVAS for x in app.tareas):
            app.avisar("Se abre cuando termine la descarga actual")
        encargar(e_ver, ids[0])
    elif a == "borrar":
        n = 0
        for i in ids:
            x = app.buscar(i)
            if x and x["fase"] == "lista" and quitar(ruta_de(x)):
                app.descartar(x)
                n += 1
        app.avisar("Archivo borrado" if n == 1 else f"{n} archivos borrados")
    elif a == "prefs":
        with app.candado:
            app.prefs.update({k: v for k, v in d["p"].items() if k in app.prefs and type(v) is type(app.prefs[k])})
        app.guardar_prefs()
        app.cambio()
    elif a == "actualizar":
        if app.motor["fase"] in ("listo", "falta"):
            encargar(e_actualizar)
    elif a == "cookies":
        texto = d.get("texto", "")
        if not texto:
            quitar(COOKIES)
            quitar(COOKIES_VIEJAS)
            app.avisar("Cookies quitadas")
        elif any(len(l.split("\t")) >= 7 for l in texto.splitlines()):
            guardar_atomico(COOKIES, (texto if texto.startswith("# ") else "# Netscape HTTP Cookie File\n" + texto).encode())
            app.avisar("Cookies cargadas")
        else:
            app.avisar("Ese archivo no es un cookies.txt")
    elif a == "registro":
        return {"registro": list(registro)}
    elif a == "copiar":
        subprocess.run(["pbcopy"], input=d.get("texto", "").encode(), timeout=10)
    elif a == "salir":
        app.salir = True
        app.despertar.set()
    elif a == "crear_clave":
        return {"ok": boveda.crear(d["clave"])}
    elif a == "abrir_clave":
        return boveda.abrir(d["clave"])
    elif a == "cambiar_clave":
        return {"ok": boveda.cambiar(d["clave"])}
    elif a == "cerrar_privados":
        boveda.cerrar()
    elif a == "borrar_privados_todo":
        boveda.borrar_todo()
    elif a == "bloquear":
        boveda.trabajar(boveda.guardar, ids)
    elif a == "sacar":
        boveda.trabajar(boveda.sacar, ids)
    elif a == "borrar_privados":
        boveda.trabajar(boveda.borrar, ids)
    return {}


class Peticion(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "YTDL"
    sys_version = ""
    timeout = 40

    def log_message(self, *a):
        pass

    def responder(self, codigo, cuerpo=b"", tipo="text/plain; charset=utf-8", extra=()):
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(cuerpo)

    def json(self, d):
        self.responder(200, json.dumps(d, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def partes(self):
        """La llave al azar en la dirección impide que otra app u otra página web use el servidor."""
        p = urllib.parse.urlsplit(self.path).path.split("/")[1:]
        if self.headers.get("Host") not in (f"127.0.0.1:{servidor.puerto}", f"localhost:{servidor.puerto}") or not hmac.compare_digest(p[0], servidor.llave):
            return None
        return p[1:]

    def do_GET(self):
        p = self.partes()
        if p is None:
            return self.responder(404)
        if p in ([], [""]):
            servidor.pedida = time.time()
            return self.responder(200, pagina(), "text/html; charset=utf-8", [("Content-Security-Policy",
                "default-src 'none'; img-src 'self' https: data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; "
                "font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")])
        if p == ["ping"]:
            return self.responder(200, b"ok")
        servidor.pedida = time.time()
        if p == ["estado"]:
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            if q.get("p") == ["1"]:
                boveda.latido = time.time()
            if q.get("v") == ["1"]:
                servidor.vista = time.time()
            return self.json({"rev": app.rev} if q.get("rev") == [str(app.rev)] else estado_json())
        if len(p) == 2 and re.fullmatch(r"[0-9a-f]{16}", p[1]):
            return self.medio(*p)
        self.responder(404)

    do_HEAD = do_GET

    def medio(self, clase, i):
        if clase == "mini":
            t = app.buscar(i)
            ruta = os.path.join(MINIS, i)
            if t and t["tipo"] == "foto":
                ruta = ruta_de(t)
            try:
                with open(ruta, "rb") as f:
                    b = f.read()
            except OSError:
                return self.responder(404)
            return self.responder(200, b, tipo_imagen(b))
        if boveda.abierta:
            boveda.latido = time.time()   # pide datos de un video de Privados: sigue ahí
        if clase == "pmini":
            b = boveda.miniatura(i) if boveda.abierta else None
            return self.responder(200, b, tipo_imagen(b)) if b else self.responder(404)
        if clase == "m":
            t = app.buscar(i)
            ruta = ruta_de(t) if t else ""
            if not t or not os.path.exists(ruta):
                return self.responder(404)
            total = os.path.getsize(ruta)

            def tramo(a, n):
                with open(ruta, "rb") as f:
                    f.seek(a)
                    return f.read(n)
        elif clase == "pm":
            p = next((p for p in boveda.items if p["t"]["id"] == i), None) if boveda.abierta else None
            if not p:
                return self.responder(404)
            t, ruta = p["t"], os.path.join(PRIVADOS, i + ".bin")
            total = os.path.getsize(ruta) - 16

            def tramo(a, n):
                if not boveda.abierta:
                    raise BrokenPipeError
                return boveda.leer_tramo(i, a, n)
        else:
            return self.responder(404)
        a, b, codigo = 0, total - 1, 200
        r = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
        if r and (r.group(1) or r.group(2)):
            codigo = 206
            if r.group(1):
                a = int(r.group(1))
                b = min(int(r.group(2)) if r.group(2) else b, total - 1)
            else:
                a = max(total - int(r.group(2)), 0)
            if a >= total or a > b:
                return self.responder(416, extra=[("Content-Range", f"bytes */{total}")])
        self.send_response(codigo)
        self.send_header("Content-Type", MIME.get(t["contenedor"], "application/octet-stream"))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(b - a + 1))
        self.send_header("Cache-Control", "no-store")
        if codigo == 206:
            self.send_header("Content-Range", f"bytes {a}-{b}/{total}")
        self.end_headers()
        if self.command == "HEAD":
            return
        while a <= b:
            d = tramo(a, min(1 << 19, b - a + 1))
            if not d:
                break
            self.wfile.write(d)
            a += len(d)

    def do_POST(self):
        p = self.partes()
        origen = self.headers.get("Origin")
        n = int(self.headers.get("Content-Length") or 0)
        cuerpo = self.rfile.read(n) if 0 < n <= 4_000_000 else b""
        if p is None or len(p) != 2 or p[0] != "a" or (origen and origen not in (f"http://127.0.0.1:{servidor.puerto}", f"http://localhost:{servidor.puerto}")):
            return self.responder(404)
        try:
            extra = accion(p[1], json.loads(cuerpo or b"{}"))
        except (KeyError, TypeError, ValueError) as e:
            anotar(f"Petición {p[1]}: {e!r}")
            return self.responder(400)
        self.json(dict(estado_json(), r=extra))


def tipo_imagen(b):
    if b[:4] == b"\x89PNG":
        return "image/png"
    if b[:4] == b"RIFF":
        return "image/webp"
    if b[4:8] == b"ftyp":
        return "image/heic"
    return "image/gif" if b[:3] == b"GIF" else "image/jpeg"


class Servidor:
    """iOS le quita los sockets a una app suspendida: el vigía lo nota y vuelve a abrir la puerta en el mismo sitio."""
    def __init__(self):
        self.puerto, self.s = PUERTO, None
        self.pedida = 0   # cuándo pidió algo la página por última vez
        self.vista = 0    # cuándo pidió algo estando en pantalla
        self.mostrada = 0
        self.insistencias = 0
        self.previa = ""  # "abierta" u "oculta" mientras iOS muestra un archivo encima
        ruta = os.path.join(BASE, "llave")
        try:
            with open(ruta) as f:
                self.llave = f.read().strip()
        except OSError:
            self.llave = ""
        if len(self.llave) < 20:
            self.llave = secrets.token_urlsafe(24)
            guardar_atomico(ruta, self.llave.encode())

    @property
    def url(self):
        return f"http://127.0.0.1:{self.puerto}/{self.llave}/"

    def mostrar(self, cargar=True):
        """Pone la app en pantalla: cargada de nuevo o, si la página sigue detrás de la terminal, tal como estaba."""
        self.mostrada = time.time()
        if NAVEGADOR == "0":
            return True
        return (not cargar and comando(NAVEGADOR)) or comando(NAVEGADOR, self.url)

    def insistir(self, ahora):
        """
        a-Shell puede dejar la terminal delante de la app: al abrir, al volver de otra app o al deslizar desde el borde.
        Si la página no está en pantalla, se vuelve a mostrar. Tres veces seguidas y no más: quien quiera la terminal, la tiene.
        """
        if ahora - self.vista < 5:
            if self.previa == "oculta":
                self.previa = ""
            if ahora - self.mostrada > 25:
                self.insistencias = 0
            return
        if self.previa:
            self.previa = "oculta"
            return
        if self.insistencias < 3 and ahora - self.mostrada > (5, 6, 10)[self.insistencias] and not any(t["fase"] == "procesando" for t in app.tareas):
            self.insistencias += 1
            self.mostrar(cargar=self.insistencias > 1 or not self.pedida)

    def responde(self, espera=1.5):
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(self.url + "ping", timeout=espera) as r:
                return r.read() == b"ok"
        except Exception:
            return False

    def abrir(self):
        for k in range(12):
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", self.puerto))
                s.listen(32)
            except OSError:
                s.close()
                if self.s is None and k >= 2:
                    self.puerto += 1   # otro programa ocupa ese puerto
                time.sleep(.15)
                continue
            s.settimeout(1)
            self.s = s
            threading.Thread(target=self.escuchar, args=(s,), daemon=True).start()
            return True
        return False

    def escuchar(self, s):
        while self.s is s and not app.salir:
            try:
                c, de = s.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            threading.Thread(target=self.atender, args=(c, de), daemon=True).start()

    def atender(self, c, de):
        try:
            Peticion(c, de, self)
        except (OSError, ValueError):
            pass
        finally:
            try:
                c.close()
            except OSError:
                pass

    def rehacer(self):
        v, self.s = self.s, None
        try:
            v.close()
        except (OSError, AttributeError):
            pass
        puerto = self.puerto
        self.s = v   # conserva el puerto: la página sigue apuntando a él
        if not self.abrir():
            self.puerto = puerto

    def vigilar(self):
        """Si una vuelta tarda mucho más de lo normal, iOS tuvo suspendida a a-Shell mientras tanto."""
        ultimo = revisado = time.time()
        faltas, volvio = 0, 0
        while not app.salir:
            time.sleep(.25)
            ahora = time.time()
            if ahora - ultimo > 2:
                volvio, self.insistencias, self.mostrada = ahora, 0, ahora
                boveda.cerrar()
                if not self.responde(.5):
                    self.rehacer()
                faltas, revisado = 0, time.time()
            elif ahora - revisado > 3:
                faltas = 0 if self.responde() else faltas + 1
                if faltas > 1:
                    self.rehacer()
                    faltas = 0
                revisado = time.time()
            if volvio and time.time() - volvio > 1.5:
                # a-Shell recarga la página al volver, a veces antes de que el servidor esté listo, y queda en blanco
                if self.vista < volvio and not self.previa:
                    self.mostrar()
                volvio = 0
            elif not volvio:
                self.insistir(time.time())
            # La página avisa que sigue en Privados; si calla, se cierra
            if boveda.abierta and time.time() - boveda.latido > 5:
                boveda.cerrar()
            ultimo = time.time()


servidor = None
APP = ""  # armar.py pone aquí la página comprimida


def pagina():
    ruta = os.environ.get("YTDL_PAGINA")
    if ruta:
        with open(ruta, "rb") as f:
            return f.read()
    return zlib.decompress(base64.b85decode(APP))


def teclado():
    """Con la app abierta, Enter en la terminal la trae de vuelta y "salir" la cierra."""
    try:
        fd = sys.stdin.fileno()
        while not app.salir:
            if not select.select([fd], [], [], .5)[0]:
                continue
            b = os.read(fd, 400)
            if not b:
                return
            if re.search(rb"\b(salir|quit|exit)\b", b.lower()):
                app.salir = True
                app.despertar.set()
            elif b"\n" in b or b"\r" in b:
                servidor.insistencias = 1
                servidor.mostrar(cargar=not servidor.pedida)
    except (OSError, ValueError):
        pass


def abrir_app(link=""):
    global servidor
    carpetas()
    servidor = Servidor()
    if servidor.responde():
        # Ya está abierta en otra ventana: se le pasa el link y se muestra
        if link:
            try:
                urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request(
                    servidor.url + "a/leer", json.dumps({"texto": link}).encode(), {"Content-Type": "application/json"}), timeout=5).read()
            except OSError:
                pass
        servidor.mostrar()
        return 0
    app.cargar()
    for d in os.listdir(TMP):
        # Restos de tareas que ya no existen
        if not app.buscar(d):
            quitar(os.path.join(TMP, d))
    if not servidor.abrir():
        print("No se pudo abrir la app. Cierra a-Shell del todo y vuelve a abrirla.")
        return 1
    threading.Thread(target=servidor.vigilar, daemon=True).start()
    if link:
        pedir_lectura(link)
    print(f"\n\x1b[1;32mYT_DOWNLOADER {VERSION[:-4]} está abierto.\x1b[0m\n"
          "Si ves este texto, toca el \x1b[1mglobo\x1b[0m que está sobre el teclado, o Enter, para volver a la app.\n"
          "Para cerrarla escribe  salir\n", flush=True)
    if NAVEGADOR == "0":
        print(servidor.url, flush=True)
    servidor.mostrar()
    threading.Thread(target=teclado, daemon=True).start()
    try:
        ciclo()
    except KeyboardInterrupt:
        pass
    app.salir = True
    boveda.cerrar()
    app.sucio = True
    app.guardar()
    guardar_atomico(os.path.join(BASE, "salida"), str(time.time()).encode())
    print("\nYT_DOWNLOADER cerrado. Para volver a abrirlo escribe:  ytdl")
    return 0


# ───────────────────────── Terminal ─────────────────────────

def instalar():
    print("Instalando yt-dlp y gallery-dl. Tarda de 1 a 3 minutos…")
    c = subprocess.call([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-U", "yt-dlp[default]", "gallery-dl"])
    # El comando corto "ytdl": a-Shell busca programas en Documents/bin
    try:
        os.makedirs(os.path.join(DOCS, "bin"), exist_ok=True)
        ruta = os.path.join(DOCS, "bin", "ytdl")
        with open(ruta, "w") as f:
            f.write("#!/usr/bin/env python3\nimport os, runpy, sys\nr = os.path.expanduser('~/Documents/ytdl.py')\nsys.argv[0] = r\nrunpy.run_path(r, run_name='__main__')\n")
        os.chmod(ruta, 0o755)
    except OSError as e:
        print(f"Aviso: no se creó el comando corto ({e})")
    return c


def en_terminal(url, calidad, desde_atajo):
    """La descarga de siempre, sin interfaz: sirve para Atajos y si el navegador de a-Shell no abre."""
    carpetas()
    if not preparar_motor():
        print("Falta yt-dlp. Corre primero:  python ~/Documents/ytdl.py instalar")
        return 1
    t = nueva_tarea(url, tipo="audio" if calidad == "mp3" else "video", res=int(calidad) if calidad != "mp3" else 1080,
                    contenedor="mp3" if calidad == "mp3" else "mp4")
    app.prefs["audio"] = "mp3"
    fin = threading.Event()

    def mostrar():
        while not fin.wait(1):
            v = t.get("velocidad") or 0
            print(f"\r  {t['progreso'] * 100:3.0f} %  {v / 1e6:.1f} MB/s  {t.get('paso') or ''}          ", end="", flush=True)
    threading.Thread(target=mostrar, daemon=True).start()
    app.tareas = [t]
    bajar(t)
    fin.set()
    print()
    if t["fase"] != "lista":
        if "no tiene video" in t["error"] and calidad != "mp3":
            print("Ese link no trae video. Busco fotos…")
            n = bajar_fotos(url)
            print(f"Listo: {n} foto(s) en Archivos → a-Shell → YT_DOWNLOADER → fotos" if n else "Tampoco encontré fotos.")
            return 0 if n else 1
        print(t["error"] or "No se pudo descargar.")
        print(t["detalle"])
        return 1
    print("Guardado en: Archivos → a-Shell → YT_DOWNLOADER")
    atajos = os.environ.get("SHORTCUTS")
    if desde_atajo and atajos:
        # Nombre fijo para que el Atajo lo recoja con "Get File"
        for e in ("mp4", "mp3", "m4a", "webm"):
            quitar(os.path.join(atajos, "ytdl_ultimo." + e))
        try:
            shutil.copyfile(ruta_de(t), os.path.join(atajos, "ytdl_ultimo." + t["contenedor"]))
        except OSError as e:
            print(f"Aviso: no se pudo pasar el archivo al Atajo ({e})")
    return 0


def rescatar():
    import getpass
    carpetas()
    if not boveda.creada:
        print("No tienes nada en Privados.")
        return 0
    r = boveda.abrir(getpass.getpass("Contraseña de Privados: "))
    if not r.get("ok"):
        print("Contraseña incorrecta." if "quedan" in r else f"Espera {r.get('espera')} segundos." if "espera" in r else "La lista de Privados está dañada.")
        return 1
    print(boveda.sacar([p["t"]["id"] for p in boveda.items]))
    app.guardar()
    return 0


def main():
    texto = " ".join(sys.argv[1:])
    # El teclado del iPhone cambia las comillas rectas por tipográficas
    texto = re.sub("[\"'\u201c\u201d\u2018\u2019\u00ab\u00bb]", " ", texto)
    partes = texto.split()
    atajos = os.environ.get("SHORTCUTS", "")
    en_atajos = bool(atajos) and os.path.realpath(os.getcwd()) == os.path.realpath(os.path.expanduser(atajos))
    desde_atajo = "atajo" in partes or en_atajos
    partes = [p for p in partes if p != "atajo"]
    orden = partes[0].lower() if partes else ""

    if orden in ("instalar", "actualizar", "update"):
        if instalar() != 0:
            print("\nNo se pudo instalar todo. Revisa tu conexión y repite el comando.")
            return 1
        return abrir_app()
    if orden == "rescatar":
        return rescatar()
    if orden == "abrir":
        # Lo manda la app de la pantalla de inicio: "abrir HORA.LINK", con el link en base64
        hora, _, b = (partes[1] if len(partes) > 1 else "").partition(".")
        try:
            cuando = float(hora)
            cerrada = float(leer_json(os.path.join(BASE, "salida"), 0))
            if time.time() - cuando > 180 or cerrada > cuando:
                return 0   # esperó detrás de la app ya abierta: es un pedido viejo
        except (TypeError, ValueError):
            pass
        try:
            link = base64.urlsafe_b64decode(b + "=" * (-len(b) % 4)).decode()
        except ValueError:
            link = ""
        return abrir_app((extraer_links(link) or [""])[0])

    url = next((p for p in partes if p.startswith("http")), "")
    resto = [p.lower() for p in partes if not p.startswith("http")]
    calidad = next((c for c in (r[:-1] if r.endswith("p") and r[:-1].isdigit() else r for r in resto) if c in ("1080", "720", "480", "360", "mp3")), "")
    if url and calidad:
        r = en_terminal(url, calidad, desde_atajo)
        if desde_atajo:
            comando("openurl", "shortcuts://")
        return r
    if not url and desde_atajo:
        url = (extraer_links(portapapeles()) or [""])[0]
    return abrir_app(url)


if __name__ == "__main__":
    sys.exit(main())
