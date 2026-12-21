"""
YT_DOWNLOADER para iPhone (a-Shell) · v3.2
Descarga de YouTube y de cientos de sitios más con yt-dlp: TikTok, Instagram,
Facebook, X/Twitter, Vimeo, Twitch, Reddit, Dailymotion, SoundCloud…
Si un link no trae video (por ejemplo, una publicación de fotos), usa gallery-dl.

Uso en a-Shell:
  python ytdl.py instalar                 # instala o actualiza yt-dlp y gallery-dl
  python ytdl.py "URL" 720                # 1080 | 720 | 480 | 360 | mp3
  python ytdl.py                          # te pregunta la URL y la calidad

Desde el Atajo (Execute Command, abriendo la app):
  python ~/Documents/ytdl.py
  (toma "LINK CALIDAD" del portapapeles; la PWA lo copia antes de abrir el Atajo)
Los videos quedan en Archivos → a-Shell → YT_DOWNLOADER, y una copia en
$SHORTCUTS/ytdl_ultimo.mp4 (o .mp3) para la acción "Get File" del Atajo.
Las fotos quedan en Archivos → a-Shell → YT_DOWNLOADER → fotos.

Contenido que pide iniciar sesión (Instagram o Facebook privados): exporta tus
cookies a un archivo cookies.txt y ponlo en Archivos → a-Shell.
"""

import os
import re
import shutil
import subprocess
import sys

VERSION = "3.2-ios"
CALIDADES = ("1080", "720", "480", "360", "mp3")
DOCS = os.path.expanduser("~/Documents")
CARPETA = os.path.join(DOCS, "YT_DOWNLOADER")
FOTOS = os.path.join(CARPETA, "fotos")
COOKIES = os.path.join(DOCS, "cookies.txt")

# Clientes de YouTube que se prueban en orden cuando YouTube bloquea la descarga
INTENTOS = [
    ("por defecto", None),
    ("android_vr", ["android_vr"]),
    ("visionos + web_embedded + mweb", ["visionos", "web_embedded", "mweb"]),
    ("tv + web_safari", ["tv", "web_safari"]),
]


def instalar():
    print("Instalando yt-dlp (con su componente EJS) y gallery-dl…")
    subprocess.call([sys.executable, "-m", "pip", "install", "-U", "yt-dlp[default]", "gallery-dl"])
    print("Listo. Vuelve a correr el comando de descarga.")


def es_youtube(url):
    return bool(re.search(r"(^|[/.])(youtube\.com|youtu\.be|youtube-nocookie\.com)/", url, re.I))


def es_bloqueo(msg):
    m = (msg or "").lower()
    return any(k in m for k in ("403", "forbidden", "po token", "requested format is not available",
                                "sign in to confirm", "unable to download video data", "n challenge"))


def sin_video(msg):
    m = (msg or "").lower()
    return any(k in m for k in ("no video formats", "there is no video", "no video could be found",
                                "unsupported url", "no media found", "this post does not contain"))


def pide_sesion(msg):
    m = (msg or "").lower()
    return any(k in m for k in ("login", "log in", "cookies", "private", "rate-limit", "rate limit",
                                "requested content is not available", "authentication", "age-restricted"))


def hay_ffmpeg():
    try:
        r = subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True, timeout=20)
        return r.returncode == 0 or "ffmpeg version" in (r.stdout + r.stderr)
    except Exception:
        return False


def formato(calidad, ffmpeg, youtube):
    if calidad == "mp3":
        return "ba[ext=m4a]/ba/b"
    h = int(calidad)
    # "<=?" acepta formatos sin altura conocida (común en TikTok, Instagram, X…)
    if not ffmpeg:
        # Sin ffmpeg no se pueden unir video y audio: archivo único
        return f"b[height<=?{h}][ext=mp4]/b[height<=?{h}]/b"
    if youtube:
        # avc1 + m4a: el iPhone lo reproduce y lo guarda en Fotos sin recodificar
        return (f"bv*[height<=?{h}][ext=mp4][vcodec^=avc1]+ba[ext=m4a]/"
                f"bv*[height<=?{h}][ext=mp4]+ba[ext=m4a]/b[height<=?{h}][ext=mp4]/b[height<=?{h}]/b")
    return (f"bv*[height<=?{h}][ext=mp4]+ba[ext=m4a]/b[height<=?{h}][ext=mp4]/"
            f"bv*[height<=?{h}]+ba/b[height<=?{h}]/bv*+ba/b")


def bajar_fotos(url):
    """Publicaciones sin video (carruseles de fotos, imágenes de X, Pinterest…) con gallery-dl."""
    try:
        import gallery_dl
    except ImportError:
        print("Ese link no tiene video. Para bajar fotos instala gallery-dl:  python ytdl.py instalar")
        return 1
    os.makedirs(FOTOS, exist_ok=True)
    antes = {os.path.join(r, f) for r, _, fs in os.walk(FOTOS) for f in fs}
    args = ["gallery-dl", "-d", FOTOS, "--no-mtime"]
    if os.path.exists(COOKIES):
        args += ["--cookies", COOKIES]
    viejo = sys.argv
    sys.argv = args + [url]
    try:
        gallery_dl.main()
    except SystemExit:
        pass
    except Exception as e:
        print(f"ERROR (gallery-dl): {e}")
    finally:
        sys.argv = viejo
    nuevos = {os.path.join(r, f) for r, _, fs in os.walk(FOTOS) for f in fs} - antes
    if nuevos:
        print(f"\n¡LISTO! {len(nuevos)} archivo(s) en: Archivos → a-Shell → YT_DOWNLOADER → fotos")
        return 0
    print("\nNo se encontró nada para descargar en ese link.")
    return 1


def descargar(url, calidad, desde_atajo):
    try:
        import yt_dlp
    except ImportError:
        print("Falta yt-dlp. Corre primero:  python ytdl.py instalar")
        return 1

    youtube = es_youtube(url)
    ffmpeg = hay_ffmpeg()
    print(f"YT_DOWNLOADER {VERSION}  |  yt-dlp {yt_dlp.version.__version__}  |  ffmpeg {'sí' if ffmpeg else 'NO'}")
    print(f"Link: {url}")
    if not ffmpeg and calidad != "360":
        print("AVISO: sin ffmpeg solo se bajan archivos únicos (en YouTube, 360p). Prueba:  pkg install ffmpeg")

    destino = CARPETA
    os.makedirs(CARPETA, exist_ok=True)

    hechos = []

    def al_terminar(d):
        if d.get("status") == "finished" and d.get("info_dict", {}).get("filepath"):
            hechos.append(d["info_dict"]["filepath"])

    def progreso(d):
        if d.get("status") == "downloading":
            pct = (d.get("_percent_str") or "").strip()
            vel = (d.get("_speed_str") or "").strip()
            print(f"\r  {pct}  {vel}      ", end="", flush=True)
        elif d.get("status") == "finished":
            print("\n  Uniendo / convirtiendo…")

    base = {
        "format": formato(calidad, ffmpeg, youtube),
        # El id evita que dos videos con el mismo título se pisen (p. ej. "Video de Instagram")
        "outtmpl": os.path.join(destino, "%(title).70B [%(id).15B].%(ext)s"),
        "windowsfilenames": True,
        "noplaylist": True,
        "retries": 10,
        "fragment_retries": 10,
        "progress_hooks": [progreso],
        "postprocessor_hooks": [al_terminar],
        "remote_components": ["ejs:github"],
        "quiet": True,
        "no_warnings": False,
        "noprogress": True,
        "cachedir": os.path.join(DOCS, ".cache-yt-dlp"),
    }
    if os.path.exists(COOKIES):
        base["cookiefile"] = COOKIES
        print("Usando cookies.txt para sitios con sesión iniciada")
    if ffmpeg and calidad != "mp3":
        base["merge_output_format"] = "mp4"
        # Fotos de iOS solo acepta MP4/MOV: los WebM y MKV se pasan a MP4 sin recodificar
        base["postprocessors"] = [{"key": "FFmpegVideoRemuxer", "preferedformat": "webm>mp4/mkv>mp4/flv>mp4"}]
    if calidad == "mp3" and ffmpeg:
        # Título y artista dentro del MP3, para que JcMUsiC los muestre al importarlo
        base["postprocessors"] = [{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "0"},
                                  {"key": "FFmpegMetadata", "add_metadata": True}]

    intentos = INTENTOS if youtube else [("", None)]
    ultimo = ""
    for i, (nombre, clientes) in enumerate(intentos):
        opts = dict(base)
        if clientes:
            opts["extractor_args"] = {"youtube": {"player_client": clientes}}
        if i:
            print(f"Reintentando con cliente: {nombre}")
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=True)
            ruta = hechos[-1] if hechos else None
            if not ruta and info:
                ruta = (info.get("requested_downloads") or [{}])[-1].get("filepath")
            sitio = (info or {}).get("extractor_key") or ""
            print(f"\n¡LISTO! ({sitio}) → {os.path.basename(ruta) if ruta else (info or {}).get('title', 'video')}")
            print("Guardado en: Archivos → a-Shell → YT_DOWNLOADER")
            atajos = os.environ.get("SHORTCUTS")
            if desde_atajo and ruta and atajos:
                # Nombre fijo para que el Atajo lo recoja con "Get File"
                ext = os.path.splitext(ruta)[1].lower() or ".mp4"
                for viejo in ("ytdl_ultimo.mp4", "ytdl_ultimo.mp3", "ytdl_ultimo.m4a", "ytdl_ultimo.webm"):
                    try:
                        os.remove(os.path.join(atajos, viejo))
                    except OSError:
                        pass
                try:
                    shutil.copy2(ruta, os.path.join(atajos, "ytdl_ultimo" + ext))
                except Exception as e:
                    print(f"AVISO: no se pudo pasar el archivo al Atajo ({e})")
            return 0
        except Exception as e:
            ultimo = str(e).replace("ERROR: ", "").strip()
            print(f"\nERROR: {ultimo[:300]}")
            if not (youtube and es_bloqueo(ultimo)):
                break

    if not youtube and sin_video(ultimo) and calidad != "mp3":
        print("Ese link no trae video. Busco fotos con gallery-dl…")
        return bajar_fotos(url)
    print("\nNo se pudo descargar. Actualiza con:  python ytdl.py instalar")
    if youtube and es_bloqueo(ultimo):
        print("YouTube bloqueó la descarga: a-Shell no trae un motor JavaScript compatible con yt-dlp,")
        print("así que algunas calidades pueden fallar. Prueba con 360 o mp3.")
    elif pide_sesion(ultimo):
        print("Ese sitio pide iniciar sesión o limitó las descargas. Si es contenido privado,")
        print("pon tu archivo cookies.txt en Archivos → a-Shell y vuelve a intentar.")
    return 1


def portapapeles():
    """Texto del portapapeles (a-Shell trae el comando pbpaste)."""
    for leer in (lambda: subprocess.run(["pbpaste"], capture_output=True, text=True, timeout=10).stdout,
                 lambda: os.popen("pbpaste").read()):
        try:
            t = leer()
            if t and t.strip():
                return t
        except Exception:
            pass
    return ""


def normalizar(c):
    c = c.strip().lower()
    if c in ("audio", "musica", "música"):
        return "mp3"
    return c[:-1] if c.endswith("p") and c[:-1].isdigit() else c


def main():
    # Acepta "URL 720" en un solo argumento (así lo manda la PWA por el Atajo) o separados
    # Quita comillas (también las tipográficas que pone el teclado del iPhone)
    texto = " ".join(sys.argv[1:])
    for q in ('"', "'", "\u201c", "\u201d", "\u2018", "\u2019", "\u00ab", "\u00bb"):
        texto = texto.replace(q, " ")
    partes = texto.split()
    # Desde el Atajo, a-Shell corre el comando dentro de la carpeta $SHORTCUTS
    atajos = os.environ.get("SHORTCUTS", "")
    en_atajos = bool(atajos) and os.path.realpath(os.getcwd()) == os.path.realpath(os.path.expanduser(atajos))
    desde_atajo = "atajo" in partes or en_atajos
    partes = [p for p in partes if p != "atajo"]

    if partes and partes[0].lower() in ("instalar", "actualizar", "update"):
        instalar()
        return 0

    url = next((p for p in partes if p.startswith("http")), "")
    if not url and (desde_atajo or not partes):
        # Sin link en el comando: lo toma del portapapeles (la PWA copia "LINK CALIDAD" antes de abrir el Atajo)
        texto = portapapeles()
        for q in ('"', "'", "\u201c", "\u201d", "\u2018", "\u2019"):
            texto = texto.replace(q, " ")
        extra = texto.split()
        url = next((p for p in extra if p.startswith("http")), "")
        if url:
            print(f"Link tomado del portapapeles: {url}")
            partes = partes + [p for p in extra if not p.startswith("http")]
    resto = [normalizar(p) for p in partes if not p.startswith("http")]
    calidad = next((r for r in resto if r in CALIDADES), "")
    if not url:
        if desde_atajo:
            print("No encontré un link. Copia el link del video (Compartir → Copiar enlace) y vuelve a correr el Atajo.")
            os.system("open shortcuts://")
            return 1
        url = input("Link del video: ").strip()
    if not calidad:
        # Desde Compartir llega solo el link: 720p por defecto
        calidad = "720" if desde_atajo else normalizar(input("Calidad (1080/720/480/360/mp3) [720]: ").strip() or "720")
    if calidad not in CALIDADES:
        print(f"Calidad no válida: {calidad}. Usa una de: {', '.join(CALIDADES)}")
        return 1
    if "http" not in url:
        print("Eso no parece un link (debe empezar con http).")
        return 1
    codigo = descargar(url, calidad, desde_atajo)
    if desde_atajo:
        # Vuelve a la app Atajos para que guarde el archivo en Fotos
        os.system("open shortcuts://")
    return codigo


if __name__ == "__main__":
    sys.exit(main())
