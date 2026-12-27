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
APP = (
    r"""c-nM(*N($lmfib&Mf>{20H?tqQY3r28)g=RnDdLlEan^s{&$}{wt;~G7a*ugMJ4i_y;s_Q|1Z43xsfUS<+t_SKmX<Lf8PD2ONQzne-!H<|NQ%}Nb-OFy)U-pFWE0y)?)j|ANyARmHGo5{2vbwNniZqkE1TmX<W8H{*sNuRt(^<v(C5QKl0+Jv*NG+@yEZ`L%r2W_t!N`y5b+`zy9B6{k5#Oe`MoPEdS5TW@9%l;P7A37ys#{^JHoN_~(B<upE~@+5VarTaj(`IQ*xBx1uYi-#8Ti7{)(eeyg{x_-Ew)58eoL&0u)J{yY4?AN-fUuiFjo|2zx-nvVJX?`e{?)iUlw{<r^%Ajtpxm;YXZ*ZpgmWW~S#pWphryZ`nFvt+;e82|XU|9JE)>gu=s4MmW@5D4<WAIs}?>XQ3!X*Xu=zpYF5w|(jUTb^vm-~RkRe2!&_{ac!>#T)<E9HFIe#jwnuKcaj7pWoPoI>FzL!7wsoRm}hQM;gu)7v-!8Whvrm*B3<3WjIY?1(_S2C6f&_vILB&ExwZ?t!`z8<ruM%tdGo`p8)&LnZ?nmlL>^BDk>YoP)NV^;7-Lgf3MdMNl|#lrAuJ#^<!!7Wf3L~zv#kP<8%BVJn~(Jc2>R~BeJK<e(g{2^S6e<x<<CSuQJ(!jHb4p(_ekBFXH^YY_3~jC4mWyPsA^WjLO^9lJI$83Bm4Wla)(7WVofXWshU%A~gCaZL~KMp_kyk>=5;is9B;YqCTYt#`Iz1Hgb(t@n|hNF>G`bGK$<w<W?*a|5=vWk)4yx-PixUCrc+=w(Ln-e&Vwt1nt_@4f88reWHlNmUKjuHS!%rmAJaeg&~^gNMe6Py`sO!NelEj(8j!n>0RD1?2=6Jgyxa|;ug*N@h3Pv_wEwwm(-@+XLwk8B}8P#=)JvQe%qR78RIO_C;wWU!csP^d82PH^k2QSm`sejT+C1n9G;BehJN%gt7l(7L2d0jh$i?&CJ+o);L2$g(&0V5()RJgxPe!V%<CcBk%)09VRYH8*zr(b9k6X_NTK%3hg-UR^z?)OrmT^REK9yeC(ZC$$MHft_>ubHg`jDvtlF%7eX)>%$S6u2aD}PQ_V^uGH85I~$@<(#K{2_MJN5E;k0}3Ss}&aEA|LF8o8W@yYwQ_d?I~5J^1XeGx~tBMHiw4X#n5snr>SWS`BBtYATrh{@RzWDMQ^#j>`7pG6;-k|wr8Rn*;=s&YdeVB2%h0vL-!(<)GYk4-gD)Z@5OWzsd5+I>o+wG36n6kyi)9itz0R8UpF(-j-8`0iIvavWC&yTVO0&5&OwuW-!n8H?~ls(U+LF=f1KaNpP8Rx*}pd}qcxqz9(TTu!S$GrA+V9p94*5*knA4dq(65^eI}g?kkNKRDW0TY4$uyL40(GjQ6OLaz_FY{{tnlp;Ju`mFZ`id(TJ=yOcy#O6ym@`2ZBYSch?sdCtdFM3F0uGSIg@;^FlD$yd)3Dj=Jv@xf!PV^5<J<U*s#vCdVK$)%)2&5!q!IQ3`iJT|=Hd>^!^7a;;-coE0U{VGjtZQN&fIQKBY}ZM9a*emj*Dl~mWlaDcv%N9`9<ml9LVaaC*Xa`>bhm~%<J@bhu?SLz>E6WhImSJgOkj91>n_UY5X>#WjH{DXxHF5{vgVi?^Oc%dRE$z(^}_5?p5ym#HenWZ&R6c}fm-0h?|C=w?*f;Fi<1<1xp5+h)&n5cD(dWYlL1&4FzGX9dV%1MIUtMJ)Kx-#NMVdSboI{NFpUW-c1JdVIVzmUgfW)Z87o^dCxL6W<&eZiK^6`O3MDs>{b7O$I&?oo)RF`P7F@B>^X&}VD*-N6<!PlCLRHwvvk#Ymv?JtxpG&J(0X4_z!oyxgbknNXWmIwbR=7<le!=(aT12H5VtAi1tBIqB#}3VM4+pa_Mp21*a>n=@DG8?A>p_NPM+u!Km6bozA#1o?>wr|V#CFwuNI5$;DZ95{Uw=zfq#?(Basatd*7l0JurV_;A2Mc3V5MWG=N@<R%g<S|94oV;gJ-xa8pQ!+1e+dP9L"""
    r"""{?hSKKy`L;M^(|RU6$_Gy6y@=e~t6bavT;^Ts%?l<=ddx$q9Fz@?nTqjlcP<6-3ZU#<?HtS#ljDXGc^@hFIlLNqXyk|B9Q&H4B#2b)=VWHA#|q8RK}GI|RF)hY!tC-dE~<phbV5h!YJ%s3nz7>Bhci)Qv~kCUhP8x<>ZB)%<e55jZOv1jD4-4ZCeyX~Y<LoFubllHgR&A9#-O!{2E-C{L>4+s9#qy1DGcQSy&ctbr;`HHt)$hUSrnfBW>UxbD+5%V2(Y^c#M3zW5$H>3SPWt98OMQjcJQdMls~Ea=Z>$S;Ns+z*?U`vV2^XwD>Ru4$TtK|q;y>9jp#vD2pixV5(4K|)8M)<60-ont;H>FmNZSqlAcdwrUVt#~_0IWZO{Z1vywSov+5ravq7uvmpn(~TuoRez&X9>msO@w$g{9I!3ZV#VzjmB$JXcdzM=$%b1K`*3`?39+W*(K@wrW^YEN#a&RTC7TB=^jMi5yX`e3i^su@C!LOP96|8?MLA?9f>jqq8T@#hQ^4+lQAQS;8$Pl!z#zFKR#7`J*Cfd`o|~5N6EvZ}MOJaXgRIW6?IHWGyC-?GZ=9DeT^@#0<bK|@lHgN@`kj^LN!6Ww&-8b<W`FLS#Y;Bhup&*<+(>8-I-1%&d6^i2g~RYE*;Zcny|~m*r7)u^eYKnUK%7{cXaV4n#Bnl%1pWC7Y&BoRVx46%mM{$WBvhvjSMlGhCAeQry>>FH2t(`fB5d%^IeK69i=Q|7vmPw|oafcVr`z?LhJ)!1!xsklF%Z1X3nenU3x_Tl--H0Gm&;0bftz~{Ua2ZM;@793zw5m-I+c_Y9B{<b(N!c*i23u_)=e;HWd}lvgPC~6!!lCLK1Egz|1@U`34J4En=$hs{=M*TC|yrrH$%G?b-8@R`q%!}&YBka%pHeI%$o9aIfE*z;Sck0(dQ;gvJNa<#=Fc4MxSO2u4D<Cehtj4{zCaDA6_G~e)JBvKTMbA;xmzY+q+gJWUu&mF&7~&(5Z*-w2j0TZ!FjBj2g8Uvx>4#!!RsRLiDBg@*~*sTxZmGNZz|H_n+}j6pZ{{{bKK5;%o_oRF0j}@=-jRlH<?cqHi(FgZ8pJ8bGOU=$R7YuxWybUjEyHe%zDSY`C}BXsN$%DA#`a&XD+RbL6@(M;ZHcD0AuL)Qnm}2nO4NRg3FcP6{QbefGxQ@r%2D@z?mBzaQZ|YGiQ@HFG5$JG_NvQnI<fcR-WZcZN-tr4;?8p%$yWxP1%BbXJIt?VIQ{jcNMf9v33dqKg}ad9O23;(Dh)g(YNpkv(LL4+R%8aTeln@uAPo9@3n;kZ)DkH@bIA8*6o1Y~C%xukb|?20z?GIl4;E?`sq;W%Vs5=Puzc>UYzzS9;A@?dkfkfX;gttsMXg4bo4uhz4_=8GiHFohFarL9bt%4i%4$_Nr`He*QX_&*|+4z}ru47Wa<Y`#@D4%Sd5BMn5wYoM;UPcVWHH?t6Rh<BEH8P~0=TlkXo5ug93(u=&a1o@=j_;O+o^mG5sT-UqXHnjHcRwAN{u^ceSnVFIRBc|2U~mvDUPU>!w@9j&#8W2YS0f$*1)ZQSz=j~-?DZIwyD#R0R_=dFlsIS`QZ<2FeX*LJr~?y`jvAXLPgm8mP36C*&ON|agcHl-HsmJ-rEL!RIYvioXRwn0tDz=sS~S)?_Lj2u}pH*;MPjVaIKwD_T)nfZnlKIKRW;~xUO*Q&FEZabK;_&wjZQ>*W><;`M5>yT()-E6*Rx0#J86JBFMWxG17h~hHXRJ}{(Dfkh6VtXSsz1<c^+ed7}A)<Pr8~_E6hnM8J-S%-P$kEVQSk#9nm~>0?B3x}R)p0Gtx9;2tP>9QN+ke8C>+%iP@<cly{V}588g$ZodUtdP2^)4h9!R8!Sy$h{*2!~0n;7J3liGfz!`G1WG<gzEy!29GzCP&T1~jdpr<Yp!KKMEP2`Cyzv^qYHXE}$j^HRaKiAVCJ>TUuqf7PZ<K9CJ_(4nn_Voxb8)`&8XKRbCjK6lZ*tFYeYGsyTuR!>QN4903="""
    r""";gFuagDoFl8(chkVjt?)zzgH$sP!uhEyEv4EPq!={>pLCZSpif4si%8#C4(1nm9O2w`A|YhK~dyR|IDbNdaw396q`ZB!uUUs4yUnN6?GYtDr@i`Vb)piEsm5o@@@QK{K1}hENqcU}e`UC-2OxodN*$ts2C=2Qy9<Tbd(#_D`#$L3t2=c-QSLxIgFuI5sAQ3R^tRhkP^gj}N?USCKK&Y7(z`i4O_386M7^2KL(rdQ!wMUlg60Ax+b|$C-Uiyd4x&A1{fOb(LZl$F#zcl_pBd4<+hf>izgZxNW}K@zXo6bL(d%ZRG(poSlctaw-1vggBGitZ6N9=7#SJ6nI$qiFP*He&|=#``b9(5J{x!jiz|p%O|QYvnE*<g3CrUh)RSk@za(t)63tvtXP0CUh7(p+*DF_`1r$-vE*`UM}5^_fvJRFWlil_4cHibo6g_$u0@uHYafY$fgqt7-=6FRy?-h=ww|eA0YcV(MSMv?GzPnRy`u2<su>;<ywWs{Yv`0E#I!n0vPCd%vxh=c@(&z7(#?$#!n)3}ZTH2$9-|#OC$PO~p0B=8(dvlR*ooU@CF;l=leb=n9g660T(iUtwTWALIPVijN~<l-sfmY=A<pk&(+S5GG8e0X7EE|D{E#1x@tD3;p8Nhx4dr27&3A)-iY6J87j<W-qlj=lTAF_Sedng>(^ki=ggIF;==<w+5&Fp`W=$m#F+PUD=uhzchOTJ$z#}pQC(;BdUl3u#fy?-oD3uLqMWynqgpZ4{uj|TigHjcNVJJ<W{N83w&NfBacJa%)sGB)gclTeY(htwGRc`SdhE3I<dCDw08;wsfLq-ZK0|9@#g_@*Mj%-&7wRj^xv__c@z4zQpM@+E0zb7BgOWS-(%=2H8mCanD2x>jCsgA^`>k+h`X)Zx?1-YgBPR?<jAy%p!alA`LWR?R5n85*0gX`DNkL^(D9m%Lm(Kd?u3V)XC7dKx?LBr51O#&j!ek^^NFv}T-a$xBNVA(u>U##aj@rSa)g|^5o_<X16Ru7G-LsflGd@a5E_uE&3c7ruj)mHQvb9N`K4h>YePxe9D)Tx|Wij?TZUUSj^5fQI13_L_ilX!)rY5eBvIZ~a)L2f-%f9j8R^-k$%ZUFJmBNi?Oz1QS|Ya@h;&?N)yW2D$I!$hx0?}up`4H6sy85D%N=xpj)<J#jsPE?kZ!l}Eqpeiu3^?O_+_>nMU(%a%}jnoIGK1yU16lkE2K5aD$doea(g}y+zNfuWv!eM4lXmQa<RBWe!&l4rnGB`sQwo-B+X%ue)h(+G4K7Z~sE8G_O&B($H#Rr?;(;h`YAcIXZz1YTrq4koS{CIH6H`vcZL-4mf?(Lj$<KeKv5|R2jt8MXrC2T(5+wZRtd6MW#@O)~#0dy2RSB;_}+XAZ{nbSf}>Sl7vXo%4qoYHF1?$rA+UliPZd8-q34<ZR-hhtQHOJ^OaFGBy_p{e6g4lQVT<ApsdPo-dn70j_q&YLEEV!p_8H8$iDK1BLyG*ekarK1nFeEpc3{|ZmJdZRnOl+Icqz=VybFOavL;LFmalz9PSdXMAw34f~Qpf?($!>T=^sp1b`X_QzqaV<$~fM}o&%@0l3u?87|rZtX_gg+bcTAlZQn-K@#TrUVpYaJ4gK4jzB=-)_kj?s(#fpazJI}=)*+eB({*JGj9EPq*j8_6|O@%QfyOM>pJeeL0aCs)3hjOML!ib3jk1E5UVay{Qs0_cjG;p4eCEV2}@5~WK(f{gczVq=!z{bZw8j*I}agp3y2I5{q8_2BExFAd8<ajKBJb0aTS69$NGQao9-p)>JgUnfO*-I#~%Z!W2a2dkov8AuXgE#s?45V{KiffFAp-&FXB^n0Qw6z#4g^Fm$9C#$wW>0E?!5lgvHUq&;Eb!>0|s0aB;QV0|hWe**$yUuj9R}{Y3KQAIRbcpM(OvD%yM&2s;)3v<4H7&?_v?zzR;)a1B<N_*84H=;&@w9B#HW2l*ZwZfHv~PAfHk3$vzV)!K9YQqjm+p18De?eipn|y9T0g#>m~iQz"""
    r"""4+WW@G$qk3^k5IJY*liAX3{)ACX(igL(b>5hn*IU6hY5^>z2FS#sE!CCi0=Hlbv5$brE^?%IR>=VC!`TDGb(-0heo!e^kIO3FLs-X-dLSv|;*4LH#t+2jVvDZNB=`e#g!5)WUCtnCH{{x{IzIeVH7dL~i!=-t7R;<1!^epfru3pdTx0w&Z>fHLoV;;1k%_EvR3SGET?KEWrJyi6HNvDz$yo_iE~%yla5dawueu?SL0o(nsngM=El4UBB{M3e$vqH?FoU`?BUmu|vypeh`aSoul}jZK8dgxN75gMB*ZoxpmHD6oS-w2G2+)#D~&SoNi9JCSt;qCzmX&RQgQe_|Nnx@6_uH@<S$M@9Hv4LF!ePl;LNrF}vwjXJ?J>c3y>3`53O<0u_Iob*?q-7O+D3A%ovM2blzG*i)01j;v5gI?sow--GH>02-&@U7jzmp^5w!OUH%`|FqKdjWY;;#Od{ob__ISvPS6uE6KO0U|SUUxwLO|v?O$vV0vR2M|NvTf_X53tUY1jfr`aOwCk9)5l&Z~0o5p)2KV|m9~mWg4;(S*a7EQ#qMBYDzc1vVy6eNbv{$XY9QH8aATQ+l@i<0l1ES3a88<*pOHzt6_dq|{XEsEK=Wzk>+%d|`8L9M6Zak05`P|);KnN8|-|i))WTDKPT*s&B)Cmgni`XyRyg(A#<4xUSdcR{L6a~hL`XPh}$dHoE;HzUZth9gl+ksw<Gy&p;-Ouu>4WlSPOMUx`;s_Fu+nI}N6O$fnn^6ZEm<H6Vtbhrpx&&4?{(*`kR`h1DFA17LkCc{YpBi$%1cs|)KDfQW?fdB1p7$g|^yCI^lo*heACMimA!vYa6E|fHtu5^VA9oQ}8%ouL?XUGJ!hw>ydminL-+i_&{-RBvGmiI&@+8WNDq@NXr{esMHZuGO!Du8O0vHta0e8~T1Crm?3I@nv4v@k4)kcVDpy!}|@g_dE`tBX<7^ApS<6-hOlv%F#jLQopsFbmM8$J8Beo2ZE8jHwl>0ci^I;L%7d)!OX;~IFpYDh*f0aHR2f0@9pf|C>_C#8R1fqlQ$gfy0A{aRrXJ3DOuioBy<x%Emy`RZN_Sm9kU_F<11^JnQKd9!xOUwTd@2Ni(^l%N;f^_<z)5V${Q66%Wdw&UbAI=xJ4MArm+l3}Jqm2<yu`)>3B29e0Yd~;Id;5@Aw7vmwfj>xz5RKrJaMf7fyE+7-ZfqJfzavFVJ=huX2{&Ek8(1`8B^U5^hJE8r|oyg_`Q0isuqC!1uTnR;V=^8h!Soc8E5sO&j^~-NWK;d@;JBG<V?mHui5)R*vSn7|`KCER+wwDX^#+vXlMgGehf5n6G`ZcK^GKf9^z9uz!#rG|Vl-}Fl?|ax@I&ev)c+hqmNHrsn_OmPNZnMC%R5pB={$xp?6F`FchQvHRn9iAaogMbIkCh4GSi~qOPtq3hhEvz*tsrL%5{~B|lr#`mogY)1qKH(fs!SQbGAf>Obe!Q7;Q7=Z`(bPA_kpoE-dbklixAmXwqj|}ETj0~qDLN?L0o6+tK!a|CaKJ_@fZmAw=#QEOOv?*f?gAgJa9c7bj%U}6Mclff!<jc-z~}294nyfLe|?kK4z?d_g|1Z^!pZOmdN5A8E6TW7&x5OFp4kp>4+Pi;t8bafwObW9O20fv&f4oydtW=Nr|eRkw!12a(EdZ8l^$csF^2U?ObDi2jaqUUxx`4nXmSTs6CyyB2Nbr6{*UZro$#oK2NjKtQ$7p@gi`#DD>O1VVLAh=rQ5h6*-G`!gHp_QPH1^nn%8W!R!o99m1NH!Y~|Dk_Z2$p+yT|w3ewaBd~8Wm$Fb{pdxub<?pOYTVSAE2#Hlo8}o|XGK6`Ch1?(gA%P<05NMAxYV^)Cr+Buq*yw_MjWA_dE?v@{{CTUA+^g!GAk;ohqap>t-mUB0_q}80&X{HSswf>4>*ZMvOsfMd3RBcuuaHTAy~A?aIa@)g2S(d|wQd-K=F`*tv0(Ha<TWI#_dBBSS2EF3@HLm{i@aad4tg%-DkAXI(WP0Z(yBr6"""
    r"""7<w%=6KEn1qV#6s+<uu~6%CGkCaEUkJobmd^F+Z{3kCVMRrvB=Rtipbs(sX8-}CS6E5}in=!+mpd^^~fAz5XRTlZ%ijLXi#Tu}8sYio(4snZ4-I)wmSZqZB25vj<`oprTJ<Pc{B4m~HZREB$srD}KEeycRtKXvT1UnTjDA7IMpYEY}c&F$@GR=O`)dt*0Gy0_)k+^GsQ+jFnBn2RdFA4#q6lk2LR&^ne+9ipXKwzy^@T>jq0mCt%T8nEw?x>isl(O%q1HbP#<>(lFba!=im_`;sxJr|PFj-sLWM#PB>`VLO6XX`gJ&$6@|mL~b4`8yc19~3-`ND2<u`i+(=(-M4pW2U`k-qK$lAs7?|Sk6)sx>eq}`yB6JN%w{Y^F$|f3O;X<Zc(rs*I<%5XlsvP!;ETvg87T3euAPG8DRcTxUXYBaKcTVq7qM_sj}#dHncqxKQuLUb1f*9=zv2V9Jzt}&%4Vsc~26-dp-sv$ta30#<7|sXp6a=DmxS%L3vfVn67i_4V#Wz#oBd2dH;N&8aUaGnO*z{ArOV^%+9ugmF8gjj5YK6rh{0R&j+k6cTdf2Kp#mNl_(wbw|vX@`dUOe2Gs?f(&PnH!vI5r*DJx!@g|3T2ev!$996W^L1mM_i+*E<B=tdOh3}+D`c4aB)e*GW3>Xg48P-cr;PJmdkbesFQK5{;F+PZUd}ZKZ!A?t0LeR>O>iY)=#9V<+(;?94k7TH3+j0r}<XlASmJ+A78+C`fiI$7`#@@2}v?SN3fT(6Yf+61~X;NlA{r+O#k)Zqm3U>Xo74s%X1xiMmr@TPegS{-`?(=-mT+w3nxKLUp-^)jz+P3CsCnmhbG40stm9h#yqY|J2<bI|yXM(z0<`|uqvF+iS4$zvAY_qXi)N^x?CV`G|)ufFl;sK`56?ZiPSPv(jP%Pqt-O_$pXC)Zfo;(j{$kjqpP?`;QHdEEh2e9y8MXqq?6LRt1a4%!OGJk4pk>_8Z!8&5`VpUymqAy=w`6uaP<TSG?j@gkIzAWRpTvN*I_ZJ$unNBgQOH`7)f2<78u*zVDe4nFXxZ@Wzjr*>sENJwU?M_@~Kx|^#dhvvqLEdfViZ12Mbj#~ODWS|P$4F5v(f$iB>d)kv4!I9^_`OK{f`cIZLW&gM8Jm{+t-DdLHJOU|oy&+3HyOsQ28^6rZUry!_xHWDcQJs1G%z3Jm=H%12=27ebI5^AD?H0jz&Q(E^_QB|Us^Df6j(AoB8Z<8!ILlh0=_NTQmnNqvSuq*fLqUMweEAT0-O=rf$&xK0gLbR{Nm^W#<V440tB^#=UV;N-uRbc{g=wtk!*R^Ykiw!lwX{uqnB*WuS!aQQL}{OPo%)IeCMOj5cB+K_v`!CI0A5{*{2J296Re!o9hBaWtBp{s<@q~q`Oe2!mN~2ORR73b@GoJNlMI!rP1O@lj%KT%850ro@>I;TZZ9*bBHyq-{lt;1yA~&#U+ajFDLTJRNZ(CM%`81#}lxDH?qfq8RWRA9C^Ma1Bve<CMJUI(^dG>GYvoxM1BlNK0SeQ%lJhwU9>o#+k2a5US;M*W3j*XfZI&7L9f#!{JJtqp`fv^t0TTlBe^S%?z;17ja1{)B^xv#(Kfq5N7w+d)dBHG5yCIZ#B@u7H^W~v7v`!YD1bz;7c%F(Aq6gJ5xQO>HnN06sp2h!9lc6!Z&4pFLBGV$Z+i#Ajg+uSy`O)nSwoJkkLZt|Ty<*(xfDfmBh^*jHZBbk4#+s#l+7+O#@nHA0Lj_!<MnN=Orq>xIi&zTqCa5CQ?n!CPgX;*1oB)a0vwE4@OG|xg+zb$5+OixNA_m?{xT!PRE1zXF#W#PM8w?ijedVvGE5)7feu?tAnj{-LWg7QPW?0k2o^k-jg(RSL=!};jE|=aoUtE@^u^V_Sy^DmfYW$b?Wqc2&u91mG78%JgTY6VG^DHh^48D5)lG1l-1EkEdiWVe#DeijsWqkDhZqQ~+_A=4v5YU`S13GGO_reQGn;{AQ?x^;F_-E7u~};-eboAqT{lYIPjx{?r`Ufe"""
    r"""<%Hii7ah<833>k(GemX2)nja_u$hjzzDD*+q)J8gsq=4d)Ii+E*C>Uy@kaAMQrQcmo4?*yHZ&tDB7OUNxu1(=u8(dmNyGoFS%^l%+1<O9GN)?ApY^87waQQuxk6Cbko*)OI51Ufv+<iMgbmwN&K6y<>rQs_n=a`L7`ZT3*3<4q9yev2siQ$XY1hD>y%_UTBm;hfuwPjCZaTic0XsrKmmYJ*US<At<>Plw@r6=;=x%xRc1X9IprKvf6uBM%x4m#!Pq$yE=a-z<k3c+kpe9rNTBCsKw%4nV5Q@4lO#FTFbiF{4%!*sCHroe;2>&c;XM1asHt>TI*{J%SWeq+A@X$F0<D}jiMSVV|d<|jL<M*AIfVCdrQpn`7mr(?q+tqU%7DS77XJAfRX*fJ_SX3})!wGOszPTM>se<S?Bsk@;6>K>pSbpsI?z3Cpue;&%&^^8d3x1xS+4FrCwMni($%A)%5_4lX9rPOe+sHi$L``b=mGO2Dv(p>o09Rpas&t%4>PA}0MA8nOs9-kxc*09$ucsw8n>t0)`U&5~L9D{_u1#&ZR2f5Dh^FS|6pzdLt|kuZgfA;fGRB5^4WP7SVHlNJ_+h@gAv;`G3Jkr9CU>GJoEl`kF%k#l55n>7-Lg4O=v4wl4n8BtHZ`Mk9@h6)!3X?7kJ$^69vHFY=9GH%qrrTWxJ+-UM=6Y)u~^M8M|2yr(u-x~65&Q*UH0E6?H2EcpBaavz(~45{zO4gQ0(=sm#tX$^vhh|z5ODz&`KiP`wkY-qE>&eTHr8%?tpB<i?Gl5r9N7Fz9*az0wF%0jQ=^t_k2NLchyOkU_Kc~hdy)p*xQPr7%bUR<xTo<K#Nk%pE@^7tvj80Pz_-90O|@Qnz<#E^psJHqA6^^>5%B%WP$Yd4zY77Ej1WtT_$x0dY*`Rd!^3RN&5aZScmkA0z8IGgptYrndI34_V9vX>Q>GQJoS0~GQs2Fq<4+mNNhVz_pViq`Fs_Ek^>p#QB8Ch=>swMw$e%{?g<ot9p==_3<MrE<lNy(`;NIn9ZJDa=8qi2U$&d5dLwpBk^xBj>_yh$j;+w1Nu`t@L&;srfj9--6#N|c&6Cm;&>XJUv}o-2@~hC%3V!wz)*BCUcy88G@4hl#<NOi?eAV$;6wW3daVau@A2BttCh+1)N-ei7>ko~+UKt}T0`?GMgACK>B!EsWdO^u|GiHo<=N+{=y>Bw$CoYYTbjqu@+|rA|VxI+MjT%~Sq9S^Y-Eo8zKe%*016OV#^aNEPxG|K%wVUXRdXkK^9)|*gY+%(STLrO0h1hc^&9C=+(^WESS?U*cAFBOL#@MOzyX~F@&_sYJ?wP#-A@Hq)+{|g;q(ctv;*G&52qTenvWI=My!Q_~0ZZ3_y&t2gPD%K@4)2W3pQ~dC<vVdX!g8H073Cb#<f_8tZ~Cb-_OVUQ)q8Y9ox#irNW;GQ@-hGtlf^7TzNJF_9*x>Yolb9fLI}Xb3(|#t=@*BxGYTnx0GXZ+XU=;QCaM_!Tmz%rlozy$tOMC7U4`$}p}Gn|3<Uy_26Vc00vSO7Zg0}Z*4TG1UBvA3Gm+J~O3UuWBNOn+vJRU~+!J-+L@lxR1MMEf$wrVSAYi`T92Db9Unq%lxPcsB$KvzpOr*2G*$**veE@A2R8mlrtS%2FtZ2nw0rgB`p4=8C_k>Z0NXWn(q@K49<Ixd>ixC<M<xYslFGEIHEg+#dyguqE_A&V4?voTG(SabVO)5(?<Q7zY1n$uJx6gNG=j8!=6tLXbAiI3n<#$B%E;DgIF78F%Z+YQk3xR}zrqo}Qsqxx8+sCFqpQRP|iKj1vG88^Te(-=}lC|JVGhtUklyma+>r}<yp}72H5dlo+ZF8cy>FFr&h9GJc?C0g2Kt1<8J@6W!d*&cz`e`yk;(-Z{X*ruJ?pv#;AY-~e4UA8t%VS6?Jd<qK(NQ}ey?`hW(SIs-sb8Q#JTVsNE6l7?rqqzOlHs5*-__2!mlB>jnAOnV=zRn)`%*gHbP`l+@cISPmk?NcD1oC3t73TOp`2L2"""
    r"""r5Il@5Mor*jha$*{pKhG56Md-rsq+d(fb}XcxzrAf1ip%`USCZGXNybRSuA&bl93J9&cCa0`SIUGeZAazF#y35$bh$k@xb_V(O5TOm<HA=8pWm?GSJUgK9-~rpelmk1M~&j$0bU^eA{^UbHE_>^ASXIk>`b1esU_m1D@2DkdjVJ9vXQ5CU{{MGeWESBD_Wv!19}kbXEV%I~f_5*0F(7|WVG$rTV`EB0rsS`Dh>ah*?He(cppE0BdlF$XY#o3qhr9rYZT(Vv<c4ta4o)EiZ27*BazKXr8DIgby~#{^sGbHOO{EPVYAKU|XJAE1}V!40)q$3G|@q+<I)1ZWb<+Ppt-GjhIHgH+z?Fm{QtvodC9^(AxnltE@gwa(97MSbO5JuES@2uy+KY7VB%FFO`k^wr5y20XnPNW;OFIRN{k8nIG(=P>viBs|Te#4DOg+YZ$-w`N<iHWM-g0b}~>^XOLq(6%x79^4(>lM!i`$Kb1`!0Za7&+@`jlp&-~0VXn*$KnXKvG3!3U<!`+j|(JNw(pb+%|GNDG0B(~HD<u!hIf+{CGOsN(64RhF}rIzQ|rHP`NHx;3uG1uGBsxyr6UcOWo6K;CO-~&p-CPjd|H6v7wzq-zju#B!O4D8W}xS<%F}NOvWy$M>{kM-<I(d&KT-LhL_i29A2ZW{zd)1#ix?Eex#1;z?sJ+2eG?hIYLU6l1s4WlXkhTG-pwuPms$N4&89>AEz=$T^R*b%RL)C9pGB&WfxAX}T#gyVkr1&!)EIEX;Z1BHX&D7#A8CFLqT0XV{2KePz#w?{Ahw@CAzpcQ_7ill91z?&&8YybkNBX7uSb!haSg@+HzwCM|1pGVO_@~4WxchdGEIBc?MU2i(dEXv_AY@PM=B>=d)O)`w}(5P#0!QhGs$EOgJuCEQ_E`d>xnd{M34c339wX~yMWPTZ>@~NYVTiR$5HuCW#LSWm_@<o!9@<oD~cdFR*$IL=hH0qcTLHGH|Hlv@qkFY3)SNRMU5p<zNL2yt$vJ0(bU-`vyi(ogbT<M4zBn5;-AC`c1H}IaTK-BrYnq2+@BYL@V|n_K%`gOKc!hB86gJo-6V>ND(C%8fLSr^p0{%TP6FCIJQEN=5z4_DCZxZa-WD>SNz=eXCUo(fB2ue!>51gh$?vxGUj;~vqJe(5%nL!l<?oSYk)q620y)CnMO!5DQsFTh>{P&@j0d!KXM6wr;uGu~XQ#CM{(S4j<7G5aH}OqwN(bhJaJA4K`LHDJpl&sv)*q0VxyBm6-h7RNdf%s5j-R11fCy;4m!qo;syyYk%H5^aunQ5L@6Xm`8MPb6Zh)B7u}qGZvjAcx+V>r5tDYe5<}1D!`CBHIW}M0t&MibNd3;rXcY>5xFf<qab8M2gfzLfG8TlK_p?kB?Q4aeF{TTl9N<NACfrk7v_Jm#!;I_Co#mkW)ydHjfm|F!SF$dMt{>l&jOPRkc9x{xHztl5X0|y(_5Tttxx452MX3O^bsvU#>7E$SaSSl}>9(ipiL0mY!Bc0qfF$q$8X+<JjOg4eXcFCOk8?S$5mj`*eZ^Odz&<T4CK|-zK6V!kxCB;`RNxy=zlbHBxjqt*KTY3hbs1fD$kpt@&#9YF_JU}+&_bM}xJ6wF=uzc_0wUn<iu20Ujb1(+wjF&cM3b4SJew>v(oy6@I!<;3#aMNpU#_Mlk&C(eac6TdUUz|yV3FdGnsTEQ;T{5U=<bgXZDL}Fbr>c;R-KNGZ2I?4ppzW4j;M+1!r<FGt19%gSti7ri{wYPBErx~^F=4yYYI2E14yr})ywVjoR6i8AguNB1NwDjm$|$U8ls~_dth95`!?yj!cY%sA0d>)@WV}{<ACVm0?8<-UBOVg;N3*~QSSEviYzN!DX-QiP{-x@x84qMX%-?+$y$i;R9KtS}%$Rscte%-FUPex0Dr*fQQjnQ>MiLOyf4C47OV64sOOd3a>Da~Rd$MUh1k#?339_zmIZvORHhl5@<mfLB=<O<bVAnLmz$dG!WvcM50ERc@^W>8@cibadimxy7"""
    r"""g4VxLb?}n0RD7Tz-6k=Aj_n&!Q!Bgz95P?C=Uv#JHe2)VeIID46y_ozPs6iaM8>8~C$_Nk=qGX9!Glj%E3f8tHy@zYA-Yk!pEGg_U~U#KZm8ZGUK)?o?B|=Kb8<&h5cU$=2}};OjjmK!jAWSjIy5hNu#B4gtvA(Dp}`BW>8e%J7ZCq1NDW#_8MrE+EO{q6mVtk=fdQcj39fGl4mE^;GSHLwsER-!39rhXKR;Mi&-TSZ=e~7wvz4<N_6Uu-b-+z5+)`5`2TxfUZ|G?5xz<`4u!pcsctAUtF9D96rT69AxKxO8i7~V#C9MdC11*2gUqx(!Kx%2y84(F$`~uo!gf!u27ULgOi~|u2i(;^EXErHCn;AB^qRhXs_GR<917y!rmWUf?gp}`5C7RfZ*w_a&iS}DpSp>ixE<Ze#3q12lF_}sfUbzsD<M^s(8R1C$Cl5H+LVN@!zX~5o?#uk_=6b%t6sQDEo*N29AWa~gBq9`~>m(99n`XFKc_EjgAJ$;_TO10g!?HBvz1b)BN@<rqePwZCZnRfIv+A5VKnLAFz$a%wb!$3LG_6=A*9IW(>y}TA2gsM%2n@s!0amR9^6j2yJiYW^YI}4MXX@v{+jpeC2jL@wD_PuyjI!s|zarjGQz;LytDKFn*#m*aEp~-`O#o{Aw?6qU=ZF<{zsr@o!~5NaHNx{OVnWP8eJV&G3bPkO<x{Kh@2SFG`x%Oict7zfQk=Kgd-W~>=q;7`Ji^ei_Sd^dMJ8ONzS~?Jz$&M6xd0qydNtYi_ikXFK*1Cf=_y5N9^o&0`OuTwS%oV=I}$$^QCmqJO<c_@!l%8x-i|N3GXryExu^w-)mv#muk}1`wH~hal$LNg%t}rUUw1<*-tXgk)Nr}Oq$7<V8w2skgvLs1dc$kr4{W|2W<Z7)h<%_VYk->et>l|_k`stev`V##=f>AHT<=ggX34psuP5i_%{Fhw)fAAtJ7oyWZ_;&@ihxuOf_u|%<NkASl!f^Dj<oUqn21<qwlqCvxWJSz*<sq?z2O|SY1QoAY5AKI&kt9^m|CZ`>9@u6m}pjj2EeJ}dD6t|Qpv4Mge@ZqJ@>Q-u>?Kwz?3v_3M~(qu?oq8KopN2j_U$G!|AJ$GM7C<k$wRWDw2#g`a;;CJLl)UBXABeNLBzRQ&=41{PwR|rM4IDe@lndQlJxtz=G)p9@wi@y?+cx;CPX89I6+ZWKMhyXhf8p9M7Zj@>q<xg*`^Ou;vt)m}9cy3$kOmaJJwK_aSlxxAvYryh6slf$$li3a;6wfUY>_pkTn5h-e_X*#{&w2LjNb8kxJd&L9A{lN2n74mDE0+b{y>m8dp<uj>%?G&XAmmD9hy`mMjV5vq0_-0K~)wiJdADx8}V`W;3Zh-CGYqxw|VREq(k{WDleU;u5d80v&C;r5#{Ot}~a!qeC^lj16{N%0Z!@#_<l&;lhlh|c18oxV?)-l!@n0Mc|mvb#13<XUTJ?mLXt48+)#W?m^n&mgbb)?5QACh5kMV$;0CcjI?|He?3kXJBriI$zHELBMBmBmI5i=bYYnTAEj{>QxUm=|Vt(`|`af^y7W26^Yubj)gl7_IMPm!hQ!bt{MU#S|OoD1p<E)*4T4_eEiGqFYF-1BY?E-O&jo3`S~HL1b|=5r}8u6+YMmeWCRYqs8;@1+k^1UemOv-4*Oov`rT@R9E)c^)>J4#JqX&azZKJBaim@CXddwkuBh4Wtq-eb984P`@96<+#K#1_z#zsY7`U`uE1pc8lp7R6r~>&6*SF8mAnzXia?*eYpJdYjyBt*xxTz;tgWC<}5Wsv3S|^C9;i{r6`Ug;=1=q!SQ?va$M6wUKzk6F!dC9aw2m*T!Fhw&ih_+QKq!MnU?XcCYgN?-6Qjw{FJT2>oSt)>ljCX_qY6c=*e@@CPj|kT>;lPqn2HD5!-5=VYKw%G#3}jltMXgH3f><zgsIeRWdeJV6fE3uzikW*6MU2EN1p3iSGK%SOn6(HQMUa3QAitwRm2vm*1A>ai1|?fywXb*UIZwN9U$8d5"""
    r"""J=TBmIeFJSP~s|bYnwDw*!`>6x2*stBJ{;yp5gKhk6BYA5*4yw-e!cfaSJaJtJ;<!oeSH<Oru;Y35|Lo4iZ9~4a@<+$eaaF&HgkqL^Z~Mn=ZCKs}sBT5z~<UGn!4MklkqsYPnJ*iCF~kpdzloPEPe!-+@H}H=$D7eG+D|xJsBuYk*OD)3kpr`2Db1kHWjvVo#Vo^#>Rjb4S&<k9U#$z6bX=u)o1x3%-hnwDd$Uz2a3qR69+z+n=`}1)k+*%Cw4a2L9rs8gQeVi9{!TqD=t<i(tw_aTKLbKmjz&$TOtd%6ArD;pHT~7?tHT8fgDx^#1l!F}sf@!F<b%`5np^?-Wy_hCf<^6b&>ZRb0Yz)tDItX(j%qZUYGHB$}HsD|kQ0IyP}XULYO%^eU>>MAj?B1lR?4TdbDbH$6CyxKj@pfrox8-l>TQ#^o@@2O^G-nF}U1;d?M|N0!nUFNW`%r+4)U12A-|y{?A<@-NS3EIxr@^ws)GqMM#p+2zL>c1Tg`F7=$JtYncm%URjY$b0;CL?Lm%yVT{71-2N^KIeBWbHLl^1cs*%C%3hIktogYdi5mnb=sg`^5&)DP55(x`Hrl!>nnl<kh3SKA_69|wnR9=B*o_wU(CyVpTiVQ02O20`_PRg)oE2I*kW$!#|LqJxv;bhKGbaGL;WdQfnc&M>sF8wenRh(POz3LO2;)%oOW?BT1-r?J$1I|=lLMf4#rx$0^RIn2el2gLzx7_GSS$E3j~DJsq^-h7XKG%=dtW6w_V{^ak=GNG!P;;0RbY49MnVP97GU2z30BS%00X6a`V(5&N*9%HP@J9e52|!0bDUQ<(YnYPwTCxI5~GN)mc_ac;9%2uLV4K)4%Z3%$jU7LjYcPxMM9NytiKpow#ya`SM+AJN6^ffj*hjblP9*-Vb^*E=k&hBu7<q(SyujKjJ&FWr!FkztxChBWx#y<@Sjs3*w^W#lH-!SIrpGPv+!DUw>jgPZi?g!E?z$Gd$Rm0U_GI1kL?nU{WxBuRb<}>2MaZg*NDSC2E%YXYpYUuu@or;+6en#JA`7_3LrpsWl2aPdi@g(`BELCd<FMshj+TQI2~m<Nc0X<A=mc8io6FAX<~|43V=lap+g5I1X&borB|rvYVjk!s3~KeN!f3sn((5DuHRP(;txH{@h_I0x$PF>!>`L1}X<PeZs7}^owi&FHDBK1$%w#&zw2}rEuCOw(F<P-TLB{)~Sxa1~`rx+$p{xIh2);Y`*YbO`6X+NNA%Z_+Px+JnFBz?pWq|ybW}6I!X#RSh!1;A_r&A?pu{h#vaK7@&pgH;DdX=K&t3O%`O<W)B(v}S@!6<aSOkNrEOCMvw5sB$sYE?_Vkt`i4h{crdHOD42rZ~RZHI-UG6c6IC_Z5yg+<w(F`W-XCF=%ddXV3+23}$4Pyl{TG2TQvQ&kuy5Qc_JsR~ve#vHA7#-$rJ5QZ`0H=K5u0w~&H_9apc#j9e+YRMb%px*;KG2}n`j^UX2svA3|GWf~N|J#D*N{>7iH{L^mdo<;Q}QG5J@VCDr1AERI@ry&yCr+qn1G0&e_%K5&V)e)+zTP9;Q_!!CV$7>?13ecXn@gSAgnBqEWKVY;t?jOW&3RgPkDo!ksS7@Gr<}J`Q)Z^_D|MVL5zLTmi`jDJL*p5^Pz&Ua!<RfF@HZr4mBI=Le*0$2RoVOnusl3SBMFNPBcTdEQ{9VnimPIoWk%1cY}><+aZiv_FjU<JNAswYt}ozdozGneCqQaEIs<8Yv7Z+WSEo7!E76YU2nGK^=P+IY2BaGg`g+)0sF}NTSAnNT=xN&hW!hl`UKPePI-y7_IKA*Nx&oozD~~h8(s10kv&jRiA^5G{D_ju&tIy}IS#3Yg*CZq>hI_AD`s;vE?Uw9kSzFv?5xKfg!;l=U@!blaqJljx3b~EXK|)y3gNz?YF3b<SI<RF<_?GO502Nmk}txUw0ts*1MMufHy#zl*b>5CE{_PbUjg?xb)iL6o5z**9uo>4iKjs!iC+m1=Ls{2;7x5Xw2@r%!Zo>+"""
    r"""aZmD&U_A_%F*d)WCMpzP^z7|oVwjttGpy!Fybmcnf_+<NzK0WuD(BJ)FL_`M9Avup^OM^b=-OnU_Ma`(4}*^}p?=x5jb2PKScAyE^2nbE>PxW0hFKbpZmC6&%{Jealm?TALOkw^@$=$WmObivjmem+t1%Hn?4sMpK*`U>qKt)I7mn*^6_*m4Fs|X3J8U;T9^KBTWJS55`D27+0|rp`JsWhpsjoyohY!8p^rA#FR^GEj3YH*KQgLe!?hE&S=Tughf(1s0w1tw6DXk@RH$*c2W;XD?k$Bn{bcqX@nts3150EWGi&&Vt-Npw%SIn$%hwak8YQc;UGNT{y6d6MHiNE&JJKt4Il2sXyPWNcJB+g~a>i*6RLVe5iOPhzu=>sLAX8X6BE^IC3tkdM^j4G-Chu-YEwM>9-aj}q98AY&D=Vndiq)~U^rLFxMCiy%lA(AxvynnzsuXC0EZ9l?q>buv&Wkgc*-&MXM&8$RU_V{fi8b&E5DRM#RR`Ja@;!_q^V4N*{leURtlVVRs40XvaWZ*(t%cMcpr}O1OR8;+rQgO4cM2U}Oi?Fm<eukpuj5h3YgWQm?=8ZmXG3e~tbauNkJbp%Ds}Y~JU^Baw!t34$(xu4BxG!%+eJ<3~kw*9DX)F<1qPc_JvU0xqV-mOT3dv5#bfb2ELwchWk6SEI#*NmH2%eIw_BAxCLS4f)z@P~1kZ=5_yj6k@&pbWby5_U5RLDs63lBA-b+$=W_xR78I|Ue+m2=XB9g$)I$tih)<v85m@%{GfSogEGEkn$(`^x5M+Y<TU?>{m0AR5ZPdb~m${CW+!49KCpT{D39d^2#rsakT|a)@Fa=D<W}^ZTk)T<(&}rR@8JYcOPNta>@$=8~(+`g(v(V?ve&ivka<4|nq7jE_OST1xm-0j2%s3pR*(HTBGJlT`pmVM7_cMQlZBd<A(IzB`CAwAytUb6zR}pmk2Y4>1%0>$r9=v;NK77y2mH)wI(cBA3Z4G#pi~&|?Mrx@+l3;<CzDXM~P=;w)e%$hEHZ!CzBL=cG3u8g+DjM33$afU(T2Z_#$nXWSBzKORR3MA%PlcC<K57gw%cp8@W<5*)Ss&z&Yu?`aHTEAqD4_gc@bPGezb$!VXmRd4Yp20n+VE%foHp!7B5;X(_<Lhnv>uE#4&M8roeQK;9d4IxnhCxKL^4`WY=%5s0kIan8$=5W5))xi0iPFX=Y_xPp2>9;uXIROYue97QKdBVm-C9godV_G;P2$}22JGAHsvLPPxF<|e=WToq2+Tv4G{VbS=?CABb5}&?$oyS+H?3bcfq8e0!eLsJlBAG-j$!@tO9>c`~cWFrAvU_&H-*vwfZ~MWZ6G@-0=KRmz;4cA&&&bS??<on2pA}8mwBGnTPjdyQ1J5szBZO7zPlmT$iFvvi9}3t|zoyWP9QXTu3@JnPpSYF|mD~l!a6YD}Yvb@}>{7zgxAr66%llnx`TIQFxeJtggXJ!WmSg<@t@N8DxqPeQm)+M??Wl?yGUR~33qO90u-uU?#S(L$wiSqe4c*)a7LB;g)!YXT4cF(9AO$y5Sc#;o>D`Vpj|0K5f?g?q=kJ_*S&!(t%d{gX*HC}ULI``%R9>dCh4B$qY>>hXJe3f(?Dw#`fj(fZXMoeckvx}iAnywo%tY^n*JXo?f<ds_HsRoCZarK%y8YP)W@oqa5XXUhR~9hqz3Iv`G%_$IO_(?>L${}vmaxrH-rwl(qpkM>e<0ZDK*C7=b{049cjL+UU%G5y9cL0?*%J@e`L(4jM|Y*a%W>owEyR@}cW><d?Q09;_5J%cBI5M{S1t8YzPaCj8&EVfx7qqv+(db3j4=VT6YLLCQxjM8{kC&qWkbaR4I47hxA8iW_h7w$?|GM*JP|kf0c5t>2UgGoNw3fT-1Hn%L6#|c#%2jq7hP%D%VY#|S~=#&c%$u~9cy<GO$gNGB80jTziQTM^8xOocJYEl5oq_g3<d+)3@dM`>C@k*Cf{#4dcJ<EqgQT;&=0nS$a?!}IJ0Q1M`>63{<<l)S;TW%"""
    r"""-f@*`?b~)Al?u1%g81kbY-hHL-s`~&BZ_)}A2kDOxUE-_4b+`ouXsACATl4BX7yzR&d#0WJ=2jx!TT<2H2Gn0=WiM@4A@tYNV!PrmOYSA0GoM~T!9`7<oi|{BHicapj2n-5eQfepSvQeGYK@i2u{Zx;1TbXGLUiD(MPl#zmr!OtyMI$aL~i@DE{1XnJ|>MhpimMt0CwaM8m_encJ5kBNnhgE_k$rgrqym12?rd`JcI*U`}lxmp`ee=w9C}oels$DNdTjmM72<m=z0eTE!C)dgq0WeM3d-h>VJNW%@J4Y`b;vo+-~M6SG$LyViTk(Sf!?qj>D`H!E;7L5Yxc#9*O{!mHzZzM7?xMHcs5LZCCnY6Mq)32dU%Z#)IO!Sh8aIFG%=+bz4IOjo@CERy`<`ohi|p>kS3s)A%CL55fyV2J&`*Vnc=katzh6BuQxTQ_EHM9m7?anvfbz-<nMeGEg1is(#2csrPMr=S4gS;A-iFtfdR@CiZbn3~HOfj|sUpLr}ZG7>!G_3xr<dO95b1(+EIm6NA{eXFUBJ}=m1c86ySB&58kKikUrb(4vA{e2>&=L{DX6cHO$=I*pc1;`?LFJLC<0*n+cprP_s4b#WV>OQCx)O5EMQ$u~oG%r^TrsA#Z7ho~%_576K@tBdHEXmH3IJAf)!}|-po>E);7=#y`{B{!9vqyclDQYiEjJi<RISN%X-}1HwT_{iK<9uF8<+#BUQ~*d7t9Tv>i%Y@{f;iI&NOXDS-ISxPAV35uR^%H>xiW;>RsED<{>r04l!qTCy>g2s5!Coo1F_G1i607<!6IKkxD<EaWBIz>36@Ai^oP~z>-&v6iMXw4ynhBu0dKy<@z%9odj1OM1L;SVwah1r2x{Pf>!5=Z&?d$AGVnwJ=W6|3UgC`9(a*%}M}XlDLtoLN;~w|$oviqZ9Uvte(^FveVv5rE-0Ay|7vpDOcthtx{!+BexVvuUM8Hbm%u9mV>=lx9!USf_Bw*MdL{R-v3>P={aZbHy;!EK@3a+kf^3#EuNx<|4?)}R7JibzL*y7aBm$<a*lqJPTKT#d?HAD>z`k5Aw=)U&mY#oQojlUpH-$x?xP0z<Z_W%>1b>s5~&wj?(LCS%7GT(cB*NtGdJ7t$WArjj7DV@M9d#Odd<q)Qqehhe8?%DQ(Z9IAvaITts7n*(4NRg&{7c+0$jtSpk_#u$?Umc*Ga6v+x`mSB+cFi;7f}TA_kd3x*xHGVhanplFfXqf04q_EbdUo$M@P3oFn4B+DeYbD1%T-^(wsetSRrGuhFVlEq1mNlFx3(se0q<(@Yg<efumNK8Uj2AmxP@$=KrV8x9t6MpO*-@9f3LYasp1e66kKE;HRdjFN?$_hVvsA~=dTomqe{ZFsH?508Pz731-YSzkwgx!dj9qR?ez25UdY?+h{PxSPg}A0Z)>Yc|E_l~G|JgS08;XNqWm($ig71TGaC5%NB@9SRWnutmm1?4iyZ}fmix=tnjI`@!0mxghbDy|+-t?mv%BW@z?kcC>95HUkXf~1(LwYB62gXG64{vi)(1yKHO0kUs!07ZRMkCue>*leY#4o|@d5b6{CoQDj|eEgJHAC|K2@HCg**<1B{FdXFnWuMJ;d4DY<#!i-?9@c6-Cd6X^=pxkcVU?sIG_EGFYl{$y*yBF6;$x5l*77BnTgnOCakXIv)>6_rA!1a<vzieTwqN8@Z{%P1K5#$!FuJh1F(Tfb~BurgHT1yYqf*h7p>MMm%N}dFI<~ILJ7GM>kgX;aKoIR<!i})A~pFqNDV=`IN-b*m5)&2_d>60K5wRfQ#+hYOhltuArSt>xIKC&yO;OZPM5K<EW}!_ZsvZ4NCYnKN9aFcrY3ofk6_7TNcVM)RxFZ=?4Odjl;M#7Go|O^@H6yj*hUl46_O+zmF09Jl#UWK-$89BoiIOJ&2Pq=7leV<`0r1xfO?j3}I29=D!vPx3&amMk(Ah6pOnxe0ppUR<$5l7iSDRn{W(rY-;0vRrb7n!1IBQPRZ!0{j`{)i@x$A6vFoN"""
    r"""@S{II&imH)0F8s4GJsy+V8$(r#Q&%ypn4`(w@p-v7DqIR9cDKZg0`UhLiSabR1-J|P6RMg%neV%dU80P3j(+qqsKn%B^$(K1>$*I-Eg1i?s5i8Nd9*h0l}hxZ&<p#Hl{O63ht9^Ap8%OR_!cF&##c+yUV~&!BZ??sX7_BoxJZ?tx1tUf?8xTE)?OGfb40TKK7sgAV)OzXyM!PTrB{5lH@dp@qzOk_y^4CWVKnS{i2BF*c5%jqB`%GRCmPc!rxuC=?~Ck^aztQflRLjl!<I~9-X5ZpnYyT{D<El-H?uF23Q9C3JOfW>04CP5~gM%wPB%%<TtzBc>=;QqaccsFy89-W*u%WKnzVT(>F1`E06g;V&Y>S6FN;fms1%m>ublvV!@$bp3%YedayCeL*U*^hsJ#%sllPjH!X=T%&%s@knGu-yN9;goT`0Z{5)LeqKz|C|AM`|`)BeaAVE#ST;nT`?U`IUu!w4hyt}8wmOadL#uFeT=fhh!(-<TqljOQ7?iP)yKxg$h`$}+oVn$9_Qn=u$Ncw|hCR%M7ZJ#eE5Be8B63NiQJzVz;c-q}W=5H0j!Y11HdqX~rhJgsY(K?^at~)bX?i)DCmzR1AdXk?mS!BLA|89eITy(?}vBxIs@K&v#cJf``-&XC20r>`uY`%P->M}Jvj}$gSk^Beov)c~ORDdu)WH(?k?ECSa1B;&n0DT4{UQ%by`a{%=<-4gLum>^NkTmw~v84|yFzRtG_ix-MRS4jn;@P~rvYmy!*v^mZFE?gR*|9YP-#x_5SOe+w0F5#n7?_zM5|CbImR4j``Ja{4VD~e>AmYSTUfP%eNEvO;19W2Xk#$!2PA2TVevYr65=iCeAWGiCvc$`byWrF`8r)y^6i{|N)45JUElM)UCVv8B96sL!k~)Av)ZdP-mw8@ugRGs>F<;*StJA2Lba^C<wX9pemmDXW$P%)=ZL+!QrzP*fh&`3`asdY!ywo>5HsaiQbstcH!<i2VDd(_GbLiZyD;}{8T>h4YEq{N)2mTHprnWqg#w9Im^SPg2DBzf#?BS9?8lK@)xGE6a^5c}I;pnC8)=`gX8(+nmd|gomUfdNbZl;moq4h8YH)^^xQ}|b3fC|fLjU@fVxiI$u21cSd!N-x}l9boC5}%z+Yr$)*vj==f_OAPa(|dWtR>9`yZd+iWPTJu12?F<o&9@E_xZ~Bt{jo!0FuYkWfQ%#4edEA0nLoJ?7~p;|d_@~xeZ1`cTJ!Jf{ag);=d=H9>IDKAK7D!KihtqoVvGg@Bu<0_Qyc(|H3(!a&R(%T@sxkRqY3De5Hw;Pao0QU#gtv++;(>W++&<7x%?X9UC>5L0SD;~_1t^f_`FU)9#*nD&ny=ne}Db^-nnskQy-Mm0P{uVlT55;PkBk=hlrle1It9GV|ktkx{;_yb{Sb^jwC~c0Ko$feu8o5w3{OI=o?hhYB^jCAT;2hVp(aEAZ+y;0P^uc-F2+Cp(8+bgq3ovL9FZvZ*-OhJV3CiQgX$J%!t!ge@Tm@Uy_<j4@6b$2#0~0r;QEK><}YA5w~(+&(aulsQAwtF5$^SmQR$evkyeK`DTx|T5Urm<haq?XZ;dh(jO(DLD#fG@9D}S6j|;O@uAvyVg01vwS*AxoN~W&mSmFym+yj@(#I$IKK)QDZ3#>rJm{P7e)nyw4dW_KSUHU~f^`=UkH0GZ%<_{?6iD+09>Ub+0DB++cFI2hzU|UAL(*I4oy(QJ!y@6IXE_QR0Z>A{M)%1Vn2;O=?1`u6vQWp<1EJL`CgY8txufL`Xm%(+N;!8|!xa)=9fUfSg-Gndn?)51{FgfZLU{2^zG~PTaa~mMK-=+TF#A=o30I(rvQn76Q<w$cfkus`aSUgS(!>#xPvbBYPRxy{*tKg*2#=RU2xiBLIeBUO8^CzU1}61)o_r^2NALcs?>>o(#V?7Ym_mPW6Sp1)4M>?qYMvnpVO6Zx3&ww}3bDcFcnwhFIFmai^If4wqHt6Lu`f!-asV(g*Vu&v4nnI|CgO>ukLU)1e3CZV"""
    r"""{JksUe5IzKw_ZLoEZ>4?YVGvS*l&stdGcM)C`$EX6sP%EoML(vh{%oBz@+rxXFuA(B4oQApnWy7^|XT88Zsn1NDT$PX=hk2V-=85>1#!3a5F+NxQ25m{0E+yGPi<`yu#+bWxmn%Nvc;t`H#FJ6AOsS(k^&lK(PYS4iVCWct;z7Ihv8zviS)2ons2kym&WOr*d-2yy6z=Ot|$yC?D$d!22QsN3s|+z2c&k({<n59&7b`_nX!iwH#TD_69SYeSG=$s?<gTrb&CGXC1AFav1D^JK-D8jnu_SZEV^_1bkbX9)>6omUMi|Fs6Kf#^a6GQ;Xj!t|n2Iam;A5Kz8Vt0CORAWtTvdo|`RL0!d~5dwpsK%Y%o3FbNZ$cL9EYtp6k*{gJ~OUCO!{U$gteQsM55Z>R#e4W*SUO`5st+dv6HfW*1@<01yA{SjaBZ&mp$6hyf1fujkKpj+j`YBZe%k_URgll}#WwMg?eT;k7C=A{ojVh{Y2HcZi|=&1sU0&)2zE`uN}U%s_HN8R66A%=BE?I4X0FR}C!ydyvGez)%ZI2+A?yMf#LZzecj!XB!Em@m76BniS$u=e}u#>dghcl;otRW>icU^idjJ$1WaAOMUp;3GzdF-su*diTp_`$!&wJ=EY64O+#dYpcMWiZQttEWz5E0Qa#J%zv*1o5!n0j?;=TV1FJZw1V5em3vadRg&+K2b@w^J{PbFGQC~~b9krVyjABorj$}&dLYK@`-!J}50NPCFcuEvg1>hx@j^LP!iy2+PC%!<j?#qGx&bb`O~4v`1_XcJ^)yT-U^pbalm5<&*75`bd~1C8spKu6027~!2!vuFrU>Ho>$a2<><cXZ18~pg&bgX)J!dyjOv=?|T$IR>uP+`eefB#x7{0Ww@}LQP?Onl%2gwtRFM|~pjXtwIOR3<NWqc~gFKZj>d*+09lUyvY30dcOeli`5(%{GGootDa{%wPUyBLqUg<X_&&vIkY9ugQhMNu5W47Sl_3WTlhY|Gc&7h(342uwM`S%E;G*AYvks}rvh(2e1HCs>|2HU^S0akH!v*iI4)Z4hAOBtXGz;amA!t<Aei=0u}=lI?d*x4$<XvD8j*>jI=Y*()sye?dHxP9MOZ^h-SPER0`5A@&pI39?F(Js|9d;}a(y8TdD!D)7Ky24q2h#FYf<NLE+d;43hr5I>>KpN?~d8(QT<Zn7RMBloy4$;O?Ne*4kaCZ!`ZX>_(>KKqx^3C0KL!%t%iH1YkS4Kf1=sdRuUj1ahymN@Kr@iLBQG`Y{Ug84RfKC-V1*8N0aPV$EGQu$b;=l32lun!%9(QlGC<1m8lgDyN4RP_<aJ?2a*7OaE)E;3gT%stY%i0@Fadms0$p;;JX2Xs}?TZuequ$sQcUjhcLD#YLN^_^kEmf=g78Yz6i7*N<Fil=uD<92Z1a^aH;iZM4ViFL1^0`}=w0N(jAHC5rA0{fv6M)i5<U9tGCWK=9bnGr!tRmY6MmQ=iDn!HTv3!N75X1(6#oo0WSpfaF=_0jBZU^u>~2$<u*{pe5<L=S?%_(;T~RgN35kFSp~vwOqsh!)R26=?czQH|WcGnv!pAKQ~ZV=JF27yKX|a)VF{vnu9Udf(oB33w0Fyrh2Ti})DSg!`XGQ*Z%u6%H_)dH8a)b{NkGfM*|ojEbiCMSUeh1nW_UBo*y!upV~H?B=y>X%%vK=`{Wn83=a0II99rTLi8fQrF+b`K*8Y10Wsg&9bq$QI_|rQBt?lEI3@xrkpK#{-Le7br|F~wteFDu}P585BXqrrgYJt?RCB1rUq<<pFIuWxz=g%lw}g)gMjWmx*0OWW0+0>f9*UZSuFF#xx@rWBun9e_JRpckvf=83HWva=?%g#_bdkV%JVV6u|sDoiAl2Fb~GNSWVpX3A@63XoG~w4-ZQhhI26ecl?#)z42kfsup(aovgnYOxISb&+tu9GThc*b(HrDvBn-R8eO_#%<vkAxz@H&A^sM~?@GWCd(_lK4wnKtdzdd^EG2$7?<r(9z@#YbB@3S^sS#iTi"""
    r"""58=vbrviU>B5`1%R49n324r<AjrR-nkv?K54~eDFc%lnKF}q_=a-rz2Q@=Zt@Mv5ZcY*bMxiEIKINU)kh!Z^4=LHcq%6K(TJvOKFRNrt<AerEy-=_7Gh?L=sw=uf>HwudBS#^_$O-LF)Tdn$*;C@?Rro2EOB+o$!w{k^)mN{?9&H@L4yWM&ugOqFu?lK791Tt(&tz&d-odg38=Ibd!e1All>hDu!4_5d*@<aTyji2~B-+FLJv>|u%;q?RXqq%i{2l}FFJ{Df5^zo8HOp~y&pONE;+N%`q()Se|YSYu4Jv9$JG|~j1@l_67mpX)oj6d3D)7DzYQqpaf&uvi~3QRvy19CP$J=tHk!V?(vzbEM+UivFt#6VU8UpN(VEKenaG3tzBc19mT2{JDvw0~$hbQR$J%CzTdM%X;VIG^IGYhW9F(D!65%HCJE$A=8in)%v1aRa;Bt7D<b=}<{4!AU_Vn=o#MsvVvn_1_=Ne3NK+JDtzp==y-;(BR^7`R)B~?kjd7VEsCdtZnZMz(M?4I5^dr0c5rBM`45$k)8%O7#sivmC>O+K->aHL0$RDj7d<M@n`X-@OP|9=mud7uqy^V%EF5Q;S1Ofr(!Gwh4jT1NP7fmx8Li>q{3kjP@vg31PDmDA9*cM_Viwp?T&$KQHU1pc-QeP_*~cskplh@Q6_>H!dqU#`%p)gb)tJIW`wgw?<a&0pGk8omrFD`u2BkX%gj;;@N9jwGWx34NKiXwEs$sE+9q$yX8=aCJrOe3p$JBTIDq(?|Gdje0!23V{=BO`;K`oQDg^xfHiHfA1V7Cuz{^yN)KOhLxd_c1uy@NpC%qH5!ubAZjmOdfwY?ud)0I{2{O@;t0E;sG#y9&ae(?#keyqPs(9Z)Ph`R{O*_5X${MIlxYnNLlXdadYP8uQwFG-m-NV>yvwyjM>U^gMYIZxzS%kSLWy-6}g6$7Y4KHUU~yK+kg$E|cbC*r3l;Ic8ndaeH&_oNXkWVag9EKM$hW&dEF29#uh!Po|u%;T{?zcdg2?<aF%j@v>c_gTfr@5{JJ%cUI-UXJsSWpJsRk8UZs>H)0BWCo1UafRr4LF&3@^5@pmd^X)s%`l@Z4%VW5Q48?9c`)m+?%|g|v(4U*-`T4^kg$!haq`$5smh0vh}S#qQ}2h!UZ=IBIO;L>MN{zdHP3d2dX?sBl{|k5u2&8x3&+{Fp3;}_JyIZ|W?=l561JL0Xbiz49=tWMiI^`HxQ>AtfhN3NkT})LL5HDRH8O}w%__w8KWZnjZ+TFCy<H!}Qi9|anE=x}1oy#yQD%RIc{JWUi+h3gR$xq<!TJtz1v_MxS2g3lsDd|A!L9FEH{i{rF^mst9T_n!gou@wg+t?x{K=LkgtCtA6Hg(R+~GKU=^9W`;PSr3bc(_ePd?=CXoy!2fg&@7LJ#mis7r;oz&IP$vnT+z+q}$gkj%iABQ{HlprD1UNe>q7>)J<N6NufsRTB!?P}&Bx&ajg%q;kREj}|55IUP2VdRVY@)LE6#V1SuV82h>kHWX*adPQ}je90!=PPxyEsR)UkJj(bwWeKa|@&%e%w1E3p7!{}i32lIC8SW1GqPoXRXvjK7buQl(-?&r9FFvEY;7rqjdML9lcatCB7d~#kT9`_82v+XP(tel7Awrk$buo(~!B=vbS=@;qKdy*NyI{B<sM6=xl0Qda<sVh5KdA*^Z3W4K3FsUC!a(DilZ&@)5tjpr_R>j`T?7;9N4~!$L1yk6ZeSX~cYOkglnbuHx*`95dyZk>$MpFy=fa(IAydSMg9UNe6!RStP`wFN1XMJ$L6QPiwILVg{?6SZ1O8+^5_xy{6nkmrBLe%0O?@d22YP5D@QTy#JA^$~m??Z5Pz)@;H~cgjj(ivO@hFjcZRZa)zhV69Zt46H9;TXubika^1kzc(c@_ZvoTPf$ANMdvYFT*c_6FKDE=JWk94&V@IZVe!)cHYNN8Omxy;VlVeLB$b0nsRYck>NJPUZu)lCawRgax?rc-%Pk7K-MIPt99lKX8N|GROCZ"""
    r"""6>ZE{3?O?DR+W(md%M#3nRM%xK2)-b17@7m)xxAnH4|7!64}iNUpbr{{MeTG<K0iU%wDwpOWc6_EdL5`Y3>_*?~Tl%ChNDr)zN7DAI(-KQz2)W_u;vw+e?$_1H4SH<3{rGqM33veWEh`L<jjoEd(Df!u>G!d3)OYQ~IF-<{3cKnT$9kyU`z}vN1vU<X^O$(W#<@a2~&Vfi@lJKm5nP{i_l3KmPrnwTl1#kN;zHBUmK<->r=n^IxrvC)6ZKki+`lv^H|%f7{w9DX;6r{SU2;s4}KD&;i}zcp3@7^F>fxV!RIt$lq_B*mGk&zv@bNWMkh^lyKYlIPfngL1P!oD}mI5(_GlVl+mU&pyL2E@|yX+4S5U>;6%BNrj3vjb8&)Umvy`Xh)2yoU~`=|hfqh1%f7cupm$^984FcX=Z|u!%cnvifjS{aD}z$^3Q3Qi=(;kd5MlV`=~;z7h^dc$ptDfzu%UQ2J_7*3@9Y+z2jfNAOQjzTiXJweKX&*%4jvCeE%ymoLcI$eaA--&V2Q-R6-NotRNDeDX(6$+GiZU#ED#X-be&t&x3ncy_rZTEZ#jqXbhErUK!raR*%|L9pnCMT>B)R=G{ODXEPVNUa$C)pwI?R+$oKCi4uu*l^)X5;q%5#utP`*p_@3woIACiDx~aD2+#>tTHwa&;3XE<1376LtDL{fQYl7D6FL%CfMi9Lsm%7#%D^L=LKzl)-ZxD5PWi4k8v!#yvoPtbk@$8_S;|21~0on<RFPlZvG>Z06fzr|6Th$6XNUzTwOKGUXVtzyl$g15Qdvkk)a&qX(5^C=XU}+Eq@6O8VO+@lR?K`*>@^}*X{-uoHKU!*xxNQx6Ha;ue=Sog5$Ee4^4f4~D){1wa+8$$l^mpZbr%$-gVaS`ThyY)%JH^eAHKD+RlwT?oSn|*!7(PLf!sC3pm_5@^q@wfnOXGmrUGJ6!Y4`PhN!2TH#Y@r=JJav<g%$>;?up!|Z4<ZpTS(vJ{njiUVGGbf1yt`}_iV)1>jyYB_!8XEA9sOBw1P^+K}U+6!;PBBb&8@q8pu%N5`p6ZQev54eeh`p!3;>SL{9nh)3j?~6l?90K}Y5ml=$&Pxv0h&{mJLLK=8z?mDLG!YRTep9A^sm{6W<k)JJ`3U&}w5;)U7#<Ap9T2Y?}CP+9ft;?;FP;DkU=I6+m;lpXJVCEsoaJu$Q<(z3`42IeIZ2;)QY=PoPdvV1fQkZx{U+l(#vOE9nrRlkE_s|ATnQm+xJMx)7*f0R<&VeG`FtU1_q+t{m?p#<QLES)CxKEBBG>m(PfWC1mZeKd4sX-s-5mn*B_=df)<sa_W=akB`6`da|e=J6_H`N6+gLzu9k`=-=SwW}IQLx67+z`_ZLht}1r@cv{bNz&drinOEfv(00hA${vvv`x){&rwhH8JPX8Dixldmyu;GCpc;O{YM-Yb6uZ;%Ako6?N|UnL66S*lnGwJbciCT`xP|qdu1o|;B#px3r<OLU->lggS$)(!k$<U&=%mV&?#FCe}2asWMk+Ie^W7i##{Az-00#0_GgCcuZt?~eeu!8E_;@5&>d~X=t@A-oyHyBRY2Qlr%TlIn|z*+6#fyTo+QtEVFd|~WaZQ0KDZk-B9)V|;NhVH;9ru!qaeWo=*S(|O<-M+z^O(-^AvN`HOs#3`y3<sQaH&j406AbpG7x=jH`a_Lj2AT79-4D|CS#5|H3bX{@P72ILKc}E4tXw;p2|)%W@1lxGG8?R8D&v8|#hW0K!d23Ec?13?E=n3l_iZUnCzsh}ZKiT-=_3_#*m8zYFF~735}w(4-1)E7dilD}+l+4UMv^v)r^w{r-~m-X3>Y`a+1WJ#hQDE};AZR1)ybIl==eEm6&_zu$kD_kq?uctadw6h)xjW(7m|XoP!@(f6=ilPV}FS<q^QCdRwAd?Kh2eHR(rJ}``?;6<!7d$e3p1+^^S+lSr1Kr9xFk*{7YbXk4*V+SWUEas=JhqBS7VN9s3T6toBh&Nbe$YD$0&2OR<(c>#B^(KmLCK@Ly3!2eu"""
    r"""^VZ8rHhhsj;k#?!Mr3C(i-k@I#w#n)KaSoVD>w;{z-g->xE;9nUHdG<aLBB}A4E~>7sQKA!#sC^|NDc$|58fK<%`@+NG)W8w7wCx4oc0f!Ng>$WAf_j;P`+_ptk3vo2rq5U91I-@cbz^1mVU|lZ4fo$KT_x)li)Q)t?(p!fTKptHggcFha<nZ{YJtCg}b^(6X40!;n+8&t@=QZZ8i-urxFqh7%PYh6jCu^`@d8PCNr?8pzZ&G42oe<+l<=Xh;?*hF5xbl6Z&*^<CG#AMUNN6cux-zotl#yiPd)h{Y>XF@(3<5EyJ#@SCNyf<~4Ac9*RihGCzOQUIK>L54rXQ(u4JglL(P?I0Jo2gpVPL}G)=pOLd0jf=gB^REw=!cpihP?7nW>hQ9O#EQ)u{Kn@y?fSMigfDi4LG!-ng#xTP$ek;l`*r|roRl~J9jI~>OxUajJ!`#yQ)<)nR|nn$lA6nEykSR70<OfHVhYwT<6S2x7kUxF_N{<S12{X^DfR2{al{K_1uB5=JapOAOy<M2KF$K>&l&*(XUm44p|<X#Q9ssJyICk3T4zzu8N{Hx?yt`mD8tkbK;Y{;@zm_&nh8!}?PpiyzM-KT?X@y#ra~~~c-Q<lcnrVtCq|#`F!%IAU#j$$__h1Rs<M<#0Dkjo27xsOC-F+~8v>YEI8QgwHmrIZ<!}6EWRJ|W83*_<jPQf-0m>loHh)v-BG9Td(251w#QU-cz+GQH;cfyCdESlMzR~`6r*CRiHQ0hZBh<r(jU`e(GMr!3Ck^SpKLrahgLUi9RLi>4mawF!)>Gm1tKWbbR?4{SHyoYyjjo^p!e_n0mQF~7X!a8scvPUT^0)C&feA*|d#<v}^|+yv0iI<tz=5dG_CPrP@)!#l<em$Ttbrhl6E-y{pD1|UjtgE2cxjmUSpj`MyM1mM$M3@v>SR9?n!a3_CgO>}u?AtlU9(s><f#M8-A+`7fsQcZs>EpldjYcXdL6zI`f3fy0gbP^qg95%ll|8n1FIC2Wcnck@*vF)p6;5v4oQpt2WbFef(`CXT0bVraIk0T@`|q9_z+)pVS`(pe!p?Jh6faJeWV@9n-^arKobN5uDlyJ=wxM3TXx?-m~_^cu0xe9<ZOnpX4nh{!rE-Fyn9qvj@ah$w;vO5a`cwYhrV;`eXNrXN!$9`SAj+MuUk;)3(7tTrG%OJvPZCl-`*BKS>;AvUoH5l1MEwae!0*XDxF|`xM}VK$%P6Qyx-snl>TUKgfw<E7p7MDo0xlOywd~8@wT}-9~tYZ<wIcOL7ntN$(0{~+3XW;kxO}sP{bLP6}*x9iLb^JAnhXN2$NPrNLVo}UVJ~oUg-*I`*O4&H{Q3F!8YE|R{D$*2g<mabZ&HhfOAnHIT?Z<^k(u_Q0=1yKj8ftW%e%fAQnMRo<V%>4VZ}s?5S+0H%+C?Ln}(_MkG(G{oSszw-lVBGAo=KSCcW0_HOc9ST$$0WHqo-^@Dpv{!PLM@s!6e3_a<q;E1*vj@%rjJ4azbIC>BS05CpV!c2fxo(s(TCZmD#Ct;)b+Dhdv-QDOCbvP!X{Q23nJ!2DScBTQ?3=E2DIX`%jZEPygxDQRLBPwk7lJ(pdfWBXxk4_t$4RT`;6j+u3ZUWThAEsD#<M;<Y4|Yid*T8{=sSU*lGMh9&dE#Wqd;x*y0f$#91^xrt*5yoDnV`Hb2>Z2>UAUcbooQtQ9}^<zLEdNQDkSf_8^Sh$fwzOE%+n0Qzlpq>MA|1X-D=taj{T*Q8EbhsAHY<-P+e{<bN@kMCW2S^mw!6VNS+OiYp)ZH=K|<fOA2l7uN-xK)OlPtwcthyl7}5c**#gY+gMXQu)2|wrnv2|7FDRc_sLNif$kFAi`ZIhsIWv_NF%a`7kT)ld_6gKMxj+jjJdUmQ7JaVUr(se;K<RvNy8mj>c+@D;C|3nmOuX%?`GsR0j27h0^dSg7oI=?p3J%9$iRE15Uph&fCZ2_B5gku!s1uQW0Gf#gln=5Wq;+o(sT9m(i0CW(xb?F%_t>bKn$FTgq6E-"""
    r"""ChMij_YQ3g(Do;(`Uh4`X9}|4ovW(pId?0uSW)r1Lor6<Mk6H(B>{Npqb~{Y8`wjnhzxceEo?3c*l5q*BmN30`2%S$h~BZ@rysBR)X7oF14%A}yS#O(h@c^21%R-6Q%n_M7!*pyRt$FhDrSA=$EExczrl4~kWp;;@9QU~fFtZmQ3N75vvc4<w}D5aky`MnE^+j`DJ~NVESTTp_G!Uj5(c-R?&1wgV;!)Y<RK5AnRi9do!mQXllLA^{o;+ih~tKg6&o3O1Njk~)vd2`T`*wZU`Tc0!`bj9PK4t-w$QW;H4z#)eO`8ICq!5C3ZOnuU(#OMND*jye}9a|X`<~$T(km-MYm2y9yDT0y%nBs0cTvI+5p-Oqm9HLbbdkY0lq$H8rl#AfaQ)-gLO>bV~l!1XBIg9B$RR|mV1=Z$rP^#1ipO0aD7G1)0GIIv)6kb02b%^17)U-9h<;-Urs{@k~VhS)Mc6%0W;p_#zL4$+iuYa`7>P5p&seuAu~g-b+00Pw;6!!;^|TY^ZHIJi9`osj6Obw*DM^=U310FtS3=ZLfv;fq#KGG2~F}nhusd0KjGUGBrg6wp~1Iv-00T7O{lumm6&Y$O@iVm&>c-2+7+VulTj=KE5q(>0{UVx>w*ZNa%+5|$s0#SXmVod2@@>CU<PK8T9ytk($(O;U6D`v1znTkNhmJ#0g#y)3SSMIN;~mqcg6akhYu+%185wX@b$YV^wT!Mxq`o9=mqJsmo)o0Pg}w)Wq6x$stLciXD~201t#_l^!@a~=v^-s`p1VNtkaGvY0zk=&*8zx5h^Oc&lg^qzVZ%St+*E`X67ZJ5&C~LUUvbOxmKSS5t5-_V&EV@t?on)K3GF2TlV@5^SKWTE$3@;N0R$~qoKI>e7Xmn&tRz-9AFsJ1Jvtm`$*o21^lv7O+xF=ru5A2Rt|ativYHOBf&tF4SlZV#xYD<mt6NQ+RqQZ;D(%h0uYtUsFwWO<K_I^(D>Le1CeL4?>MM2^!th6>~_!b8=W-iOoJ2XsUcQ&t^18F^Wo;+fcCvYJ0<8I@M@?R%Re~_0^i3DBwuz8w}7QqU?GqKTNA)5zzO2J)XNIZEA1Z%ZCEg@g|2oeYmsCu{z}3Rkb!^oSQ2#l-kCV4x3CSPTmWkJ!R-K~;=2|WuoyLW&{~_*MT0xm)zx>5J)AlO3P0@=y0<xxB>!4v2M<V%b}jLF0hWWpI~3X^Bch!&*jfb%^<mKRL^Dj0$cBM!=A9rRYeLHywQTNh4l*yFB7#)?s_7SK3o-T2^LI4I<$Od+g}lsB4=)r4L*^u>#wyZnbqb+4(ggXY9Z1nx(f5^kTAIL*>mFho*b|y5GrQIGUaTj0`d^b;+~tW>M{)HzP1!Mii@#wHH@Vyis>6OAx67+;KjDsbvT7o>KYg$}^`oPf3v~K0?3kQQ{7fO^ulTlBKx<IL(;XlabbC>NjG8&E{8^O)rAe}UD9`d2NrBMC;pJ}~&<f_RhrG7a-sqZzvMsO>Hb6)CJP|$aptVou9wu}pCWEEb1P3@M`o!>}YJ_5R4{&CUXOn`Z<u*gbHW={IX@lgUUBgu}JlT*A^ZJQB$@O-2VAJ;@0t5tkG^U(ohC0aDN+446F6<P_UC*%rcseJ!xF3Vdek@)6;7}-4>DsNPz;p?BK^pm3P=130z^iA8$7Da+UR!wA02>co%>xhZK@e1BA?c26VtsV@X5`+mEk*~*)b})YttZKXge0Mz0@E~tpp`?vt1rn=P)khT^#SnULoW|Jt!IKlW}E<bWUB`zWx@R_t%Hh<HGL>h?#zL&P8Cq^eL(`e)+@nS5&(vRyTt46XFy9-#D0KUy!T{w&emGHtoB(0cj-h&u))o*tH7wrE*lx_-_LNL8ijT9XLi*A<UUovYx<^KjL%66c#EmmIt3&O0lO5ucQR@cxMM(x>h{W0nF9{=P<BL$QXHJ?Zv?7mAHbpe)HWDxRtoA=oJM>7E;qos@<EZH4p)OUt)byF*f-XT(E2`j=&yyg_yfwEZ}9?^nK$pC_mHc4`;u>jMt;c9"""
    r"""rCwOcj~zJP*i;*!Bcha#W4B=8`4P{Zp@9+8{i~T#q@YlWGy3iO&BXhL`XseD(9(0KND_$Jdo%VV!-tUA?leGaFmwtzufF0{xX0=4qzx|WeaNIH_vJhRgtb_tqmPeI06nRXHZ2V$b3Yua;S#hk4?p@{7a22n=QCS$hi5}#@_9t;mVx2k0#ssnz(u())6EknePCn_?#4N^aZw+%jSPqb!JTZ`wfiuqg_AF2#ehA;^{HJ+pLLGvACxAZ6(jSIe)tJxJ?V(>eZb;NlgGq^yn6Tez8)S{B|L!Iv0y!SI+$7DePI_I<`UFUP|!tphP_wNb=;&%0e*C8fhZ6f#$H?Xs?xO;pik#~!KO<~ei9%`#&>Tw6gZtD5jm~ORNgOpyM90cL2G5yf!yV*&_NSn3I$|i`1}L(tiST{6wTR|Nk@KEr2c^gyJN$WsTaCRg^t7zg9}pvZo@UYY0FNlPKH3_IP8WKu;cLTm`?<5;(15KsUfKT2!+;=7FC*Z+M!sTyGd*ja;9jQ`bAV616~P!Tg}dSxY+sx$YXIBjkt<Rdwn-M7Sk-DR=_I*Fcihe8Hn>VU;5CK_(vRUzK@bA{j&C{^7a}nH65Ts*8&XS{=}GjroSV|Q&hkg@;UA%7JNZlr#C>h1zCU&ALNQM-yI%yf4>k*t_#Tq0^HMGC)vKVz2#2|U2&TWH7`=QBIi8vXPtT=yti`^O2-X+?bgS{wr`8^nF8PO4qgzHjGmR6g4NXa-Utf$bL3lhlMUH%ea#|`4IdrUM|SEMxjm2<COrnPZec6i@Pm>mA?MGe;eg8}L^-9|OY;U;>yaaIT?4o#%F7RiLxvqFPEI_<^b8Q!v&%TDo>cw0x6n7t+OCab&>MRTT`A<qNzp?1-_a8hkgP&>GarQAeRE&(%?#0%SJyGQV`gl8?!)f`O<5GHU^4S8A}eCv>B>AHVdfJtd0WBANi!Y~OsB{A4hepEcmwlz$%joEGC+PU7$L=H#z5zK)!-8p-%)pZfUZ{&H|Ef%LTw9~q|#c`WD{6w(x3x>dDyDi4R|7m(OS+X=Q2CSKw6<eQ|P3f$ieFXNMm|t&w?$W7(|3|AJ0)B^8rBNW*9jefun_9f33ybZZ`slG&;O#LN)>f1<rne&cZSf_m1ZZpK@jL6XSkYT#T&6m64>H@doaapE`v`&%9MgaA*}S_$EGgXf1nY<IlTB{{5;U8^#Y*4>gGr{dp=po0%+8=Q$25trn~UD79txb0~TR%4|`9N#$&4@+uTNm7h|B&RE-vh4rPp6o-&7&VZdCXwTFQ1~!7bqpW?eM($hadJWrTTdw9$E6A=R*^1c299KhaR4?O#L;{Wk#&SdgOY-+6+Pw({hkDq-(FWB}7>yTuMM^X(4p|+5TFiCo3B1{i*9H3|DrgNaq$2HaXFDE^$be2VS%zA`_XoOEC1HZgXlU27JI{iM$v@_~8cOg6D3Y_~EL-GrhGHot>zx1mjBxHsSf;7G?`Y`rY@5&lBMJBR+{8YeLTA2pJ+vV>`xczA?g~_?r^S_3AYB*fj<9(&U&Y1<#0y7poNh3>U~nL!L!%9iAkxIJU*u4~fc=9m#$rF9_fdJoVm785v%U;^drK_TPCQ<>mIDM@^8}ti{`#m^Gdv$K6PA*;{?ID+pv5n9su_)Q?qlLZTZ|ZhErzB!TK>swiv{b8XTf4f4rJ(J{J|wo{MNucBSF%&r+W1~8wAMJ{Jh`Fcm1YgZ>0oDgGcgHQUa7$@X)IGpM0IkqM}$9ML)=apfoZ>L6Js~9%dk|v`Q;qAN&14)T{=Tl^Ka}?>T#~RmJv3%-rtm1PYpum2H*GxEZqDe|8M^P|o3DHe=MH*!xXE6|;{gzIu6AjM|Tv<7MK?UZ2wo7AGw&Q$)M_pz>i~@N~24RgGTR3rZE_BZ>ZRd~$t0#Y^+$&j^o*a&aI0J9T}8u6g?)<Zw+^)O=6(*ZJ@}{#M#oZy#l&@gL?juQLEvU`}<pO0KTc#GJU|)f5+R1wJv{l)oOaO~GMa3Hq?Ob*;`4AyN75iRSp-lyVDFgs+JC"""
    r""">-FPKl6=45ivd}A)oDRt=T>T4Ka^)z#Z&K=m9xA<0$$-NZ-Pt&$yn8k=Pe-)pNtjBBZ8-4RG$<equ%D|(CH^L`?oUcc(k;S7F8eO2&;HVgk;#`BJPn*y;D=$jgPGrGn|k-ZduG+?Js*P588oTy05E`Bp^WKI`)TgBGW`abI0kaAEO_uziBvDPRThacXq_crMCh$yo_!&ssRMFNf0md5Jy)|wG=s)0v$W;a(8p5E5seoeK+a-0bC*T`YZd$S#|9@S_3m2rX~9}y4&~(qW;8l!S?YRm^>UfkA3P!bR}*{j}7#YDRGUKF?(u~kj$5FBRO_G&EFyWy??K@2<=A_%TR>c@zd>YyXTzW7-S8{osi<fo_@ECZ?S`TD_J|^z<YAd!9*xZ{G#c6w*yit`qRTG`wrKAvq3C0b}4;jYNhrMe&2#k`7&O^4@pu0bFK1TYTw6axp?GU1{#_Io%jCw%0LFpaqX|(?yGV8raUrxcz`j;MfJnGd4Q|{(cgTSwG310ee<ThuF#9Qe;a2WVmUsADcj()$6jCs+F67L@|b*e$(`MMInMoEu*-Td-yoEW*1hL!+v&>^jWW9r{Q+p0Ys)xJODqjt)}$jmNLw`EXhj3Dp(d6uRpS)&gT#hg!@p^{6Eg9#yPt2UF=x+)U%n=mKGJe6-eP>_K7^u?H8;&KtIJrBr9R>=J1#EO`DnX6o7~Pr`qD2IBLa5u8It?&#y2VLmE*BhPd~tz?Q1aZv0l@*H!XtaEj<@|7c`qJe%*(4(XDRp-v?a4`BSiocNossH+5c(QexnJg&gwImzT$xQlpq4w6Ot#``(QZQ19UY_@?wXJpguza%CbyGn}5-*4)HpZw`;QVij*TG|TmjNIbU-L9sz>M|?8T<y8Y2a<$VuM=0EjkC#jo8t?RN&58I$1tS`ga0!xNI8ef6lOa|+?<cv&4*06x&(beTwc|w>OS!z=#6ybP$^CUz%s2S6cgK&8Cpm#gOe8Gut~yHD8^4fVkH(Z-gZnp==RHI9>24Xr8p6?QjtrWum&q|k7c5;Lre8qFB|NL$ud#2cAbU?oC7(NKA8T8qKazISf|U?f=2s62!aRO<S1bU`KiXTGs{16|<2%Y9@kQTzQjv(;skirQ^Z!5B6Qw5fSNF4gdc0%2sSnS&ThuwkX=#}7uk>4_!h4m5+g4vMCXdzkGrUA|_Jq9icv@R!Gvz36Dv*y9roLd+DR^`cK5v9;z3wwq2jCIZE5hbfW81NE%a?jAr=SmcZD)VimO3xBsp0thuxW0)C*o(VP{xrwzg)RK;jjDG>1jW2Zw%H-_N0o7aRGNZ+Uu!g>^s>?f1j0<Udhs_p>XHMXlEiRncnP*m!;`OzAq0UOrJ^}{{+m&HVxI%f=EyGMOrS>cZXl_=;L;6;rMj#g%Oqvk!HK%aiBlr(+sE+7=gM}V9t;W(6PL@_UlJ8_(5L;@kfs7!g}|>sIvcyN-E8_^x+@)0j@-Y)HE2APJdS-v3$&{fWZHO*6f{xG#(6t+OaSWu|lN-f9t*xzsvf^?>BZQB2ML5RND{ylKyqidb`XnUdZS_Hanl%j`W{$V?92IRNd&>91Dx>f>M4oaV(j{E(V<oDRqnAtyTBku(I@FP$#KUIF!tR$Z6uI7Oxf<wAX~>bYm2*gm1lhp7(O_l)vG%I<zgdtwGcDZED(b2@ON!ITKckD!{fIb?8iy3ao3mdp$9n&Uqv>adWVmW&9MD#hTz_jC0_=d|SC<TtG}ypJ%P}490HQ#pb?w0fuJkp8ln<KR#6=^=dCX0J%PR7}vt}#!Mzt?#>nNEqET?3uRvA>(%bd__@TS^h@v#Xc7tk@;4WepXPks6>gnv7P?Q*H@XrME|KSB;-*72KaLSaZP~fkIntcajC@*=06Ao?h-4vMd0qJAKU|TPwEy<;_LrH?gXi^&vB3@_Mw?m(=0di6!!8>2p{R?3KeVtNpm0-`q(ztuk7lI2Lu7d?mw`JA#uJvmlf|V}7J2zTDkqRhZ@k_$6hb!CR&j)Y?xyCDTVpwW>I>sc|B)|*"""
    r"""%blmgU}}W2i-58mjznsI{@&jC>KKu{E8FXj0-hZTLBvA_6=f#s>!}AtXnwb@Sf6IvKlHA{$3$Qjmg{R?I2Dau2_QJDR6>rLcc60uG%{xo#nne8V4o4ry}zP<Zr@jzEOs@^hBe(%A^C!@N>Z#>d{iu@aFd($>3+%&tZWxo7xPfJHiTjODKxkgvbf*sYpiHQoAzjRm<_Y)tW;}SecpMR9O_dWK}p%iDl9NSj;`tBxWCJnUV=H%^@9@)ASmT9{ynWBBa$BYs^-!4T^97Z=4Bz#&9xvd<&Q<7dnov+$(L78a{ljvB@SMR_^f`2^5UQHb~I6Th9681;BQl~JvrX5^DmjKP{&)aW<46BW_YcF(H$bl5SReI(Oy`u(y!1@U7%%is^8+dNH|ncm**jDUmLx<_dh|hq@+HcdajQQK$I41j@ftKLi*HINX74;#rcyLOyq)4q7l}~`Tm|tcgLH2`lZBZu1|!z<|B+R*WW9hl5dw8{aPuiDn7rte_66g6w1K5h1;SCMR9}qfbdn0J$IL~u~f4NIsoJfE7XYJyY`yoU_OX=_M4ETk$A_pCAui$izi>o@Jmei@}AXmN)|hX_ImtXhS*v;L0mz6Ro*1u6>qQb>gb(4988p;#Veee8l;3M<x3oFX;WK@VZv%%PE_eRG*!NxNDxa+m424hjc@Z{moxNIg;20sD(Re2d({9FZDhh9d;@S0!wCC%09%#21Tgq%+_l9V<uEw0JBhOqT{9?&!sjl=g9TB`uXVX^?_E-OdaOa2H+9N@b9Q&xHkrS}{>ikky$9Qqfv+NeS)~ygyFeW&2P?HKpB=~*g?_$GQs7aYdvnQHnzHZ51tI_kh526Y7Y5Az#|ZG-^?{|&{ib8M5O^G1ZUrlg?>IO<LDwJWn!3$cNrT5XUfWN9nnRl*gH(nPahK`OjQL0;|A^vJIzBQM9c3C#xvD|>Ftsi%+)&F|zF<N(GFkY+K;vq@E;)BcCTp1wp5Fcq8}U^WdS!#?Zv#>hXH%DlEai08D||-#nO|y=x>XNB&#q#+!jjzt_XI`E>$rf#{ci1J58%o(Y!oCl29ZT~;{C^Cm`3(oDYv8BNm66?Hz~jGNc1^z2O-Z&IWKPbAm6|DWikls(+jtv<hP^ddt-(4hXgp^>g2CBKeb5Of3(2g&zfMszYaBtzZ5L>Y<IE4R89P0zYJvNEZnFi%3n|r;qZF(%n!Ef5+DTyVF$}g!7QHNRqkA+!UGWFeIT4Iyvz|cyUPzWFfuP>tKS6yAdH9+r7Dvy{Gm#xNBiRiI}R?HfN>!iDgktqo<2_?{sE69QK*h0yCL-ADXdPZ@%yghL6hnXwj5m6s;%?Awd02?xj<Z-<ddt;@6J0iby%G2a>wDSFgJJE1ZrF6QO?><4Drc+R_+f5mV94?{s*Gp2gQ3UCe`?TK%HT%1r%cOz6M+T!Ojt&)AraXFQ*mF^|$Td*d1d-&XxY?&$BY#zSc%H(lX5Q`;PgO)w?^L)B|q4%Zz$+Zejf(%4?K0%P}g+dVYT)XD9cKMLnJ!@rn!f0fuNdb4~4<54N)jVB2zrWG|>T7|!wWkkSta|ALX;f^K6!I03TtaKJRofC>O8e04qH2MXa}cD{HY`?NoQhRc)Vw0$MrhTgGmuKh+=-J*Vb6&$4>HPO^YP*1|>i4pFYBhK~yW;urxZHD}e+|gjMm|DRb3OSf^)1$C$nR<L0XD}c~;0q!y33gup6MIFhvcp{2WQVE764%Y+h``q=t8O<w0R)cPAPxD*CprkCn*qJU=V-GkXRR^9Uk?j1vmzV%0RCCv7ZJ)rEfg7?!WbDp)*Kx9fZ}9tC#COkgXSY3n(WUfv*Z#)|AQ&1*tr}ovesygBU~EP!ErRKC^q!eoHGvXVC_OGa=)*HlzN-e;d9FTdYPa?Cq?dD7oQ*-?((%Rr_<5T)AM(Wi)Y-hN@hB4!e$>j(&x>_cu;U?Ks#KF%k(ZiYl1eBKDkjV=!MNrFhs<tfUJeaYEE|=Qe41~uEWN@PvqnD6mu#RcA?O00Cd9UBeu;L!U3Ct"""
    r"""<>knpl>_j0<KLGH1TTG|;;A$9Idjh`Jwq<oKf&@*Pp{b{!J8Bw^N!xGpOOylOYFX7D46g3TH6pU1aIIe{C;1uWF;D>zoTb;0+}+&8(?d-Jx|&^nW#YK-@V--el+;3g~sxcNyu0!(Hze}XaN^_0O0a(MSocyrSg7GnnSH;>f?x*Z;S3MB++fHJVS_C!9g>_xuU_LH)F|*eW-o-Moiv6SwjX(6~luHT)+IFMl?$vL(@oy8-57H<<<qp?X17q)X@waeip85$`fH}%%WJMKB;&16%puXN>AfSnH0R!6PG=Q^sbawP!M1CG7e_r^M-hWm2WMUpat8hFLrnNe5pJ^3%|cstr0ubf?qqGHSLUpO!sV1u#uucBgL$Bzc6JuMO5v4<*fspeZM82V1J**>U5oJ`<lgQBCyunUfxOUKNl+G2a7YV!|>zOUSBcNeU)W|^u!4rzhjI{(ezX?3s4T98#G^<&|SWJ^&ktEryxIgN4eTn2i1hsoIIAnL8Q$^H$SCY>0)tHqnjvAQS<zfE}D(9pbcu_4xxF#N96QKQdBn_`Iq01*_%Ie#4tU0;tVKj$fD?1V?aCu8athfxe?WUoXDf@>(Xhxil=GmNO66hX$L1!$GN`EAm+7lavA2i-<`>*T1cte<l+{)my;P?l?PS7&pX!OBqd(<q6z==dd^zS4jA?_Ir@2dqi1<te8?KBc)Pz``mw%zEO1s6lcMl*50>E#kX9P)6z|C6bTOVVg`Ij7KH5@w(lKsf*w+atu$mps)O@aXf8fgc%bsUavu^~7R?_wi3Gw}xYI1TY#pxsGELDromid}PtUGgP<WH}|y_90*_hREjyT&220tF7fJ3oO_LtaiHY$H~gOW~D2mAxSX#AE7m9gb(xt26^hrpH6bNp=e>wa9<SZW&kRoE}%I$J-)MM0;yLp;Bp$kT+@MUR4xd1M3ZTtJPOf!^w&_eRMkaw5MC`vquCpZpTSrlqe?$RlQp0A`vxxE8a!no&P14QB<GZ?Rn;KZjp<==z_PbbzrU>?P_!Nh0$*MZhrm{i*F6k_<=I=$0Jccj)ErNa*cL=wlCZXn&H0<za>tD6ph4>!FE8{8d~T1)y<bI!VUF;k0j#kAW|{5&bKvm#j7r~_o@LtRi1Ao_1kUM{!CE1qff?%`2AwmSIswfN+L3^&gt$CzEf{XH3beGasy`Jm$K$B@}OaR;_RAj6xMh8y#WZsJ6#LQ5PS8mE9*WMkhH;tJ$is>0x|{S?rzx{O8|-T;qJHn3xbrmVUB(^Qd|@|CQwCa79u8-3cMOVsa<)AP1jAQKu>q>tM|Nsw)|QRp{f~<2aFQ)dDAuhR<=RqXDiv@0+MOJIJ+o6a1WKES&tFaBY=H9)TbL81leDTyL3J3(qv_uxt#Yje08T${{8xF1Po1W)$y~kj~}zU9bh}~AFX&>h_ZD=e%-HBbKM8QeJD={uv!i&8}%!=1M`Eg0d?W4Y8^cZEI?`M9;j`sQJLZD*~>f8x}ix*P4W47+l?&m&-d&yfXxi`*80BnI|<y;2*10yMN~7li_-+<vuxZ}ZuM=KI^eUz@aY#I06{Z+dMmrP(?JcS+O<bRGeusD8}=VyqkXfHeC%%ck@zV*$?1!E&%5=moOH1$hY<x!R3@TN`tHs2vp&HOW1d~_#p=z=B3kRvm8DMv<bM0mIHA02^}oZ`(xnRIy>%YP%}ey#4Pu~kYRZ}&VmRI5Y5zcK`2)fhS=dOU4ev<Z5`_XE>O)R4bL!`Z{i0iJdmHEvIIe%J^oA#0$?Z2JZqEU}(D*OzWPj@V^+@jZ>FWGN^YQU_U8B;Kea}3PA>qCb>yPzAnqZ~yf@wT?Bc5j24!4UrJYOq_v>^j1Kp8adM9~fTIy}~`p6iqvPdD?^PU}nR1TnkQC2&kn4yJOPh#e+Esg~a8ZWQt_W5cl!q)@<$QNx<YJWl4755ESAH!Sx`@4JP2&BU35hAYhc#>h+{g%&b3oC&_<p3SK}if6K6d@so$i(WiE9{XlU8XdO}5ATp3@DPSlMB{1Q;-`F(`pW#6"""
    r"""%w(nC7y<TeDY7k$V)iTi0E3>+Qy+dXdHy!}%~Hv9u*>3uR6{SXZoGaP9;;bg=aA8-j&xE5n5av^_lN57E-==OQzHmoM*C8=c`H=I6L$|{?HI<wJA@LWq<Q8a9A>W9_~?19q#rXRtUpYC%q(ma+UN+)PQzD;jc^vYyE+m~PRe{drrJH^bHVH4;kXN<34Pboh5bWmF|ILzg5{BF5L+Z5`WZ?j5hl~r@qOlZV$QuC;Y`k>++mWO);cv0er?6mjsF#}6)-Z#zWFuP#(gxA+QP;|?wK4B!FsJlo)OlU9BhRwd_K7@_IscB&~32oLPmVjjXNi6iPi4`9+XL&N}@2&{xd}2s4xDI*}0LkTkKB)>bZ|xUZtDDgTL?Yy2EUunoPEW+q5G}4@NA330F{K_{3C2-nRqFS{Ta3UoTkJ8oNX5pc)8~UZvWN!{xO9nx6x#vKX^5VW+e%ye?CeO6%a@Fmd|I&wX0x%*j{?GaR(X2gtim)lcGf=}vny!$+h)pLuPs@f`hKxa*mHKzhrS%X(|{&f|8`_x@;d78+%MFymLm-~c+;Wpr)w-xyO%#Cbks)i;2Mz79R~x8<{|h~$79S$2F)H{-mwByGncjQjh>lq>YvH`H@PC4_LobaS|aMjAhlrYM}-RNq}3Hs7HqG%lylW2hnwYaH-wR*sJY^U*Wa^6r+`c+&&m=Ve`x6zTUFLx_4IvK5H;x@FkhpM00FNOSL+<9>dwKrFp6B8BeN$uF4jS0NCYr1=%@Lg7RoyS9x*q`vo)&o3W~N}SgmSpY@v!^5xsy?5Lawjq&iu%XrMQM+xsS&8q!u*lc7*zd_Obz(<9;x9MUOL3UaCmjbWAw1Z82+pLwA1B{7;W8LKe&jkLlPVClI5;rq=dZJ}-k0OMZ7!!i{xpa7h~9`b&C0o6O%TGhsyYH=Q0H}#I~daz?Cydc+A$kBerN524qhB1?<Dy!A5o~RJ~<>u5c7H^<ue!2lF7?rvq^D}>GO`-QJ?9EyuTvIjehzny58G$s3oN~FrEwXHCD3h#}_iZV_SXN4)Pe|8%SJwh}6X`QqL+Ol6+18V?ar$vfl0({ZdPO>~;tr`KMd2U*2_bQ=42Gt%}J}GFhNyaRToR&Bs$*U(BnO!8}SENvynugNKxA=TKaWRyJwOl&*8Aa8|G}wC++2V-Smran<v9Ab#alm<5MAA4vs@%lzfS_J!o&Sb{HbSztq&$gl8hb4lbrmt1<jMW#M(?%}Fc0DiVRRAyd22j}`*!VF6C(*3GQIrd?6-=zcA+8(;<20dt}$5|>Ao@@Fz0wn4T3r!iX9R=H%!*=>Kie3b3xOsBFd_XVYrAEU2{_`)wdH7~udx(>wl0I!MO?Yh0bMO7CgIJt?f?%E{0Q#p7<2{e_F}b<Na(+%PawH~Emfi#dsnL@qda0+tRe;Q901%*o%;m?B2h<SW3TtG&p+FF|lY9!S4^pu+Q=SgN;TcMo`63wUwJVK6{<<U)GGwG}ml?hsuic%#r_5<sHywYsiQfJA@0b}dZM!q0V861rz>ObNcfJujn7S{EsZC7c+Enu+2M=$P?lj~4&JF@DIo;!Rz$uz^+PZ2m$a}i>c5xeM1cxlogYpGS$d6E0X?!o<5x=K6nE5YN=Mf7b`h)7ma(-taklx&97gb=MI0umGPdi_mD`iP}!%XDnd4d*>xC02coO>D#5Xcnuc}ICNz;4U6>cr!q%LCY-5!V7A?{RPRHGlP9QL=D&GIHUCy7bs*YATuiq#i%66o5+r+86TAf$3K4Jx!Fi*t9XofF-Kk#bMWcW1)bs=!Vu&o2J^#bL0rwaXNhqfrW8!rwr4sNf3=INC3Fz!){}@uFc-(akYidJMl^Z$=v5VKCth%)qoyj0haIrs0I?8tpf0s%~aI5=>lc-;VA#^n;tMHMf85n>uRrl&MEfQr!%0cPh)rsZo%x`vO?`W7;=s*MeM@H3no@?LgrIF%2<sdlqgEA*hag_vfnopVHBU_(pOlRoz?A2%aWNJ0FKM*!n(w|tdGk^&^2wOV}1o=Jg3g2"""
    r"""(m6i}hM#JBq{7!n?XbkXSVTAktrS8}y(-2iMDc1mb>5W5BUx^XgAjCUuxsrrE6?x*^`+kAtB~27P%|@qJQv^KVN5_RC(L$nJkh7b%^^1xcmBFa<FXs-Xbm{%2~R(s{j!`RKKiB<J{KbeQ*eK8E})$xJ*3%sO7Y41)XBmieQd*jt@qUm`*6(5mGYlQ!-$4Sbz1(oeWX*CCkR^x(-Q*ryaM0&hV~QE?w7z!)YtoqJV;9Kk9K!Pu@NtjKp8xN=)YFMrK8AT7Elcz#DG3?sWCN7cY6KeY`s12I`!z%G9y)92S80n5+s&pY}=oaltH3O`Gw~f74^GhR1F;VA|F=Ur(o63H=eg<w>+>ISOC<YqvRM(amC)6gm|et<%Pl-`8qMLtfMCETrjORQ-4~H`(Cx^#@FeO6Mi|aPLG|Sd=n=qo19?|swZ<lZn@i3hcZy~p1;9yh==<5oOp4k$4h7b+ArG;_c{vrtQD!qtVw0#*S>-_55%FO1Lifjb2}Kl3>x6_=3M^z^XsMh`ELHaOpV%UmzL3yRU^<XMGiJ%Q*7ht+tEvgBOuL&slf6}DGzDU@81_b?@=utFZ+WRo)s?qy!9b!s5P0}8n^iGgRXFBhOHj!gD6;v>F)gQ=Ffru_|UqxxH1_jP#PhBr1uHzS0a#VprzfXun(1exsgtzGt5mS7S2d4&_@FMf*zojGW!%Z`vY)7>oLbce_!Y=Sj}X!j`2RU`9g-nI`#XI1PfxHoo>y-jq*cAo|PCbFw3^?r|H@R|20ATG5Va&$@h~|MYNk+y((HUY>Ul)s4jp;Su+O^m%{)*)N=dM-<&ThKCX|(TBs8X0>Kjito?G#xbMk3!+BpwGaV2U%Q`creCuYejrwjQwKW7xcDJGLNq#-zc^|gPk-S5mw=vpfxqJM)R(N}e%_6gRx(AxGe0X&>`fBTL+`;z*(zYMhp7W4KnoOEg{M{}C5O$~7V%xDDq72D|xnq4u5I)<?Y@N09Bic8D;xJtg5uwvDv%&b6lsSSIW}t+f$rkSo@9fof+;YpA&8ul_&`$@`!X(zb>qives4)Xs+?btqZ-zO0JERZ32xJ-PCC&{IW(8)x9nrrmpZHV$G$-RUur`;B6KphBpRKSH<o5Tg1b4Y7Ne5T0%hdUTF513fPuJIUUxNJQT#`K%@9qOw2&rK?fe2^q-_w3xfEqJyd$YUxd;FFCDN`Knam7F15e3GabUd&lOd{zpzsTA0IN={Hx+1o39^}VyzIVA&o<5a_1)VRRw`VWYN^jqZ!Myml0}$5gdms<rS7;TM?08p`$obE;OxZ6_D(0aPP-7IUq<4Pg^Wa9XN_Ye6H{BOTJ)m@gH_mXP#(l6HZnHdQ_PB^b8~5g@FX{|OHQS%ZJIFP8qlTJ)`HjnMrsA6;#sI?{Qh@~Oxw=V=_qN78!iq6a-|{=2oYn5_?5#Qt4!-b0xI1r6$7b0Py!nU^VTH5Jfj-J>Czv1!dKiLd6r7{wNOknJev}YJ|IqhtVwe0r4_{wwQJ%K*cOh$X-8yn!qY#rn7p3K1YPn=}yPx+^9k*e~k$Go8NgUr(T;PAdXHSr?MEfYh_w{(~Yma=?sq|e0{OJ8(`hBD{RsyW9r8VXz06nG=R=6fe5$faFj#B>e?>jqo4*>r>wf!&EkMk5=-fc#|)E{p$4r6idcFSq&)hHalUJuQaarC!+KAtC*f~L;8f1gd@E7jXQZ7Sv|IMKh)WHznEsR9$PY-K9hOBhq{{Q-sFILW+#s+-Gct%IcHzYmA><a+sW`S;CF!~sUat4?|cdv+EiemjFc)|LKVyVfQo8#6chd%S$^uJO2Th}&cknxprwa6SG<l@&Q!`%?Dj?J>CofnX`*DGP6~m0y+L%TkA;shl1cccF4n^pHUh@}#xR@sJi@BtxEU^{j9~4V#q{1+-ytmjf?IK42#Ln=S?aG$ii$q-<7HEds!)yL@BZ>mh2%(4eKq&h7E<X%Ya}QW9)@vRkqbVR+VfYl1a+X1e5vUXVdbc~N%Lt9ip#BhwfVHtjL}W^Ken=eKLW"""
    r"""k2eI;>W<CU_B8JmxA?(i`@8Ut7=Y=qy;&_c$qHu2<ZZu?{z<c#BMY_DsiNlNW#QzJ&KfD-#R~s{qEg``ZEjEHSKb&Op?J<1v6hm+s14_4(bmBFWzhSWZdNPGp1mBD>b3g};zF0-HTSBg;6t`zKHA$$<%SV@yW}DpqF7z14R&;M+d)`u(16$MPolPS0aOUBD2br)dE&w(LXCV05Ag6%NP<b{AGYuN>n_k0zl!`05((;-HrEQwBc5fGAr}WcXac#X{C>(Xa(M~T1!ul39*5;{2jagmxPI4SHiIwl%ZT6CwSDDum0GM^FsD=T>S{&m$1dljMI_KJ!#(SFU)94Hegy_g$0fqg0^?i#fC!p1Ma$i_pU?iDm`R8V?c-PBVs4a=!G|q=74LZ^p4A_fIhuLRA-8g;nOYM2mEeR>x>bh;8y&4Sjc$?`aN`cot$xjJrL`Ptf1HcPtVlOK?-l)po|7adaq~>H?=^1^1Do-O?u}kC02mnE4jn{QQ{SoWp=NZbnLKE^h{1c&XYPk4?){`Qd)zuysV?>H2IJyO*eE1X<nqOCr}DF;uT+_5DSUoo^*x_<)LC&}U|<Cw`VJvZxJ6Spr(wH|U@#wOZDswdMdx}6R}Q4Qdy3=rR)#+yd9KFw`~dO=8{wUHLqmUlc~T<psTT>XUs~LuuviEczlIwt-g388Q9ixiAJNj1Gaewa@d$sxD|D}$NPuQgWjz*OJvo*(xW;lq4rk#YO+kC8IKg}%?%WVZANPCIf}yi7gLkS4FRZHPqrvO;#-@jLA6V|HFkjwWz_4um6TN+2SD=|-NGhs(MZeC)nBUJ@TM^+clDQdAEJA}XI}O*73ufY7hELNTf%w3=LfIg5kAwI-BTtGIh9cID=%37b*nLkxc9y@pqFp*Oqt_b-?`IuXb@<v}{PpHPxxCXW_mx~9k9O1o!h1bEjJXGdMz9n-d#8ZCfw?;ZNb*U?cXZh&_U!}Q;3!<QbJ`!(_Q9I-twy$tJW9=Q9_51k*?-8+#n4V3)@xM|VI<<p7zX2{Jzn;Jlz_qAqsqaHu19z$s2SpUyZTrRv8MxM9UMs>b_`~%zvPz6nJ6<4TwNihGiF7&{Y2%UpVp)x#USS~%(pBkP;q9x!7+2y%Qw_P(4-NGE64NcC1F#*d}X?|(P%-~-47rRFb~RaxfDZN+RErah`_uHO1elRJW5y&T_2n}(>wtTfae`Y@^wR`JlWmFZ1ga8Opbnd%9uyS9AeX_@JPgmhJs$YCBf&T;)~S{RyU19-MkM+LL%rkx__?wYo~VGa<ADtC5|(B?G6boCh{C&_ZSJM=ggfloAG>~Ld{*Jz{`6$sX;!zCt&$zeJ4H~9E(2J%8Q=6h&)0tc&KKaaxq?d03!Q0=Gx_Vm0aj_J%Wvmx$1gFIjeI!SpPca2o3;6K<ypB+%+u45-^3C>zx|1w?)}E1mpBNUDdZM!bkkaX&O4U)!o+Pvwu=gZze*sy@w9V1jIoowA5%Q+flE-3&b;$EvTmdx_A8S9RL{1oVnQJhs{2O=utHvh<#@ep})=|rfvt>%lKWnML{l7mWE0afHiSpxOqSy&wuU<lEX;nRp{<^CZQ!)1-*(t6$&*`db=&CNRi;)p=4U7kju&Vhk4>9ywdDLzt2=|ASNN5eK2;0dMtuFgyN-^+baqSqC9Z7>&bR3&(c0Hfpg^+HrmTSP0o)xp>R?{CvDPRs{f)O6eL{-rvOa1se)WkebHJBt=l!k4*}vG>u}jU<y~S*G~=5~3%}m@C8)ayZ2S9D%cmg&N*2B+;t8M0`<Ij_v6!|;+c0fVpOHr!n1E-yyMXKE>_myXoLVIXWZ^5um%CsRN8)leDC8N*HE4O!2Q^a9BhF2XP1~;p`MTmXXZK7X+rC`So5#Lyg;_Y)NZDMbzd|!Jd+ZC)e6{-%`o;4sys69Fhb5Rq8k~{bJ9vRzKAYz6syIK`U1>UcPVwslcf{jRneusMpxp*R;XykhcsS>tdIvE<?~Rxz+6Hop$P}Krjz5@X%0Y<&PO3jh$HGlFt|nL&S<iiS"""
    r"""n~!lWpY44F%{sZijom8)5<Z|SEX>u*+wCax{8@qs`iRylUks|2dGX8&!Pxp?=R2n>Ex=v~qs?L4Cm;|1oNZZDih}3yeyNAI;wLo{4({F@#k0aJJHe+9&)_#db$MTGyTe(?n(LiX(sZAnW$8f(xBGD=T4<=Nlq=2=8y%H$xqJ(c{Ty~zpUQ;#RB5|u0Hta#w0<{Px&3*&>3ji7I)?KeD9QZl1;k=xksa-p<Yb07oseH8bhZOv>KzGFk`t=BdTWo{_qMjEQyd!R-B;Jv`|!7uJWzW$q<<n70#EcaXZSw6&$>b@oZpS>(;T3Uj6f{6q#HENb$94b&69nKK>D`b4HSH)J|OiktX;ooSE#GkKl0M82D9MX{V)Nd**M<+&WrSXjTeg^#utPFca%`F5nKC_LZ3nK_2!hVKW&iJmk17QR|~%Oh7x(rHinDE+(Oz~je26P?q=N_n@Vb~wwV}8*OkaYe*RunWOFRPWVo~U2g2gyt<$eUHuJC(^rFiJy@7>e8uO<;Bf3^fKGO0t9K|1V<1T0U=3;eJ5uEn{;in>gQs&us`$T>wl*?wEaW@`(FsBjfZd~E9e~WAH5APWIEzc9C1=$MSk}HM|QeQkWPZbQT-C@5i$l(ANcad`{wK@Jp&&y@6&rl6Kz5;+hdq>^x)%@`TsO|i-aM>(R*O2*Ygi^|8{H52=0FURUD3Z#Zj*}R8fh%A4h8QN|`3fL&gXZ6nO?4m(`|o)ALN~%H6$owg&e6bDiSB;kue*3Mkab|}XR~BR2F0q9DNL_@jS7Wus?_Y$7OGxbpX43YX)N<%gyZ418<G;MMZucdVvlk-7~mPRoZbtoZin}z>}Lg2_L;h5l`9nIqG9p*JKu!Xi&JGhi)egWgKy!_x|Nd*Z^sh10YKG|8Jt)0q+??ogOb~Ag#Y)4a!J|VcrBKYeep%(vraF(oqZO!1+mQfNGO3{4#*a)lUJV;<5b!76cdp5K^7q>Kn|Wne~+D(`GJz8LYN09vDXjm5!&^lX$^|vw>!V7ABUa-(9|pOu8wGXNeZQ|Ppm?Qj`EF~q7897&y6+^vw?e~{Fao%Ymf7k@U91*uo^?Vsnmk0?%UH8#R5Jv|9OD(c@VYUNDW`HNXX3ll0Y&A^H(%JrQ`Ywd_m+|Ad06`(IV}`QZoTP1YDR8%`SvE6t4)&4&x&q{N6FIOc>y05%VU-V{Y07m;2~*XGeR|H<QG;Te2qm6|H9zj_C+e2~x<1vKg2NMF)0soq#}BRiR}_G1&Qn)q;JIUeNt5uTV-A2|t%S{VUOv)4ovFBaE%=>k^-?D?E(#O*@R*)y>5KZ}T`Nvg;1tB=z`n`IAnK)B@LD1MghD|NKzr)ml=O%)6Et>sdSF)yHdX<2CyCNgznRXgQ_c4!-eTe%7^zQw-W3LS--Bdaye)DWeRNw`-rllo%oNddMOKG3%Hc<e}oKz{KN?`~~rQ$drmedx;s)JLrF~Y~vSiY>uMSj^ZX~4$?1J;QQpNa%;b(UPnm689N}Aogm0vgyGvyxEHgv=s@6?QOn`oMHSG?$V^x$dQd~>3hW7QY3KA6B-Uc_MC7<3{UHPlpn>wc#^}h+N0Zz{i170qG6e?-w^+oAEpOxB2RO7FQ;Dn(q|gv=?Nf8`Aptp+Y@*v)_h6sq*Hld~(v)~W{@+4QemMKK_(on~dSnoz7<i@cFn0~%cy+bIan4S!OZa}Jr$f%1s|8(z`TTfA`S?{E|E}Ro$F}HqYPp4L`H{Xy3z!-$y|>7}0aSjUQJgR@+h-6A%%-lmy1t*~dK70;Zfa$EPk41)?>ysco&;^)2|ry_gbX4GkU(A{ObYYKo4vBUG~kuI_977_PRAumdCO?N^{DsxpgHaX`pqm!qyrJ=nK5a`nv8b>@YwgNbA3L<^CSYmEuW2vY$AQ@3$K~*8{*IktTIzMzoU{vj!~KI=v-dm%e;2G(vWUD)P%8dt035;?^d{7(4?`xPspgp0t!$40O3r1IU;v4?(|5jbsHDWy}9qjls(`2qzc=o<2nFl;4vid_iJ9ebpJ^Y"""
    r"""zuj;%obELTPD7M^^Dh6G5g=A&MuH|Y{MM&cG&T&oPbAAu*;7=DwO$ga81JWLk|b@v`^1nkA*JnSub9hDu3}}Sc-&)deJCR+Wy7Dg_(<n6w?3}V$9MnnMU{OEs^fD5udddvyAb?l1GkF+{O$hYZ>67#!6YS+^3miuuS*(tEOFTsxmpjNVF?(rf!UAR0*J~LH{83_7WG-^G4K;>v%8ns#|jDk%(Qlstgtoy4%$p{x7+l1=9U-D4fEt*xTkeYceN#Aaj34l;sM*O?CUe1t0!}|Hs{NVLMGisD|Ei%L4aVxMK~iWUq|$iADZVR6-izA{g^yYn)@s_q)u~EzC(Yb%MZM>z4zW~h9kh+&gUkU>J}V-(FyJ>Gy#4)$E1dG)YHDi2Hmm+y*nQy=%lp@Ni6+q-s`Jl-9yJOsE<~ru#kb2H*K=e_F$`nJt16)6DHoyqvU|yIXBL>w|{s+KkmtW!+pfp4f4d^*Q8PoMm(r@@#@yLw3@+}siX|zjPLILOHPW+C?MNmH}AZTa6&GDFl9ejVNOY?3s)N4NON*D9w~sgYFcYC%G3A9&o;b3;mc~lhb=g)@@hak-`+`4`M}xI`3lRSW8wTf*m*sFOs7*(Gs(1I6Pl9<oT?hksr>Z3@T;>moV`8CEc(ba1!_E@>#Ra#9l|rs=S}FZlJFQ_xXRtg`JR)e=3c`hTTsNhW%cUVs|^mj86`^aduZ>m96pQ8GRph-bE-Yy|NFjruH+sAi!X|>lnFxR`L3Ly1>^~pxp{KTA$<%ZJIdXN&`F1=p+S|t29<kyMKzCQZjF3Srdnul*W5{c{)&fVqqAcTbr6ZC$LrVl52`tyzITt)6{b19QBV^e9{9mM-=3B6$n}!N@-@1=SuPg)Ucdi_LT&l5a~xHY+q<E>s>pktegjPL;+fR2m4nqsUvDjOj8DTQpyuShTonC51SvQMdHy0jE-+gNchsSJ?4E~dd$NQ3BS>2SU}K8y@v%m$vUAqP4rk>!xPQvt8^5r-9;$%m_tYRD_wQ5uTLq{AtL1?i!o%KkmXlUqnEtSyVjnYIRkn$@O@}`Fn|<PPFAnvdFPV<|@OuDqbPizyDUz>XHFbtD^)gEDIhfiAoT4FYhQ{OcC7%g*F;5tN<Ek%k(*DxQ4;5X@{RVoqnxh(yn>bIlhPBU6K_^AxQ>`ujy(g-QXp;Q=P;O4y3ODmIyezwcTS;q0!DA!M<v=6?TtWpFvEDH3jq+pLghvK*=R0g9j2I%;Urrhk{nDMzz-L~=QeS}yQDE&Go$y^T4v#6`K_47{lLoOGFBg)ceEazPh&wsFg)17LSQ0|Qjvhz_LCWnE#p9x%9SLOf=Bp39+>$PJmW;1m=z9SyS`~6B4x4HKS;5la)S5HQ&IjaW@uA&7Dw;S03F3CodAdO9lvtVYliu$~aj+!jyMTVa{^V<Lir2U#13L;INUjp{(R6Po?m37p@};8Ve25!)tj|V%4Qg4CFHaL`m?fG}*QF~>K@2jkm(P>BZ%y!Z4v^Jh_bs}CT<Ax*HWu;4u*-$Ij2|Cc;5V3g-sH*29TzT7WOSNnEwUTG!NtY~l^=6;(w{^RuMzPhy_Y`Gotwt~c+TF_s9HOUIPl-_%qj=Uwd*%pu1xUM%a`CFcf2Ql1tw$*Z3E&te(TvJFI}dOSvsNFW1pS}uJ1L(Yhv;Pdk**Lzitg-_-Htc;gJGS-&Ml61k)EaH^dmo!F~o;4l#4tyGt(DJY*@^Y`A#70npnbDR1wOIGE<qRoacGsWBJg6Zeh#LIf;rpS&~ULsBro^XDbi^BeI>eM-k2bKL-1cqiLNymI|i)oQx!XfAoal-F$?W~hk_=^o@MR$}-9IGVq|f^EDJ$IQNxRJG4JZ6hQ;VYQ2m4e_B_gX9UsbgD&P)*w3i!<*6fG;@lQ$`aZkh4`xv<GuCKXddn7L>>o|5q>-NMeLhhnckBvnRC2|<Ys-dg&YswldA7$6*CD;pXOIwkHiNqt0a7(@Zhoh(&zO}D&ibQ42h`jHw@VxUtqhudt^fV6ACswSjG;=#Z0&`"""
    r"""k1tWGpI8nH4f-pzoR;N6s_pDcXoe~+TSEn~n7gJh^RWS2Y5UE)$8Es+3KO{Dis-J_Py957tYIGVLu0IqG1|qU<k{ov++4aHWKFO^EgK9Q+WS7<mxz$PbG+7u5YZg*uAOK2-~*Ickp~}WBui@C<`&=`hfaUNt<+|p(UXtBGPZ-1Uc4{q?cduOk39sNi*2jQyVTzA&|C$C@pnC_t|7nerIjT>8qeMw0#DhsF4`uzFbmjx3KP?RV!``%qf=l+-I8Rm!=oClJx=W96mYg*QOfi)aJ&A#UcXV-`C&cn0+&d^;;ZFkywF&wd+V+!?CDbSbY1AOM|_0-fHXCxAJ?5DAhDTP+o6T&K0;*!!^dAn5W}p_8};N1)Ax^-i{c?}>wXSXZ$zqwqA?XRJl9M(8t>x33p4|-Yv0d)3lw$t)c7qbnvLg*iyT6t`|;FuD4pbYc*J9~VF+1MKU3vjnzjp-BvC>VX|E=8`HP_43T(X(KjGT&k1&6}U(@dqx4ZsHB%kq`&=|WSn)UU`_GRW;lWU*mi;#3TZ96<pdG0eoadSDWpIicVbYI24-Ra1M`p7A#^Mpoq#*mLh%k0-Fe%%`ci;!~o)U)qJ>D)il<;BpvYuz2{@h(s(uFk>wybQi=Gnq<OMBnXr!GM0U{5f$(@7zjUo%tpUCnkAAop<+a9M|)zC259Y$#R!kXqkBld-qbI*+p12+`t0kd$8&@D~UDb^DEt}c>d9f`W^h)0w8M1-aceif;_2vZjuUzKMG~L9l-S>sV9hu+vCzG_l@=_w(RLk=v7$6)5(P@>&tk&7X1Tkr+K);^vfCGX;@e*)FE@(uH~(Bb;@wJOmhi6oRbB)BJO!bt)e}?v3o73w^l0;BSLKV{si#Pz2lyC-ENC+Uo5DCL<PQ@4!jJtqxXVF^YYmRxPZqeX}z-bqp*;SF4=n-JKtsSt57cSdO;57f}_6$HqX6LlIok&fI^=bbldkI^GgdyZ6C0U=w3IZjn?<DzV<DrgZDO3XX9~<$<r>o0)fL;@otm$WzIZyG6~pP^H}hmIUdzty=0^>9n#IZQ$yt7j;E%LJU-B)euPGKS-Kh<V=#7(^Abt#q<vNrr>h>HQxLMEy1)d?+22*|rP4F%ar>tFRt{%<8^x^Ka5S-Q7=eld{Y?b$X6}|-lQqzjP2xXb1ZU5OamS`pHt_z0xD(Slg0Db;qsiynp3y`Zs&bk8Bmm`dJ03Xnx$Lc2?A^X7>%6?8W^j4S5&y>TY%!^7F{dFm)NEzX+F#Hml!TB5GvZ@0p~9D*IJ}-8<wqwlK34vowd-p&mvQEv_=mMU?8s;iXPX&(+<nB~3j|)ZAlhYt>zfoARC<%DPiJpCf-05)cl8E?4DrD>v`SaE>_Z{s%i)1G##G(_(zk=#$^9H;X7l+YO%Sk2B;mWO@%v)m3ioE|sMY$PR8@s4+XX-_jB~RC_l#u)0<b+1$MNH8!wT`<W*J&1;&Iu*DgRv62)C!q%-#VBp0VumYj$w~FQ;CmQ%2MMefw6sy!;rQVk-++S6C4d4RVAP4#qnU*nVX73RS1tYx@#AB1i6`+{TdfKoYr9kqAA=kx|WrPKOk%92zVKd=owtIE|@e!l)IHt9s3Tivss7P+h3qLpQv0=vUG7i|*H*dvBbzzdWX3C@oD8rpj?B+KiM}C-dpC$8?C|^^09Z0unJC%rU!$u!Tj69BOD)J|aZ=8#y^0#XNU9oZV_y>VWca`#lz|pX`wB8y7YzE6kCA-i!Nvm5RpL*wCR!sWf9c-(F0D5@e9UF25N)_I#{o(d!^8pzDc(5wgOt!E&HXJwpJUhGVHs@pfEo;xN%rKI=(Bu*WVj%sC-;lM4(XT`^Y<Co~QK<@ie0d-ZZzEpfLka_>n*@L39=gRh2rg)hE7QBwN)blo7(R-|C(N|?#xN3XfuGg*F@Bh<{w(IfNkyd1tz4B?7^4y=c&Lx28raR5gO)m0%J^@n@eT}JrgKza`I=yoQaAYFs5FYhtp_Xl{U%5e1dUlG)^>eBmo0cv*drrO#5^<%FLJb6Yq"""
    r"""KfQhE-B{)0y^vH#e6_xarLTpAOKd5RulmArFhf62j=;^7K|;GGg>rg(`j)*Lw5DL;j`of`e>9jd%5TEXOk#(nuzLiCChnxiaC>3}^SHqhukK+8IC6%4`3jlaDczC4;ahX>rvY1>i>Tn{NP(4L$w;Zwc(ZXG2MLHhWZa(~m-b;7Iq|ovQ9Hcx_UayxYr}?&6z9ktwwyST5?|>()AKRlmGAPV`PExY^Ls5Y!JN*-K^1Xmq-dUt_jiVUm!7}t(Ds~<uNZ|rG7UGMQz{)3AWE$E%{*+bbPP`Fet!J=>vBmm&L1AUu<QWBibwFgsDoxM$TIRrF!!@>Tw1wdu-MS<C{_oo^5g>-dngZU^GqFe-GeG}c#rDH4dw2DA|iC5?!sI4)Slmm%I<FbUZ5Bt$g`dh(t03t|Gie1Z6-fB2_`4)RNZ{2_lnXNC*jL}W*O5!{C(Si2c0fx#H>Mj6+5{=5QaXlgGz12+#d~lUu!R;Yxups(?;AcLc9d2eJ#^i#e%F4H|m^>2kyu=u|(nj;vk*!$iTZV_z@5wN1&##>?>uaHBqbdoG~&k7N20`Ziz{kwn0T2C;0;J?LOVZgja;<4e9;M6>}Tr^c-8MinWrVa5R%arBEy|9)9mx6!e>{{4u{w^>^eLd)fFK=5Fb6M=6)$q+72p5KJ@&K6{EGi;wcq4|ubjZ-%DquhipSsS^_BTU-gG6ZIv&Zw@9=*jSC+Uf8ayb^x~qxoP#hoWz+0Q7pS<5ECxC%T^aL{zxl5-1n5=PrTc6z^*lGcDSGkThW-U{#06;VBn=VG0N2fH|MbN3wgIu&M2IDYSv=UT3;h6(jUnAyedW~cU14CDb^OwLzA<B;(|}TD7hbSv2NE_<B(BSeQ~p&7*pvhe~wkP;UeGtPHf;)4W4Fvpy;y{()%8$SioWWJ2{R|B&LG$>&20hTlZ{0=Hb^L35J^{SwK-?)#Px89fUGf*9ZhxV=vONdagsqI@Vtt#syR6d>yjbM~}2~%~00rm%+CT7=O_+$$Ms`6L8wi^v-bAr5_AhRp({DYAz|P30y4W$1h3XpJrr1xX+7*qshrE#eeka{#hO0$4g3lt@~3*Ze4X;T93WZmoE+t2|}XY<#s$`iVUF9*@(Z^?Q>kq8NHz{^v6BFCXi?NzIJgDT!>h-ieC|Rs1N(fF{Izf&D?ul9c;euS34Ikj+<k$tq;fBRpuw&S@`UZzYedU)LirS(VJ>&QTaw7%jurWI&D7B8wdN{>l#T!@pfi>+%=_d%fYzn;y=>Pom*M;io$;-Jp~{NQltRnDso4JP6Xs8a#iHlXYLf~Qk^1aWF#3m`}l3)eb<`vdD!@SZjTc=xB{IorG*Cr@wtws;Fx3t#nKh^Yr(zt0I42kpk4h`nzKW+OP!BC*%+4U`SGqG4E7B2k2fzK&NcH7&|v*|xjmEQUZ}p|VYixL5>}l7E-TWck6!!MH6Y*u<s`YFy0(v35L1~kgC7~b!tS`Fuj7y^_n7;GF)DQDg<-7)ResnWw~2hchbyp+oT}|miQ5+8{XCf9ah%0dUfIo=Mri&uo%`jo9Y{UQKAvXDNi<QH0ROMg-*YglAEHw2uD!}qkp>o^3|@SFU!lv;aJaPfLsA_q5mtf2t&u`@;9imkquZys9|YH6m^{WcCMhjI(zpBB?{8hO1$9fDy3kJH)%KiNKEZYsdf!iexg=bFT{5VNjLsG=XKFs#%;7l?+UpbSi!MIn3bO#`--Zwy@A2J9&S&Ad)-|)eDZZ%kdLMb{R$f6UfOFj4t&eLpLGq)-=Tlrl5&L2_)y@ZdEe+*_#-SB?vz1Fp0~b2&&^hXNJdSy&)B(oYaB-a|s}uXDg_siS5M)#L?#-5-hHix&-g+0bX#c1_Fvs!&X@n-bYjODQKY7O%IPF-kCB_1np4IHcckf-Ce|%#?lj1v_mrAe?ve&*7^4$H#J(lW6OCchWM65#i_dhibvJ~|%5JUg5b?|!mpLOv2XB~u>=bu>zhYZ$1tla*;b#N8>hijy0Kr5%&v!@ZH@}h6iON7e#ypO1m"""
    r"""2B4lwq*H7QQdlQM#5p9nQBR=yp1a3EQo~P<<2n{u=u#h70dF8AUX-da9cUTO@#P_)a~BtXZmJ$s{DAFl%f8f+CI<Q-6Z9q@dEL7-KS36?9a`ibAPp|^jWOiAv=pB*F3>QGQ3#Id$Q~+%WJVm^M0q(Z#N&_^7LoP!bkVMGafCUjp&vZwPRrm;lOAd`gfM%p5DEKv*z1Q|6b!uqz<hzE?fl>oH+6joWxcP|OYf$KUR%(<oh3g=&fyel`T60&eOEy#FT&n24vjdVCE3z`xkCU+t@pDpRINIB{cgAy-)~Q1dFgML>F{<uHE-;1;}3hv#4LHd5$H|@*w%V6I=&qpu;5xM)#{h2C06$C`-uG=LJ)%@mx_Bn*U)g7=4oVi>Lb^x&O=Iu$3zhS&?GPVBc|=Ol`c2`(I%Og7~P9x4+BXZIUePk&wz1AbCj#y8P385%OIiMz941W<Su`FIQy<zhOaoLt@kxQxGCncdWP2;?jv_twfb5S)uuV$Vv;2n?oQy8|AEtr$r4>`eiY2vMbqDoK5{jPci4Z^fZr`JuLO#_glmd|TRtl=$R43{6b0LQp7VJTktTn<u_cb+d?UU@+CS~i0_2@vmCsVLUSeM#T=m35ZNLe%Z65f0E(GK3{U6dJa^EzX)BW(PbfdyINI(}L{CC8ew6SnhrRzOuI67^f7uOz`A&kSy(nFyq_urrCKJ3<iIASKqC@PtqsK?S*5&BSF1gXnHw|xRS{xbb?isrE6-M0NimI=h9lOGYOCkpAs@4g@#&56JX_T?hsk;`6R(VeY+b}qscqpQ(Fq5uP1_^FpffHlu1mwl3DrKTDqTe*0i`~nB3u6BXz{gPPw_GIzUfP?s^+jg7My>B3*DngvNnb)F94!)?I&eM}<r4eNaLw@7=u9)8+aU}!bExOCg&N#!hp?IdD0#7K5%offe#?Rq$9ayEhhk)(*9O%-5Fjy38-#$UQTX`EEPkPLkQ%C23uH-r4)IJ?oF7)fM;UY9{frjfamd^Ty=z6-LFXxsTaMTAy_fspF<|wPwz)qy3>gflMhFgHlc*8(`cYFUTU$*N+dw=zx)IG^VUp8iOOm9U_a-4Pvv}L>k|J3QSAfVm)w8eWtiPA$5j`B|x^G4#2U;FZPx0pOED!9t~%S3wnbkj-=YXO*WagK;EZF_Io94WFd03~-T8Sx;U2R{@p%yc{C4-LJ+%d^%vYA+xU-fn>Piv9QcdEY3m%a78#cAfSFEDCEOB5xOB@~zl-T=XKXF+*s{278(GDGKH8g7U5RrjGhrbs2rzeOw&k$2>oZr#jqa=}b~zlrfk`+nl2Vb0^!ysheMYL|{DXp70H}N&+EuCJOlAMR|GA^j_rx#G8JJgJOAna18X$`FX`_Tdt+&5Tt4~u%Lm#3~rpR^_08IdOfpp_?ffnH|Ly2-G)QxEhPKJH)1-Swa@O1`lDlAnRwl~9`ED@p2+(BF#fU~rn(2FbN%89d9(dN-8VQV>N|h4I{iEKB%AHI(tK#lV#D-Qj8Is;Ba3ejr8(R8hZlM5Z@I7hv-y5J$HtCPC1Sb6I_<rqB33<_6@Wb4Z7NF;)w|z)?}}b%-I8@5)jf;hayYa$^kA3Qb{(kuXt^MHWlH;+eyd^Tw;QZ_v-8=7uv!j3#+0t}+%DyT-tD5DbIz<6aQR~=Ov|$Pzcb6RYkj+sIE^BN%}z543hpqDsTM&b{}*6w5%&s*V~5sU9YuLDkQZG$ph8pRp&((j{014@u4Y`H;c$vZH#J_~?$AwT;Bt{<9xrh9$@(bE5c7dA;9<p7U!F7loM&0`r04eT<MW2K_WGu9AZ@ZL;q(V(Bgp9Ny9UKxJhpemP~7Nypo<-7=Zau?i5z{Da_O(n9b)3vW+xKS>>kQ5b|~({Xn5`FZ~1((F<cw1*8ixrmnIAPJNVH+c8d^qd<F2UyjiJ2vwDYlWTHypdP(i?G%5_{pv?oTQZUt87ZZ8Lgz@m8rFn7Euk4>h5E{Qe?60hX9b7bIN2<HZ#m(C?{ryX=XzZ`p!h~bvbk1@<?r8b(;8us)"""
    r"""<-?~=>A)@u?*_phgG0+x_@2azseZw<{JMnT%K(=)JxHTUA3pIuQmgyJ*V{)eob{Ihuf-LrUW7IABU<<ivVdm@@ienT4aObAGho!-x&0xV5uUrVFkjWtgn8(-To50O==K|*7bGa8^Xf?>Kzk=NxU`yBj{Ww=7Em}1qmKPv<IqE+;!h`8@TYR4mKB+(_^h7<S$bb;kc24_Dn@z#Y%Xuu3DHY6Pj~G{T+CG(1|;?GulhjHE#BZ8-OG<9mRgUPXJ6Ly1z%oxAzI_JJS=Z+POJaDG~$YyK76k~k)#9$9XyL#Xl<-Eb*!50*JJI+$l1il{L3@4cp#-Yf966t?yf-Jq`$zLD?6vy38r(0F*)Bs%-7<Fe3DAyU>?M0bOYLNKZ7pcsIo(%QkiO9AGyh~aq;7Qk1)_tdBh*LlOrvUXKT)P`siMTiJm*1&fFcAa?+Cs7XCumagJqGfi}sT2Fd>Ue3JK&HkkISIGdp`=5+53n*Qxh8Afh$QJvF1qt%J#5em-68PD9M-nlxJ5O%2M87`hU*4fzTtPh)Wv{f+oUYi9&_dfrI^9^v`RGR8M_rw64KkMjt6+V||-~n$EK9!;8vFKhlT}W?I(vwkxSUPz++@qN8#H!G!8Q>h4ZobWT0pSL8u=X?Z6@gJhU5u^d%^UY!KOZ4nAN~DeY|jR+s_}X{ny<6duKfF?sq78hp?nND#k~#Zj32Mpzl(5L<nGJ;#v~28r{DCCD8z>L<EYy`u&&)L{T@r$cNeuFB?k9*(a)_?%j1tc?0L?A+;2H;1YyRSqsR+&`_Xe!OJ*Y<9OT+xtH@;>!sv?CF;nCx>(3sK+w#i(4zvep1C1AUnk@irPHK3BuPxLYj>-ahw++7oRx6$UH2{T6ezYc}!l-8qrwMZTJ(Pq8t6!`X+qXATr+3A$e|}U%pKV7f4t4$foJa0RKD^r%REttuKJWpLw+TO*liv6bxIO8B^GnSXgvB6RpzqGNJEyDH<1o-OKzl@ovol9tv>%wowi3&>c44rcq+0+ViAtf$7~!q>cY>T=53dU;DeVR)AR<7grg9!?CR{etzmRgXpLXf9Jd&D5lJAW8U`dNBXFVS>>?qCmMKtofS`D4~R+ImV@-@fsQdTM@3kp!P(a3pQXW^0QO!P2{382OETCoS0wS-`aiED0(w=yFM*{L|ezw1I|RTnX#U|R6sd$@?6%AIX}DMav{!1lekzh8q&(38W03cAq2XsUE`OB>upcRUieHZ0qm$Yb<6a6z>|LiZH6S*Hit-Uq-vX72@GW%hSqUc2OGAMJTa$Zi+p#rKv^C>|V`=YzLA9s%okNtQC&vJ>F$3y&%_ms-V~(F8=*5X)qilXJ<Pr*{k&BX;XhYUDk?o+Mw~e0KNO6u!dgu5Jb=H&ay~<umnUq^L(~DDd*D%jO?>3Le4B@B;RIksHAlYZDvMGoy8~BM+A+^9Zaj9_X0byV06jNj%zCm`wWTvVMOsB`c+0WtUe%W{I(sBZerE@@FF>cG6^jd{xsc>L_JbS}At)DRTWEf;@~ik~>RY=lvs!iflEJgkDr8n{Ql!c&uPEM(W;7APkQLKDN&H(NX~TDTI*tgwg#w?)$lXdN<4|WZm4A&&YTkRt_H3uql=x?>clm$8pcBifjI4c@uUgF`Hk91`6?ZCA{wPXr4CDn(rZgz--XV`biEI|MQBoDKOdF9AxN(Tff;tQx3D#Gw60D1bYTnSx}Fl9}n}bzegWC8wqw(kEjKf05-u5pb;oa^_CBo`u%3_u)G}0+t<jGFk9#BGv2_GO1}vi9Dr>i4<lh8(OSeKYA1aZ1Cfpa=mX8ft20MK?YD6}3;bjjtBWYeks%^;+wC8^nB4b{V;SG+eijj!p0(3-vra1bP@-@rVD955?Yn6%x9-f}HANrcMU`sv-Kcz`^@*EM-kyZ^dU6kr_Rx)KI7@|S+6UOxO@D+8hkb4c4>^p)D<<b@P|*ob%<bLeu3p*(#3*qyT6_k{Jo(2vz~CPcme1m2eMReC%dqJy3FBxO{Hflag=stD)$pnQx@ky@"""
    r"""rR#BkgO#f!f<tkfJs*X-6sAM5KQLD$lYC;k5i;sCl%e34wri|xetNrs`ff*u&(t{Fvp3Q7R<%Ioy6=v?;@Z*ceBy}pd<dVw$bGI9eM)04c8r(Fjzscqa%-j-0}Qlzwy_QAe@KG!G_@HwSiGJ&_E*g3w3ReVQf@|4hi`3aP_kCCi_mm-9|`yfU@z<!wN}kmrxjQP5LoJ`%eqg0H?Cx`Up=&3;*6gW48S>IkLxeUqV#Q!FT6agTUzn4d-y;+1-5m9AD~mMX160FrWBAM90~V9&;c)5!VY296zE&cf(-_R+Nx2waxd`>u_ZRnKpBWFHryT)9?Mr0Xewv$%iibExxnP>Z|NByZ#mq9Faui;XTE(`4)+UYfAj9ARSN=;Z!U#@C7b&<c_iHH?xg&0Dvr?m(1l7Pc>~qb>8|QdPq0l?9^>8nM{NYJ)vzUG4)F#N&Q2Z-CL<wn0(#5|CSKmA*8$M!<S+*z)GGWe>3!RsUgRg3E^4|%oil(OQ2s85FkQ9?K2P5J(Y9--OH(MMbtWp=31Ms`&jDT|<^z&XvXwy&YG9=0vo~(1-QhLQ@de3Sl=;{C&Ic*>?frHC>93P}UFvO6=-eQYw<PcHPuhP4?(@+P^rdZI+UT}U=8lZ7a6Nmx(3MN4#u*GJOdcM>VeIc4ba^AQ3@2w<oMIk+7RjDTD%ni&akN|m$v-2%bY*cL!ZCu$j^1tNYop(<{Ry8R-iSNyb>iD6arhEIuN)Wnn9|SH*`esh;8RxNEG+6EX=9=_YMBIeOL5R26(Ge~Tmw=x*D9COpH9l!Ll%T{uTe3k@~#P_KR)-}?S%SLl6299{?gb9?1+J)ObDTdAOvdSD_k7MIYCK9KEnWMsp&3zi-F7s6q#zKadmXipS|&-XK2!o?rXodrL{q5dz#!6;<UT?DYF0=R>IAKZ3AE8+g6+tTmb47_Htg5AJ?B8+bv8kE7Ms=GbipRo1J7NmEer-DoCE!d#-K({bOPTp61P9UgD|QI{*X?(xg5qxh0~bb8=}ca{5}5og@?{7u!Nrgrj$6OcgB4=_<vk%Wm&Y7$}AL)$p@JOb$~1DG`0ux+|I8JWe}@-M6N2z|o?%*2>}Dx5`lR=nLc=t?WstRQMdU)%XW#ne+-Ps7!S^buTXvv#xS=Du2PMP>=m;g!cV)><{sU1wm7G!~JUoDfcNB7bMWHLM*!%>v<@9wG_~LS}RFyba!X?(u&^Ev!nKN?zy=lCN&P2pUau`_weJqCH2DTM$+WR=ex1sX!bSdvBGe~pix~{DUdOB@E!JhA$b^q!X19v8SY8%BEZlLcJZ=w9@`w>F0%e6Q<bh4X5&frlm|el13vE1KL-ei=#)4nzc@cp)Jxomd0%$llYW#U&wZebZE>&OK1t!-6%9Q*Wtr!T-dEPslak<PhviE#yvnQyuuDG4H84G8lCI*+Q)sw=n;#8~OG61(9!2(GEoT*3hs#+y-)-KS4YRRB1u}y-h5MU}f`pE?+3&5zKBbwmOj?kD{=)qZIP+f{s4d4X+OI{=8aLFsjAPzaFGxyEZKzr@uHIKs_^x13R&`Q3TKiOt@UXk-`ZeayKj3+*y9r6@@r^7}d$5kDn(wZ6!a5zVK8+9~qV;~Je%t_O3+*uziqmTZmSZMtcg1<4VE0aGYX{^3R~SWMX((4|WydmD)y0o#QIB!%#~F3F@2=+xOt0Q-V8UiH+hVxQAt5n)!q`{spJ5;ADCb?y<$;1uJrYmB!LJZV2q%#1Jqb};cj(F6K?UqQjwRc&KvfXK;fjGn=6AP&yA=o?Wsk@4fd<KjH0@C^*}szs^t$i2XEGW#s{qIKTz5U*XZuJzhtK%EX^-4yVGXui{HI{UysrNHx;vkrl41{nuN0K@A@k!vZlQkOp!G^o)|}R=9>)_goOhpFdoXxIOk#E%YgA=o4Mx%-Y|cQw9S*oQ$NJv*7zee=1E+U%R@RRIBO>7PgZ)T<u*bKo<G;B{jU<AyBG>_zSdb@{3?$5FCn>k}SiNl*>BNh4DT&qQPGZcPYhUh)r+Q2ssXfR="""
    r"""cEG!i;Owd!4>`>7KYz#3ryH;hqO4h;2OeN-Yf7wHM{fIC6JH*5dNR)EkaX?Kk2+Onu3yEFVT|CD`}RAu$AfoxZa*v?PdL;ZyI#XNi#r+l<9E0S1~e@)(Xb~E1@Y>tOVTDcvcY8Fv_Pgn2D6Ql&u+)m8-{2vxax{$m`m?H4bWw9n3hMa2~u33aU-8AF*=v>>F=<o3)Bo_`KQxiS<dx@58+wJPv`6Q0*E0xAD(Y4i>ntLfCq^DijNu8om;3Fb)G3+YH!8VQuA2-RjSx|WY;B)_=#JXf)V#ncKq@V-jG{M7lpGUKiYwhDHq8afh&u>@tccM{sL=8gQWt6O%6yG`;GCm#x2DoB3D0lqV#>rz}DF|5bEheG2v<u7ges^!rN=X@Z;d+amaD2j^&Oq#EW1VJ;Z0lJ|LDEG!H!*IF;wK6Ry;th=7YLt6r#xP3kqN+Q1g=<i=H0gsOg^g&D0g72F{(9b~dc9~$@px|sti+<MKVchmUe&xd<pkoUtoHMlHS3<J26gN3?p+1x4~{@<@{w``<8439IruhBX=aPBd~I0_mv;cMnJ<sldlQ+8mhy}%_ZUX+r=(eA;^e+K9DcDoh7=GqzfH%@j601O^KbBCf)!!RC_noBV66F2yj7S;d>uYn>Ue&a1(kWr)Y;XEE0mO^;XBh17u?+bh!tNv|lFK*^+|NPy;*Eq75_xC$Gl=!@!NSByT+QS@2&l8!lc-Yq!pkB~Pw<ANNb7CLJVOliO;c4+b_F0>AG+=m{X+b1=fR6T)en4wwo3o~BFkk@n>=zk(!c{_hVFlG+E|0MWhL^ntVS0;Ei~We|S<>O9_3AlTZ8z*e@WWP9L2&!fzJ|311=afD_Us)zOJVS<16tFhe@&J^)x74dk-q{HPk(3vX-OqFcLk@|`E2y)-f%DC8ql^^J-Yd+?lHo-B}n@~>gR@)EDS6VycrJC)|uvlmym9q71N`TokpgA{ge{H63W7y+ZEwaYEC6iI>sVBVOFTN1_00eCkKL#I4M;@s&-92u&+Hy9-;onfqzcTZ6RfD;Tk0fr?FenUP*^o=}XS{XTxFOJv-jUd{yw=SxMMTP6*oFu5o{GAcqUv);Cug><0;-q~GUJeqk#TPPK%ihnC#B^?A5*^eSjq5U1GJH~^5(=l-uMf6N;c7vY{4hvs}BoTz)*=d0N;T>HbVgbZ%bLh6KSH<Z02x&BkEo1l>hV)6<(2PC^y4x+Ww5fa32e%@<Gy%-((lod<?AkwK3mZK$@0{(%Gf}06`w|~^6B8awq;8+0^7vpePbnf!~?(Ft!+1G8SbcKNP4xf=hgiI2@w}=n61aFR`u7Bl^mmKS)!i%I#oH=~M@f})<yJ6&`s5FUfDmNAu)VtUB9AzKN+Z)C31Aa#;MuY9*W<DhEfx`n|`_}K-Td0+jJ20wcR1n^Lu=JdNlaouIJOX^9b_A{>H0|TBDV1?(Ncn`JBEqWPscz!84kNYh78++rF+r9g=-AMYuOYJJE6MMAh{6Zr`ui*+a7dI%@Z1Y214)VVfyK40Q^59_{3kLPb&GJga-Uq~rPi#-rs+L4FEbj+K@688)(jtf?q3^VAl)xdNd^apXSOv2+ARzr!~6}dvo;XrJmtkQa=t{TzskAaw(k2tr6(4<&xAd%N}UA@*2o)KLNbk*zToT6=lP`XYWyBz_4j^J_dtdhH`vkMy@&hD?Wf9$kE0VukN1KtHoJn;wIDr~Q_Fz(5DR|ZC(z#==JHzqveNKJhHrX7`Rtm^#d8nV(p9P<(o1gd3^ML{eg{`NI?y*Soan2X6t5jUy<A*k@43Z~1)g{Dp7!tE?LOLVdOtAMovqQ(%~_lfyinF|;ppDAd>2<d?~r?9$x%vC>G2v|r@y_d=}B0|y{;h#64ZrETF=13{yP4QQw43wnN^~nOOGG?Pomb})--yjmpZrF*6X<&tpX`_b|l=zPvW^SfyBCeK!2?$eV<H3JV#vkR!8ggOTNmz*YCR{0+Rp>#4O~)Rs?2VDj8H?K&kyYu4$)v#m7&PeMC>Xw!}@Zjyk3X"""
    r"""!3(G@vYH>hBIweOJ%*xOmcsqiPHkgs>Y%9z?sEd>T$dz#-^;}7!==;O7cG^Q7bRCyTa|k`w$W~$?w1uqmu(=gyBSajx*k*Ig&oWp6n7ZOYP(W3W{6|&vD*<pzI#z?MKh0sftZbQ7=<%51RxgRU-<5?H-XzA(G?fT{QA$c;<9>f+*PwjA?XcRN-eaAb~2VxO?S`k&wBpG@7L}Jv2q)(Uq;EE6jJ9>=57fbA$?PRM1Ym70QdG_bp0zVgmyOUrx2;iZzP2C`?e$7qu~1+D)#E^TD$NP9f#UEWUqZ+=Ien}6dtDK{3<vx;N~aac<aY@71N%UWps^oBD<$7D{)P7!$aS_$(H_kpF&Q(g;d4JjSs$#EFL4~K#oNI<hNA(RQvZ&RTGdm{68J+bBhn2C`tLnSDy;eJo39W1gd_BkXEO{2^>vKZ-jV3>bV@J(q6H+Sa$DWmhVcJAQ%AVfr|ygcmW!B9a|2EoKj1vQ}>=P^G<wjg8mpGybITcb4<v$IDxh)7U`f8t`>h5I4GMA7Yydu0Apiod7T5}ZX7+&_Z4Fg<dgcinR9#gyvpsxdRR_$a>8~(4vSbj(MDc!=Ty8cid!n)o}23r=)%Br{aPwjb=OEvSNpK*4~r>r7LU75bZ*=y7Q;7zupe%#v4a?xBrX#4-N}&djnbz!0A~C31^FyaNNcq4tiEFgR`BPGBoU%TeHTdqLK)~NF5zZS^f+uii619b4uyT$1VT4>=#enP6gSyoXy#+eg9V@`pKSC_((mby63mMI$<5*H2VlxRfd+7U2UvS(Hp8#C9#ljNdFiAs$h}`4yenlj@A0gjbT48bVr=7$NuA|XQBaRV#<QJT*!Fuqu)AJ;v37z#ujb{I4t}_%j56$vb0-+stf}3h4$rUz^iM1IcK0Aqc6&KJ^Y&ib)4Z@#v-_nWFgGrUw`QuJg{pVg;x0+S-G2=RZnQT0)}J^15boPG7!Zc_M+@BdB^cra5*T2Abn9kb@_NI4<q_8N88~}U$+BCa*<4qT_`@Y${Ntg<8~KVfo&@XZjbjvfpBIdhL0}t3mAYMvCz@{s&6d_p32rO2qj}IUC6(^=tWYm1cTd%W>VP#*<4Hg%dn|MJ5G5Vb;P*W;cH{AM4EY4jKVNtVd*T!;<-3tSH}1xKb|Zt7)%S3}1zG>AAGho8p<3dheJ)E{9jcdFXb&78FR;bYAB6$<Mz?3`XvV?2bsLa9a0Ayb@mH_Y-~`-dbqr+~p{tv8&cB3kV~KAk2khePSF4@n;k*YzhhBr%xFcca2;BPzBI6Ew%9oaZraiaqaekITW!2_4rH-W?mYwpB^bfTU!=whThMP~2E<3ES;<sl1esu}0+ea2C^qIp7i(`An7fxp09AkNt2ZbV4LC%!z%{z%dnZ`%b;zV5J@!VhZYI^>R;|f9#tatisPslPD?{<Y!Jp9HW1RZ<b6vKsz1HVLv<9!xydmh~e#%#;;TPz*+IgOxP1mCiuWQ3g{a5|<G-6riQt4Vl0ithG#Mf|coU*E^`3u?;%PUP^8(8DA%U8Z}IyhPG(sH;zg;Kxh9uT`FXmdc-$ABAgO-o%Rvm5AUUci=m`_gRLT_npJe?TeK@AC5k_FDpeAl}Bqjnn291<2fp4DbU+IzuKq!-(E$f!e|N3axTR~sdH49TlV5k$5vBMf9Ax4U0Tsqh70KTXii@-+<R9p!Z}(5V!e0|n$se7eIlx<Q}6B<4JITz5jy?!xPC=UZf1mwzQ}+dxb2NbKSTB)WpfiTcVj(o%5fa2z(l?Lv>cAp>oSMjkg-(1@0O4%xFOP53Vq?Be=|6S<b7u8L3u@s4-!1Y<m$vs*1(LXWIeAbSWs9sOX(GR!JT^r1aEjVeh-}~q}QS1t<&2vSN*LA1@eLDk~6+}YB98LQd8EXB%aDS>I+bOJ)Iy6yx?naOvUU(xYg%m+Q6G>$2cV)^;_6Zit=Q!mDlgZoD5jHnT!7Ryf2<q&@<VSxGA|lX5C4sjQQht)Ti{mT<vSriK-Shsnc_P;m>X1Wwd7l0IwFrpJatlh#h!$"""
    r"""Pko$&$~h$UAPhDHy1o69oPw7ErcAI*qfz0QtB7LXAIb+a42!O^J1<UH5k1VmyDOy|KGR)Nv4{OUw9o0Vip=Bj42_+2t)Lv&fRU_R_UT@0`rGxARv&iy0M!`CI)gdtSU0ZRa277sTpV;nImN#rtbB{6DFCAL`!LKH4ZHXG12`YsRK0>?{s~7-5$_6BP#&L)Agz-mJTb2jMf`R?XH}f~2K%%0=5L47{j~M52ZH=WS&ood7|6eJsucWwyto}xUH6q+vCi#|pQ-x#?Snd-m%eG2EbJROem?^J1FiJ^Ci~x?v$k-H>ri0(D8aAA?R+s#U=$A68&<PLpIu5Q>*;#e0!pMVTJ(v%SAT=tteyHIZ_Xdw5mxY&scz|j*KhH*ztYkWo)9^`<R3moT#)Ua;E%uduAv{e{bNL%iox>!Gm*e^Ek=QQti<^SBvUNRyD+bsKJq%}3UA=yrLGU;+N*+v0dDFLxYpA2P}HOiM91EHGmpGkuG{J%SyaEEQH)ePpL7e?B7YQ4yXof}@$iC?kSOn(bU*kO37)lkA)K?di*K<W?{Ub(z68iHNIO#m>mStn@f>$3<D<b`dnlnlh^IM!pF=^(#9>|&r@L$|pf)e13d<Ku-F8CI@3ymr_WMtGIPJr8F&YrX1f^0w(#HLh#q)wc3gHRDUtSie_lb&4;L>k?vOC=e8)3vNS-JcBQ08=rk}FXH8fXY>B1yjVbHerm!o@1nY9|ce`<`t}*wxb9doi+bRo-h1^6B9iPUKaAdm~eZ=PrUcV#fm-${Lz+<VFNYr&Z@KJ>jK1;LBwzz2I?w0}c1>$CtRmj{HQv=`kJv0Q{;aR9f)wBNpi7cYg9Z@~6sWV(V8`N+|y>q9v*(B`qq|B@#w4&&SJhd{(H3M0XPJ(`$6xvJsu9b!FncSHp-kwEQc-<tpapZKXXPz=1!?r%8m8B9WzXsLhEI^x;}{cfeTb(7#HTQTT>mO$cA_uz|J895xTAB!FX?r(+J+ydp!f!G_uPB`qCYFJVYW+7CzR!QyVeMooTsKvQy=opYz2!P*UtQ(23zHk)Havk({DL?2;Bf<E|xRnD4qe<fwt)8$jrch_=VJVlVy%JAEWif3=q8b=>06EiLVVoe`njw>XX5FK2?PyBVET{QSj#WXJVFDd3az6oLA@#<WS-R-sS06$R8UH5a&t&FxPD94HahMFSK?t8*CK?s|T>yR+n13S6bukKD9x1F-{kZ;=FCQLn@or1Aml@YV@vLTXfstcFx-@{!9E1jY7`n_2@a~WxX#sRjI<JSpSF8sx3*`@hJ-xK}uL+5<Q#&r3-^J^Iz4O47gxa-=8SpWvfmHksE{Z$+L4%k0V;hZ$ds>gxsH1y0L{o+xIK<0WJtDX5d4qFA@=le^Wm9ZP|P7mV!6Y5vMzusCiVzm$_kFDPB6ndP}$xJd!BmlZt%8!t~|7#b_e}<(U4;Mo|*2wT9dk~ezLHZhRgcr2PJKXM1eA(lSd{8%OaQrcI5cRW#Cl3I{R4Hye-u=`#&ViVfmM#xFl8L@|kduz-h-o*MzIoqXGgy(&9uafGPP@X-vOM35^S-Z}Q$$C0b#DH7Nh)D~i&8v5t~``14QF%|!a~8DR@IXl<mc?IEM~t}54~aGW~I0L>+^JA@-{HnsDO5?hg~)ON)3}n3j$Jrkf(aenC+J_>TqEpBTsAM35sD7(97pX3;P9SBl3og<BAS^sqbM|@!Yc=WpCeXO>WBG)FIh+(WmD=Z)IMB1WCo*_??yQg1RNp^jnx|WKE*tu`AP&Fyb}0vwX%FCZPYqp?kQW%adu9SJ8wp^=}iDcC#v7yy$!t!M1t$pLjn<p>}wpGV!F(>@`)^u~Iz4U)hVUz7ykIzOk-YQB_g-0n<g4*9<+7_TU7Xv5iwxmBhb66y@nuIoOqmt;$Ay`0(oxRIQrEn7Hqr7us!pM{}2d-J^Kueu<_I<g-TR{RQWs5jW<3bwnN5dn38L8^mz}0!!Qc&pz5ouZIN#@q4I0ngF19)HhETK^^XdC`eMxaM#O}DBl{SmWLOf"""
    r"""m(BMUtCo2={up;1Jzi!I?fRTJNeK-CLFWkHACxLLH`>{5AY*}@n$uGN1j~Mvr!hJ{=PM-)B6sIEhWPY6;5bp>A4Hav_}}=(%#U;fZ97d%N)yYTUsL&If5;~O0pfiTpEO<ma<Q3?d~{y&&*2p=P!;GMi7UkWhMBo062?<1hc<W298ARWVX7th)1zlps~=>X>l+%C!OsESOUDFQtm-Ymi@_N#WT(TH@y_<qeo;$;9swa1Zs!ju{qu=jX#4w%FljMTQu3B4Q+6exjA-x-SURP&`gW^+<t`^ez1a-wncJqz&!kBo55y4&sSj;>)%TAxQGyfjd_T-YjckE#Xobn1fVe-F7rt~aqO+*>evz71pfLStv}eVp)U&=WIc)IC*s~}f`8m_ILw?iUuS!bVor*&HjR*54FGg;+=6E^oG<z=*`?|oydoB1>3S(feQDqLfoRoH(#JN{S{mh4ux&GMKOnac$9D|$vt+RngSgdlx@~u8^JHwEs4S0Z2x_bhyc(+Fop-%Q_u0=}30ed@1(cyGu@GY~q_;RpUN<w89JdX<(c%Adpbve}OOA1gl3i0*pjcaOmze-JLARDf(H#VI}?h<~JOYrrfMMm0P{XOsYgjb0Dr^eAPt^0OPND}()^?bI~GC03*@OpjiPXDoB?%fT+GN~yBdjm36W!xP&>CQo)+pZ2sYLCh?U<!~okKM$?E?Z=Ab$6Y9^i#kQ*(Mat=T~P|)4JgikG`DpGAbZPSufaxXxMp!T=pX2wDYQR<C!g6dFwMj1ii&Y?FdtwWWYRlQu$i&W?tsrZ-0UP;&Iuk8~x|}JVDZE?DM#ToPoQ70Ch$`W~rXDYdb!#CZH3(7Um=`%Ih-Zf#+c%oL%%M;7}2#;DC;aB;sS;sciA8<=Gx_tX5~$(0#rr8ZIE=wOV2g0DgGCGoAmD0~-K%J((S!{Y()7{T_&+?4Gr}-Ab<)=q<)wTQ$|*qrXIOW3chTrFn1JUoOL(=%}^bqXp@6h5v9T3uhOtl>Gj)&Kh6$$|QVX82{1Eep64S#hnSw?eqr$fo=}9S!Z3C>J_Fl+N(3k#0Q{8-&9Z@;`fanF2Ac}vKyIb`%A;O98-Yn>dwsw?5~7c%Y~;E@@@XTEp~3*<4@w}s*K{$-y0MbMK`)IQExy{%g}1FqOHEa1$)>Tgg__jU<BXz2*zj{WfgnmO}O4%*5#uQ%WFpAEfR6k?(CPvz}~%xfK2RtKE3uNhk?-N&=Xt(Hc!}Tw~f5Stg3><@`Rc3alrcjmi1yhuO=MJ#yBHI`XvYcKu<*xp&RltQiKcnI5STU@u&f8+c8$S=W0qgp_-##TM~yIRKx1?SHdy1kw7g_kJ`9AB8PxLPx|ERzEK_?bLbZZJ%|3+_l<Oz6ok7F!47_!VoOD@FvvlomV_+-2x2A5uEcorC7_18Hr-C_h262&Un)<<Z@=QkXVi-3BG#mYxg2`gjvh<~fr39zJzMXD;SpZ4WZzo7L=X4+c;m3bK<E081#=ArOFwdza=aJ5qxC&rT1B$%sBe*RT5a7sBZ?8;wu_W*n@c>1@566HZhb2HdaZY0!_MV54~8Ym@$|dYXxboL<FRG`aJU&Wf$5kqbOs1w3;CsT!W58M^cVA~$wizD_id*D$i3E^dBwXlW7(hCp<{cV-ijD&-S9a*rt%8TO<*Fby1k#X9c@Iaz!~O_{gAW39H4?3!Fs(KmkTUIjOtkyu*f_8T?@D46>Y|sjN|K~J$dYg^H=!k*;fmxRil?%!l})G$vVkz_lzh448EurFz@Wa@RCITC7@7zT5frV_YXi`8Iq*<{VnW3q4v#3B``?jj^>tWLqwEa^vJ9BAeK^g=}&$@F`(n}WVkX0!wt@b2D^P%8cglcM+{7!=*|VN9lAs(^<sR1v9VjB{E*4#t5|VqsjUA(5{|ks2k}mbzw{xjGjp?!m&V#<L&y@6TKdXt8X$|lS%^!2PnCDqPcTbMz`<?!Xxoao)#ib6j;0pa-cLhJCVUC-dDX?dyob+^;~|}kekTFjadg-FYe?#ygOT`;p@a8t"""
    r"""%(7_o5wXin7sJ13t`)yC{7koKY9^gibNzYx{%)-`p#6vCH}~Pq1?I0g`gKl!EKYh*U+gr$_00^G%raPl&bV8QD)|0*7jxEtEE58Q671o64x2tW&<85H3-+KbZGaq^{)|3ijCpg~TH1i*HCH6P=&Bu0vjkSXlpa1AJcx{t!LqLB<Hipd-`&$hYGTe&<Xiq`gkOFV>w`kQaDm(3Ud*zFQ_G+SmG3{hig41xu9mmfJLC}+btK*$J~#yHS-k9ugRJa?NX}+_j*nwap@l&<ua(3&c&_<mpMJHSqN1wj78xuqFClZ!1Pf30c#2N?#A0SC|H5e?M@LpeN4XYP?GU=m@#f=ALcYee|B4G31L&*mZoR^)7uH1Mg45;i9Y{j*W#@9>omTaF9*@pd{mR)d0ly3c-F&ZJ-dyhVKS_a<@+X#Tbic$50eJ|<pw8O?OsyC8M)Fs;k9-HP_zyeP8<-*u!ShAkp$*V6@*~BT_2nL1n}djc9k_3>+oL8Id1S0U%5G990^hQSJpUe^Y<*mJw<YT1xz}jUo$eonpDT6<rdr*9x-T(&8^Yb9Pbe!=K@sA`-$M%kz6Bw=`;T-vXgc+JqI$z=9CJhtin-lmx3e|@q&H-(8YYlJqMNS5z~#(b%t{kdi8tOCyl3&c_(i3u4$!h$!N<Hq5w!Tk!s%Sg^%3BTD9|$SlGy<4-ihJ_Ne=V~{2xrfBUa)C+<vO;y@n#J8Gk4S&D;gA!$wb<4ILLaYmBCI@yM^g;k|T(OkruE?UrS->R^#~`+EKH)E*dn_(k^NSXI<OYw?t}SO0@1qy@9!O&1a;I7+-cG9JlF2*q}&^I6crGNGZB2RS)Hcl^O(8j+d`2J7(tyS?GyHMe)72hV<*rnBB~M1B34FN6FuS`x^TIPw08bWXTUzshT7_1zjM#K&C)T<lA^^fz&-LX<*h>}9N~j{(S0D)x)0Mbk~wI5>DB5#&?$WWOX~L{Po}b?ggrIGzu~c;kLMY&&s(t^Dfy<0^9apoiPDPvbq8dh*>fMBAAsc71{x=eitH&_7&8W3CJ=i4-uaZzJnPu<343V6eUmZ6I{0<V-~qb46^m9$VAgnmwfNZ{;)^Q8I|XEZ5rT0Y9-~0?RSVQ;(GGNn5)o^X>5(?h_s;Z*Yo&w#ldG_Z$aEbtwn9F6r*Yse7g9y0b)CMZ3)$bdc+L`b5VEF?ab+;Nt;mzxO$crp0et?q2opA#cI?(2IRV|1gb;tj`I=j<3Nyxx0Kl9^Dx`nkn}w3dk!E-~}|2=jIC2^O1hik)59RRi3o_^6DLrV|NDL>QmluO$ZtGaJSgUjjm!YWk7CZ_ecZylp?}b9q>O&WPywBa5{7H`ec8dM0zapIn|m#69afI71;(E1+4g6(DGz$JD=sLTH&HW>b;bJ*v2k6@g0#&wf=ed6SASI3m9)V5P?VWoUjk=Tl`$y?M@coi^=cKPxTxpxu_E4_vk2{TedxPStkvLwT(5&;&1~~bI)vbb8k*BbuMTF0l~+aC((<Rg#&+ZvTK9H#V;nmG^fHr{Mi>-OU?vo1ml+sP7hb}%t15yk=;k8L{&ImTLnZH+g;}RTg#th3x0xp4g4v+WtTJF4f0o-3;~ye^@tTa(!$O&r57{UHEAYSPXYGW>y5N|?X@!lB^qY1DOjh8Qf>6_MPBIRE!uagsoFnH96gPFg<{e7+SeD`--q9V=6R&>0}5I0T=q2|NHz}qcp6;Km)aKY`a{t_XKiIa&o6v6W%~W=!yK=2R*`1=ep>}&oE?0~5uP82n@#q}n&&|RfGNKQkFjWUgek)_C=6-dR2(Wx{VT%o`Rb6{Z2M1XcV86t^{tcSS<#oOm0!%n+dVQQ_(u7r&h-zBFpaL2U=A0J5#6qSC-0N@7<`%MhudJu1Sk0}X{}4+?@6)J;TzpXW(zM{SAMqGERyGT`0ir4V1K_uXM=cY32c2UI{p0ojpQ;=yJ;6opDabf+9s;u0SoKGjXl|G`@DOhlQ5sPM$GW)Y@+jLW<j1H9G;*~)>UM-(|1aS!!Np)+2g}h#~Zk#"""
    r"""SI-=;miQRbPhGAU6e35dGY|%>dpzA?F1zl!h+L$3cPx_}O|Bst3X#I&>2CJK1<3cs3AoFK-S5Z9t5|G$a(PVi3Ge#qGgOgP?~nZ9_bWlZXaLr03gff7n6ut(Uw8EHu`nf&6&!PuOhNor(!TMb-MJ|+!e{N3PBbk2$lk@$)4?Zxah+&Du<zOyPwlsn09iL_F5(zj-;AE|wA~<^j#{W+MF-RDXPiTN;N8K{IoyM_r4-nYhu40+Pb<6Vu6@qEM^ka`*|P~m_B(Nu9PN!ZuBY8SW>#4+C^YyVK7+#>e<_l;kMz>s`mEQdD6e!K|86UJH}8)mmv}V8LUbt;nMkx}+=$8wPc|CnDm~RZt2*$)cpTfIFhCWwL}Xv)ZKCEB@2MA(lXS97mtmPfw4IWJh4=g?^wd+WxdRBJ*u@?(MC~qn7~NgDyv8CwU%uM8-0q=!(&En}ao~%JFAL-7OelYA=^cGYO0Q%iKW^N<%PG7b3EW2G>AoQC{pG!PBV0q`9VQkkU+OMB$uSkYWv?3LRj1#nrOqD2nLZ29Cq?>r*Vs6NE%(i>Ma15(*pGrNdf@;H=Ej#KC#nWVCb#2A=``$85r!XW*N>w*PLQp-F*CT5&U-IdJ?^3~5__`z+Kt*K1?~v;yj?B$G=%3+ce_f#6554vIJxZ}+)*JH^{*1!x`+h&U0J)OZs807fCKKU-6=IP-;Yt)yG?w<ai;yOHePLi7wO)=xx0@n;r1HN7pT3X1b~1iDa&zvozv77igZKJ?@7P1W<!wEECjr6lZzu0Qenuf0N`c@iJyR$%1M5CwYaTNH=>`CqLS*XhYJJKZ&Zk{(xoK6-VVm@a<->Vx-y@D|F(xK+NUmZTt1H}Vbj!G>t}6$bSEjeawb8AjdG^%lZr{1P@0+B{ho`d|90I6jk&7A6#YE#w0;rpO>04W5qyn(n(F&`%aQ$#3LNJH6{4ORkUVk>yrd#rKj6N^@(Peq1#NqLY}~HL7rCv%Da?-(^`x2M`%=9pOw>0pJf}J^zHjnpD=s3g$6fzDikryH;2<)qyY8RmI_(h?V$5&|?$Y}^+>ElC--T!2-Pn3RI!|~R4kw!1)6l8f!N3XB!w+Bxu!;b{e1+`ug-(mC-o4}Hdp_zFMgWj!FvTlgpF6I*nEG&Q1H!&#XX?94%<hn>6b)zJm#R3qJ-iiRU+2XBr&&e!#uE{3YW^0fN9-ZU=7d@ES5671C{uDY9^c+yw&Jb4s_}tYYSEuvJE+}5O+L=2Yov!HQ;80)7qrdE^C`YQ`1gVDUoTwVaWyoIR5oSgzIVuUDRsr#(q40ZOQ3dd2hapAH^&{GG(B^>Sb=B+uLPWZCHx!@!;ar_<kI)a&@Pp!uX?q;uy~N1OD>4!ej(>_xfeXJk?>>r#wR^+%7$~#oWEZ12c`z8D%4eBbinu1SF}f7UaT)$bcsHuOi!O52$+}g&XQaPm%w$g4l^8c2|thsiqxJ=a7(Jui%$I=-C_dN_F`IvsCuJN+u@yqtGtW$fitiVn|i>7hoa-=40x=3zI!~h--JG&2rXw02Aw~iXYof{$5~ts<=qOr!Sa6H0lgmAYS{3YiEjO~2Yi7&*~NK7R<Y1-MdiV(EQG^T8~L>H)h&n%UgHclA@imm1|=^LU$YFVjf0gdp6RsSgB_i$(i07YlI&a(=?64fl*o=6I+No^s-+zM7+-mwr6XCj!uf&0{hD`-=k0J~A~`c9#KAd9uZlcAb>i6zs8oh+PfU4aMpiMrAB^`5!1_(J8Wny16PEkGH}DpRDWSd=+$&0{GB35r{Fpjd2DX0Lz5|}AwX^m4`9pWx-ygt$yXYXC%01=bx>%+u<R#wl2|w_AV&H#|aiHK5A&3&E4oei^#>4gFncrC}7jj?EWO{5q(!e2880^oyd^n+g8>XjydeCU`1FlzR;}B0RGd*JW_(bLP$C32Nlq^wbIqYVRznwk`J<z{HkYD%8c*U{W{!*u+I=(M9<az$#$R}R)IdfUC_x#tA06X-?XritZ;N17Ib{+j}2hN*(W`T)UbRK#o`mrSH"""
    r"""kRF4y*J5?8SNc`E=lOcehV*%?`D6Z&RBQOXd->eYR{cvM^5)}2-{0V<xqufAG+U%c0F3DVGVdB}iGoA%D^00c?#mX=E5?1^Z<9!MKZ0bylfOH8*7A+yc=xD&6!+d`O$boxBL{0YGgVdFXUq&K^ie;3I6k+Y8NpZmy*#xkXn8+AVzLzF8QfIy8Y_kiABk>%c|m$L>9dB|qZ3m*NREPF@K3K?)Nh`WrSQ}F%?_>Ga(`CA*L*5IXfF=ys_%eQO9v8(Bfc+-h8kz<sa`JWsfmEl?#h)kSGY&Vz6QJOYCiG0cNFUxKpf8S`Kw;bv&H>RkDwsZ<4=N>`LiCCE1U{4A8wBv???STOam|sT=`j;l0024EBnPEa1hp>GPd+Sjw8$+G)5&IcaMsDHjww7NuJ>LnZMAXSFG$Sw<Ri99$KUBj(=>aOim0u-H&1HDlF0V`)h;?`ANC$@>|g5cZGB-tNo4iD}SHiTRxxC+lWc^<BINl%?s1_Lj3gxgZm-T#*KyEuZOoZlR<w<kj(kXD|D+btBi{$b*Y~hn5jFHE)xl^tZ%WM${sWMh`^B)E7pz25|d=|mAlrIKD$5dMv@3SALY1VsM6V%JA>VabQAB-BN_JTUiuS~Ilp6wo|9^7@r}7~43CW}%xx#qJ67la66vMDPwS)E?_kEuN9D3R)S_M)HJg;j7yE!T0z>ztXc+BRUe0QIM1*B>_m5jc0;=TzWqIOP!7J3Mws7&`$@DJJwYcDZtio^n<vx^LkJ~YheATnJ&nPr@aF0k@fHj7Ti02wb{ozit`6y8xfEq8o^#2}gEh~6?5s7bRoGy#t*U4AR-)3+>J2$B_e{Xv3-~Fa%{Ps!4rNlb%Kdha}lCxZPMPJ2p1_%({5D*B|g6Nsih#nzY2|a!7bcHLT93D6vp4C6e$}c6Md(YW>t?iXQi?H|@^A`$kHF17(Vzt-tBG&zcq-TtiAzu76IJ{6v*mY-a3ZJ)iH$pXx<spZpAprAJDkuDpH5TR`SM8W-B$)O}!Ps-`w_CRUyl6x|cU>)L6xxL{psI@O9cwvms;S{xIOf97=nS^HrJ&dhCp~vArNh=$Fh4onTbbi(x!dp(lp-X>I4kN$2?lUW1Eyv8`sR@nZTS#QioYnMZ8i7%dvxDh>n^_WzBO12(T3GZoeECp@$TIv?B{Rz-a<wm6Kkk5#C$iJn340vB~i{Na*JTxh~Fg00mIxsQt;K)!h<+5!#+58J;vO7aQ5JxX;f5w^`L$iTveaD*Xsvi7?I$_@|)0STUmY5$4BMEslu^8j3&b_=B3k!movE|cm(170Z!i$LZL0?N*6s%FMN$QRTEyHl!FSCx&juIFx?->*hZO+(PVPucz!-=wXTLhHY?$CT4o7iomhEi>+=r(fDLshw`5E6X9Vi^<e8s^MZ_oz{&_RrB`d}3>;Yq3fP{Zc4{NEcezIF#r`y}ytwEN<g~(x$dsgN;RETRJ+Cka2p>cix-qPn<?k@-X-ng*Yh-H4iE!rdG7(s4>-w`4{V5t#qyy;oWz)^HsLiFO~o4nNEhYX8e&4JJ(m;=1$%8;#C)aV`Uvqq~`-p+pj7ldD^r#N-mrC00=<X*c(+pj%6us=^98(m%Wr2J7_bw1kk2bIh6alJe?1lG4^M(C=V;BBNb@r0Xc`h*!&eqK9l7d|vzow#}^)d`W94(_ql?2do48v901HEZdo?HY+t|AhPRB_EIPZs_PEf1k79DNc3w5FOs%k>6!v243QN1mv$Rxk@rPm6~#!mJ?W)zc#NFD<6sMg88aJopwY{bs&m;56!N`dB1@xjvZ4FDF;BveR<OjQtiAe*sM!{Z=HOHj3WPh;>JWS;W-?X?fFw_I?Hp*8Bvgzd6soV3wz@wq8-e}zK?uSOWqgv_Yn@lmTSm#A%)Vfeq>w2u%)@oC3AFUJb=Cnk4AyK=tou68!?fz^6_yH_+mb~ZBPj{&lVf0_j>!K(c;O;i=>)HnGDM}(Uw6ldI;mksq;cWM2a!KMwxOr72Y0^*M0AaDOv0ExMObwe{lF?x=>;Y"""
    r"""B<ELXd4DfvgmWT7aay(63~vP?#wuvgfFv6i=1)M1f*43+yZ!#jL4<CaoXALz1BEnZ{$8~+rp0)@NPiD&W^dvmJro5k(+5=Ue8V|!hDDImHGme7-4eYeog_W1jkz6^m3klWY=O4z$sb@yU;$j8Y{Wl}@-`YDTe;Bd?(OfGPyL`DjY7D~-kxr^-{THKLiW2mNCyV<hixU0PCNQqZ>vtNCB7=!uQsg!`p*ejCsKI@yG*eRwTeq$oI_oDKFi!&kurD0>)=iCclx>ONwkZVn^WHqe%sY-vTs0rs@*&rv)HV}&Ns}BWUo(r+=hEOwFgJ*`1hUDP#ip|2A&CsRR~PBM-Pnt0XMO~*DlnO<w4zmkvzdou(Om}yEfh>#UH34xI<ezo}^op^ibr6^|%*09#oPaNZ4my4aB043h(4xaphoVC*s*Az@?A;P&S?Ga^-kLYS-<$+08g85{^@@94-@U2cLl6cOSAzB1MN<oh)vE+AXKw(5cBGAjPv39(S_QmxxI$j($~-qrN|d<kPp6H^0O#2#8@%4@YH(x5g+%%l#f6Tt>)LL^I-7t1pLW8xZ=QPmkfuSu~ix>*>CHP`TIvWIo`!(BINS^iB~LzgrAR7=7w@)al(rbZ8vUwVKt&=bMx2H}h2tgGDl!ABHfq->d*t-<7(lXU%JNH?Aot2$3FLc$2-XdiE%Qs>!U|Z-30zSIJP&g+^DHsQo!;H}*(HE+ktx{|gF`W|fFB6}!lGbdVrBUzv>hzNVEoEZuzb;Wr#Fo?H44Tx5vbThjr2?#<ifUWM~@kt=7DBp+0hL@+NPRQ4Ud1fQVRJ=VZPAE=2V@ugaK;Wtux1EenrR)T4RaK)dw0-g}^EhS4%x(v!@Rd3ubL>@#I?%Va3ey7SwN$c>It7ETRK@|G-k40ouWT?2?^eC};ytv_OO4WA^THtxD^C!luiG2?gMrU+U5*l#1a@=$e<?%)ma;%McZDP|{3Zg0`tIasLnnWt9?_8=C*LJU>9&&#iZ+uzk<(Jc6bsnjQag&G6=)sR#c1A?|RBhN=)tT$%rglar$F}*nzdq07=?^7%HZ`a?Tz4f8*a(S)Fj;@NoPoZwYWbLIkMBP^*K)6Btl`%qPLJ#zQWpCSP9RwLp74TYEir7X4m>C@E@$$P%95W6e^&yvrcWUKLUCZ+5to%4F=@gg86Pzs-vvSykLvs6vJ0hxv;RG1=LF_T{Yy7@PolI2!My1@p-!iPTOO{JrZT<63a~qdEz9?3^Y7Vz(>ndsPj_{3#6}y7o|chv7S5B?E@=uztb_<Ifr`9-@b;)UDVt}dZ(t^jHY@IPvfR0^qQhXI9p8KTOM*20M>dn_pG#d|hndc%`TcO9-R+|XO|qh`sX1aqkC^Yd_5P)4FuiZWbeM$`=2=<$8-qB12*3O96iLh5p;yk4As{Y?%Hh){kEiBK9m$u+1GoMFTF&*VU4-oL6Y|@tiv15aRpH6sLxLN=kC)=Yr2XKKQ%Ttslr+D#u(EqZp~t_D2t0a6`Nf7+_0=c!IaObPqC|Ctuz)P7;h3o?U{N-;ysBm|p6)+YK3-qqO|c&x@qP*i@N07QN$1}XwV>v7^!F(zfAA1m+(Z2+_vEG@Kd4llg;vg$<hk6zl-Zv*?T{M8>m9mpDZM<iAUm2p(keq^Us$Jx_4QN&TGb{H`2N~5=$Z;45k3)KX;@bBer0~Zb8*!Lja>g1LYb5fnGV@Oc;I^BAe|0)w{oT|n%`$8yW4I>f4|3vCEtI0W--51`4nZ5B@6PhHA`cdc099huu}5h<H6A%8p9SK*py6mGOV<~lA!7$V^J8-3}=mk^VulF>H2hgX&`|kQxx-+M_J;th0s+QIqqSC{632VjN|&1!Y)Q_Ad1lJoqYYI^-A0a;L%()Vkc^_iQ<fQ+n{ILcslF1CtW=9vS!$QjW@0NYwz6MtRwM!z=^4xKfnDnPv80cW8m&+mhiYWiu2g_^l?0f$>FEJ1IU3%;Eofs82J?<;@~;nOGJx;JshPggs2on6^;wA8%C;||CVo?BA`JdsPJ;J"""
    r"""G&?^c_YT(S4IIyct8;b@aYSLRjh~(HR3<;IU)}c<BO8pxAD{H4ZVWex_u{fr__JG)n9*nvuP<0__+%|wn!i0cihmie%Z>*aJSu}nZwmX}(Q4N0@dh66&Zv|SmM*%-0G;o%SfwyrR>W6`yc{trQcS%H(4-e;dtSBNAv)g3Q{_Y1_v^!^ms_1f`8^%nYjwp4hw!Isq@&?@oNWw4uhgZ$@@3F4$K6d)0h`P2*ZFVs8Up38oj(`VDwLBZJ!C<?RYli*`Pwj3`2H3e;^Q6xHB<_~Rd&6SL8F<Q?=HZ0Fr<Fs>+eTuADvWxKNAL1S^4e1%4=PjvDWv|9rz3MgP~1TK2lWd1UiEQc1f?@0i0uL@*`Ag@(Y)43rPV?`HEkt<+@RRn$N~flXXo4`m*Lb8V+{x*FXG1nm1}1UEk3^`rs7t`LX#E%N{Y1hY7%mcH-ll?|zTlX^n;Eg9eh<df|ek*~Q?_>F)WvSRpA0<pq=_`4)|?5ntHQd;9Pd$<Laxu61%9zGu(A{m3sl+k}@Lzd%|-Zv|@994h)rnVq3|BQLNykYLWHv>J8A3$iUBV&a#MtbF;N_HaCZHqF&RW7#XC(8=^xp&rsnDQHOMf4k(pZCq0eF`GuiMj6^=s$l1?Zkh8n&Ek&QCcQ{mTWbOOaW<TZ=K+m{bctW6y3~YycO;+ccI|-eadnv8jzkRU%jY(I`*11re96h5noGYq(vK@@d0@kljmN;+kv~#7waIBGz(er5zr9nps4J3hgy`LGkKvnt;%6{`#Vn%D+$u!Us<~>E8Z)S$*H-$<1azR(G#B^dzQG@Y1!FuvjTeGLK)6{wsK-}VXwS0|hx=h{4VVDG_mwr#_o&utN8ZA&HM-fraUM*bV<J}=R_^ip{ME8uZj;|7TKbH<8wT)nKf69lhT;TKJ83^1jOa6ZO19xyMJ`7j?;n4c{4V1Au&V{!Nw)KSdG{}`InD0Z+=h0J7MHeYG7IEUY8^H+Mk-O7$l$t)_K15Yy=qbse(deR9~ddMz*}ilzOVtLqDBtX`n27<m+VXHMx=?AaRU$2T_%B+PBbt%q%@5pE#9OmymRHf1~eK?=Q;z4W;;4{6_tcL3^%w&pT%UJT;=S{s#|@e-T5eLa|ArgyS!Wvd6~&5x=+RiR4S^6a)h6G*9;E~iy}RJI;ju*Q6Ky4i_}FnO}2?n`;Ye~MncyEY84j%JuY~z{Q30^=hREJ8I#mnhHMH&Exq9`0|1!ZuO=X!7fYxS<y(yjX+Bs2{Bf^b|J}Vqar8yHnA-BYrdgSd^f43_q7W|7l3voz+_?7%_05_Z)&3^AVil9OCHkNkyjRXW`yi=my$oc>Tn`rPS?*)q{pvh<*?q$Js{<<E_2Q?daw@mJS)S!i3t!YuJw)lZ=?YwN+2nqLg?k10CfcRlD-qe9XrHIxVDE|v)~36(S3oY+CISd`lRlh)i(G*9hMnz$9tl!xf}%%UYn^i!$VLZrY9OWz(9GuboosP2sL0!yC@d5L+<Bt-d3R<QTzA*<cgITfRO6tYJ>~<>XtztiJtr5y_xCgOq+>W|12=jo4*L1PVDcV5gs-NrU)yI?nP)zc$ZU|-2|?q1(O0jBivoBGp1fn^5f8&#4qpCHnp!##D!bR_&qpKDlxnY+PQo2aI}$W*@mVKgF<yMxAHc<A0^3o+`k>P@Q4^7TgbRP(P3FAyY~*CrFi~gb8~;wyBgr#5dPU%)2x0nzE3)-nYNUz7Wfy*ZDdoJdoei;h$*1&pDiZlB8p&x=A<?q}AA)afesX$$J=6lg0;<YdzvL%{I~DZ8qYS#&*nVI1*NS%V(n>(sTu2;|f_&#3bxCNUB9(f?SK!){OWVydItfVJzJp&u2V}tHNH?CAS*ON%as=P3MEB#7I%p!nw~-Un1b`qRZ1}Os8-K9(;A86k>)rC9>w~SB_v8ly^*p!;%T)68_k36bF<!!Gt$lcF339tETaW&GBT1jr{V%S25a?GG>OaY)j*nj?b^E!;<g5#$j~*DO(b=Zs?-fG}c-V4H{}Im+jhvhZLwx%g"""
    r"""@pwU*ARZ_4DvjCoZfo~PTs)}+qs@f5A<+cx(8tiMV--4u&u-N2Ind)iuIdS@XfA9h?&_laN87aP5@P#O{W|A-GrC@rGwY*sATaJ)G?#k1fA{EZ0A7E*0<9SdKrEWaFL^R<KOzW)2zSMge*$ME`Vnb&v=GNS-w;7Nb!iBhBx;O!^$076gr@M`ThlG{sb&*`IpKt0^+%cQaaqJz;K*lZx1j++V|Fm7Wcw++31u$x!UAttAlw_Xdy38qS<tolj-uZV0<XYsTR3~3Z-OiIA@sSvGro3cp*aTWfcH1;BI$27sRI}d0<7>)n=<Jalho+hJkhe8mw(2E{Z?+C-?d$lDq$xRrG0~gVFt-H=#`JHALjTo1Kk$Y-2RxCMCQDCs2QHqM!XX$7k4fK<=8@Jp4pAK0jF)?4H=44*(cr}lnE)f(7e8lruUjsk8kByT#AVzygcwJ@jkxcy$_^(iKZfJKRSDEx^|c8_HE}_^u3P#NP`?|47+D*NCffPWXPj6dPw4O(c|}fkn|a+xf?_7c<jng5Wv32!NvlTdl6&!Qzw47zcLSX;m?a$Gy6KF%1<V(^?YI>U6N^+lk$L|1$>Sl7$={;@u&9Z=}5m5W|cq7ddDv0TOMsWf)#C02?)A2=4I-o+<u;MP7LET04wMLgc&59`eLY%OceWk08?gx7$J7C(o)kE!)qLk2WEWlALqZL@M2mQVq*BDdih$KU6Pmo+M~3W_pCMN0Fdj**8S>dN++nbzfZ^a8`t6={N*`0ZCZbHANkwRbdE1>!HERXi2qz=t3S+)<0VgexS&|}36=d8u6dTwx>|8(Yusw8-eI0Ni`%IvC)KiW4!@H6u@}xFmUlMri}A+g-VwQjGhR`+c__7wrhU(R_QF%rOnqV^uzK@6^n10ZZV|rul(=Iu)M4yFYM@~@2)PwH5YA(1Bmqm_%hKvO5B==V-6ui|@_rD$x7Vt$rh<|O=xb-xMGWn%=*qIo@PHwM)YoU^dRoG6dn|B(Upr|h<(+nYrY-JE!6NifPNxA*o$Q^EJ$F64V+w<TlU`2*rW$G8Hq|P%TF5<>-~}^>bql5t?V>xWXLGKF)cHcg*KmAu<1N~sG+L|ybU!{(KQAbj=t&6ZU{PMk?Cqz)O~b>4-eo7@bD=SJ6#QAY*}I|$P(ggKZ<e+2fHMT@sTw$~t1hm>2H1O4dHAOEx$(+k=C;#|-<$pBSK`84`g2J+CD2>s{^ah{rgh}at=5#Oc3(E#>Acn^aH`}JO{9%%yNcSLd3REepQ~l182oMd7gT|SGXTIaQ&O@KE`O)})w|W#^Yc!a4Q2P$jT$^kxLvW4Jc(T~;@dmb7|f(c?*n_e6;xfZOq4>WbGs{WP`>CZ6xBdD(eUvledzF$f*}Z2f1}#f+u@e7Apby7)7?wjlN{|Vlb7au)Q`C>VG>k^@uEMj?qfj7rq51mZCQsC_*USjmLuwPze!`xW#IG}8Fs2qf;DB_R$e}<?}}W4!ziZTJ4y)iOZY+WAlO$!D4}Smq~@ZYZD#RCA(g}CNT19@7Oc~wYc}G+$!GQ<*7>zO2V0lFj;H&zoCW#|JhyW~o8QF{e>+@cug?GvCoJXa0fpt1h}1U^B6}?y<-bNJh{ET%xgtbw75_T62zB$LMbyV(;rO4YbiDUQj0~7q|5Tjw_4kYB?S@M?FqinkfFg~NX1<_wuK|<cd!)bpYq#NxBVB7k*B!Xt-feloMZ+n`gB<+mWL%t|ZQt%3^7vmCviIYz#_8wum*SItkBo>)O%aK}$G3NWPnU9b;i+-g@i$!VR{PblW&SXm)@;yIk)FFJF?^!U-EB4Z$@knlojDKSK2f*xom~>h33l)E9GtubYpZsaDf40rPI|C0j4!c>*b2mu(wzto?gZRaObm{|9O+^#>gA4i$N@GG>HD&LxF(W^1Lxi|mFST`_r5+sU9dfFt~)VMVT~8rBvb!GB3uT0z<7C(-A6Zf?ajbaAA2F#?*IryX$Jkez$aEQsGcL^qzJ-qGR*;o5tIkza*y`|_1T5{D)^x<63JxVp~g5F"""
    r"""TmzonnTZ4>Hw}N$Pmo#9X;w)y5QVW9!r%xp(OmO<saOGKiMQ8WzK9_rnCEFh447wJUn|H6YtN|8vECM+TOM9))}&qpnRLm6xSVtfQBd~I%On?S#KtB}XPQ_}&+MV=k6>rr&tm)<g?-~?dj%PzLA1@0!hGvVnf^nJ21TjOsV)I_GOiQ%HW#k(yyj6UZ*jSq_T~KJZ#f~oqc~8AZhW|xu-nI&NG*4MBj9)~FvpHaOqkvvuHT1}*p=ty@N7Ppp(7796)KQY23^tIj91v;G!WiGuao^}Y!2QUz!_qdeMMaS?{`=!%XAy+IHWIvDK98YKjMvE4f5Gz%M*>DRkdV-*gZ&nTBcpi4|l9;Qv6z@u8-TN7xN>D+o2o%+Lgsl7Zk^67NNgZH+;CnY(l9o^msKxwTT6lzF`0{G--pZZg<Dz$P;rI*pChI0dj#6N#_*b!eC9FhI6m&<(y=RQY#L`zHJ!9%FnnH%fGZS0{J|PSkomxz~T2;yOseNeZAf=Kgqfm*GAtl*V{DLbN>2*xctnK_+@OKAU?rsi40JyxE)K95UuF$id7YdWjP^ymu*-kH?Kjl4YHe^$vjFWp84*Wwr%EfGhTn=Q-Q9d*j;Y9uz{-j7pPr(lQKS!&pw!WXT{E?WY+1J<``vVYzVv36O<erCSa2})k&0at1ZsMOe@d~HP|e$JR~f-mxw0kEmvl7*+Z$4YMtcEmsUG*cbx9sz3OjlJ$J`FjN&m!S>_dT`C3dBLQm|sk6$-4gnEn*lLw4e^A+w{+ifhX?v`8Or-Bez?n80Q!}~SX35xn!1ny{QsZjSqJbR10L`NqM5^$!5<?i=XLI6F}kGq)1&6byE&3bHf(X&>j2%qE57yYIoBS2yoOH-D_f*WPN4%UuAnEdx_2ga^Y^}k2ijCS~_Wa|}u0{w`8atXabx!;|w%RL$fWC-MyF04IwqA<%Mog5P9`C83oQoib@cbA8klI_087R~N1Y8CDQ7hXvylOK$NsK7&dH7B*Y+40|i!7i&({yyAhn99obf&_tPby`Kfn)2S-C6_l~D@>D^Gq_iW%wOVm=Y68j$qioqr|rVKFt87UO2n2tzaNpkrrw*lC208GO@3ppLIo#783#CZ0|iztS#`t5yPM=?sf!bpBPQ_tfEQ{K0-bNjf-|$OMxh#*uye;Gdd*)Y&NQ&-%J_4^;FI1Bo7?$;)>IWOQqLXX|8y+_evKWT_78c~=6U*+%T6Os{$Nt?U6`8P<?zWj9|InTGIf)SUL3B5@r%1)5$mp?n^Rl;DaGd<oeoSz((lUdF;=o{LBnl(?-NqOY}rEJK(Y{)yv^Aw=(EUi+4!;9x>c#yVKB+?_@wTd9wn*%i+MYoBd%$5XeoQjAy;Wi0-^2ExAf?J7kqkmuq9pdGQ7n)%*E~_@fV@HUC6lmw7)ED`T{4fV|&wH<c|7P4=6dQJ2?Jt_}KyAdELLv%sr_^y(?#J-^UUj)WZ9nZCO5^U5^9U>vgNid2PY?BgSKIJMnV?QOtDq*wL|uo=4Aea#(UVr^Iv0DDQo_5%G9!-t>n#bYo3=hdnS}ufy$;HUfHbf_7@@BO~)7Bd*JVHENQ?<l+k;uj#(8=sh|N;*H*X{gc{e_(*hkR6eAQ0S);9AyY5k8Yh?g84Io2{#)t5OeV$+2*7@gj6RvW_Y3`gA8unMJg6~Bz(k<^zA5-~-&shCFy8Y$6wRog#bWF+SMr-_+3A)I>F#dEARtpj`}-a~>K&k#+VYdfdWf!!fH}=8DeN;~<q+h0SrMLdIWrM?_QJTnXScJjWP@Fo-aU5?J0_}<c!|pgYV7hHx(wf7F6|o&=C>6wxLC+jxTJrc#z{fEu9`#UK&jzAwL?8!xg4d3D5maeGSz4NmOG;E%Vwf2ALCum)4hZ9%<>7yLiYB(n1|UHzaSI7m?Nflr}p@LIS^yt%tuX+cMMGQ)2^g^Q0KqT_7weM38=C`8&X1lFx+mC1wx(kb~ytTAv#tskSzvdKlGC<E*@rWYC2P0VBhRt2`A`m_sCfeIVn<7w$I<`<o{xg"""
    r"""{EzsRmhr#4BYC(Z#s3F)WE%d<9m!ev@0k8yxg+K9-`tUA@h^8IN?doiLjDJLr26@%JMyo|XUUA%VtX_lrrbk~<l}7u>Ks1d!l_htDzX10P;8z~E!0;esi4AqG<Z*@5ikkCoQ8D>Bozf0A08)L!D_wEs@<48(U?G$w<j##*@5+ws$VJt9cyelA(tQd5({i56Ds>c$cH82z3+$n@oe=u;?o?6>@6*nSV-0K__r9ws8c^LHEIOh&)x@tu@YPSp4L5Zcf|YjN^=4(jJ_M4lr|2;)ac3k6(-t@FBq`LcE=>>k8=-dU~mGJ=qYCwc0WPZwW#_x@2ybAAe&XT>epJn{l57u!qUuA04Vvv^-;tT#5KY7`KfRE`*oAT$LANNGemWOZ`{807;cm@6Su)WdLE6}?txxT^Wo3Z1*`VDxgfEL9ouP-$hkoq#rXnGPlZIcS8Q1oR*y4-fgk_2U|!6s{pxx4Z{b%lgR$T|d`FBH1(9Uu@kP#L0i>#Loo}x7XC8X94+#no7Bs1kk!Vi3447{k`4`SXKKZ?i(+SZ=gQdkQd!az?qrqTWc3%&T_Jz(a@W@;MFs+&6k8-8KVAgr}(+QrZTcbr(ZgVK{%moA{e#xsUfsvHom~NHe3}^O%{%oxE+UYA-o7a<=;>hp{561HuY&08XAyp`NTN^92ZQq%?1>)Xn4jdX6Lw4VREfDHXVtwfI=BTHGO=jd7;_B%@cGJr6PaePIHlOPy52UU&H)|?P!4M3{;n7p~JCuxm=#R=+awhY87MvQF-QoJB%<sZH4<y6yeF{C(t5!5S47iJ9izlGu7In=L;|T2-hp^#@F%^}B0>FgfXbP2Ao=Gb--B`mwAR11$Vtv4ke!Vjc83_~Yi^iuD&la-8i6Ukqs4dr{mze5UA}ZB}S|U`#@1(fVd7Fj=55MU~#oxtoQjnL_>PnnmO^mM|t%rFXuk`mL9VPA|yOKWvjKZhbxa$va6`#lD8K-+z9Fb`<uPLAIfin6!SU@)Lz*|=wn&1fVdl;_08(5rAas>~_VZ&zHJzT<f%g67@yCuOVF0IP#jx9FH5Tqu18{#|ZpjNtn#m|Z69s;)57C2zVzBLgTf)-2|6O@RM()FWH8635%*Vp9<UiUobY)lJYhaLt;Wq+2QpC^Os<!K}?Utqzh5oBO-8E5z2K#g^ZE=KDf6ywRzdeNwwg*4GymZn&ldrJijdyt5D2R;TvSzV7fFZTE!bnGBc06Ytl5X-YJ-sE{wA)_xI%Bq#fmO8XYMeA&Z)6wUSD$4>zh&d5DG+;ov_y&}4pYHpDjAN|XJFy%tM`G~yr8u--#wt#})KnI@_Uky5YLp{o6OCD66wpAbOG<&Rphyy97}=4Md8E9#3%8O!_z&1y{SZ}qxZ?a=&$rviiFfbz;;ojK%rSkF75K&oHy>i-kX5q8M@8?{3i8+&wF&wHmQ!b#!4^!59eJqy#|u>S;<Y>=8%Q#xUb>~*<>*M8Q-L@<sOsyhR%~|tZE>>K*7^QCjKnwCe|JRlliEYLb=Ti>3aA5C`r?l$VpjJZgbDLj1ZhkCR?=~b#rE))5Ae#0^&&8D@iwK`0+$b0C==7{@xWJeAfGj2%-;KruIrt7{=P<>FIZJlkI-Zl#!l(u*woz0^YLsJ?MT-a80)#^<CH%xd8?W9imu8-rPC$2w3w<G4edmG%PNnq1i<S#0^iO$qQY~$Yacu&fW@-Ct@O?<)s@r}%H8M!C6L6uHiD7YgvVL%emx6BwCxp4-xY9&?4|`}qw4r%%VCdZj>&!Xo;Pa`0SdQ3SuYpH`B;Sh;Q`c;)kIKN-d{y{1YF_jC(e5}1=<Icc##`H*;vPR{*eTLTeIoZStAagAmwG``BVkC8m-trrH6VtTCR71dQ7fD-+}Xz%MK{a>FC1k$3dn&lAO8MkDqg$va?d?W4R3PIttIqqtP^Lm&rY_bj2>tj-B;Q6PeH1Gbx9My=49Kw=MVo_1oTbD?XlZRzAKS@8%l7#|VCv!0)zu;Rr=>$D)=Mj)1xfHm#2we)RV<*D7`WrJwn7"""
    r"""#^TjSBUuJfhc#s73X10)^^z;%L|3{BZQHwT$q7s}5sG#0aqeDLbnSu+a8qJ@Xt!>--{J%5^?~WnFg`6JcwV9OktAj4G26qRvaEyyZd3OYs-w~@SKs~gxHM|fS8laI$$Q2Rb#E6mgQe~2Tz@u-ob7gk6awPOTo18Ag|l)vxm{p*x`O}d#Wlq6w;MWN!|s)=Kq<Y}AL!I-Mm{+XghDz0u2=G-6*bx(_d=qGJJ7GA`UJ+e_;0V&V|Q%vl3yNg)lUxakn7rycuN;U*52bQcWL@qImY!5S>8KN$NiMku}aRW<=E|UJk;O08Gt?Z;|!|g$bUJFGm@pC91BUnUXun8QM!EZn9m?snj$JSVzHV!x_)Wdqr!@@M-$Fd#P_z(Jz>89duAuVBxaH~3q)ESX$w~M?G@DBXOoYMN9LEPVK@Wz9rEU&?#EV9cCW~qA%7Bk7F|RKB@=$2aofj?=&qc;F*4bnE?PJp*K^oKLH&f-qje@bpsxClft27Gm{#It$|PW1xwAj(aj*fn1ePClt)ql@Xw;eF`F&eHIzNYkHyq#Llku4}4|czaba>~2fkcsK)D}*{fyys{v^6&*EY3Xj69Bw97Y-@bt=Rv1J(<774&;a_e=4x7Kz0h5t;$8_Ni1*gM-CU-JH_hk%bI!O^aUIXz^O3>!%m#Fgz*^q2DVc>|4F9i{mDILju>*!&tM9&Ot!Kz9HT}$uo+9!z0DJXR@n;vgc2Lj?sxvEzwRqceq#g^&&YPzU;4spe>%|VEm~KT#|AqhVlDZ*h9>rRPwYm~$|SU;veU$O&Wd@OK%u+z{9YWW(d#VI2YJWv=Zr_m<>1m!|CH}<45iUgNha&uH+-+p5Mp2pa|d5j*bf1@3!>M&IXlzApuo(wdbhl^&QXNUrOUlEF7|mP(Qa7-Bs1z_Bqx&8d9F>SGonK`vOLDm9pDl8%arsFmBS&uLRO`Gwz*!eW%ISJ>vaeo38E9E89HWIvY@lA9TYasV)MV(yhu=6+yK8M#hd8>_kQyTp~9_vMIRE}F{9c)>$Ex3e933%^SdZkRVLI2jGr@T#~%p`ce9jT1`UoB0=kxy7rE7Of<>+U?eLd93NMaB$)Wt1&aYYWF6W+6@j9x{Z|<AnRuhBu0U_g?Z`|&q9llw*b3!-B1!A4n&?EVF^*)NM$94Y&jEjMk`CT&jpz4tOm<qJihfqZ<B0hYC<n>VnV;6>i%P4mDx!t7newR1au)rB^fy%kqr{<VETIKK%Kdutn@89u;z8kB#M%FS)aeCj+!ojXmYHInjwoJe3uE75CNq~kRF)ye`=W_M;@TGjh<DZ}lGNY$(x}xw?Sqfw3Qs6gZ^D-pyCi?>T>(HJ$?nh((yk^kET+*d^wHADCbHk(h_YwF67g}rVX5YF>^5Oor?5kD+tO|qD83drBJ15%Rrl>Bm0VN(*UjGAP-D3e$Y<$MA)8o~pRq+tT__Cs(>y!-C5iLRf4x;_ho4717Qaq#iO_g<Zk9WsIlh`f!L6v-!`q1j&M{#)C$oS864yy&DK6C+Q6{vQAh*hI8*zkRpzRg>H8_~W}A^vz>tsNd_yoPg;TN@N9efuv+Hc$CBmM`V=Ns2vN@~-hCK`)RsqdB!7QahceX8por$m-UCsr{yg$<WO_i>XxEQDQPwn}zBRMSnuZlcMzvycL<I-?!v?lZQxrI3-zfs>g}+r5kz7Iqax0iicUU2O8>Kvr-?Bi3;WT_-?2dUBw%JUtiXP{R+^^>lt(`JQj}M#~Y_oh}u-!@umIIj4DN_5B<dg&eA~d{COCTh#1_I!^b!nPA{I+91*iTNO#N*vI6c~F@`M~ySbPgt?9(4NNX6;`U|7Bb$>1-|5b_K#%@EPak<UdCz-RZ0xBmL;z%r}Y}?{*ui-m_ua<Q}#9n_yPj+82U?a#6vQ!xIcv(?<$*UHBM1+UYZ%D3RV()Y|JZKjlwb3)JP)p<IVQdPwq;ff3;Zj;14GFi1Y}>5D$INtR;9N9S=dx=S?CFBROM#wE8oe@YU3>Pn0Nsn}n!^FT%_<=|P1Ft{"""
    r"""{fOB(yotnWu>shO^`NB2f`}kGMCa_dZ#kvq9wXNr<flB8*ra{Vy-2a%ZymDZD}S~zd6$T1b<Uhk4qTxJ|JR<cI3M~u#j55NRRz?V?vQYsZ>Gl}A<A!oq23ZTd(E?Xh#mzFVAeB9zK_46H(^fClR!OxFXK3en-IVArQlewD~@goh{1TU6TYjB*d)I)RHX;N79RbUl5(tDNAneL&V-xsz#k%?rm|mlq9%<v=ORn^#0*9%{Nme1fEd2hKIgCd>?5oKfimn%wHG5Zm(5t)RDvU3+Og*t$0|KLUh?vmxz+q+hW^0xv3RP_=})G<zgOaSm&Zd|UbQQ!S4tY8Wbt16*UjP;m%RK0WZI?+EYdQ;Lzpfym3B|}Navmz1ZhKp{b`wKSH+be$E)$Hbeo%we2Mq$rO<+B#iyx~!{t??oc6soKiEtKo%awINhhM^Wndb9L4|BpIAwYEJb$O~foUFjoQbcj9naV=Ouui6zA+mLyvj4SF6uTGoh*V@A6`sfQO`N%-uC3xZJQpbl7Z1dp-OpRi2MAk9E0l%o!)3Yx6uuyINTpm-CUZoelyt@{H@uHq~bfq-fz@@i<krZz+*Wux1~v<Ss>)WZK${R(DxIztiH5F@HxU%Ac_}y0h}D%kHmOAhcMWW0&NbP8OQZuT;5hUG|b)krWx_e9Dv3cZ9QWTgx8sVt~$4TgGN|I*)=~KI??SfaI3ucq<1mujM;FTx!(J)u)pfz^W?U#BgsFrkND}jz(Jx}Fs#&eY_WO-Sx>Zw9e0WytO>u`-n(o9Hc&r&>Vro7G9Y>Y0X>BvPVw%T>*CmddjenPH-Td=@kS&LSLRGV3<T*qRwDWw69#hM=P<3>R5AWG0#vk?puR-t{$3<mRlM7V=AK(?Rm2VQ%yR2#*IcccS8^d4x}K8a^Ep#bF$KQ5wnE}grSb<$@Hd>kj0QTcPGkHN1n=ovytsWHc#-d)2Ud`%J>j{`+>VEVxSrZEl6`<@D1&m}ht>j!&fT91%q2d`mjXqM+P&TSxPZye301@AQm-aKez}zPsCk!tJ=}<%?&1=`sRDF~3W!!I<37^caML^+KgvhV<Ms(fyNHx*FZ(a#mG;9vLH0f&y!{1_ddhhDMOe>XX)=4~C^D?5HU8tP;}PxNjkGwV2%BOBvn}d}KRQ380=>ukagnM%)Q%Cuds=BiMMz+raET@EqM=&&B2T4_@IL@`n~>NXE8eJg1Iw8^z?F%E`X}{N-B}9h=_#^hc{}ZP33G<7ATm>$AgcxR=0Wqnfc?ID>Ta51Fnw_FT@bJFtzW<4`>AyD--VpVhB<H!@Mp=3Ulva(Zmm{YiU2tD-q^O|^X0L`z1EH4d^r~1v_rHqyW+u-vi0HOU*DD13yD+4-|cv*GZ)EXkgeV~kjQ37>E;c<)o^zm!92AAhM~0QIk;qK&wDq0^TNvVJWZBmwAHUrOkCsGB2b)57q91D^)85^sNj&j{7wVR$^ZGY69s~@CI5KHLs#c{4OsXYZbw?WZL()i>_tjcDw(v%m}U<wG2^j0R`jk<1avR=VCPA3EAQv8vcK4$M?3^ic{~w<EXw;TZD14JcG%*1U=OF!dyTo%kq4HD{L)WL8F6>IKJ^g9ul||r4DD0?nJ)1!GC~9_wTf!o<wGm+7+c@A9pnBOadh?k>=D55WHb1vXEw1PKl6Tc%P4!>;eG17ei$uuGCIE`%x-5_#I9?HL&YPc{Bh3F8zUisJ$&W6opuoDUM_cLEbZ-BI4cWI_=l^c!noFFqp%32whTGlA21M8kF3X#Y@w~?`6bx8J<~@)qHQKxL!J4|PuS8+H6Yb{^1+SB+-QudKcxx2&zzP{N<Dl@Ny39V6>KoLp?#RF#NX4+<<lnN_+%y8#G8r&%nAaU<eELW(`IR+EqZTF-91Ll^}B96QNMQMKNN)BZ>9iB9X=cp;oL28Br?4oxz}ms_Lfci*t~V;HZDKT#f@)1+*AX510UjmZ$qS!hwFvet9yB~4s!F|^<5r5&%nCv@tyJ8Y>|%-dx9~qeiR(>Vq}GN<l!CNM>FkT"""
    r"""GmNO4A;vPNM*gg4CssT3X*N%{76fee9+9_5gJFkE^e2aob>=#-`Wcz7897${j#rTHrFa0>9JT8uxg0-P-aXYfU6Yd}yTMIv%H!8<Vfc+6XBw1H2ZxaqD_yF-%WMXDM!x5OE>6%SFbEs^@jdn-#YMd8t8$hN7g{l};yqS*8<x>t!!n@K9rZfJ{Z+BnUjr4KI#Lh7*qVFwCoy?Z6msC|FdG43pZKjP;DhQV!vfp6m{Ia{(s$iVQh&du^Sv;E+Ww-HQAzDI*t8TK^r>OK?ZZRlfF@Rmxy}X^mKFnZ4lu?(2DC9RyZYYLzf8|RT6m|v`fF{?b(RWXesF}<PL)h}Wpiw%#GDoqJ)rpq=uOSC;ub-5`K;8O(hi>&Go1>_z7B;W4QEv`EM=A~u!rD|%5jTHR^*&c1I+;);0E`XpQKkhneU1=ZdM6~M)yt85|4hrk1xLa5D<9y$5Gf;LMkvpvHfb}(T^^WF=z7`n+}@K>cO28qCR8g{cQpMMmlySvVkoYD&F^itcYYZ@yO_qyEh#Ic{DFq9+o$LwtFK`Kbw@CsDWom*5#}O$-3WzP4BL1@{V%Q!GSi~!Ye3vi%EQiq|&0wc!%_;yIR9Ov$b0=yjJ==+(D%98#77OZ<(9fqU;2ltRv?!9~<B!B!`GAvcGHO!y)g0D#ZyTle5PSxw#Y&;Jo)<c;wO$qNqWTR7fKfy6JX$KfVa<di(V3)4jS)RdV@~McpoOvKi*g4lxO^gR>XQ0$8JI5X3`e^kvTen+kmdm3^;ss!}MSH#vXI8mhAAr&sn-FkwRr8?xzyobnI?Z0qT#Ta?}sG?PA=^%K&L-6x%+)9WI)pdQ{nAVfRfZ%1p{Y~)emUf|M77so*Lfa{eTjjvO2&*OK%K=|zOt1tTOZlYGk;rER+FlLY*E<8XS^d?^~vxOlT0_>;bl}JU0#Cgmo(4W#?!J$7HqEfweGr&mn3<6<Nx99b#M<+ar-xp>7sgFwY$#+I?8>+S|{3P78EBcZ_GaAK_%o*<FkRx)Kr{;RQi3SM{ZT@(zwr`TuL<zGo>CW+JB07tBYh=Gx3o3j1X>|V0fR8Wah5h{<0pfw<`*jAGDv(%TnfGyow!&NaV*L7WGBAWa&Y1-W4i1?*ROFQ(cb2sgM_FVp#3#InXML8u@7*V|dSiYN_~8ITJkty$aHM)R6lFPpNTZ?|_D~`3BO#T%kGzv&3+fufRq#4UkMJNpXBm8qE~ZuEqcxbb30F%+EePAQ<L4|F%|VeKSi*)Dp~*%6gn9@*$3`~H%dQ$DHUJf?Vd<q$j?XzrQa>ix<QDM+k8R}b*m&?K?tl9x-)2%{1eg4+l7h7EMbdJF&kgw$Ld<jFC7U7|c=#&qFetB`3J0104TI?c$Ibx$7yC$qov?Pq2$axOq0YQ6bB8Xz*_JLGO_q52o=q1DTPTU81%_GJ^KSc`q4-f#f2Lp0U-_UoArx?Z6Q3{Y9!`8lCbub&o`)YY(E`LwWKMUsX|~9-w<=LsH{3*gY+wa&U`Wf7Rpow|F!L3YUmi@$>&9PiQPzFr<0a%SO{(Az`V{@VRxrWtKL<GHxVa>80>Cv&AOvc63ZR6eh~KdqS(w=k;{pwzIg^3>d9MJ$Vq6-Hz#^yn2;9b(ecjO7%R$U(e85<=hm@w?JvMf5q)=xsczts1W8g9B`L!{t9cfzQO?gO6K`#+B9Ns&s_1CNWBh1fyKr&0@QTNw9yX-H)V}BMNO*}>2=kmLUo3$~~h5gZN%u>Jnp5QyoJcav_WAF*RIlqou@`xTNaTm?R>nRR<){%<pR=`SNA_&`g<=d4AQmx>@t-5L25g@DLu64bTs~w<&eG#&*IXf5vUnyXw-bjW!M%=!t-{pFh$lckd-i2TVw|=g1*JoF7u)?7R(<?N$`Vz0A@{Lbc@lmASkR~PmSZ8N{Jq**S)8zA3Z_YktEA`Nl7W+=qS>pDmr=3(ybiC2tkl!-#nxy5?QfI@jaIJ7pG3@T2*YS5Ro$pIcI=HHL+lANhV>){VAzq6Czc3DproPYaZBLiv8~*X`"""
    r"""-Y${ag<ODa+56W9MRHiOvnT4q=+V2$qe1sNk0Cp9to?l5?zv4s6|F{xI1hX08JwLbdoI6a1pB<9vRx8uD}PAUWToBi9>Jm!99c*U1~<b7F7h^jiJ5Eg5P{>tno94@S=tRhe_3F5IkP8{PV6OZ-eb>|V3?StH+r=X$u0)8AgaA);Nv|y<8vxTUQ&xQI4PE8fjJKisfDQagOTCCO%L`)Z}eknDWSIteBS)Y0#Jq;`2DX)aM$l^4|?M%j{^!M=XJUhk5MN^2iMw}1G~<fFGnh|rw?xlju+o{fK4>RSJ{@nc(Zqx9b;xb-#vukiDWy1g|N3}YzNx3S*fwq;B^}lz99HCq5;@WJLXKTFjr8GOv&98u14F%1{Z@{oviCC4D)@xCn=bSmjttsABLXM#g7c&yRY{T?mOb8G@*sqLyD>2rBJ#(06yYgIt|I)RK!ktf<)Tmw!Hzamn>}$P~AV|+$)(h16cKJ=J3Rhf`R|fcgMwNeLOR*KJv~futA@<Pdb-5OI>FY1P`{6x9X%`Smt`_?g{2WKV8so=OlJuWIits#636u(Z5jC<Vs9155hx$mI*vy?EI0(JnF*=ZDDnB-=`TvMf0_K1Ij)q?W{7VB3SrTe+QTBAS=^{-8Dc{b~W!6kisn0@JwoV;~q#)kA2n@;);+g7gxX<^Zm!Yuo9{ih@`xBlG1*{w91=`V4Myz2T*y-?bWbg{+K#6l)f+26Ubkun!;r>%35{(e(sl;ZSLYh8(PLj0Q?6(;d)!&K!z{0t5vl)|3Z8?I|W-NoaBu@D2Dg?U5u0+lfdoEfY?Ld4vKf^>IWk(yMCYem}{I=;s<5o<8!<l#YHIA2^bFfUNlv+J2wFS$?&!*>hYe;ichr5y#a%3kK8>RruW<RYks*?RcB1*cJTrf8WCO?;@PE|^BXZyP;O30+}$v0?57qBCq<?W^?P+?WwND87cURNtgjC|R<qqZW(sW>S#^u9Eat#=*@*%ZCCB=3+{<<@bGh3dX3po&yE~RhR0eGM@J?mipbq>|`6h<;<qlINk%eU~2dA+AUSTdpMP}pK8F1Z3@Nqu<erWLOrq((MH}&^In9)%k{(j%RbqUFBY28%X_Di)i%!k3lh)pn8fbj*<HA^VipaLPcvwOZw_cOG%5>x`nY5w4s_|eqMEcYt3rzJv0iTjDySeLshhm;2l#)E#fG{OpKWfY{BW&eps?fdOe>@@5#FWQYR&pDr!JzwRziW4r*KjO7X5%(@=Jl)>idsu=0E|Kj|A-Z>u!^cz$R}x$ETj1j788*xTu6l;W!GKB&t+Dk_JtIayj!22`U3mmCf2I^=FtAoRxQjYXQ2m!jM>l+_MDQefB;I$^-R<+;6GQ2myb`?MVD>PX?-<h}h}iu~y#LzF<45dQ_lMmr>lLpcvTJ!CcPE8TVA?*63i)H6LnXc`d=SJveSdSy@Li6&Jl&AbY=0}14Y<4L-n2is+J&2=*EiemcB0p*oay2;ik^TGSeG}&9||`ZcZ>4;+5IbBvK4oec76LihGzGZZ4%5qv!iX&iEDn_>4<=+=PP922z8(;E(G1}l(oq_#6kJjGEX(t$s(=>v&g<{y#HOV)H%MY@;MaCY(Ku??mhn=_`APD8DjzPFzWbj=?>_J{@p8sJy*NWF1B?7LFXFF9Bp4Z2XC@ca1h^u$_)?fWQKeA0k9R|t>!op>HFy4AQP4Gj5&P2sJv^Z-hO{pquI6T!3AMf1R~{jmH|$|*){K22uR?T<{m&r|LHKaQm*LUElKCmEuU)L7UShm#qV~<^n1HqBAfV(isTLg`s}T>bG&}X-S*+GH8NV5fv9vt{QVe&dA5|unqrGW;;`wBO&R+}jVm}2``}E&bjZ^_r>UH#mo|(Uq4LU)iFq=qIt~K$cxoc0{C%q--oGEm;Ip%j#&iF(;j-E9y71KhE=(KyLBsaW>^qt(CpPJm7m?$c*s+mLD&5DmokKuMRU@~p;4Qe{L#|)M9cfIbbPdIyc`G*Dna}BHY`?5~1iJ|yF=df2mdO}Z(|>LEwa#ZXcP(?8"""
    r"""*W=H%+5uu#<3bw0-3_p-$jjNNz>F+<6V%XyhKf}zail-mR#Laa(eLoC@>g}eUTji_WfcS4Mm%7`Ex>1s?@yLfo5Oc_$5W+e?l5tFzW`G^_c4Xu^7Li!ud1;m(o#4O1rQsy{kvczE4}SB3yJ(U2RR3@A105K#3!?SzeAFTJQ}5o_@N3Vrm%wz*}zu1xraGsXF$U~&t>Bh_q_(qRf*U}sJ`uspe!ktHL~_W3}Uc+gLcC}8aqK+6g@8}BD!?y7^!%$993O{`qVWl)?(>y{879aY}@Gp1EPOl!xqdB?=miJI1*`8ZEs7w-VF>E*N6#!RSR?hf$_~%>S3{*M_zMvm>P`V=l$#P`6myU^p@D|pi{{l_m?N~uwd&iyQ95&(LF}aYm(Z2nn^m`)tH3P7=HwL|0t+qP;<@E;gj>)5~o?-UI`UHoNDNw(HnFK6WsO9{|9Mr*7GWsZfoA}Uy*fEC7nEE1bw$cD#;ySu#FA2u_@IBy}|U2X+rtmYkX@(<c@4k?Jd>ave)MhCX+eecZ_E!CNjS_p%Zh6l1wmLTQmUY9EYuI;aUAX0c%cqn*wMpa%^_0Ke0gCN+ChfF&nl^4D&MB&VY)I$Zle*+fzQj`*F8D!e~-eyCbu`e=QN!&+701<L`a`D4>ef1w-g|!nH_SdyUy8=U@ADPoOpa+&^M<)zmL{y{mmmNRE_LB=vN4y_*W=AZ2f=A$tK;4eEfoH-gXJ8u<~oMm?PD=5kV`Crs`Li9V{<l)FOqlvlDg&8@T7o157li^Ib<SJ&6;ac*C`x#kIP`#}OyfuKA_HjdZ!*q-zL>V&8Qr*MJJ=9N3W*FzGWLvSCbi?$m`&z2+uDJI3<;aaMj+sE=eZBIG+Ld*g>T5q-odi7*R-O+aBWqCPBq4?Z7bM--&TbEMqSs+oIyb$pS44fSKTWpe<M<V3Ggx&~~vS~e}%+}FE;WQU3V)YJ?G>U9HE4q4@W8mNYIj9)qIH^IlcOHIeFqa1@-W}qxdCf3)zRgE^=Pf`E-h<5+8V0BquQr`9loNw;m_Co}^<CErPu{fRWOo-Sq6P4oRnSM>`E(pN$?hZw)_5IZOM8{@g;e{7uhmt!WgW~T7j`$x>DKIz5&}8*Y3{0|${sEO(}~twcL2k?HSFfHvYg$Kn;iifJMC#ruAzpn^Xc9qy)}JaRO?_}pU_4h^16*K0wff|Ztm%Ddnp*NL3_duh4_FR?)_nj7{QV3LB8j^!&_)d7d-t#AA^ttA9s?Zu&})0r$*et38=Z1vG9q{zh!f^+P*}Qc<xV?a*^m;XemCw-JZNis`|BbKJC4WcI!`&EwAh3eyC^{b<G5J)#FeBYdc)_nRM=%_V!={gMQ!D=qifZ0X$L(vb`KN;HI?I%U<CCjY45;C7ozMJT+VF)E8@?cJ!PeU+8t;&Xa=p;=^|G_z(ISaAlpRb{QmD;)%{$HC+Ni-5hCK_tCFa#^O>&b3g*Td3#l48GkTPc&%o~4v>G)-Hp9-*qf>bM-obp>{f*KrQqN?R-Dy|-^8t1JbO7$*cK7wkJ?e@VhUqp?dm(5d86yoBI@@#=BMbh=8K)}st>Z?9c__AmZErmLvZV-hxuq1E^#W^mfFyX#20#ezoBdt^R%pFu6m<H8=2?CZt%if22J&(1m0C2^h<OhY2~!aW$c&+5RD3=$hwTI?=dn(_!Fpil6DdOGrtGY6F?})AMOYewyBn6PwVb+U~T^)u>F%{ErTaccN6`x*&JWv3S~!D*V5BVr~yEN0gfYp8zhj7l$`W(C5J6Sd}i>sHhOk&kxw$d;`|Xj<ZDdU94vg%qYzuh6gBG>qn`5o0Op9j#L_Ihlw2rt-X*J=9d_67nnsDY+*P4&w&U4(S~eA|D19YBW=bl6D|e@z=pwR|ogcT)`U5=sWv44AlqzqhQ+aCq4Mf1F_r&FP!4=hEttRbYvc1Y_HlPP0>B!4#BUG<cTXGP*PGx=$mUMr&KuNh<p01h54A|$VXN_QAg)XJriWR2iO{2QF)7d8|TO0jKC4Gam4@o$_wmJ*jiI&nB"""
    r"""V3gds#t>%iOY7Upo<eGf>#df*uKKGon|C62CwDj6{Cfu_$B_Zs^(|LG5+fx3G$)3uJX??{A5-ysI+=I0?+&aPd%q+s=8E+hXh*jee32T`;9L<P<>!Yg$CTeItYf7R&zzjwh#>G)TB<@}iRKfqh2<=5<B~?)JRG}5Ia!Y@22f4BQGlyZUCUPrgLKVtx;o+^Q0XTV=?+@~DT1Xs(udA_d-0B!1Jdo0wn9bw%acCt+RR2aW|K@kRnxwaaDmF5(v$JNf0kl*hb}7egNGT?TWlEh#yPIFyiFa!p!kD+2w@`Ihn)ri>~tL5$La-z!IwC6l#Xn0(UGP5j?VtgmgwCH0#(I_6N+cX$K5}e+r3sT7A~Bx;IXsU?9-#MU~vI&*32b|@?JKVJXxPZEhUtS3>~?-@7MF@xlsn}>HAi=?gOB@O#sDV2-}04a_;GM?iR$1;MM2>+C7aJKnh(YHFSySXjV`8ael8fmTP!~SKX>7Mg`Lo@qB@nXw|$w&-$vyx>p$85NgD;5RF7PPZxD41Zmqh?;`@KSng?-R9}VSw2P&q7H8m=cH~T?SDPB=>x}6tEIXzs3JUrJ4#{QL+pYb`K<RKgbKS}%G9lc3dNtj1tu(}5KR$0wY$L1;nY>i4^~17U*Xu>xEx`dSm@}1`G}GDf#rNE7eb=sw3=&!(Tu(;e*Veip7*uucf?H%lzV+vAsptI2>1F_K>U}ePawKp-KxKr7m1SmTky*%n-P0<4*J}k?x9!nu&@*cRcQcUngT9prBU*CMYz7dujNd-p+hAVYM|oY?)vLOZMg|b>4N+P-X!6WvyRBO!Z5gB7cukk93XB+Y<<>o73hwIF=e&-NAJEx*X__H7%}`btE{`mg+acwbDbxeD?=>$yQVPm)5`Vd6;1HG&9l@>35z_P6G99Hm{b$1fzmnJYaL6PB!=p0k1|8<d6}F}sK^-C@BzwJA&;w00PgzN27tPU$-6ieb)OH4Hzw48b`UA!0G}8MnDN0+rWZfa;Ybrj%g#zHA(iAroZ9qRb1(>6|L#Lw%Mu}Whf|BHZ&NU|kNpwh8Kw7|);X)FIwXF;Aw4<$Nq?~VG7K5<%@LBDTHk{^@Qy51-OQI+UZmquS_ABb+EE(G>eIP|2eGMDMp6rkNPk#wAq={c%r-R?XKeWETUX=^{Rel4Z&|%W!N5$H7;lxw2D-u4c;UH6YO*e3Jx_iG(k=TZ_1Tqk*Ra+?47aJ`CW653}?IYzwlbYF{#rrBYRgY&0O23Gsx*D1Ybrr6hpOc`HRFl7rBT2nT%Dz|+h>Woz*QPUwkJOdA^xRx>u6^;@WPe8pOTpUG%_4nxeLIM68QrnQiya{WgBJ}Bti+U^I{xO&$kc-13910sXjZ)1)H3Z;B6McE;8a{7o2b?X0kh2o3lAxfsB}N%VRyD;3EeA_Hf?HhQEq9_7hHC}p9TwkRC>-q)S2V%B8M~%$(pA5uzy@FK9k<$<7vJnZPUxV_=w!yEjAu69zoS5u(6|`(r#+CARf34>&f9=7uH2Pzd{fJf)KL@L-t#~M2~!eE)fi%Ky+Ip94C15dut1i%13U(slM%w-lDQ*OwUBjLK~Y#!Y8_3*^+hc4jAuSO~ZYyX?^2Hofl|)V(oJp5>5&j)-!j<P{u-Un8wrgzH6w}NGz=qhxK6Yu%yv%5r{b4JH3Z#Q_xp|CJT*R4sE<=lb&0myHk~67M5wGkM0NA+90&AP|Yx{J3Pb?Zz~avj@ZaF(Ms^IbjIw2hvYu}tA)JqvhznIOYCiE1s^VWST|+9EB4kRcKKzxbDmG@N;bS<;<RuT@OnJ>GXZgB*M8D3n?%1t(A8ZM<i5+-Ld_g+PP}?*8}lL8`!1!iqYWn@8#X%x2ZheD(q#;c;5i(sTiZ<gY}un0dC0QG7cT2ew>s=M>tb0P!pcJeS<7f&ALHTHuDmQOuGn4C4l{7brZ8~VZ4gAVUG>#Mg*|qJbLAvqFM++7y{dkBSA~5*w0EG-%!KWAfOXQDf`5JC9R=d^;Zk3)R+ko8Sl3~joXJ=G6yL(2kTIO>"""
    r"""+wI*;gzkgT%S%?iGY(RnyQQk@3`}(P)2y`-9<G&r^&fnK)TZYK=_79Nar;qfuuEafHq{1fNC`ka6N+xq0COAM^0%j+uO`0MsifGLp;x>1{uJg`)VS6I85?djmZC9Fjd0J`EQR62s6qXrn&Xp5#YsYjZFZXFH-^Fi>Y%Qhb8|kj6tdw%s&_lsX{?A4dM?(CtGIp>*Cu=s5=3y%dQZqS8LAh5C^n0Dj6k^0!$phNF)RSb5`mtyygM3VevC`3DoyeTc0ZJ+uDvu+hvWy;NIoC5&V6a0+o;!3!gH-G=p1|g_UcF!mZ}3%At){A=9{jbJP^nM7etflxIUb=trWj$!w=U?fHjYusm`@B-F;9$fn0osZoAm+3(@46S<9GF3GvBdf7aa)#?u%boJ|sHQO5EGdw9{C1$_-fk!HolgVWpzaC0Q>XNL4YX0mtaUqjPtDxma&V~%>=m1u$3JEs8IT<Z*N_7$)eFA2V`&3@|3k0ZAE&N=RD{mAU!E35{a;mdj?vPJ6eJ{nb2K`mSakZ|c!2>c$UY`OhjU890YqTeLe^>d{sB7*B}r%<*O)4=q-$#y}Y-rP(L*WDZ3B&OdVa?O}P-Sg6Datz$jkm^t%SX=8xdP}NFx>jhRM<Pam_Q&;7m#l~Q#7w+`Gl95MphK?`<O#B<3)cC$Z2eP4rxzHiZzyeF-$tr~ju7om>{@ER;(N_=aq@LVy@bZwbM`T^Y{5$bqGUa~tJWFk+eR;FaK4l+lbO1)6U-gfejRMT?dLp;d2&EQdaTKS?6_;t13I`QC~a@*e7{v)v+vcYno`Bn0Rq<}=6ujBy}7XZ>8y5hSlq>pYgV>%3|cUe=ug6Kx*Y%!TfQ3w<`fSr`mqkgt`yJr(QG_BMm=|`Py4NI-`2^6RJ`IVC4(2|Gs<}6l=;#ANWV2Z_Vx(3+TD_J-D><~o?OI6!8Y0)_%*<tCr|FfzJ$2W`ow~|Bs5ZB(XNh1L@VwVFqIde<h}H+?><)eRQ9-=JofACUOfRk$G+k|LVn_TR7)VdRud~}9#;p2h#tqT4Rv_yi%>=)G94M}+{p!nGku*xIid@ROUv%o2KU2VF2-ADWNZmsNWpj8s|H*lK5ltUfmYMhrl(w41;J6L)|CI!_DSYzG4D@n$3Vrfuu6qxRAxWY%+VFjdqiU~OM64Z>$xIChT=-|;fb4?@lgPk0_X1ghy62IvBsL2KEMc*FS&-BztL$52QbK~H*$#Xd%`bPj;_oePi;sVqH}*2Gt-^8&L6<x*c^7D{KB72_BNeR`ybQ8lcW=1Q;Fzw-SZLuF&}$Gy7a@EAY2<I83-KCG24+?mu&j8IS&!?TM(;RN%+ZaOJ))=4FEVT>TF4^79*0pGi+vC4ky?Rv{11?MrWkF;bV!?xl%@WU~@uN5(E)wD3SAtSS`J05Rk58yLn=#YQL9_>pNvT-h5wJ7yxeW{<u%K{0DWF19j<OEnP$XXF?Delur?yUa4<BMY6R&1`*t3k$~<%=g&2PND3nwyN`}yW$8{DdGerG9@yZ39LF>0YZj|c^m~gC)PRQa4yD5naX6&A56|=u+ijr((|qjyM@JQ^OIh*#ctDXi;7vt{CSo*j!Q;v<+c~GFJCb4Jhg1@rahlf8QtlZ`h48y*M*m8ro(vfzI34MNkeKbb$%NGiNJ19U3t{y3HceSF<iyY0A>@udlDZEfuWfs{=!YrqLN`v@c1wVH?w8EvQoNaIbotGtT$AqbsVWh1dQgV~jnJ(6*zv*2qf1M0Rgn_o+#m?!g-ZJk<5U(;VF+ftpztAQ%CKX;T+D*ZDR0W&S$NM%f>llW*b$0qt{sKk=+1dDPR|S~Y{FV}fKD(%>0AU(_%%H>_2pzKy*WP&SB`}vztJ3!lF^$Qch`-$QJ6`4=e8T6r*R{PyF1vsE%#<d!tmCNdh^Azj%#eQA{zd+Ieu;dn-vGRnr~!;9W0oKtC?b*H`bW$x>w=@iISrlZc$sKm0&X?wnctTOO8!p8sCfNb^g4bV=)ky0jBkmI@F34pR)n?4-0tfltj&3hF?K{"""
    r"""8pTK367+Iq3pp{^N@qj)#`L=14eA-GZPKy5O~=Dz#G7heG<(%ePe@DxH*0@`&>|PLTbJn4;lzHd7|}coGahZncb>PDp?F!a=Xjg!g6%3jU=F%J0QEnlO|l#mYZD94o9$GSs{61>I1ld;1hrKZ84@rU*fn5i0{ATMN?^6mjQtSWnEDv+X6xVP=P;C>R5$UCekRSRpi>=f@0f65l@Miu@x#>xg;Oc5TA_UHm!tojHl__6jwS{T!&XRfKGIrm89{jZ42T?ie87EOwY}AB_fCvJ_mJo|RCisyM_a~*(|qc|*<k!}3`r8pw-pTE5IbI-&sH6|Qx=94@gVB;KA2YaA*GcEZX|mJzkFn*=GlUxTBFR;vHP-K6`};ka|sTIw|=%3FUOx#qNg_+ESCMv@fl{~2NdiXS6KJwfFaYV3i<~NT%<Hx1W6&Yml<RcGxk-u^2U+k!rRMCZ8~Tf<IUnyu}&WM7M71T@|WpFX0_oG%a#$|hb;#&r)z+y_;jp0y=b745xQ$e)IoH5QZGK#9jn|)-(4(ozd2hR<(+__mBxWrK;D+gGXjB;vU=6>_v!s<#+kr9aXPDDY;CwO+wO!SJo4&x`)Qzv0etBCT79$)d0gjNvz36WMFUc_U%S<9KJTTNou7*}E#g#D8}ryEX;ei4I1XL3le^1@u#FokxVIEZlf)<x(4=;|XOn{#auBFB&b+;tB$6|b^T!o7(4JwZ#+TvPWDJrwd!Y0#*UjEAwu3`V&xkM9mT(Er;M2<l;Xv<+JnA<?Igo46*|i3M^4v<62-3Z>Ota)9^s?2l1KsVktj=9P{mPBZEBi%KNBAv3wlW;Cplc&!m{b;D^_}XkLL@H3(M=(<zgj!`9c?Ttpei<vm7rC$)8gbgG*!?L`@2M>S2w)h<1`!DGq&U&s9k{DwksN<H_?0O8K!yvaY$Ply5T1}Ave}Fg?qiX*N+w{^&4>}yG9T0^ZIk~2Is->r;9lqIZxg)usiYkWtGX#%}lNMc&o3j;d}SWh6kh|LD)X@KF~e!bQttUb_OUA7RJmwZ9MoJ#ghEc{Ba9-c=QZ}qnV&<0!m=i!PeEigp#WpI*9y>y-@L6=$hDbROS^uK8z;ud;8!&I$u?AJR0ut(G>Kz(&=In(?mdb{fHQT1Lv?|04&btvx1wINqoo>{aIfUAMc3(;8+nU!hUzh^Fi8u6ir1Mx^}$EhrT-pAdDcAuLnw9nm+Hldr;l}uz7|vW9j;JVwwPasRV}09hnG1!>fac;Aj38ULM&TUf=;fcX23?fwb%vDzm?=a*{fmd3PocJ;6Kfadd0_IoAkRN=van<Vnb$Fe@XSipz)P;*SCUIdL)}G;j1$SqakM0~uM(b2`_+7^K}tcvtpwY;)<8X^x`<4`*<hc_4v#M1L<mGMgUr+iFJUBl=Y67M!+b3j3ZSEK$(J5cMYu)3ZdUjH(l#CV%jA2nV;1JIHW}#xl@c5&6gP$@-KGSy~_S`N^N<S_8;nl1YZsvU9<2Zi1CnVYun%Pj8>P=b>>tRMt=BTBCNXmMb6cbO&6h{fwh{V=9#Y3@t4ODLOn7SK^lnO2d4cj|tSvj|eF{#cRK{OlGyuI%jym`(9NDH&68?NvezK>>BOe-4TS9FVh`iG!^B$ujA?_`8(NO(c?2WP!CyEuJ$_4Rnnd<<LlnEGcIL*n=f>Z&}rQiUyeXoE*m`dnTe3I!aFbm3n4eDR@++uY>hOq?(#I&pSM2%#!~mPcOrTIvm&vK5SOl3Wsp1U50XZTOns43Fp~1k&QIxcIT(cBaNTV~#A_K2Z?PXgCALpC;(f->s){^2>el2)8#49vdP(ohr5xIQ2KBm?shD`~N7J<Rg9$hEBG3nIl#jAa_#1ebPnQ2NiwD%rtiInwkmQPJYld|)?k<l<2Bs~{p3AhePUqT?O+mkfoL*WI?!{|<i4~GxJSqWsD}acZ)Lf3W3jbvwGV{XN1aS2ac|K4FTlON~x`A<v5Jed|b|N4-*;4|)wYk7Fh7jwp5JsS+Ut;#E<D*Kygj9nBl(?Fz_&$*B"""
    r"""Y29zB)fdHmp3=>pP#&xX_mu|?rAd^K1ssJTqj#6>Y=gMDZ_}J8hWWMOQOMo);>m=6XiJKs%#355M~`(`(_Cr<GkKC<{bojn;80ZFa+Qz-b3B|r;iQa=tbxe}Gv=F@4rJIoec%5yQAkUYs_?^SbxL5WI(XVR=x$tti$YBIoVOaWF4u=t;j3Pymr98@<ULaJ3Mt;gLruq{AGcSIIxS&ZJl@BO5Xsd=&Tjg-qD=Muq^7)nh#iL*N5N6*E+7i!LhpCjxdPUM$XB0RhGOEjuYtXVdC2OAXyD^w>d~<+hI2o-FkGhmxilo9Ukc?BzDSZdy>LU|BjB&sxg6WGQNsK;KI4bk9dEJfEn82-@=D~Q521-k^Vz5KQhzm%N%EeOXN-+`JY2Px*n$j8v$G){(ZGM`Ae8BeO4X?juVsuNG7lxjE)>=#?U(EMu*Rl&re3Q@DaE_vhChfxom@VoVcaE{Q$z06XRAuRUXEaheGW{qzpioQkUlt*K9la1;@t7tmcK5fRg;f=f81I^StL^`uMKs-V&9Vxzxv16@P~d|gZUuQ*PO27$1A-U@0(G%_f=1I1;WIebv18*8HO;u{yd#s;wP_<?rgF*$<W2KQ=HfFnP){zBHIT0o`=VD^*hur>yW)}9kxV7+7?lx%2WoTn0m~a>A3gV70sB~<e!~B%Xf+fQZDShfH|jn2_j{;o?>BZx6Zo2UX?el)YR^e@)~O{<TY2S$1a!s$xea^!NsC+d$?L;>mhcX3tDIXJRg@^Vv=kaTANbYUJyT%VyCRJ;qka2e^&<F7}O4zy%?5ece2aQM}B+!%=ajW2$>0p+lSjbi=)0NfqXcyc+3_#dh!%9SN1BDCm%b)n&HJ$8FB0prUg-x+SHEfQjvNIlO76FNH*#b967OFivXiO@)na0mI#~y-y)l*m@lwt#%DfU&KuIvYM9B0w-w$@(qEa#g#PRg$}Cg?ZMZEIzX`ZFxQgW~J$=F6w%O<{u@$|w{v@ox7mf~7I*De~!$^Ox4pr;NSvK31NzB&VuUApg%X=>(iD&Cw(~F-GX0X?9CK7tXdAwROgEVhYhjVl7>>~CKecJis+=+=>#L|EJvyVm#U7_P5f8oeU>}?*77T1dOaomXJ9-AUKbJ$0K*towIoDo2TGPGvzXjp-aRwotwbcS!s$(pg-3U;A4Gw!GYunvdvINtK{E$2NukWp&h`d&F*Q`dNc1hnq=!fmw){cL*cB=YUczFQ$TY`ge09H7#{c48U7fOtNLTwb1%9G00$ycVP+@GJ3IyQ8(4S$PA1Rk{SX{H17)d{mt+>xv$mZo5!Z&+#-`SdduFHQ!6O=VA4xNW_sa?|rLTr|Lw+rMGoXz>2?VQ#%IJG?OdSc&MmBMa6!2p?Ydd@6A;A0fN$`6Oih6?zBbRI{AiG4QFOKp~$osN$4?&wNgRHm{-*Fn!Dxvn&$i9SCBQ%g#B!<#EmDAuzl-F;(9SaFYe|3a*}U*+PZ*~aKjoRTqVp!-WY|u4mxnmEBN-#%f{9Bd^gF;YX^tRN>1&~?Yb{$m`Tbzm43{PPxo4cra9Qp_fs^SEb>a&JQj`t^5PA-1HDWnyriGs2CcAJmFr~=r$vgyti$`=0Wr0E)@$xkflF(JOzE;n$XRIV<;Gi)@`kK=HMZk=d!(N9<jxaW*3f{tiM2DJVyiPkR^Rl799`k#O<#%SoV)X$yze1{=z_xSniQD>YeupfwAZIDl-rn4LDcakGE$#sOiAbWBx{i*nyR!zMM4a7#yWvHeKsEfw0F0Ad25okCUzoe4O1H3W!}2WFXRgxl*i`btby)$o~|{?B5D5pfu4m>HYCU?{8$}|&A~xAZlBj*3fT^MfnWy2)m5P>&gR#o))xl=p1Q5fIqs+H*IITwL!^Wm=G?k$g-Tp=B&Zpxdu^hduoS{UWDF%^Pn0Y%b}FQL3`&f|kb6OZ@oP6ES{Mqe&Wej6_QsHQ7gZvlCY{nfMQiq|xDHj3(Zs7UkB9rNb}<Dt!|{GzoNEj+?RrNeN&WP~d%Y6xHd6bjrErLI87tbO"""
    r"""*+9~hh&Rm%4f}ZP@|2MRg5bs7`H_Ay+b#9440XdDsO4d{>Qy@tTQHD0YIPB`wZsyMd}CiCbm}~5y^vPfMYlOvI@jFnTLhy(TFb1#dh<U+FVmsUg$%sbu008^9~xU+G9qWs>|4t1<$QP|mfQCX>?j@-+H0YxW*9DavucCbhT-%!V?(q>>Y=4?-$4ht1Z6Z*%eS}P9Kuv%13~km&v^v)d_h&>0V0IYlxh_%ASOlMJgO&X?fK)9%IuMlh)6xIQAs_gt86-*%PY@<y11b6vu*=<dsaBa%Qw2pYB4gskP)=su0F@YdD`9jV{}aAZl8;^z9CZpWW+S)Hhhb9xjEOi?=dAhMr~qLJ8p~)p7=4OfV@mw)yqy#;4A61y02n0mq<%F;z%-Es*pyWLs2HRPFTGLl&az$u*};9k(0Y~D$Kgkuj8}7rbjzcZDDm+>N-j2`SF-p^<EdTkLD;3^i-cQ#2~|!(rqAnxM*uw{~3zh(2qElk0e@6=i(C@+AFMJif3Qgqd*>-fRQPf?lXPUr?rGgUN}FR>&K?Y;H^LKxmkEsYW~BlpGm$g=M=v8dTpRg!pMlqF)s&_Cr`}c9H`@Z<1l-Df27VIOQjreDWDYMCX$*d13(><Ll<l~ziP5!U$mi>n+1h$ew}{82B~~ppU%xacUD`Ll8Fv}OyV3u>KhDu<j2B*ni`Llwt-ViG_r`#4=2I9`4DEP^2Z0)7kMwMrn&AjE3VEPVXlM~;=ilz0A|%7ox_{6?~eQC?iTwkr=UDbMgBW0#+Y;!+yOVPGF(`W@F8C`Qn8q*;GtZL4BC5ZQTwZiPI4s}P@(47m(Rz&=H(({KMy+;ZRD2$3if%WlR8ph%)yt-anJT_{H{e0{XjQIOK$aul!GE2y3&~_-G-CUiE`mp4>f&i&;0|bp`<#4UACJp?;1MKc@)`=)gVN%-KZQezR1g}fTp(~Kp;CP+4Ip7V)jA!ftknJoZi6@f4iRYR%1B$-Bj2l0s)c4g*EAE*B^K<rZv%fPfFhomt}ySt(+J1)a-gzt=sN(GfdKcROgOm5&r^`>x(+~OF9FOm@Ut7>}f~a=v#1c<%1!uvT;7l&5Xzq1?s~Szx{M~_Zqq9XDn^Nsjw8tcv9Ini6odQi*zikSg8Au#<V4dA_kzsU$_&vi5*5QY&S@|ZtY!D-c#isM47mFP;HEf)t_HBU6=<mM6Ooio`v;*t{5vVpKHG25U$Aq;?ihLNUp#@zC{~>?`vo7{X%~aKA?vUuso^+Ry#rOWRs&z`%YthV}Zf9YJB$2ZB3-ec-ZN#M-_@-Jxss|xq!@Uw`g7=K#D{Qt39Otxp;o;!3*BZ#y`nTLVk%P-|JDYnE9!;=Lr$FaCNNY-R?ZOF)Z=*a!gvf<5q}27=aJ?(3*4b_uL(Of!=1w<5yBQVqZw@X4xbxzA3Rg?&9aGBZj;V039R1Ce<Rc1kaCz%*}i&yO&FOcSR?7jmyb3B%*S8;+9vodD~iep=FviPTP{W9}@)$jFc;GCRRE;p6YW~atJO(R$>;|`!YAy=d1`5Efwl@w?~{PT3PBQIc#Fbx>!dwgwyQ0M(_{sTCdkuQPS;=-Z|a@2-@emd{|k&J^~P_nT4|!M)17vm*g2`YiH)mywIz4+`-@h@)<K^WJ+8ERh(A^3;}=_Oso8mKHS7R9<JeZLv0_TmOUnz*+Xn5cFa-*j97TM9{bLHv@c_C^jj{ybjUxYPy^w2JM}r-(;QNNN`BBzlRhiLw)ObwDyH@>Gc+z0;<I;o4p|=KrR83d1#IQo^Dk*>SO+=bN2SK^$a20!%WgJYuOeZ3^iv#;<^tW~+HJPVFxcfPDz|!}75?Wi&N||bl&a>n^E~vTZL-WEx$W+B1aH{oxgkS)ceUA0%-&6a-kIfIb|;ucoX~z>c=>6bvelshm$!fRes}e&#|@kU-g3wA?!!gQFv9j&_sY`AoZ9&y=2b>kt?g$jFDqDKj()gAz(oLnvva52>f>%GFWRIdr3qu?a)6%ls9$R=Sgi9VLjt?MCZ0Ykjqt$L0IJh5$b&&S"""
    r"""sQ|6h$JIPSsE@F@AUZtJ+HZ%|O-MkLQ=<23{E%Fr*+!HJk)qtqX|r=~Ioy!eg@FRpyr4OLe|bk{Cqq3_uylD<x)r&A{e1WB29BJ2h*7^l;ACB~qk590lv&y1T**5|M_vMuFq^nM%5X0B8x)>p!MI&e7q@mAIucZ?YOk>bw?&4Co6nw*NN9dR7*tNj6?~$p#Kk)@1+O5z`40q*Z@teHueY4^gtWcz%X3OU*nQ|&2Dllyw~hDxp*V+ZJsj-@F)p$#IV6;tG|oJOhzP1du#U*UD)OR2o{5naW>n^0a9}8g=jc()4bsxvyd^H)yw-vCT^?I<oFDzuJnNR?wjx@{tJ@$x6oB+aUE`{)qdhA+l+MEuM^3qrQ8Yf=jn<4$nIgn;_r~tI_}FA}eMB@RhZcZ{5w&0qi$uwl1C(=^y%T*6ULlG?H>4@_<<nspg#d<;rO}uHpN~BW?b@*lK$e(`<;3*HIA>I;i(X4|{&lu{gvND7xhJMGFDYL<erE9Q68%0FvGlfuX5)1`@nqRMXE`Db&sp0YoV`2jSf)pITIqM;EC;g+2;o4BZ=E_0`$P6b+0Lx0(Qxlca#umzW2n2iO^;9DI+XKK>-;`))JXDc`;NNM6Mf^gp;^B1=BE-d*Jx_AKuP+<dDS5KqCQU>w5c;b6Oryn`qyivoo1ptvuZdbK6vzRQftnSmeYb^yPzRk(jQq}!Y!4?>gV--o%Vr!x&-0pC7v3h>60hns#hoB^>v}Y%IzrduVe>#^*j=Ezq6_<Rh`d)6K$F?$HIa_s;)}wzPK&lb^_6AvVRWMdv~pN=(615-Ff$^J7)F`l_fXpulw$FOs>VFEO~me+V%Z{I6DHvU%4+QRk~vX-CY~5coB;}rw6uqoD=tH?XK~FFyuX=6l9M@JUQ@N!KRMc^zk?zMIT;kVwP$oUlKblhuWzUnvwVB?e62xtHV0bj&EcUJe+BNemVZmH;kP&gGTQ&F-IT+Njc1qwz#Cj`#Ow9pEXV$DZ3%oJGiBmEIG0k<*khU{_dP7`!(-Sk>AA^>I*iIMc!6eb7Q;g<THxGz~{^FRSrP&?HVdDQK9&mN$pvTH2rWXjxm1;G$BaJn{#iDm5bDRO{bZ`h|N`yp)+(aPA*7eDCOu#UM9tY3_f;|Tl(2&;Jn><uYLArbVSi8tX{2vhu`MrK`0(Jpu)jRK?IurHa2Xq-YG21)6c{huK?*leq`2;;H8OfZ}z~4y^EbR+;5VAj8@3XDuyZZ7oR$fNi>Ixv$+<ybmmNx<OX*whnuMzB!Kt5sPaqC$BVjC41&!wq=#1&b{V&`wq2`N6LIBBce_o!Po;8^n`!g9(TT_Ik#0*g%sQ=?_uH8->?4raYlOxi+BKGW&E<F0bncoze`1wcHf!TPgh#B8x+{W&&HD%x0*w(K&b>C???Rh{o<!|H#WAb>y^3}#&a(n^1XQSioOh5|x1lGs+@7PrEcSKjaGNYwLE7Oy*Y~z!{En0!OWO({rd?Lz;c-670Rqu47mr}2a$5#D)Id)#(-LOtD!JZmH&8%zi(GL7vA#Y(+pc{Iq#0NdbBVRlh1BrYH(E#D8gy7)viOSPXw^Ahfdq+6=Q=sVdv)uqH`Ui{V4f`jLd`N0pZNqVx4O2M{X_$TJogkx)MIykCI?k=X`X%NF7T|~^0o5$AXJDSb=yJY&CvQlU?0PJv&Ic&l-~wq|F^SoyY+YP+Fnc>cL-ZKr(>7$!KR~@m%gj8=8MTvxaE#nZ`EGgB*-9!b`-&IuAFE&Xc0>gw9gJ%^r#Jk$<-z?M?-#=ahD$3QW&+Qh0-`-BVZG2D^KeFln-w%nI`WN>=DsN!0tTU&&X5)Hh8`i!MuGnwBj^x?)0k7Y9`mdbJ;NZ?kmqw!kS33F(D;|@_IN;cQLj*=D63fO1wBP>h`RT&UzVPomRE8^8CDLu3gqTxM|rU?;e+;z95uA%LpZeD5;$6C^OC@G!%h=DuG!mi$`DXHYzt(7PE+e$u347jN<-XT|IaExbT-8LAuXMx@pmNk6@ig&7~TWw9D`$dWZK0"""
    r"""yGjBUt73Ha`_e$Hd9{UZHY`1pXHORt#rLp$`StCzlJzUW+k9^>D$N}B`vD1eMfk3~<4M?(hsTQXpI4JOq|f@o827D76~{Xc5{G20{#_k*sMC^53A?5QNRPb1z8dD9!?7nhjeX_G>oxJ6_G)+WmOl#F>uO(%7s(#Zt$<`9Z{8r7d09f#ne{=;>WzDzsdlneoiUrvsxNRn!OP+@vH~CR=dJ9|2rl^0ZcoEuO1)FlKwGe+jvRI6Rx?*s2FIQ5pFGnZD%P0J>+HVGEmGA^Z;zhZ1DMA54fWDn^ntv$%-tE3oXoX%>(P;~*Y6vo22rgGZD_RVgXV%v%Z1tBQg(oCvcYg0tflCedv9rW<=XWbz<8eSoYfkE?dYDS+m;Cdw+ilbDaXrgXlH3Xm3{Oi9V`cdL__RZk>Va6qrs=nt~kG5MBiC}k|`^55&A3RUw5j#6BV_O=0|LctywZR4a$BMTDaMG(680yIhH01FT84OV^~@*nq_}B(Q8}AC-A|sWwWK&iK7cqZJ&vq?y#oPqH*qmmOb7dOgATJL=O{&0xMe4kqi^&J<A=ui8cG)5Vo+V0G8V($gSfH7Wv2r=~f)G<037{8+GFKV@>Ns0*0=pRgorf5>T10IWvlTKAD_w-gt)&#veh3_Uy`n7WAHVfAwtm;6y*ED8F>u_v(;((+NC-D*3QsVybLC3b(JAUXnS9vD6}@eIJBSSgc<kIAGRR8rbV{%jO)Po3HIo3cPZ`vKTQUp8FaDga>(7hn~Yqqoih+2j}-CTcq4!Q+;n*+oLl?2vXc8Z~4`%iL>J-6O!QF?%up4?<*M*{iV^l*GD0?Uf@j#aim0ofgrr#bTzSaZi8dzn=XV=Z%Tjm%8f!l*BRZnz$e|5+pATYosjGPus_1x1evwdciaNF&;fA0aYD)m1=1HBYt%Neoe6TG<rrQ48SGntrPeoQ-}H8doHD_tbM*Rf!lO(-`ChKr7vMghuilxqfyVBH{<c$HJARJNb=<mKN#VY-KOJmk9SpZ=ieJ`c<nM=D^c<_*lFOR-h$CvAkW~ih5y<>Ub2z;5&eo1HudsI0bPdCeJ<PjPu@!f(j{F2EU!T_e1pdj;KspbDycQZkI``-GHAo+$>9qqgcXkpo?1t*TY#+lmq<wm2qz3(5?uz$mv)0LA89{v)(Sr!=d+JjxzE0i)`ohy35gcdTv><;vzB>EOZ39q+Elx~wo@#T*fKkm<J2X2B%7){Z1sg@g&Xj;I9x_3W5W`M9s${qXWlpO$qF{%i*^1E+9xQWFD(p77vsjL8ywa|hcQf9%w*fE>S#6}3XB>3rwBhSUr2KZ5gLe&zba`(C+R_9ib}yS9!a6=3WstTm1Z6!Uo2}x*i#VtzyMA=6R=+Po!=i8b{;>OH2km*XGr6pb+PIMm0rd#P;qHane>eh6$i-{}4)$<5H+w7Y=Ze&iTRs6@#AJ@l(Vr*0rkl7(VehZRbFAN_AVT^0@Zix+JD>O1Bz~e#3fyO9Z>UfB#e=MmTzYNGPpOz3_Nt;43*_y#LR^(k1|sXLbTq8_lexViZy_TPdEl;*l}@uT0|G*nHmH82hc-V68h?7~>o>~C`Fh6oxZ6Ou%=NXhd5++zfSu4Co;Jv8Q*|}(7w7$c9L|?f0S%YAt93ri4*?L?$O97J+j<-2VjK?(gDhGo^d}wRWqT2VBR8!bs9K+0Su;u9Q<rw^#Sa}l<o?cVAZ_?mLrdjpV%&DX&zeb;ysz`duRJqpA+XyaV&^@NoF&~IH$)UNgP4xkb#+%DcIBb4!$TOatx$oj?_mg{8TRU3@2K`JZN<dj=j!m#)P%B2p99-^u=rf{kq({F$d==5=|OElOd^R+cI3hDn4lC;f<wk9FeH=LpHBG^{9ESyKB5L-M?gQsl$r*`W1XGXHGe6%(Ow_WU_b@t!6Av|el)aUUQL>$WYhU(c5fF!NsTkHL@G$$6ldqa)z&w8GagLzoP`EP>_m_TQX;6!ep>sF{IQbu-6zWu%6v5zcf8zh7o<z8ccWRa(RV{-|MupaW{$_>=bl+p"""
    r"""QlJ9gWdhR|(b{ceGbJu3;GpgOZ~@`?a}WFvv48T#g1o98<aPbXXV`u2QJin3)HjpKKql`|+^wD=S%Vg?r_Wo>HFiq1$?Yy`0Q-7pXAw41Gw8Tme?iVOf0^uLzM=Y=r91sRP!uZlfm?8*zS>4XT8zHc*tkLtB@!1h<9*Pk&!xOsRNt_(487=KbUa|qGBtl92Yt>G6Pd>lGgf;p;93Z`xhJmZaRC!mS*bGGTwT~_Q9=te7?vo8pC_@I;91}L8v5^EahgT5Y#t>KKeAncv`CFDc#x0N^J$bGu_@;2ln}ZHO|Z_PM7XiH?psEKxU9zG^-jc?8eb>K_Jmtm9;-b~d2w>SK?14Jv5n%`TJ=wC>>RRqU$e2*M5vC1H@KO;K-fdxm%yh>E9%T>UINQMl4otvIBj57cok;Z712^f!j>-fjc@6<5nH7Bb>tJ9C|&IUP|3d8O(CG5v68rnyMi-8+HIf{^Rj$Pggn@L>UtN)?B&o3*0Dw*-y3RCEfZ%eucS-ink_s)M*I$z!z)<Wb9#m|^aTt6RA_g`wNe(`wGy2TfvS=CI<(84-P(Cl6vLN^gu3`E4(fRa2<ew)&kE#POt4A=R^3_rZjfk%6o9I9MuN~WK+QS;_}0}1^aOncp=hBy<va7q>P99Zv~gqhYo<r>d@42iG7s-27FFYnfVGQ!4v*0w4wA<Pa$_voIDPEHwN$f}2Q@7U6PEf`fs11V!Ib!w?lsEE7fD19%oM`QOKYW&#O0Z7j)r+rP+rvr-j>L?<;yK~LA`W41RLp;CL{Lt7SbuTo<%B>w$~-@{zgaydp}Fp`EmG4Ls+JAiZ^{qidc`I!|b9>Tl>bIdbq!c!Ckr*B-&9=@Ckdmk1dP>c`Zay(Y{^~Y)tbUsBhGa&fr(4{9Td5f=t6LL{cTf9FUcy!U4}UluVAx95UTStgLQn;I6!AX0|<UHrD-o#-e@#O>PBl$m)i&_1p?~#L)v_iLjm7a@1ANLnC-4P{v{3RIK$jM<1qE>R#+fw4XXeqYGWK8xmO%NT}CwXOUfa_aOG|?^0XGAmy#Fo<+UoV12MM1X4sYN#$i9Z}!c*J%C)(owMGOd0qMKoYDirvhO;Zd8j^qK3CkO*T_a@tmMSkee1A<TB5MVdqn9m5Pq$K#htg~sn~FRf4y^RIvpQf9Ar+&kiPCiEOy8yu|(Lliu_P-%{KC@l{Xu29grAyrwP~NN4^>-tA+oAoEG@IPf`?~&qDF($@X#Qa77+hm)+&L&3Y$UFQqo~BzyPQ<i;NalYDl;t}M1U5bZdA!%KBV0L*VvL2kasbHvH#3y8E@Jzsj&+fW3>cee;kR&08%!bw(++f-3rfW{=dBWsjI%)IsD;zjEk(PMX>mI`w<##cl`p0BW^s1<fOFF%goNwz<{9ws>@D#z+?pTID<q}k^Yr`f|sw#p^fn=rlhmus|{dzACXeRtm03|Wu%N4g@+@FqPWAzV1eL+eV0{^mLD2o>wgcBR63pt+|tIp_;Nvh~8sUsaqt!%n<P5G%Y8BEJGm_w0J*GCs{;38)J@!Rtw)2zZ`9@v2&guj_tIGUVCGK_}hHNMC=Wa(0eJ)I%rm8pZX1n}Cj(v&<$!0#2ziGCLU?7W<MM(t#Yn0l9X3*lgbp0&>AV9dUpHX#;eDwANDA+)Gn3ZhO+qkHm|x()25_;bnT>{nQ&&P;HP%QLbzHxIbMc$V#qfhS<IMFg@Sa0rV(mh{8?4{GV$4gk>)$?eTFg9(==RvO_vPe~Moe^VHt)vFJ$l$|q3sc2S~Y3!<0PhV|h!9?@1jG~OH4Q`=y2&ANCXne0~s5<m{fWYgU0!%5r4(d{C3jgHN4Jpsm9WKzg+^v|bju7NQDeF^Iy532`r)#%<~$&FbFj&*iB`rX-Nz@(OviB-J3JJ^*3G(|vm+2%<WIywYYFLl|TM~;RI*NANTI`1YP!I?=aJq}~ZW$|Gy-t^erE-M|`7>iM-+*dYiFcSUl_Pm3M=-%bQ8E-pVyPT8LT8Z2+Szp{Fe&m)%#FC@!g989U3hQq@>SISh"""
    r"""Al(x&r(1-V_k50+lIN}3SeJ#!{nG;+)w|h4O797?#!Uz4rmp7Mbum4?0@&=k;&od+=7de3eH(!_`C6a%pUsEkzzg?A`f#cQHFs@v-~9a4hM3Bk4|{lUVTF20wT<>G!PFtcVL;~JHM@<1Ef5M0#btln9hzj{WZZoU0XrSiFWtE5KyqUl*OV}w7dI5|%L^u-{GQrFZQ0(a71!RaZ`PRRPNPIeC4T}))x43}dAgnNl)!Ovv0s5nb{X%h;jmMP$v9$KeSu^p47&!4lKbO)S|5Gce}ZeQxK22#st(Y&!byrza}U^JX(?y-a%2&GN<4foJ|OWB>0_PLT$G|~Ps{$D>=m~ANR#04&u34lTb{GPhY>o`(3LaNJWOG7M&iK&)A;nl6I;#)*06QwMY=a#N25R=>%0C8R^wXd#I^HQ?yfL>O4~^M(w{}6@vpbVJUs@gI`nC$+7We?jX<&p^TpS$br%Avd0B^Cp0Iv8AXDUH-WOfkeq}>Y`KXq+TlH|1PqMa$h(+|)D_rL*C;)De{i*XhKe%7kvJ-KcHm7!#yBl|7-5P#Q`O?in^PI_#s2D35>W=+`1vKX!Ek^!6v;H3L&#F4WC}1cyw$HYssJmyp5+7_!RN_dS#iBb__{kcC?v$A~*41Ecq}|ho03+YAl-2xvKJ8#ByQ~jYuDDMz_J}v@xwIe62LY`mrax^y#d_e6nWw}@*mxaFE8C~lNG>rW-5q<NpltG1toUVZjyJiEW~kdd7ry;ZNlRx7@me4H$SBLBdte~1sflZbvW*4w)0D%(*-&ys!AN*6W$_5H6Y=@1+q@c1UrAg4CZF_MTUGt9KmAljh=Tq0X9~HaKmF7V^|wFMYkEb?cvN^T0!6<4S>Y6Vx4{!hn|9y+jLa%pUg2RMl|%IH&yoVZ42#EYmEoNfh25}UfBk~R8jqP3&C(1Wf1)<TpR>wlElPOof!o>Q@0ksZ17DA8FY&%!!LC@5<?u|NmXU`qgpa2;zx>BfKl${xKX2rXu%Yq4KJ$kc`z$_5!3XcY9&ms77@z<4=Pk!cvhwvn_`?_U#jigTn4R?X-hDLn)wkc`S^wJ2T^|)c4e4Jyuk3!pb~uf{esbCmdG*gJu7CY6Ugh~nCHfYXpa0o;arBedM&3^_IY#|Ye%1F?@mH#za7zByuYNWC)TK*WCg1!DN2|pjOurx>)_<q{PrX<F^g>c>{*@N{Q&8nq`>k*BK`0tSy7`}fR{=BjQ{d$|{r$JHDx<&s$Ez>$A3?Nu|L7Yn)_-_k{POQl|Kx?)(DmPFiuyl)yyUNb70$n6AS7w|jr!&FBdGT4{}DZlbbz)R%JAFAYyanOBk3={{P<o!p87F@{_;zOb06o``0bU3VO0L@Kfb^1*Vp+5R^Xq0mfNTx>7QBtPd{Gw{apOzM-XltdHv8vIG9+qmPz;RfAr;0{ExqX`vFH8|CvX@kKg*szdZ5v=_nmmdH$0hy}S?1TE86?f571{|C*Nd(Es>4Y5BrQ>wo(dzdy?H*<Wv3d%@Sa`R(c7U;pcmbA{vchhy^nlWQ*wzg|H7^8FZlICJHHe#Fpr_>8(rQDAL<`Ek~~piisvTj7<UbmiXHgTMX9kMH;Ie(=}Z{_@XH{QkWV6dVlQPoK0){XF{dEC1=a|GW46v<#!^|M|!N_!T4P>+1W))YG53Do?}T&Wz9EZ2tJapD>l+q<sC!-~OZfB){TR=il(Fz6Rsw>-hZ==h5`zNc=;bF~%1C*BA5G`tKv_Z~yT#K0fcOUw{9@uUGvaX;D{g@0IvTKfmZ7XGj#NKhZz)!jB<CGrtd+?^otu{`pk>^fMv?iyw!7Y`yv$Du%ddqpvq){`iLIa(sWo|N8yt|IPcwL)7-ar9J<a=qyOTr8$4U=zf-Ye8w-|kKONA($5T!mwI(ISHJ%8%K4gV|MJJzO7y?JmSgZ*L_+@;FBPSKeJT6(((g0yKfLz)Gk^Jd*Q)#bsrY^1{c$e(nyIQb#hLzwtE*2j+x-3izJF4Xdqw??`R7aj?~i{RJ+GWcTn%4`53927*MIXC"""
    r"""EdCEB%wNYBa+AKFhX{k?>(&4A-rvv4-=B<-?gpJ~hu7me{PpkG;-6^gYsCH>b@i{m9S>kx@yvhxjOiGc^Y6d=YxMr|{hIv=A6<0cg6R8|`ZY(U@r)T54{-o~dpg1IK?2V7%b14!>&GNnq~-6&96Pq@?-K(4{U@5k6TeOKtrw<4_l;)0p8DsB_3OU+`@H)7M*Y7ZV*h54(EJ}KpC8}#Z@>N2Z(q~RC;GZ_@$5Ih{d!Fqb>08`SrY#8_rJmc@h~Zbzy8Zt!-C--XZ-JLg0ENN<h9lRpF{a|xc+eXIN=Y6kNS59PyTnu?)N*;f9vS|EPcOH{>@1HegwlPsM_yS@^80~A3yTvstf*jWd6(`2ZIs*-Hq_~m;8SncjiC;>hH(>UytxF|N4P=SsMK3A;&Zj{(^r6(LWyYAET4|I=sIhTIt^p#D6oX{63%m_^jW5#=ji(-<EQJ`SE8z$N!Ci^PfiutC@csH@{z4fBX8c|LcGK`u$tbU)L*YqxFA1$o}~v{O??I-@o5~4mS+GKVi@b-zSdmpZcfY77gFO%lD7?abW+xNaBURf7HKO8T@{K{g;b3z*_G2#oZq-|KDduudX9R9hKk5Cf?|u9{=Ol`}Xbo0C-h7zQw;AMb+1B?f)(AU6$KO(saRnK1GP7E&wF}!W|$fQNvU!PgWo0rAyiBu2gZPAQ&Q%!Yu(1B9jMZ{SdR9S@dSidQpqE-kr^ujozf6WWMkJ-96kR0w7dXeWoe}0ug?9|L+%H-EuXxo?!z%j#gKrsq&*&*vXGa!mnZt_<xXJtVedMzj*w+=*xJqh?mht62%1Vgx|(-v;uQN&f?R5Opo|`nSA>9cpMF{V~7Y5a>K>zPk)Z1=`6a6Z=?0-BAG?Mdkpj=&28UcKBz5M@nU6Hy^X||$Me~8Bw)Ho$U?2TD%w;uvO6Y>Go>PuG4dd*+58w>*F*t)7$=LU-d|#j$e9Jc@z+tZDA(Inkj`qoTWwY%;KnPj;iKsaO!w7jd{J&zEMe&sG0Nx7%BHAV%T?>OimJ7WtF>LVL8qu%yHY&Lj;mM9&!2aS`|IA*U$?kg@1EK9imUbSS<AjZyGNsHeYNIa!&%nG$@>+UwyprK7ONANIm+L{c`<1CauLJD02k1exw{@t?xcOx$4P=i<S$%$Xdv*$QN7n%MoGK`+MU(_=77Zaqbbg76tkCUyh<{y`FlBigj3*JtX*6if&(UQx!GQ;xX$5ndr!$a32P<7>eV}_^S^yaZr?BBNrK}KIJkSim`&~+z#PdM{juDrY=WYk{g$G299?j!x#vx3Vv<~p;;4)az3(BY)fUOc^)R`pO=bp$`LlBOyTU0pn#)v5NVkIcL5l#DUW2h{dZlC-qg@SQRA2lCnDx$KlJ}#V<l<P6AaHhokOT=`j24NCZosnFlW9Po!F6oD_ze)?D)tG6IYj$3hkaaJCl|%l9ZP+C6ko4q>F*oM7+d1u-l#ZC+9qOWp@>YLEFPijX}rG6OL8(;LrQ@=kD3`tQIt21h8j%=1lyZ3_I_A4)PtIlN>qzTg)2r6g8m{SS?8zQBe~vV{XdV{>}J><LmqurvD*t+#eNIa+8^ticrl8N7@k}_MNms}c2~&ZuugqEuJUhDExa5Ba<Ep}QgnQmk*%p)fp9ZijLwsYdlxoEGW{}+04SHqG(uMVm_(X5F^VG@Z<P;5zy5L!k_Uvw_gLJk_$W$H7?2JME?9--aB0pZBsZnkqsir6j`-%pG#@l@zu55z$3~%0zX^9axs2+=w6XXcudY{#13^#7@{qBqiGQd(JO3F=ReL|eR&xxt*~`285Pr8}%YL{ULW-=-V{|56mm86sU-pJ`t6Mv-RLB@rJk)aJ>P7WV7i&gva6=du%#1(;Mp5C!PH=}nD5TAUrMbWnAjlsD3uOkdS_cf(MkuCbs^v$>$`tc2nR2b7a;<#1c2T)@zFeoMTqj?yTU4%_FV`z7*UOjd7nKtpLr4QKusLl&N#z!K{A#<izN+}=ajVwLw!!_^@@?Tu+~b=q$AVJJLRl`SU+8o^2`(=U"""
    r"""cSCMzad{q>8&&?l-WzNcz3f0h7Yl}>Lr{T9k7-tT5&^qN18hYpOgQT22a6|Jg_S=XF5(VcV6=!r{B&{pt#onvt<PDUe&zTc37Uc@tg@k0QY=6gNSbybI<oU<CqwG~#u}5nie!tbu$aoJLd3%-={%!)v$w2DYx331Myb^BDj9xoRB#Wi3>lo{=Qz|}@B^fHGAB`}DPdoNu0Y~ll_83~UsUYGDZeITfTzzYG`#gbq{gkCm;M{`-J9oWz<pcG9vsMyo#HsQFRGnObbj}Fnm$``uRRd+oI9d9g~N`vqP)&IMIrbT->Z=kjZSO3s?-M*QN8#oOp-Ly(Fx5CxdZK9&f{r;f(EbG@wh<ky-PEASgaW2q5o)bxxkwhEAu!`HI~~nWqF;2M@DuYmF35yqxk(w^gDXc4i1is$p}XvTtg>a`onb4@_i?w^s$CFC@0q`PRNb1@C;$yaxIIAxU$(&-p(@>Bjp>B!#|ff_)1>ts?Ue3)XdYW_i5#UA?98yPrC~e#M;qv0!ylIJFT|`_QEQb3aQ4SWfX<y`+<TeH&ObezA8Sj^HJi7U=}o3&sa0SSEALw2=IKH1c7Z}8qLC-521ZksIcuwxPIH7$CPvri|M?tLzenm=BzKLce}__ufU+zb9DtxnQh_uZ@EF&m!oYMF`X8a=>@EoAvRD;8V=nD`#j0*?}YmMl=ap=8VQ|BPe4F8m!n9=vkjd1G9sq5+TO;-)(IX9{kR&<eHz+ngl3og1Y6rF=;yN<W(0+@^nP5#`86cEg+GOEIE9v~^0}qXVpm|nG7T9uzi%lirhD;lxK&BA)3~5E1ytXm^Jo-XE&fZ?AouG$yut2c0U|qbm*X!2+dl3qn$Pa;QNR>YWV?thHP9$i9sj(Q3nXr9NRbS4m6_>bs{pa&#5uHL?3_Ntv{GHO(|G6hue}p3WHlxR4e02#>1Y({eRliisK!7Mmem&c6kOg!_104LLq9A=YYb!=7;9!1qxZ1$gD-`u=Qqn_8fR2bMLL;2)$2u!j23`u!f4AkrpY=SQs7YFmaebVZJmr~+qALUCAnW~;@oo7^_2AMMCBE0zqy)0?8vk%G`wNtT~8-t+w1Ko?^#Mp-4OQhrsmmAvP#>4rdu5oan+;9SCv-0nJi(N!dzONtd*)&tshottE%{uJUTj0z%?a4pIEeiZI7Vk^$M+>2iMUn&Pj-t={%~>=KFCcz3pN_Cj-esdhUhdyy##DMDYPTzF4kQ`%@rFxUz!Aa`J{1m29c|@u4dkdE$v{0XA2UQVDzKuVLtpQ8iBsy%4f!*fZ3utw|^42R7boIaXOij^nidD4I{&Z6L5;23|QZ;M4-YoY2ST_%j^XzW5E8>SP<hTQD5tR8RX@Ql#nVDv4<mzwbzT>Kfr0BJ)qqs*oFPPHfgy{a!~Rm|3Bv#yi*9kq63ZV|dZ#;_Hi%<wSkeGvU;OI6*Y>zSSu}8**x4_qj?Y$<al;0R8$6>^#d^A?_2oPqCgfIp`HMS#UbaHPoyQbYM4znIH7lANTUi*`Y3L(!3<N;a+hd=k4UY92&>Q*|J9K=W3ZFN~RzQVbv3ATT6H34(+nl2}O=`-o6&Fl42ic^bEY`G&i?WGWcQ@NeWw3fcg15<*VWn4DfPRV5jkw$>vyf48J5*3@`jSHW|OI0{7U0-PqsH#T(O+^HD_TuNWk+t|#Yrnf8UwZfk!pVXnKKw=&woj?)&J6YU&mjO&bZoUx=srcp$j^Xr^pOGKn?d<L;r6A&mH-lCK8VdEmXtcH}r!g!_X4bwfeUci;&TIUtcXf;acmgV!rgHVbr*28X0&5X>|3(vI7J|`F$LA@>*AXPEg76V#K4tMlJd;xnV*;+362yRGg*fysTTumdT6mfJ5_7`3ylTZH&Qz@MxKuS;q?637%NHrGy294KubTzGty2j^W94hSfdk!E}QzVDdJkX8hlZ~4D#c?&Q?JIw@HqGfo{8hoyU8M^=6P48RuC4AUS!~?u@MX2rfN{$@o}`{Q>#L0_oc@Z@^fCq8Eg1~;V3_Hu%*j{s9TZpd"""
    r"""+&k{?Nr&V~p!F5CA?H<gDc@2q%$HNuh2uo`=H#knUB35S1iwcSJJPM~3LppU^G0+E#nSr5R~V$Nw8W8_HvcWvJl6`Z7LP6%x+jm9tJ`sM^5ij@qmwV5(31dv!1PA)=IMd&N^o%UWO+L|pN*r@#nXdPO$E2v0eGS0<Cn9Wrw2rMu#xf~3X3fqCBJPo2GxG=8-T{^ZZB>Ps`!s|u8A)-<o|89>)j@Px4QLSw|WSND!hQ0Q*E{C?Zdd)s^UKuM-dcl)jF^kK5zCr^+CVdYSKHe+pagO9h4hXJEz@Nz0s@cr&82De)e8t44uJg3#~NFa}+=9y~g<B;3@z6CjYdCymE)VumPFcPm`MTjf>G=W0t7e`RU*>)>YRlw{DBkVvkkB;Gkc1)5ikTuqKVyy~A;>d&nh|&!9lFkN;jau`b=#H_dL#e_6!@I#<1*#j1Sg__5mln?_B(uX`O%YLKbdkhTg|bI{nbn$3Q%U^Sb_>+HAM9LPHET0C(xUEaTZoksPr^-aHlLlC!n)wVqfy*@OLRqRo-m!D9x-LD^Z{PHzh9+wpb#j#vJO?n;FI!zB~6MbS0s=*33I@R9br%4k}4tqEo&ClrK>ag=U6W~S;{EckN7Gp0@gCX^Bv<7=D^V{(_neGAMZO%Hz_L~j{wZS+2e!bZbpdCQk>zR?KW$_QVq1~tt+J5PpEsZ0R7M6~%mN+Ma!8c8;PEf1i)pA`lOc$MIIG{%1faK`+b}bDU{^g$F+Zu$>$?x9)e!D<gttvmW;9G6>$F+V7|7AcI&-0I^{L9{9wTTI07Qrr?5$u`@CCxpi((KmTXsc82W>7?<-a4$c>Igcn5%soP0W{;30qZt_rP|$7z+=a5IDn)HyxRogZzI6F0VwLNvCn=PkT&cZGM;sUHvO^u^eq;#)x?tYP}H9GUXANup2)G2LO*>=&>Ylz?bp3-+U@IJ3y*&Kwn?bP8Q$HLDYaus!R0REeXu*)?BE0gVYWe1yh91BUB!z=CwST?26&AcMM$Ev4e1`X3XpEUb(P2ESb;_ZUBn%bQJrk3hL#8ZgKCE(K*66TKtaGF-}DA(?i=EgZ<}1GMrYkCAXynYR^>xv*umuXFTP{V#d5R9nzvi^&Y>KkF88v_Da403zrf7$X+e!p*y-21?J7UR)e;i>)3+d)!00i~cyD0Ni+n%r4eE`4RX@$TNzok>Kwh{DNLBlDQUh{Qr$iyG|3w^*9FGk5)&*F+R>tlp3=JGaqq83igzcK+a+v+V1jnq21lP?5z!n?AF>|l<)AA~{4hcnOjzk}gM$ychz53t~VeR!MwC3_@UW3e{3SPb*WEN6J;yArd=QYN4*cyXV9gqp_g^Uc>y>&I%V-bYL#(SM!;IG#@x>KBC4!vuK-mL1J_(yO=inVHj$6oh30V*S|#RPzX+bGPX)K7g2CcN6NW6?pEd;Kb4yp=(PI-Fh8OZLQsjRBz&S>p?-;Y%)Mv(v?93h+wlBA&O|RQA75;FiJ}QdzT&HJjreMUEOjiwG*a+f6yeS7mREGicybNo0;C0FnSZ-@|_)(<Z|`#DWjn7Guev^TXXW%-IC~YpealjRvvQ`q1aofsX}Vy4i=qyo0Oso)R69<L-rw3y}9Wy~bL&HIjV6UU{*k)d<=$qXE(GaRK|XjHEE#_8J^tz!8vQblc;mh(!Es1tO!Y<ha&p)I!o}mR@*{OojUvbw1jc!~;_RkNCp{qV5RR%!ob|o&en$rd~NllBw`1&eChF<5jy?@FLr?i~|_F+w(Crev$;&3>PvOWTd|uJEq9qx(AtGBqYC=@xC%`C&we`EQ9T7*32Y3c~)SpLn?d+1l?4GlED+QuZ?lhF%ZPi;eqSEZnuJ$(%qo_Qjg(bHv~Y#D(tg1`$|$R^k`PdNj)`u^933_s10QHsbECByzWxGEP5lW(xk8h6^k$HG?^K|F3YL+yhpwPbhpP9anEaP3>*RuwfB&1R-2TicB}+#WcN=WLr1?EF1(uM!llqplS5GbMux&$jMZrrV61L0Kr$UNyh7Ll)YB#_B@7<$"""
    r"""R{s!QFynR`Hkq1y#z9%Asjvz-J^gx{1A|xrv3F2ws_<J-w8i7oIjlDhU-z&tc!e=EA%(O%FDVyM3Dz4^jPFosK;{yV-X62}c3(eVLNH=$_%p`#wRiEBBZzpDeb|d`quwW}0l{wzMIw6}zycCb^oTOSd4ccjG*1T@MO8k`#x%(s_3ACuYV_-!f&F6^p?ydWj{ID&QJ{Rm(JcVK*B#{MZsmoZ0aSkNQ+z`F)lb8^;G|#@?QWGy0xP?)MD?)gBYI9~K>f@qN7?OG%^!oO2RfAwt9I?D(?T>0<S?CW-~KT|aEJXg_!Jn)eCn$X7+Nwu^-c$i+94~~!71s58c$jECO7A06B>gKX<Y9LGAyWC6T<6&dee5kQokmZfcL>SuvWjN`ZZCtkP_6p13ukxc*fL!?{Rh@_;do@13;_W%BZLeGZ0WG!UgK$ptnS@=@uyEiZyS5k7A8khE}Rttl7aD9M+%{?sh{e(}6awI#93#j5gb^DK%S#TT?_*LLHK?hXBze_uc6NOvv1ke1uB27B>sq+rnY!Qo(@5J`7kBrF$6#sFd2ZCF6LV?14xD2K@k$)(X@aQb+`GsM`A-0(847AC`7N$P%@OfGlC4Rn<>}R{>Vt8gLRcK+sE~Iq2j=U1LjTMd)6K>u1RRpi}(35Q9Ur4MZCQX3&>@8s?J-8k>omv%6v=kk3<#0-C}efNTsfO$w`EDBINkb^E8#PhkP{)2d*g%jyklg!3A{V+#j|{DMM*!x*2yHu`BG87L4d*gUKTx(q=o5TlwesR9@ru3K&J!a}jaC926fyl!TgXL)heJRBc#mH83AM$;|ng>%s1byEt?dGxO8jlqy4zS@PL+K0xAxJc%K2}!+fRX?qOoG#6dV>sDI2TGN9uW=tWmqH|U)vm9~YvjtRSWU5DLgnH<Wq0c8Bm>nxY-_him3teC`}V1iW<k&Jy+c*cm|gd=L(f|xF;mk>Zi`5lCMs+WzK~>L3$Z6v{j_)sTt;^Y%8qm}RZ&Nvl@{4{q7Zb`Yd)tM6;uQ#xZR-!)nF`DfMRTIqIUUXl-mHL#u)814&`iSc;R}V=m78n)Fdl47}i=i2Zv<nx{iF*`n~#LvxbH#$50z^ST%nPnxnwQfegF#Rv(9yd=Q}QkgXk7JK)g(9XP@=kV8xk*#;ZJ2$(<itgB4|l%UN4G+V<O$Qmeg?NBsR16l4sN*3N7<CB4r+t5GeAmgZajKGcO?OxUVaokK7-~f!@dJg`IM7BR52h{BLxe7h0ia$f5w=T^zbue`uEK3zmtido^#Dj;;AwJqQ?!cfXvS>^GNS8foo`p&7R}VX8SGjOhj+;*o2E|38G~n1}<4?2aMMw*pYSnk@U*_@kGTv7aEgHg5XCyY0UXdoL6BJc7`4!2!uO5<SDZhhTg8m=?P0>ANx-=mCjmQ1#L+vrBFOBY+da{=^DjZRvD0<i{GMt8VO)FEf0<p<dv8+geo_*58N$QB8zo(uh(CCVq1zH7wQ@0&=36@p;)VF=%XQ+S8D^$22kmv!8K)6=~@>Xa&;}Zyr!aUG^41nk!(wq*2q@Sr7q}N#&8Mgv$N0Zu)ehaF{xS$a*rKEc#h*UKk?vftqgs{h17A_3K0^aRZ^-~82%v=>WgO@<eZ4zsxroq{+LkOc{m8?ZKWi5Ig(XE0r1UwG<alQnRNDa*oTGbFR*y2l30#Y^t)Su>tRyBj(G5JL@5~q&6G%VmWx-g~{?G3p9K*uQDHSN(&=q3*-v$lclFwq+41Nwu19pE!yvv&WKTj{86t4{&qsu}mYw36tjp*z^)E@ea^eZJ9I*kN+Rryv7RvFc}v{-GVZsx{dcjSc)~cm~isdOP%C3V+Fi44Q;f)$M(bkqBPS8vM81PYEMZXJ7#!pVE1qx2cIi0XFx%DFrAacqq-P34zV`XhOhz#E!{x+u?hA>Y#5BdXU*iF6^Lcn{CRAc1JWYfz4kE_D}sLwHMg#@bkaAuV%Y-&#7LGeopqYq+@K9#zCa}hveX?DkZB0dogq^RsA%3)ZpoeJwtL0um*$&1_rk<"""
    r"""wK)~!60O-Ue#t6XUh=~I&Q;?SunuNGKhw6UyUz8BGYivvllnCnOt3f|@Z_EG;E;-tUXu<S0q@o32q?TXfBLrH6ov`Lk9PYiC815lonmkHFp6Iq8mfWlJ^;1>iw$NE9#oC1kRYdp#TA9P3QS8Y)S!|-B_ixWAcj_<MFV5KlNCC;DtZBHKs*Gi)S-$Z#5ZiB#@2Qm0JxBj_JPJG$Iv84-GyRoK-1J<knIlBX}lE1tw{zdBPj8`=;YdR1P;mV4S@F!Yt-*`@`Z_~C}%+L3uFdWUPfb#r_jbUh}S`Vn=1Vd@X^nBNTiL8Ne(c)%wf=>^RV=48B;;4!zpvqyNA2hG1-SM2tUdlAzO_Jkgw)$i=a^xezT^61}HIkRiIn&s$g-%eof0-=atGJ`lc;jd!h_@PQjZ>sun%+x?B~y?zR3aWuB#Q)HP8%3r8)(?>2|zr3JhUN8KWB1LBZ&YsD;eqnfS{@pF%^gYC8o22}C)A=_BVKy)-Jtt@wnN}<T%iApM{bnPF5ots8L8XP|F6M-0c1e5PHQ*mU;9*sh<Dm@an4GxQYbTUw3m(&3sQjbN;ugZa75iA-fN|f(F?Da;ss-LNF4dXWD@RaZg@*&|1I8U|T?xF+|OS7M(((V<Q`MbUCX8r=I-0kHI`)$?t1H)hSTQsAPOdkR)VC8RI;ZuA($zj0cua87^4|f-eEMklMX~Oq-vleGF>h@XRwfWNoM1qPmnEAAYZ|N|iwm|lyLqLh%fK7BnZHXs6vGhs1;UYeUqb}TaFGg!wNJKbbxh9AtlAq$cj0cbT1jXnIjD&A+>O~H4Dt7TsU4zrd2N6Q(<67+hSYt!z`U|IE1fDIIPY=eUgGfAypB}W@2a!67%lDHf2<?ilkl63(!Eb!a;A1n|pqcUKHe-xvwz045^CypWB70A$`4>*e`mOv`(+T}PY*Xe+f#qk<rS%ui#d^~IRdWgbMBQBUX*!k1IDGiTN%hYw!>SI<{BTxR*UN)kA&I0qu;bF4@hElGvX8DX|34s6^Ayo^%q|OO_7;$aeJz>R4^Cc<m~3`^os8FsMt#f>_?TQGN@ljKA|vfEW^l--Kck@;)7&BQLylH8LL|iKoLTY4E-_yH$>X^jDHHF_S0^Q|%W}0C4OgY(FVM_#6+MieViM8Qljs5?pFo7GUnZ*;<Ah(oy#4(}d2~^!MgplQ`mkJ*uceA@00$h;mu%q`nx0;km(jClQK?ixFs1~Bl^?(P?UR#((%Iw7YBXfQ@?BK=ZRrRf$nSexsz#+J@@u@3A1CtTQhyxCk6*55^7Ei{z@NWqA0C&YP36t-%nby&F))zw6ibD_tyYCSy^|wj&dI~O)h0bD`b)ApXh=H_Eutv0$LHbQbmLCVJKNa=**Km?cV9#iR;&C0=?N>*9kMaq;!{hkxhlxqhiIu+E9B_DOt`SWM}SJXbi1mT5W4uGa*R#HO%hX<e)=?;UXRDov*;o^ivIr9_unzM^fD>0QEY=S%GK}+t(yuLe731#081UfIvqf!+hw-fs<ytA?LtHbdI-9ZhBtPqu;xr>c8izwDQ|5VBet<z`tIwm{9XRj{O;S$qsN!mRoVU3?B(oZvUrX_`m)<3T$8~~x{(D#dp9WdHA4@}7imkSIyb(Wp0PQTIX;cfS>wTZ^gsRwzCL*h63lak#X65po<_~&5Wmqu`8;~eU)2b~=8vLM^xwYp3iX3Ry(&^9N}+H4LcMIEre7$1({|PW`<D)+0InG9)Psm=g;6}Om=wC)!qgh+)J!m#S>8MTiM|CpQJ3(zGV+s{^K@ljAc}dm0FXUKv~8mS*qmhF{GGf(fnFm$VON;ayN7pIo1=$!7-4x*vENt$B{%OdHI$g-p5tuT;l4-0;CSjzL-Zuw1pesp*E>__;oWi*E#H|}G9>?HW-{z4LXek?Vp}1Z@dk6ryzytOt=Iwoj7+;kT;+PbK9(alu4}5z@|QE9^%#5eGh#B!JaTSVhS!Oy26Xa^RGaGhO*iQKmkqu|CsC7gUvl!Lk}O}z9Rj`Fh#R|N?Kdlg{c)cG"""
    r"""<t1SzOQ^f5C#%sf*Pygg7nrNA!BNS@YyrslM+Af#06N<;YH!dI=O4QsOXK7=0qx+#5FH(xuSkwMM9x(HIzw##aC{BkrM#-YM>lCxYeu2kru3zb9Uhaj1;^gNkXLn^YSkfOapge8p&n-+Bl6fxlaJBwr>k-OD~;Ovj^X{~H>G4*I;*n$?L5I!0Oed>19uU}*Jtm`!xT5X<s@pQN_w)VZyIOeVgVwjb%fmxnMJh#c@7169)I!padi5+$>3OoW0Ig^I?U`$@;mwgxtEft*+u4&8Nx0R`ikX865?bjL7FH!AI)sB3-lEsfzcdcc!^mHHjNWhuJ}t~M)2T)Be#g)L}a$1xMg!VDv0=-{(uGg5es4-KAy}w#0I$Yfn38HT2UCR2H)b}L8)k(fTCq0Q>~;JcsW|E6T3mfx->`dBvvik-`whU^xNNZ4ygGB5{pHzA|+5br7<uuNgyd&xrCo3;=w8z8flwHd2aHx;HQkE8u0)xW`0e5Vk*l8OQtgNE?kZb9+fT;qxj#hW2F9F;L#f#72FJPK9W@Zru}0XBrdcXnO+;<i^#rx=NggJ6#4^m!sh?y|M4%|{)?W^rc6MMV0zpTz!S_(NB(c5mfTV8i+FiE9Y*i3r;^|Slncoo$}z|t*@aC-ScViF9zC)HK6cMJ!}w!70uD*Ao#j&em{dC^cubPj)eJ$xr60b3^&{3vGe+P*f}wh@VU;zW81hVzwEzK<mgVu!%h?pLRE-!ud6XspAjO*s2QYdcl^-nXvk#SMb+wp%6mWe(h%Ybd%Klc;f&T0Ux~Q{*vTI{12gpvXLQZvr1Rmv|rGz=1Ki3yLb9aEljpeEsWWf2$iV57L3rLXQdMG?`YZ2dFLfU9dl$<jFbB=6j*sgl?2WyU~6H&;?z#(Dew44hhzfX@%X2&p*3q+)sb*nfVl&+XT9|ybV@0~z5{@V9LgX~TbZL{LmFp)XXcSYG#@MJ%ZCJA!!oB0fpWC$hs9@mdGWTCd5h<6G0;$rq}k*uFSyn6*?{0jJS4TRhPVRC>6@J+FdvbdyIznwpA8j|(!E>{3MA{jndaP11d<KbH()IA;_VW|4e92$%g1ZiQXvoa5JXQ|;&src+f-Y%uB{9Ir0dODfVj*|uW1P*6~R}~4N$0hL)xR6a>8&A=rcJk;EP-F2HL&_1Mj%b)N+DnK$pfH!0NXuPP0S~}u#tPi&0mYhE@I3{x#9+&>%*gA@*(50oEmb0oRpLtfgcSk)kgE9fReh}E_E-i>%k{mWA+7sB-eP?A-T7>dd#f}b%CU+Ec5BShb|ZflbsHq(GG<hEC+Atz>GB1f6nPRiUpVMU*W1Hn2p&(kXRp{F$;8hV5&XPkDwW84+d!?aKn5XRd@M6*xK|Z$1GWa^1FQWzBp+%tZ1Wbs8_}tfBK%i%&4@DfkA;0Ei>5^>G!<1c=*2!Um;br*A~Sv_Yi)9a3ADZPpRnmXm6Gaqp;;tD>OkNnDCHZ_s<IGuRv<_|tIsDD^Y%G@m(6&LlqTahOJ>(+oM$>Q%rV%$_cNxUm?m%KamAo6kVI%9phQ5PfDyvIfRGoGU2U4@j}l&`qufuGFQq8!PLiKNBf-^1%TIsyF=EUyn$ArJ$<ng5!j@D-KfscB4C&`aMMMSqaUG{a03`n&v*Mp8Tm#<Ov9ul7@^4rN3ZP3UYLSutEX6KERvwx|Vfwh!FB}RFgOa6kNw#WHA}&lwa;Ha9k^Gfz1^>-Q#60B?Y|L?5RU9*%s4_*47n!$2&X}R$WW4z(MLx*p04^|DuxNm8wdFdnZe+g}kr%%$q$5E#EYn;yY7GeF(dJ%`=!a4AE3n2c?nmeL<7={Uq8~FVu3@xVL$NY~8fEl3e?)(k%2brfxNzkaI6`F)fU6+9K;j#bWX<_S*rio{bRo2>B65l?kbSRjc$=qS7|L&M)ATxu@^Ue(8i7bS+@<AkK`xb_<qzu6q_-3;@+iv*MGF)jpYWOmw;&JiZlHd`D{7*kL}Nb{Dx}8HO&#Fo8j-Y6GR8SB<Lawr<=})e=8vyaVTkKWd5C`_"""
    r"""PV2_!u-^Gwz|J4u$@n+u5#z;>jJkIHRGw@OREFKy)EY?12wgzgNQ2PoH4O&d{N2IH!#gV_rkbl^Sr;6CFH01|@a2Pi368_qDpART=rV5f!8?M@N5J;%V_jxWHcRCvqg=s*ZK4wzAbeZ^#bEWm`SIJAC|s~y1{f%Nitc8$RtPlZ{s|Y2l`ra&gzq_X@Krnoh`HA3DG`TmxM&%@$(a&Z>n-ZVzYGeTMnmpIdpVkZ;2@UQ(5V7(EMk8&k|NBWG!{3i`1jPkPd{)BOlKt8Yk44Y_tS&x1(fRYY63CP{FW>&NX3WC*Kjf~(H1koFl-NOH45R%Rr4sGk5-}@^dBPF97M@HS<Z0-rUWKFJrH_$5P7%3@f2c0cG<@9c`|m-aNcB|I4GQ6x*n2G3&~n3nW^Nk20<Eu&jwVQ1u=FCvn0&K?v(ntR&ID@dbH`i+2?4J8Z&UzH>ow_;oVw>1BG*WRM|XXBBv8-lc6K#*C!*}(emSg*+FAvaD#?kpJ#SvMm!e%ZT2LgkR2vdQq7n$YtEj>^+`N0m*0HQNuGtX^lIei^+CXOy<>78(#b*Zd05%#)a(qb;;B?gLH0h%;jCagiAO3lYv!l2k4z^DbnmOsnu})Dvet%wcwYgN4f%<yc`hYB09BP^!4W_swdmY@tyG{d@~|XYE-P0qYF<zQKFKM*gg>_>yxzfvn6e}RPsxGczQWn|hQ#T$lx6=_uU3s}&5(1*2r}M^1RP)0G8DKxiTp&!06xfy5D${PL@OM;FIqhHM2ly>hPfPY>gWTE`D0<siTfd6PjG*i>a?j%A2iZVggJr8)UjG)EecZfQn>uBYGI%fSi?qBE9NJQdh~omW;lv#udaYrK##|~w{cdDKK<)CGYCdA;>C6HE7W(u?Y!>}MTqd~<a3RwEtU(XAQeqUC~fS5Rj3dyF?A#{HEQv3ol7fB!gFWI1F0;ln!EDOu6fAGap}SK<=H!wP70(;x%Q!CmM}aD;MW`=?K%mQ%tqRQO>{>^w_dXQ4?VFysH$%NTUI;ERKZbaLMXqIeN>IgdBi2j$cROh7M6i3ytgog99Ry+rYV!Wfk+leyJ^$eO<@C<@la~MCS{4mc-qVvPczMFR%%H<dT{asQYuCOxdnw2s`Nymhg9A;ZbLmmV^t#E<_-?87t>42o}8cDt}e#FgC~@J?3u$&p`ZQ(vW4X7TV3NQ0bIvoh6Q074M#II#D)Y&a^|KOc!{Yk4o;qnXlDlF8K#M34XQmWlI&7}+U*W*RwOq#u7iT(?_{rCl3IVoR>5=>s3QR3KLG5Q(Gmi%)t(aQ$C8egdWO=MOpL<!@<h~4FLgc^R!f_rEvJ>u4b9I*&if*SSpZ8d^Cz8}d)0XZ!-23q1n9JlG&LmrwUDvVBtW#cN;PE0`Ms1(#}P6er~9cg`db5#*jTd3W8VkF-_vS{<IlDW@7@N#=JsaPxR6;ZvgsmWW9D|((f(^TP}WyfO1G8bqolU|w4axyphfvX(Vl;SiRG^<31&+xUxTHtm%=w{iveYT6O>^fD&FXb0ps$xcuZ7Q1#|z}KiXqWHEkP{!nP%2JO(;+9EH<z&%FlMQ1ZuYbb@~ta|(h0TgG>1p>{sYd!+QA$A8W*&?&4k3OcN7mPIMzPCU-!P3d_lJ0kp+4){mf=NFM~`9<Bw@pT~_Vmh!#b~ul$Fw8IJs+r7&B-7{Di{-35uSN?lq}9#~*7{Bc@zfLzhlWY-U?ARY2OI-}L3&bmLkcr2r?BNH!NPK>r8M@S!~<5@oVqgV5~Ii<7;DAjXal>g?6;fW-;AnZQ#07|2Lu3F6!+wOaRP#IJ=L7uitpIAY0utV&{G^lv;pzb%7Jj~fTHL69PGpln0__-u$q0~_y7Et{~P$6T^Ev{0D0<CH~gj65GA|H@(ayz+zTDGT|xG+g&_NlcN8)2I3lH2Vw|M0?T@qTA2FqB^yBEmk2455zsK&xNE3`1ehrE7e8z|W44OS;-r$*B@GZ%Sml2ZVF2Nl#2Z~)`Y4f>FHB;4>3mkPypLLR*{IJ|n6RsJfJM|to"""
    r"""dRC8qq+OETH*wtBmRXfXiwGb~T6aMV^N+C_jhB(Eu;WlmLbh<&9MqMq#N{75aKi^7JqcVjlzn>oU(BR^&91=jV28#!1)1qiRxO~}%Bj7;ji58p9NYE5@1?@Ta@#uN1khaz+bDUGd0Q(vw>{Xd0#xGMIC0Q_pPx<<`SzB3OqpkVKcB^G9R6ZPtCcc0f<Y^v$sXxa=lCO9z3x)J?A`9AlVWbw_zUy-Qg0{HCd5LJgm|I|r8QEN_8Igc9SPX=1i=L-&f>cW5c@szu(k7)q_Qb$QIKh{ZHujV^e<o(|B+J4j7sHT-MBFq3FQj0%iiCvDSUA9Iw87|AFefH(lu)yu*G0JE+gZ>Djc$HXa_pib7Tq{UVASr<>`CiK=f5YbyK2ZE$#JmF-eM?rplwhdIbH8ab+>KVHj{=nY*P)Qf-D1;_8w{R2!Pi+iYgU3uQs<(f{wn210}9NGraT;;BF{#$d8HX{Cw`@EmnTVZjXBN&PCOmuwCFVQd$PI0ruVDtWx!c~;A#9D2G2)|`x|g)31t2DQ;PTbgCZpKUK9Gj{J%CYMw5Hw8L{c>G)zfkSc2VQ2j0shx7#hF%xy6td7$UQjJtsF0Pi2fG!Q_bOx|p&Lyl{)%-&G_!%&$2V3@`_95as+%pgoGAX*-sC$27Z?sgw4pYlQEEo28fT-DkvXtY+3C_#`DQB?2$bKd6L1Jhi<VR`>){9QFz4odE!EY}wCo+=%sRZQ<dIu3O)_k#Pm{#wbp?UYVuX>EEsCkrHM2>E)Tyh~$&=p2brUVoi~yExR2TM61S<1TK~f%9JTf-&ZQEE7t89k__btH)>-Xl31EbPw`$eC?x$I3z5CEUOqHm!4rC-j@ss<oa%T|W0wNkQX@NH&sd9!e_a^H@c7HbM|VnP%M;rOQ*229=jaK59|Nq&#31x9enq30bSw|t|RtWtIMb0Wr6c`x?wBd!DSA*S~24{e?Lq!Y{U&M7A985-2e;09vXL~Rh#XNofJBDmWE|4E@EmJytBq)rg9mt$NX%&4SHC1+MBSk*zgsAiwl-E^6vx?)q0g)~##fs_6&SsTtNM`DdQ=e7x4%xh0%Vmc&Fl`rlIQE9pd0-Glp33DT3*4@=}dwot;%d=l`UHO#jFLp})sG6d0<^D1XNeC1F^k<0^S2k-NfBJVss+Cy)vd;>0TUO-QZ7It3(_nM4*xK=Vn1ue#zDWOm0tqEQVD*%;BbHzIVZAlQw-$meF7i?!WJwcO9dvBT%Cije<yADwjF_*^HXR?amXMu*%32fkF)n|RB1)u+ia1NC+CSMtVmf;(4Ifa<V00NM;Eh<xT^k@kI2zZ9*za{18O!BY(!!1|WMF%DA*C~2d=r}pIs+6r?)2n|lnkuFCg^}cSvdkJV|Ip2XC+?Q<?yV-2!nt_^w1llAu?t)DkRE}rTfnvg-okx6lTTt8-)}OMv*R4!1qFPZTTC(SEM!=J)4C>l<2y>8ZX9lDUE4@f~jCco_jgJ{`7B4u}K*_fHe3e9PueoDjG0Gbh?+j8snMZ%Gf9X-UYA;aqX?>67NNIFmz~1hwO|F(%`xmbl=iZQ1uXVCKoC~OTl6^NO{7%&f_<qzt6G~qvYToX*><Y%<P7}TF`7rk*KaGNMiAH!b36+<XoLiK9t?xh1|C-?J?fJWSDLxcNmZ%Sebx>qi7$gB%s*e{?Gv~%(B`(6PlXMHRR-+yIvJsnHv~dOfhIlVh5d*uMp?+%EoefS<%C)-!snXIn6$U5LdnzA3b-#;->F^k$2SKgo|ds9i`GsV#7gRArc_%YODX!kO8F`GoM^W+Vj*JeuY&5kD3as#s%`Tc+{G?us&o^O<RUbH7kVKw<O*P@iuV8TVOl*TUA*lwJ1x`jd}L263EUuf#I(c7g|kETquUnZOnd4=bQ4-<G0w~zXb~|2c@zxnkRQ?oS?rO!HwS<aYJTmf_xo%du|<AKmF?sWVCHeofxq;^CE19hJ8L~{Fbf-mNQeJmJO^D{nIZras@<cb&PD5@y|<>4o_#nN|^5(>++HlBN5bzgE%Ff"""
    r"""E29XJ<#OccmdX|~7F_w47pPsujlZbZ(^-KtkV?5XSt-|IUJv5@-%}stZaiqy&B&7d0OEpMfJ1=0F~XlZ?54n{Ucd$pZ&F^5wm4-8(ub9bM;bC-TSHGm(5-~L-Di2<lPf2%{B<O6Y8_%cf>%iEv}iyZG+I$Z6&1<9z_o<%Y=PoBAtkVerP8K|4%)C)4OgUZt;UzoO$8@Z&YrHk32KBNb2V^YQr4m{qCvckR&@p-Qb%BZiFWRpN{!}cMUkR?q~+oJ1EwT>Dg_yhVn&#nS$)?kJS~B|=&y?B(JSl!H7PbG`99~cdv4TKAjH#Rh=bzh;obXUMbt>3iq_Vg1LM?psS9wiuXHMy$+PI3TIqOteIa<fM3~^;KiFsL-dqr$nW-2UNlSn56y2Ey%wF2a>aq?+JC{M>%Mbb}bWgHoV=OI@>S`8vD4FyD`HntA={98Zf+n*Za1qWpF18kE1OsoI*u80gNK2*&P#w_a_!lVoe0(O!0G;VnH?7@Db#58^bH07`t(LD|CmJJ+j0~TttIP0F89qrk=VUreZOZ|ml-?7^<ssp{4+eHm4A1e_j+xl#m+KKv+8%)7T2V$uYX5_+y)RdjCf?AyFbiy9o|Q%^%gW~kTPJ&%v%55vi;YAi*3^dP4(A?rqRuuu(Vj;(bHeESkRIGznwISbBgxOTwRLwzi|NAI(KCzBdIbiXQr7n>zYwXT-lgh|z%c@Ye=Vj&$$aA3?jh!1ia8ypl&*XiN#sT-es|x$f<SE*P%;d$1_yEa%61lDP9Z6&wJl2mgi4BnATNzHL^rUX6>d+%n>(I?f$d$WQr^=`L_AKMb<wv=sA@`o9Bes<McyEK9K<8UV~jS1P7AW$LKu8)Z5CE@i`t@yC-=w;th}JWI*tWM-_g%W8gy#%FyaOLaUOZ!q{x+DO9rdn2v*I?kMnz3*{o+F%OSL<h$3edOR}=8Lx{Ukh)YF49|_+S;oo#?6u$-le3QqnibwA;B^kCbWp0gX=N?;b5b73Bf6X{3=Unhy1P`RX#qFzv!t88uIv$rxZ%jzi8QkT-Z@!2T@Ek+{twImHGz`%A-$VO|77zi4*v*Q@TZ#j=94scoK|Tj4ZdSMD65^Xm9;sEWFikptC;1fi8!C73Z!lOk;}19EFJ5$@kUoT8u|*fkmD@1~A%-CAX+Xe(L|E{7-u-_*T!ndL<}SI1u8Y?)bJ5HTdB%)m5H(Bc&c;(eFPg+VuZp49ie3${&2^GSN%PLwt>#5?MmZRh4R>H*E+$vW^rarl`F5zzRV2e9>j;WG|APTV;%c%*TXh**HA<>~z<{LtAq>__s5{3ee+Sl3zKAkn8y+%PGBa`~EpX`Ohd=g;S)FwP&RFy!M)vX^i7E53dSGX!InQ)wv&nF2`CM}KoG>4gthFu|S38^H46>6HF56lGIm_S_>wIAW<VpnoD~Xv7BK)q7Bfpe9*k}|#;ex5C0$37YnOD^oDKgA`@k=)G-5#;8BswpRw3CLZrl=4(VxGE~?`NWc5r%$i*rq6XmZM_rjwRVh!2;Zp+=v;;`M2pM-i2&kC~t6>PNTCI30&<Wfz;z<m_cz7!yHtPP$FYzE!9@6C#fk?GZg4?(ub97BO9NBy4ZS&zTHQ^Q{*!i&{~j!>-*%G@8=v^vQ*tgxLmGh*rCZkwS7s@3xajo*Laqep2Kya>v<Lx=RD2N0RszY@6_2mPJj98kpxaiv;?H7PtrsM=4@()10G82)c;vs`I;8VD_54x3P@Nnnv^R(5a_(ox<AqK1Cv8YG)?Ywy(y)tXQyGVnnQQ?M(e<RfhjpOeVpk#^_MS28WgUI#PqlNmZW*I&MTEl>Jbkt{~}G_F!l-mL@Xix;O${dVLnY^b-$&fVcFoG{yW%dBbd(KYO;c?LHg%dL?rX_9*KH~F-0t(mXYTkNGi0ZouowedGR1_^2NbCLeB`s6X@faV4_@R#><N4nBzVObkm=1hn1v2t`(JhZmi=}0x5lm)rHPm@am5<Gs29HG!y-OIvf`I`NqScADpX-L~6q_@wuVy&{T$OqzMQD"""
    r"""RbhLd=vzNP&{C>^{gzeWkPS?U{eu2CC;BRbOdMQ&us(#2d(`6k&<mhB)d-qhQDzxsRa9`ueU*sMr$sn?Y3f;?o_qJ*;;r<A>-E)EVl}U`9^Dy*+J3(4Em0$#{&M~4&)fmT9%Q`OuM=@zM<$q0|2E}|3yBsqL5Fr`^yieMyEeA48vXIdw_kn#Pv5=#{`9LCf7rvJJ)01@z<Q9H4botft$~IH$z6@+JUwp&KAg2rEM2Dt)xz7WJhhJC0IN4b;gQpiE@o$GT$e%L;1#7+camIcI4@LqEE%>8MdIq5dz_Q_$2sIn+x1aa<96>E+m7Cv*#ozqIuHx~#@b?BB0oo&I0yGqX;j5gtKg+Bqa|QlQ$I3cWtx2z!1v~Vub%y`@(^E3P=GybV!x}-cp{Mdx5ci18I-*XBHT_%XZ^zvA`$WF5RG*qgznhg0*9k>2~cpO)t_dto|lm+X0&2UB->$vh%gO?eY!0bMv(O)NOAF{Y2ByG_F3xeMV?V|PWj$TZb7(Q2boOiStH2%adLA^(GyteI8;$ao`x{LuEz4Bxk1F+$~VHq1}=gfkyP13XFqsn_fWG+iE|MT$GJGIpPN)~_Aw{J7jg!KbPl&!yjkYJ&o(ZLxD=g?8nrDVA@%aibow}N*d7*=)^LEzQCAt1>ez;H8eZuHK8P!U+AJ&nMq3Z8u|xQ*FeR4n$UzU$Amnomiu=!h`9Hn0VY%kbfBwt=C0Pne--%NlB@eqz!tBx2i$vYJl;!gAcq+Y8IC<=<pN{jH<ABO=|A3th)J$!IDd?BJw2#k}FgV6{iPSKTS)}_2eAFz%$R<29L&@p;;VPm;ggzxmk*JKS_w7sfZ87_qo+YZY)SQ23fo@VKH9{c5RW=hBMQ~L(Xkf$JK;7`xs1>xvt@wr^F#u9J{y3W-7wIG1TRgax9IW@}*RtvN?$<JW_2Sjnr>|c4>17!+Lo(fWLd7Z8<+lEQF`Jb6nn(8tdC{2$)K(I~a!LJOZ_wyhkVm<N3!*!NcCVAR!!#V}V@As`h1#)ZJ@YclKL7sZ_kVctN?3*8JU@Kid*0-({O0S{^H#edUt3>4Z$Ez_U)x_l|FS=juU~aKgTt@2?AL9SFa>(87lYE7$KWn;8^O4IIUCQpX^m{MEhv1XM9FOBgJE9H`B9R(iEUWE4aW>0{U`bTJ3z}CGVKpYNIw1pGpAM~Ev2Rvs~=^skFEKQys2tttbFwwsg7i~qJFwTlB(7PNjud;AF-}|^+UMASF@)c%dI1xEiRI&8LQ0}A{he^ZwUa^WP`$WNy<i6v`tx+bos(!RF_7J11n!}GwUsUYA26$en_)Y{vfY9oRzNk@1pu4f5pelZ4GRQ^G01(4F_d}j4n;&CLTR{M0mL&!!mwFOosyISiC8hM>t=7A|E+v{j+0J5_co4@Dgp~-39%f@cn&Nem1#4_*2n5#sN4ZIqx;I!=|t-c_g9S7Y!1W`kJJsDh7y^KmW^!Sg2<96Y~W!uSJ^3ri*)5q(gJu%xSuWLwth=3dn7_I-Np?#!-BYkmRI1mmFccUi#U)o|`<$f{G-Cmn0y~icThV*Vg#Llx5NEZH8lk`gQpc8~Qg+)P+;8NAu}Huao76NO{GD=>m!`5vHd&?Nn6mo!@JxF*49@0L_O@(7;NNKukgM>EBbAXJ$AobQ5@&-d=&zA_?skC8l|%Q(|AvKlC&nhSHjrNMhp162_&5meZ{%+r%a%(RK{ks_!a6W&)Gc)g@(jJ_cD;QAc<@<$?<g2h25OeN>xbMbgaM>XWKJHewsc_Fv7G#s$k%+q_c|A)D~-Aj}y^<C`Q0^a3rsWOf;kfD<q-l8T3%i^;5`K^qjKRe_jzH=5X#4Zh~XQqOYMqf1nlRscQs^R?zSB}F8oi>2BuO@ZTV2J$p3sK*7}NxhAiDE5KP>!Eo_O*U9hb@BsWFDL}rlBoa$o@x!<F9BRo5qUIyc2cBa@w5I3uW57sNf*W8<&DBTK5o!V;WL{`RDcIxnmkD@MJUI-N8Veb;u9`1Y^qei6&Im55l>#uJT8{UK-U>3"""
    r"""1nH6z@%qSUP{5aoas}eT2;oK-!u?8$PLwsrsvepv!Xd!uH(MOx&cAXEmxnJvnks7V5cn(`W7WpYEXCx=aoJR!HC+TM?t&66^}CZSWaD5tC9B+KKPMSE4AU9ig<mFY0J^+S|5F{zXOb;}j5gA%0qxJ={rqQ8BK3aRvLB_aloI;3_(Vrcn5WZE|FJUpuAo91UsIRFTZ)h=ErP@{N;I7XGeuu>-4<gy3y;iZN#Zr(-IuAJ3+gfhL>H207_PHmN7QFWS9|XSCOx}GGbFXNj<i|zM4GeFUybJiodF?nM|_bz;F+M3d;Mtk$#WAVUs=z_bjmt;Eq^`oCCM*$`(s$|M8zY@#iTm82j^*q>J$yluZ4~L+an)ih1?hUq)Max^lmO**ubbL(O;OPZ6RV(0=s4i)6Bytpfib)jGZ#W&{{vRE(`HlfX@K&J;0QK<?XuNZAp5zopIgT^o*Z!`TzeruL1NHc2}IhuQ>>P>Cozkv6SEQ@27u5$fUosIq(S8P)3(wHkB^4`VHKG&6Hm$f|de3bfCNZ!KsF}!Hk=v0$dh`c4#+uYvEGO>tCjY+gpuZWQ*k1>}`oO=OSd+<r%~~OS$i(z<RP*5;DA(eKLzkXqEH44(~@RZAB|aCqH(&>5^edeAW7RPqljJ=CWhWX7jghgSR>s{NPILv3ADUpi|)KSFG!FkdgOfz7QcI2SFR3HK&k&zrK_xGf<iOy%uvPyOsVhP{r#{f0p|SEOL+NdQgvEOg&2*Soaleakwgg7v+)du;wtr24iQ&hU<iHB}3K0TZ$X9)om(s^0!i?LXn{wOpCp%*6rO)!-Uj*w)!)V)%I|9(onknQZ>`$tmShKpXMfpARld&PR?_UEt+giwZ_cJzIU6;p;q$lSuwFXnpfs#Yo6~Y{y7t^qk(6Bx|rR0Vz$K&-ei(Igqf7fniu0@_rP}NAfLbaaJKQyZOQwr3F9xE%gzkt9)<h+f;6LV;5vsSe6OH{oP8K2%d^UMyML6jg4TXyu5`_y>+LY@E^1Yo((@R<L~JIecRF_I;uhi;jwBm^x3?x7Tlh2+4ayZnvH%UGd8yh3cXbI=BEqYRSfdW|a~so5IG>A5CrvvKqp!^^e-tpyvw1<TsS>y_xin>nQ!W@Kf})U_Xf#-lmremKKntr0M5>bMdMG!LsXb&~6m@Q5XQ2i5l6h2jX8jPU8cw~41i)BKT0%_&z|vwpl6kVx(ey2Dw)T(_e&O~&#DHo)jM0|_oAYbfAl0#yONyLoY*s`o!hGV=Ihu5oxjp>Wqzh~XMBRc(ddhECwTtoGIMq$+lFeCD8ErZFlYR3!Zc8tyo=k<vC`@piEoc*Di)g87rf+$`oZ4dU=cP_HDnBmbB+V6hYfCeyrQE(mz3Z}+Lr(YE>b+!#5AQ4z&LCQU$OUN^Y%RJOi?}7P(qyZpdqT|f+esrI_?f9*#JqI}ZQ_}d`6l^7j{v7OgT<{vUzOQF0W>4^B9EBTh(px$lv?@7-S#M6%&Cg$)Bl_@Z%%1bkJ#xH$wk=Z-$Rf2O0G|~-I}9}m8JI-ScB#DGIF^eH0=(cH?5dfQO(Fy@_fc)_?^XG&3fdP(kVgJP3RQ+&&zxh3@)?pX=u&5>@c$2N($gLKV?YvyMV3z8q|1B49ckUNV2dReYD<3O5{WXwDQB6*))7hxSx+~)^pJbNuu>^FD9B#6f0>+^P0h`nr~m#Wa;;RKvtCKYV>QGKviyoq$4$!aHe;eiB}S@Gb%<er_85rDT8ENmv!*-txF5`LI6B6UaMnIcbL{O{S<5LT;!7aT4)B(z?I7-Bu?=c5&&lvo>XN11#V&z{)T8VVsgC?+@w;)f>Cq2^k#HSqNfrXNzNsG)_AvqbdP%!J&pTbtm6;7`wEBQegigcQym#u#=8%6E_CH?<2xnW`?Q=-@`G1-t1c6iUGZEDXCmD%&uAv0$JkT7COUI>!jXH~6a!Cs@m*+1I0}6#?E}m49tY-UHi_G{t)6Wt4g_)~Y9+WDk_H61L_G{CvhhU1D4kgw_M+mg)tiNjbI?*~Y2i5{"""
    r"""nA;fDxQI(`wU@v*q3m7H$c55d!|4@z?B5!us^w0vVQd-39b7Ip;b%FxpmO>-GlHRW8n{Pz^P6Vp#|)l&d850=FFOdCiQVc-8h>_A@YXb5M@p@{*sb!py))>Xkz%JSaJ?u*`OWt<;(cG50R-Mmp-p<UIMr+3^pad&<CeYPFLbOIbd(;sV}XWcdao{{y4;;|QDFTJDx%BmmAeH-tAYy&bK|pyEgQ*gS}koGh&q#(dCH^j&ws`W)qxdpMQAy_$ug1LMuj)&iM_0_VIAy3wFSGH|BS}HKt=L8a?PUJ{eo*3%~iqo+%(2g0eA%x5JRhSX?s|uNZ%*VjXZcUipR4{BM&0WSv<CPhw=V)=audT$4h<dAQFgoE3=)<DtZ&cJXzqGy#p|vscyaXQV_T-I}dhqxt-q5=x!McdCu9~TzR%NHHM8nVhTaII?L$8a`$I>vZ$NI%&5MoH5yAs+4pjHr`tq7mKfhg(*x6{i4^wk%$lBUnSrl@V|T^UHuHIyp}PCD%$#iMpKNMb-?z|BrB2VEwcJ`!_Aj)2C8Bou2G>+ov~}KCmD$wU6!+6jc&DT&K+X%+!;d1HQs8bCI0NjH@8GBt<Yv9dc>rjl!F|(RD+s`LvP>51cz2otud<zS>c49>U-aLFEpJoo%3e86S4)=s{XUmn+B6FH-S<s5D7i4%-Yf21m1`3*m^i>xJ;tj`0AF*xvhuNT!}wD%_fqO*Ub}IRTpy)y$?i+$L4b?&cJO_YiLr^oOk(>em$yU@xg+JLb)r}DQS<mc<c8Wu%~#OvHMT?*J~k5o_zJU8E{Z4&uGQp2cc~_qmn(ggx%SgtvMI{yRZ)_^z_G@R**aDud;i6;cs11|4(@0uu29Fm>1t<;CB%q~X^jqOgU0$}wcA=>RgPmw*TYq9K^HP~d`{=QMU7d4ua~sGcy9kC&+A4~-AFnEmqS-oQA53cd}$X3iz062^45er+Juw^CE?rU%|WgW1<STle=csD|GMHX5k&{msIf5=QY+1OXy6CrT5}0c5Z?_QBlEUr_(@gKn~({HWkv3K<oYD!vUxpb>2_70%T*i}u&9gH(#pS1c(d*cNV_X?84#J6>TQNocQHwruD~<z-Fe#GM`c7!$72fR*klSXzsFHv5;jRWuRI=Zzl*x`GvbAJ6A4)r#88U{75qjzqXqgU$IVOej;XD`!@aLVq)8^Vch{>Ijd6uq*K>?7@x~{2&_}_@mUd*-Ophm-5gGT<ppf`n+Dp?nJI7<MFVvx!>yAq=(mSGQlJV}31}|@-eCx1eT_@*pctcCwdErm$ggOL*%0QgEvkqqSMUK(YtFh^dB_6=|<;2DCteA69XS}>{Lgu%!Mjq=ASSY2hc{=oBZh4S+tdvg&_8>7o(z3JL&Jr(gr^Cpj`n<Kq$QQEN@yB=s`3nnv88b;UoRa6~GjRO%j|*U@AL(+u3ieTJI38bG6kb^z|8Vrwf6eWo+>~=6cT`*M@bvj}f-BY^BFd4nFqC^9tt(YL)Im#zn6iaQlF5}YkGiWmdOq1c1FDZ@0>Sv*t(`gnb1jiCr9Qq|t>(*TM}K<!r^k=s&$#3gR9p?-_>rHmh?jQGa7Vm~Z>=Ffm;GX9ZE9j5VJk=GxNmDY6@TP1HZiXHPwAs&()n&=<xG+v+b$Cr=o4W4{8f>fFQ_CnHL<<f3nP%-MfMq5M~P|nH6A>&FHNTQuz-8GF`Y0ExgDJ=r4Ju?!k(r!*M=o0ZQ0#)&k80Nd{9GE*KQ2z%)LoHGq-9_RAs=Uun5!(_Lq9<iyJv7V{*ZJ&f_Eh8coeBX$qx0d%5&`%>d8D&er5JN)r&hxv5(tj<sRmU<MbXOIntBF@olew+|~~DGw_}W&2B$xFZ6vQjPp2(MGD7-O{JJT?7cu(xrjk|E$`({<NMuwuU6JQON*n&PpJo-$mvHw_Xyo+HTYJ%VcK77@nWL^ryF=&qPt%(wt0A2O%Mi-u_MV`<F>je4K64W*zqDpS{jdt~Y1ElEfh)ph@CtpvJ1h`yKtCDZ<n-A(Xtlt^`>C@-6Qe#w1NO"""
    r"""0Bnk0CpP#~^9G4dk#BS;u){uDdjrs1jac+Gh4x^>T^dJmQbzUB#hL7r%@SEy%S$1dt*2S13Tv5!f4Mq>Ih|Bw>Sa|gY2qYbFY6_qkjvUM4MwFXr;-chT2-<_nAN(a(6Mb4b}H*6KMzw|g9>%KT>$f=wWq<;r@UHMzJ#hMA(a%@(;-OwnNi0%jA>Iwu*kFY5fD%!!EAEDk$nozEDdFQ5JcWp@|r$xG)e$L+3UF-GGlc)CCdKLirQl7EO3Tibbj@Gc%bJv#I`X%KTo)Ktz{*@qB=yqtzg^U`eQc@b7%97G1-f2#FH)l7Kih}$~R*~TQpf|21{zRvR)GAZra9vSuBlCEKQ`ma!Jd*t94dsGG&|oM5LNDDUWexdjzCT1Yu8$q$bVF=K?__V<tysVVT#a%pd&LxayBgdM$so+3o!vQ*x)mI_qg@nmv+6?ulPji)Y~CD?^gHiWh>I)j~~z7s#rawQQownN4-+5?#9Xu`$$J=uDMEe``EaQii=`uCO#O(vk7*>bJN7k!8}<5BQPhen5|s2h!}RTNLUi-IB8{ADSe`4pc<y`(bjPy9a6iJDt=hgR7%jCFQ2QDQ+hUBKd@=^wR5X4P?o6h6Z-+GVCTZ*SY+Bg^eDIeADpgLY9BJPU(U@R@-_Gj4~tUViUTe6y4&cvjW46XWt<=mP1!wJhji(Qb`yz4Q=xAE(E>@?GyOhy|fxa^*Qsi{aWBo!>KY8)q_=pneXXTBSGytIuoW*rK55#!0-S4fAs8X6uq&}Ka)r%_ll;CWiGDo862?Ry-Ji%@{7pDN@#j&Tx)2MN2J0k8GrgWC`K7aqhT=OEdto%<)(}JJ0Fg$8f4oVifUPxDK+4+I|q}6i|fOrU6sQ9wd!=;62smb&NnEV8av8sE$dkUj=aL|1+^$go-#-HTHnn1`EVgrz$t~iFuc1WgJ_N`%9&^t!NC1_tr+b*6e7>*`MMs>u9rq>|7ryPxGBPXNsM@V9U~!Z>P8LLEgieZQVQEg%%YStEpr~I_^Ez3g+&=)9BW+I>v6FeTU7j|s_o}{t(psb%0$(Q{T`O`;kCC05|&|wyp)A0?JzzudDylvj{8kfCWDFEqF#n!iBP7&;YA#|Vy1XoCz}4kcdWUkA`-Ct>0b@~)nrUlY!51;{sjc}c!^w2^k|xTfan6+B!=x)oXpW3A0u3i?h@izrum%|%+iz&w-FK-CckR-H9Gsvit;(_cjc`v`djVd;N;7&tBes$)k8rQyIm=Wr&x|`dk~NJOdLuRosjVfTQUpdLVe`@L?hm8!wAPM7%k-tq+f^DTx4yCzeM0Ksr2uKNEDsEoGI9g25Fs?45wnG@VDYI!@-R0m!eoe%ikC@bsJ~cM&nKvUqSP3Mj3Qagh)N)lgC_<>#3k>F-~$`&)fAbz7Mp~yojH^b#*qn7pFGhJ0TbIBSDv@`L!4XRNrfrhuJO*yrb{CZ!#T@@#x$&m{dJ!hr$9!JL|kzpNZyC9>1aP#3&|=kK*U!GIe9L_4mhN^jyD`i@MCU^@2Vo%pXBWbAH+I+f$!PG9bpQ67eiIl299r!_syg=~alR2yHsl;um_?JXnh#o{KEQFmBM4WGZb4g1e;oCb2ElS2xs>z|}bBl}%%7y8-qZfBN%f!iUUrR}@8E9P4N#R7KY>mX3p>_bftUm|R-p$HlQ!@Wgm#)A>u-&H1PQz_}mGDLPG&jk{kjQkiCK5NeS2OJgVn-c10oxK3)^j*(!zsRtJ|LS<v_X}qKc9)mfM5zk>cmUSX|ehi`3lgq7%c#1{K-a4p=*mKLxYGhLnT_;pPf4uQbD%M4|9BRYMp-IO%(pD<;^U)ua;OYOhpMMCCwe`W(16}BvkvY|^Fl5t6b#?^aZ4yR;)vF{#h$Uv<aW#UuFB4yk{$gR0&(@k~1e2sAEmP5|m(8E1f0~w5Yf<t;!f4Zht!^}-6FtqsUbZ{BiKzDLQfvmcrIJOhndziNR0LB~Rri>vIY(q)@o70NP>j}@Ma9yBR2-tia_FCF`Tx+W?(>GhwZwF>qy_QlJ#rIW"""
    r"""93yj3vN~!MxiqLp_bThu&<4sn=Bcb<Fqc#N`aB+f;Kjw$i=*G*2K9UvMR+dD1TW%!1G+W0&5sPW10a9;GX^BEZymD1oh`u4#_Fa$`c=Yd7~v-l=}zGz2c2mOOei?Qw|2R*+^#Oh3_<W*o=ZZ5+l_{v0G9(6M3Vybn^v=jJV7P?nMdW$f3FBRYj!$(%0GD8vQHZWd5S-CdC+H$p%OmzXGdOl?Ax}qjL$i*U^WH-xli)+byG5lK!oS5>uk_>md>8GjBO;$9gUC>un#WBt2*bhbya8Dz)licwTlMN(=d=INYmoDKocbZt3%+19y8iQ@V0TKKX&H%jX+=u9b!bM<rwJZa%RLmjo!Rorvlp-4hZso39u$he(z*$BcWsC?QC2}Ok<p7wp~;bK@JUmmAsE3B$fTa21#a66pIT#5ZGyFOPZYRMHXk?<qMK~`n+yKYw~{VbWg(?yg5(run-^UazHA)x2i>Z?>&M@n*M+yM3M?qM1`AjW#?MWXL94=#q8rWSh3uC-!pMhgqztv6*zRh-?{?Z7waiC?q|f^*_FA`zBK9DKUXyepZ)zuma~Th`N!}Y>e!<qgy|opV{dATa(Vt_#BZfs*<VTJ$pNF{c*M2Llvc%4RxRVcV&c}?;MpMl7npV|;sSrU5}l)63pOMp7d(N~vJ1Of^0ZFJk#M~>Z0-IdM2DF42&Mhds2~~Fu5RbERXN>Hcpzz)H&t&}-P79&bY{ptr!%mcsyDW~Yl+@5KZZ;@r8k_5*}rra-psOn^hwopP}O@6cSFli6Z-MMW~Ta};Cu^bStX0W!(E72?txAin?uM{YvGz!XjLV>;PmBEj&uMMdd*N4Q=qi>M4XvXxM2cI+A-`J1pGQCBSwTOLz?1<q8SBPE$z%g)O(i{+TL6+rRTJ-NPAc|Pxa7`>XIPW<~<EA*)i{q?HBbm!mso3b)eKPcK_KF;Pu%D9m32FVD`bo-FN=rO%^Y#eY$!iuhwl>N<EZBQ5g6`$p=+Qm1+6TAz`3*beQpSq1(A6kQ6fdl;!;EO}M7sC>>(U6eBJ-hAJ2F$xJbc31ls)fkHy=x6J67UD<FKbs<8fyvfbUx$EXsHQp7EA1F^@GoLM-LzvkvE%(f{Ycw?y&zRBO+-cks6vxg_QNpL5)n^}^H=wju@m$+d-J!Op{zC;iVH;G%GnLa1-}#PXqUO3tt$UeVUzMW0kj*^KY@F$NlSV&fgUCX;PbpDuJ-G08-HVpSw?S_mS<r~Cf=j*`w5WNQDki7l0)m=(qNQXSXpC8pa`*DEy4+{=OoH<>nq8BhGUkOZkY}gqN)w{F%;Kn2kG>r(M0BtMEY-UvVo$O$q8k%k>5M%7L4f~_>8T$5gXnUbkzSTMOL<o_J<aa8v-Xs?-nky1!OM1In_Jf386Q@x4%u95xt28eX?T@cO7RFui+ly&UrlccWyVtTEH;k4{2QUy@>F3^7hW%F7fL)#Mq`A%nPzKVvrL7`HZ8{?qQL__3872vFBC<XjTeD^;g<5C7!2wk?FasO^7;R4eOz-4_q$Q7{tsr=tiv!Zys%;X$_;*a_X}?ofI0yC>0M&>3nqaeM!ACo(h2wL7x}?J?{|Sn4VUw-3VQ(Yvghu~>~>RQUh<bzlFFtD_}|p4$7hdW<S8BT{+;=F1iH_!&N*<-w4T3549AUd<xGj(Y<Rc8%yE?t(#4LJ-^JfmQs<Ys%P-{a*om><J>FDzUX66fyQsD>9|23Bl2}KVEgm0P(|492Pf{wYY(?N``=?ir9-EUgAsMtKjmfjdhTl%rJs!;5KydPBlIjViUZvL3*waieiY#5AXgU*<>Azx|^7#cnIIys?u0hc$w&Ta7JZOAkfmBz+dxHaNURAatL9WEMfixvGj`yIIA+&Lx(4Lz|t@P1^$zSmTyL9eM(m?h0JD$hl3UsbWyI|_B>=UG##F(<>3#TSISA&{Bz5fXHK!@((OtLgflUWA&D<!vvI>)|@CB>yr9hM{pHc$Rk3YR`3Ic6z4>b$45-rHG?9z4J(Dw%lXbU&=4Ot?!hb;oii"""
    r"""SFlxM-!oJLzQ&A_y@=eU_V$jml)&b@()9GI_<x#avwk$Po1N4(k#0>gTBi_aDtSDNE$JmW_nXl^9_5;mO4j`ziwN7rCGXrTyl#`09^2I8=pu9B=6$s#bDbGwuD0!eWmm?H(Oep5`qh3`c2n}D<b{?R7M$Xt<b&e|Nz`!=a<3TxO0NsDCM6Y#LAB1+DdFEGVqRf2k^*UKFZ6xiX>@+$QtT*jFqcPF&A}YL(bZQzvH%2Dg`KWa5b%PiEM2v7T}4lS#)aEKfr+UScWmBNXj$BCT)CUy8xF)63|bYK{~VaOgDzS6BwN>JJ0Y-kppw!z8i<w>qwC9|%9E#W<@AWHx6r+~!059wLv7GPBLB0ay63ovG&w5J5M*@$!Vkbm1-DnRbrI;2vx@hGqd%*V&kGF<DQcuPs$`VwrTeuPGPap;AvPmjPBkZ7<~Cu|4E|Yt>+pAt*2HK91Fn)Wq`m`TT5ye&6h^5DRe~;^c>&a8OhGhE4YQQ2#xR#MSc61Jldi-_ox&t4YKu4$(`!PgG0_MxYHOmIYx+~r0=nX@VP0keRZ-g|xnka-#VwEtSczx#TR0BeNAv6D)hj;6F~5bvv&m_dG#u(9G(EGAg-W`)G*$8wgxb)!N)SeOoWg-57RWhLo0qB6I(4F+r?^)pO?kmG)+Z~#BTT2^JT2YRH|f=mHa}&FS$~l1FpZXY^~|9Sdf|HUUdD^Uyj4o!i~#o>TZr|e^AR}tTZfCoC3AJJMi*c{?4G4_z00hphAt_2OIs%n(-wfq(pWg8ZM^t0iE)6ygFMdW<G?c9ZDg<0hy%@_lV()$vDx;nOS%wSPYly!{+g6B*(6cJt>cnugEZ?3QX@#(s}p=97&4A~H5s3L@&5r$SbLx""")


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
