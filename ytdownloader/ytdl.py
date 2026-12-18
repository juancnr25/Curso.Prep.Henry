"""
YT_DOWNLOADER para iPhone (a-Shell)
Misma lógica que YT_DOWNLOADER v3.1 de escritorio: calidad, MP3 y reintento
con otros clientes de YouTube cuando aparece un 403.

Uso en a-Shell:
  python ytdl.py instalar                 # instala o actualiza yt-dlp
  python ytdl.py "URL" 720                # 1080 | 720 | 480 | 360 | mp3
  python ytdl.py                          # te pregunta la URL y la calidad

Desde el Atajo (Execute Command, abriendo la app):
  python ~/Documents/ytdl.py atajo
  (toma "LINK CALIDAD" del portapapeles; la PWA lo copia antes de abrir el Atajo)
El archivo queda en Archivos → a-Shell → YT_DOWNLOADER, y una copia en
$SHORTCUTS/ytdl_ultimo.mp4 (o .mp3) para la acción "Get File" del Atajo.
"""

import os
import shutil
import subprocess
import sys

VERSION = "3.1-ios"
CALIDADES = ("1080", "720", "480", "360", "mp3")
DOCS = os.path.expanduser("~/Documents")
CARPETA = os.path.join(DOCS, "YT_DOWNLOADER")

# Clientes de YouTube que se prueban en orden cuando YouTube bloquea la descarga
INTENTOS = [
    ("por defecto", None),
    ("android_vr", ["android_vr"]),
    ("visionos + web_embedded + mweb", ["visionos", "web_embedded", "mweb"]),
    ("tv + web_safari", ["tv", "web_safari"]),
]


def instalar():
    print("Instalando yt-dlp con su componente EJS…")
    subprocess.call([sys.executable, "-m", "pip", "install", "-U", "yt-dlp[default]"])
    print("Listo. Vuelve a correr el comando de descarga.")


def es_bloqueo(msg):
    m = (msg or "").lower()
    return any(k in m for k in ("403", "forbidden", "po token", "requested format is not available",
                                "sign in to confirm", "unable to download video data", "n challenge"))


def hay_ffmpeg():
    try:
        r = subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True, timeout=20)
        return r.returncode == 0 or "ffmpeg version" in (r.stdout + r.stderr)
    except Exception:
        return False


def formato(calidad, ffmpeg):
    if calidad == "mp3":
        return "ba[ext=m4a]/ba/b"
    h = int(calidad)
    if not ffmpeg:
        # Sin ffmpeg no se pueden unir video y audio: archivo único (YouTube lo da hasta 360p)
        return f"b[height<={h}][ext=mp4]/b[height<={h}]/b"
    # avc1 + m4a: el iPhone lo reproduce y lo guarda en Fotos sin recodificar
    return (f"bv*[height<={h}][ext=mp4][vcodec^=avc1]+ba[ext=m4a]/"
            f"bv*[height<={h}][ext=mp4]+ba[ext=m4a]/b[height<={h}][ext=mp4]/b[height<={h}]/b")


def descargar(url, calidad, desde_atajo):
    try:
        import yt_dlp
    except ImportError:
        print("Falta yt-dlp. Corre primero:  python ytdl.py instalar")
        return 1

    ffmpeg = hay_ffmpeg()
    print(f"YT_DOWNLOADER {VERSION}  |  yt-dlp {yt_dlp.version.__version__}  |  ffmpeg {'sí' if ffmpeg else 'NO'}")
    if not ffmpeg and calidad != "360":
        print("AVISO: sin ffmpeg YouTube solo da archivos únicos (360p). Prueba:  pkg install ffmpeg")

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
        "format": formato(calidad, ffmpeg),
        "outtmpl": os.path.join(destino, "%(title).80B.%(ext)s"),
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
    if ffmpeg and calidad != "mp3":
        base["merge_output_format"] = "mp4"
    if calidad == "mp3" and ffmpeg:
        # Título y artista dentro del MP3, para que JcMUsiC los muestre al importarlo
        base["postprocessors"] = [{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "0"},
                                  {"key": "FFmpegMetadata", "add_metadata": True}]

    ultimo = ""
    for i, (nombre, clientes) in enumerate(INTENTOS):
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
                ruta = info.get("requested_downloads", [{}])[-1].get("filepath")
            print(f"\n¡LISTO! → {os.path.basename(ruta) if ruta else info.get('title', 'video')}")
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
            if not es_bloqueo(ultimo):
                break
    print("\nNo se pudo descargar. Actualiza con:  python ytdl.py instalar")
    if es_bloqueo(ultimo):
        print("YouTube bloqueó la descarga: a-Shell no trae un motor JavaScript compatible con yt-dlp,")
        print("así que algunas calidades pueden fallar. Prueba con 360 o mp3.")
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
            print("No encontré un link de YouTube. Copia el link (Compartir → Copiar enlace) y vuelve a correr el Atajo.")
            os.system("open shortcuts://")
            return 1
        url = input("Link de YouTube: ").strip()
    if not calidad:
        # Desde Compartir llega solo el link: 720p por defecto
        calidad = "720" if desde_atajo else normalizar(input("Calidad (1080/720/480/360/mp3) [720]: ").strip() or "720")
    if calidad not in CALIDADES:
        print(f"Calidad no válida: {calidad}. Usa una de: {', '.join(CALIDADES)}")
        return 1
    if "http" not in url:
        print("Eso no parece un link de YouTube.")
        return 1
    codigo = descargar(url, calidad, desde_atajo)
    if desde_atajo:
        # Vuelve a la app Atajos para que guarde el archivo en Fotos
        os.system("open shortcuts://")
    return codigo


if __name__ == "__main__":
    sys.exit(main())
