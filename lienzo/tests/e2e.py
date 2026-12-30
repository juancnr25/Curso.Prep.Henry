"""Pruebas de extremo a extremo de Lienzo.
Uso:  python3 lienzo/tests/e2e.py            Chromium con pantalla de iPad mini 5
      python3 lienzo/tests/e2e.py webkit     además, el mismo guion en WebKitGTK (motor de Safari)
WebKitGTK necesita: apt install webkit2gtk-driver xvfb  ·  pip install selenium
Las capturas quedan en la carpeta LIENZO_OUT (o en una temporal).
"""
import http.server, functools, io, os, shutil, sys, tempfile, threading, time
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
OUT = os.environ.get('LIENZO_OUT') or tempfile.mkdtemp(prefix='lienzo-e2e-')
HELP = os.path.join(HERE, 'helpers.js')
os.makedirs(OUT, exist_ok=True)
results = []


def check(ok, name, extra=''):
    results.append((bool(ok), name))
    print(('  OK    ' if ok else '  FALLA ') + name + (f'  [{extra}]' if extra not in ('', None) else ''), flush=True)


def near(a, b, tol=2): return all(abs(x - y) <= tol for x, y in zip(a, b))
def rgb(h): return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self): self.send_header('Cache-Control', 'no-cache'); super().end_headers()


def serve(folder):
    """Sirve una copia de la app en /lienzo/ para poder cambiarla durante las pruebas."""
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=folder))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f'http://localhost:{srv.server_address[1]}/lienzo/'


SUITES = [('Editor, animación y galería', '__suite'), ('Firmas', '__suiteFirmas')]
WRAP = "().catch((e) => [[false, 'EXCEPCIÓN', String(e) + ' ' + e.stack]])"


def new_page(browser, url, w=1024, h=768, sw='block', scale=2):
    ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=scale, has_touch=True, service_workers=sw, accept_downloads=True)
    page = ctx.new_page(); page.set_default_timeout(150000); errs = []
    page.on('pageerror', lambda e: errs.append(str(e)[:300]))
    page.on('console', lambda m: errs.append(m.text[:300]) if m.type == 'error' else None)
    page.goto(url); page.wait_for_function('window.__lienzo'); page.add_script_tag(path=HELP)
    return ctx, page, errs


def download(page, opener, step=None):
    """Abre Exportar, elige una opción y devuelve el archivo descargado."""
    page.click('#bExport'); page.wait_for_timeout(150); page.evaluate("(t) => __click('.pop button', t)", opener)
    if step: page.wait_for_timeout(300); page.evaluate("(t) => __click('.modal .btn', t)", step)
    btn = page.locator('.modal .btn', has_text='Descargar').last; btn.wait_for()
    with page.expect_download() as d: btn.click()
    page.wait_for_timeout(250); p = os.path.join(OUT, d.value.suggested_filename); d.value.save_as(p); return p


def extras(browser, url):
    print('\nExportaciones e interacciones')
    ctx, g, errs = new_page(browser, url)
    g.evaluate("""async () => { localStorage.clear(); const E = __lienzo.editor; await E.newDoc(1000, 700, 'transparent', 'Entrega'); __lienzo.setTab('editor'); await __wait(150); E.setColor('#d1495b'); E.setTool('brush', 'tecnica'); __ed().bset('tecnica').size = 40; for (let i = 0; i < 5; i++) { await __st(__line(100, 100 + i * 90, 900, 120 + i * 90, 16)); await __wait(330); } }""")
    im = Image.open(download(g, 'PNG')); a = im.convert('RGBA')
    check(im.size == (1000, 700) and a.getpixel((5, 5))[3] == 0 and near(a.getpixel((500, 110)), (209, 73, 91)), 'PNG con transparencia y el color elegido', im.size)
    im = Image.open(download(g, 'JPG')); check(im.format == 'JPEG' and min(im.getpixel((5, 5))) > 250, 'JPG con fondo blanco')
    # video del proceso
    n = g.evaluate("async () => { await __wait(500); return (await (await __mod('core')).repo.keys('process')).length; }"); check(n >= 5, 'el video del proceso se graba solo', f'{n} fotos')
    # lupa: dedo quieto sobre la tinta
    g.evaluate("""async () => { __lienzo.editor.setColor('#111111'); const q = __scr('.ed-cv', __ed().V, [[500, 110]])[0], cv = __cv('.ed-cv'); await __wait(750); cv.dispatchEvent(__ev('pointerdown', q, { type: 'touch', id: 71 })); await __wait(700); }""")
    seen = g.locator('.loupe').count(); g.screenshot(path=f'{OUT}/lupa.png')
    g.evaluate("() => { const q = __scr('.ed-cv', __ed().V, [[500, 110]])[0]; __cv('.ed-cv').dispatchEvent(__ev('pointerup', q, { type: 'touch', id: 71 })); }"); g.wait_for_timeout(100)
    check(seen and near(rgb(g.evaluate("__ed().O.color")), (209, 73, 91)), 'mantener el dedo quieto toma el color con lupa', g.evaluate("__ed().O.color"))
    # arrastrar el color al lienzo rellena
    g.evaluate("""async () => { __lienzo.editor.setColor('#0b5394'); const p = __cv('.puck'), r = p.getBoundingClientRect(), a = [r.left + 20, r.top + 20], b = __scr('.ed-cv', __ed().V, [[500, 620]])[0]; await __ptr(p, [a, [a[0], a[1] - 40], b, b], { type: 'touch', id: 72 }); await __wait(200); }""")
    check(g.evaluate("__px(__ed().doc.active, 500, 620)")[:3] == [11, 83, 148], 'arrastrar el color al lienzo rellena', g.evaluate("__px(__ed().doc.active, 500, 620)"))
    # ordenar capas arrastrando
    g.evaluate("async () => { __ed().addLayer(); __ed().addLayer(); __lienzo.editor.setPanel('capas'); await __wait(400); }"); before = g.evaluate("__ed().doc.layers.map((l) => l.id)")
    g.evaluate("""async () => { const rows = [...document.querySelectorAll('.lrow')], gr = rows[0].querySelector('.lgrip'), r = gr.getBoundingClientRect(), y2 = rows[2].getBoundingClientRect().bottom - 4, a = [r.left + 10, r.top + 10]; await __ptr(gr, [a, [a[0], (a[1] + y2) / 2], [a[0], y2], [a[0], y2]], { type: 'touch', id: 73 }); await __wait(200); }""")
    after = g.evaluate("__ed().doc.layers.map((l) => l.id)"); check(after[0] == before[2] and sorted(after) == sorted(before), 'arrastrar una capa cambia su orden')
    # animación: GIF y video
    g.evaluate("""async () => { const N = __lienzo.anim; await N.newAnim(480, 360, '#ffffff', 'Clip'); __lienzo.setTab('anim'); await __wait(200); for (let i = 0; i < 4; i++) { await __ast(__circle(80 + i * 100, 180, 40, 24)); if (i < 3) __an().addFrame(); } __an().goto(1); __an().setHold(3); }""")
    im = Image.open(download(g, 'GIF', 'Crear GIF')); check(im.format == 'GIF' and im.n_frames >= 4, 'GIF animado', f'{im.n_frames} cuadros, {im.size}')
    if g.evaluate("__mod('timelapse').then((t) => t.videoMime())"):
        p = download(g, 'Video'); check(os.path.getsize(p) > 2000, 'video de la animación', os.path.basename(p))
    # la firma llega al editor como capa
    check(not errs, 'sin errores en consola (interacciones)', errs[:3] or ''); ctx.close()


def layouts(browser, url):
    print('\nPantallas')
    JS = """() => { const W = innerWidth, H = innerHeight, bad = []; for (const e of document.querySelectorAll('button, .slider, [role=slider], input')) { if (!e.offsetParent || e.closest('.toast')) continue; let p = e.parentElement, scr = false; while (p) { const s = getComputedStyle(p); if (/auto|scroll/.test(s.overflowX + s.overflowY)) { scr = true; break; } p = p.parentElement; } if (scr) continue; const r = e.getBoundingClientRect(); if (r.width && (r.left < -1 || r.right > W + 1 || r.top < -1 || r.top + Math.min(r.height, 30) > H + 1)) bad.push((e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 24)); } return bad; }"""
    for name, w, h in [('horizontal', 1024, 768), ('horizontal en Safari', 1024, 690), ('vertical', 768, 1024), ('pantalla dividida', 507, 768), ('celular', 390, 844)]:
        ctx, g, errs = new_page(browser, url, w, h); bad = {}
        g.evaluate("async () => { const f = await __registro(); await __lienzo.editor.newFromPhoto(f); __lienzo.setTab('editor'); await __wait(300); }")
        for key, js in [('galería', "__lienzo.setTab('home')"), ('editor', "__lienzo.setTab('editor')"), ('tampón', "__lienzo.editor.setTool('clone')"), ('elegir', "__lienzo.editor.setTool('select')"), ('recortar', "__lienzo.editor.setTool('crop')"), ('capas', "(__lienzo.editor.setTool('brush'), __lienzo.editor.setPanel('capas'))"), ('color', "__lienzo.editor.setPanel('color')"), ('filtros', "__ed().beginAdjust()"),
                        ('animar', "(__lienzo.editor.setPanel(null), __lienzo.anim.newAnim(800, 600, '#fff', 'A'), __lienzo.setTab('anim'))"), ('firmas', "__lienzo.setTab('firmas')"), ('ubicar', "__registro().then((f) => __sg().openPhoto(f))"), ('limpiar', "(__sg().continueToAdjust(), __click('#m-firmas [data-tool=clone]'))")]:
            g.evaluate(f"async () => {{ await ({js}); await __wait(380); }}"); g.screenshot(path=f"{OUT}/{w}x{h}-{key}.png"); b = g.evaluate(JS)
            if b: bad[key] = b[:5]
        check(not bad and not errs, f'{name} {w}×{h}: ningún control queda fuera', bad or errs[:2] or ''); ctx.close()


def updates(browser, folder, url):
    print('\nActualización y sin conexión')
    ctx, g, errs = new_page(browser, url, sw='allow'); g.wait_for_function("caches.keys().then((k) => k.length > 0)"); g.wait_for_timeout(1200); g.reload(); g.wait_for_function('window.__lienzo')
    check(g.evaluate("!!navigator.serviceWorker.controller"), 'queda instalada para usarse sin conexión')
    ctx.set_offline(True); g.reload(); g.wait_for_function('window.__lienzo'); check(g.evaluate("document.fonts.load('16px Archivo').then((f) => f.length > 0)") and not errs, 'abre sin conexión con su tipografía', errs[:2] or ''); ctx.set_offline(False)
    v = open(f'{folder}/lienzo/sw.js').read(); n = int(v.split("'lienzo-v")[1].split("'")[0]); app = open(f'{folder}/lienzo/src/app.js').read()
    check(f'BUILD = {n};' in app, 'el número de versión coincide en app.js y sw.js', n)
    open(f'{folder}/lienzo/src/app.js', 'w').write(app.replace(f'BUILD = {n}', f'BUILD = {n + 1}').replace("VERSION = '", "VERSION = 'nueva-")); open(f'{folder}/lienzo/sw.js', 'w').write(v.replace(f'lienzo-v{n}', f'lienzo-v{n + 1}'))
    g.reload(); g.wait_for_function('window.__lienzo'); old = g.evaluate('__lienzo.VERSION'); btn = g.locator('#toasts button', has_text='Actualizar'); btn.wait_for(timeout=12000); btn.click(); g.wait_for_timeout(900); g.wait_for_function('window.__lienzo')
    check(not old.startswith('nueva') and g.evaluate('__lienzo.VERSION').startswith('nueva'), 'una versión nueva entra completa al tocar Actualizar'); ctx.close()


def webkit(url):
    import subprocess
    from selenium import webdriver
    from selenium.webdriver.webkitgtk.options import Options
    from selenium.webdriver.webkitgtk.service import Service
    print('\nWebKitGTK (motor de Safari)'); xv = None
    if not os.environ.get('DISPLAY'): xv = subprocess.Popen(['Xvfb', ':78', '-screen', '0', '2100x2100x24'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); os.environ['DISPLAY'] = ':78'; time.sleep(1)
    os.environ['WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS'] = '1'; os.environ['WEBKIT_DISABLE_COMPOSITING_MODE'] = '1'
    o = Options(); o.binary_location = '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser'; o.add_argument('--automation'); d = webdriver.WebKitGTK(options=o, service=Service(shutil.which('WebKitWebDriver')))
    try:
        d.set_window_size(1024, 768); d.set_script_timeout(280)
        for title, fn in SUITES:
            d.get(url); time.sleep(2.5); d.execute_async_script("const cb = arguments[0], s = document.createElement('script'); s.src = './tests/helpers.js'; s.onload = () => cb(1); document.head.append(s)")
            for ok, name, x in d.execute_async_script(f"const cb = arguments[0]; {fn}{WRAP}.then(cb)"): check(ok, f'WebKit · {name}', x)
    finally:
        d.quit(); xv and xv.terminate()


def main():
    from playwright.sync_api import sync_playwright
    folder = tempfile.mkdtemp(prefix='lienzo-srv-'); shutil.copytree(APP, f'{folder}/lienzo'); srv, url = serve(folder)
    with sync_playwright() as p:
        b = p.chromium.launch()
        for title, fn in SUITES:
            print('\n' + title); ctx, g, errs = new_page(b, url)
            for ok, name, x in g.evaluate(fn + WRAP): check(ok, name, x)
            check(not errs, f'sin errores en consola ({title.split(",")[0].lower()})', errs[:3] or ''); ctx.close()
        extras(b, url); layouts(b, url)
        if 'webkit' in sys.argv[1:]: webkit(url)
        updates(b, folder, url); b.close()
    srv.shutdown(); shutil.rmtree(folder, ignore_errors=True)
    bad = [n for ok, n in results if not ok]; print(f'\n{len(results) - len(bad)}/{len(results)} OK · capturas en {OUT}'); [print('  FALLA', n) for n in bad]; sys.exit(bool(bad))


if __name__ == '__main__': main()
