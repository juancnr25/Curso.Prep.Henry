"""Arma ../ytdl.py (un solo archivo, con la página adentro) y ../index.html (la app de la pantalla de inicio).
Uso:  python3 armar.py        Necesita la carpeta de iconos Phosphor en ICONOS y fonttools + brotli para las letras."""
import base64, os, re, sys, zlib
AQUI = os.path.dirname(os.path.abspath(__file__))
def lee(n): return open(os.path.join(AQUI, n), encoding="utf-8").read()
def fuentes(que):
    r = []
    for archivo, familia, peso in que:
        b = open(os.path.join(AQUI, "fuentes", archivo + ".woff2"), "rb").read()
        r.append(f'@font-face{{font-family:"{familia}";font-weight:{peso};font-display:block;src:url(data:font/woff2;base64,{base64.b64encode(b).decode()}) format("woff2")}}')
    return "\n".join(r)
def iconos(html):
    todos = dict(re.findall(r'<symbol id="i-(\w+)"[^>]*>(.*?)</symbol>', lee("iconos.svg")))
    usa = sorted(set(re.findall(r"#i-(\w+)", html)) | {n for n in todos if re.search(rf"'{n}'", html)})
    return '<svg style="display:none">' + "".join(f'<symbol id="i-{n}" viewBox="0 0 256 256">{todos[n]}</symbol>' for n in usa) + "</svg>"
TODAS = [("texto", "Archivo", "100 500"), ("medio", "Archivo", "560"), ("fuerte", "Archivo", "600 800"), ("titulo", "Archivo ancha", "700 900")]
def pon(s, a, b):
    assert a in s, a
    return s.replace(a, b)
app = pon(pon(pon(lee("app.html"), "/*ESTILO*/", lee("estilo.css")), "/*APP_CSS*/", lee("app.css")), "/*APP_JS*/", lee("app.js"))
app = pon(pon(app, "<!--ICONOS-->", iconos(app)), "/*FUENTES*/", fuentes(TODAS))
open(os.path.join(AQUI, ".pagina.html"), "w", encoding="utf-8").write(app)
b = base64.b85encode(zlib.compress(app.encode(), 9)).decode()
motor = pon(lee("motor.py"), 'APP = ""  # armar.py pone aquí la página comprimida', "APP = (\n" + "\n".join(f'    r"""{b[i:i+2000]}"""' for i in range(0, len(b), 2000)) + ")")
open(os.path.join(AQUI, "..", "ytdl.py"), "w", encoding="utf-8").write(motor)
if os.path.exists(os.path.join(AQUI, "inicio.html")):
    ini = pon(lee("inicio.html"), "/*ESTILO*/", lee("estilo.css"))
    ini = pon(pon(ini, "<!--ICONOS-->", iconos(ini)), "/*FUENTES*/", fuentes(TODAS))
    open(os.path.join(AQUI, "..", "index.html"), "w", encoding="utf-8").write(ini)
print("página", len(app) // 1024, "KB; ytdl.py", os.path.getsize(os.path.join(AQUI, "..", "ytdl.py")) // 1024, "KB")
