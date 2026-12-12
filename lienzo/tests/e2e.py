"""Pruebas de extremo a extremo de Lienzo (Playwright + Chromium, viewport de iPad mini 5).
Uso:  python3 lienzo/tests/e2e.py   (sirve el repo en http://localhost:8766)
"""
import math, os, subprocess, sys, tempfile, time, json
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.environ.get('LIENZO_OUT') or tempfile.mkdtemp(prefix='lienzo-e2e-')
os.makedirs(OUT, exist_ok=True)
URL = 'http://localhost:8766/lienzo/'
results = []

def check(cond, name, extra=''):
    results.append((bool(cond), name, extra))
    print(('  OK   ' if cond else '  FALLA ') + name + (f'  [{extra}]' if extra else ''), flush=True)

HELP = r"""
window.__ptr = async (el, pts, o = {}) => {
  const ev = (type, q) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: o.id || 7, pointerType: o.type || 'pen', isPrimary: true,
    clientX: q[0], clientY: q[1], pressure: q[2] ?? 0.5, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  el.dispatchEvent(ev('pointerdown', pts[0]));
  let i = 0;
  for (const q of pts.slice(1)) { el.dispatchEvent(ev('pointermove', q)); if (++i % 6 === 0) await new Promise(r => requestAnimationFrame(r)); }
  el.dispatchEvent(ev('pointerup', pts[pts.length - 1]));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
};
window.__ed = () => window.__lienzo.editor._test;
window.__edXY = (pts) => { const t = __ed(), r = document.querySelector('.ed-cv').getBoundingClientRect(); return pts.map(([x, y, p]) => [r.left + t.V.ox + x * t.V.s, r.top + t.V.oy + y * t.V.s, p ?? 0.5]); };
window.__edStroke = (pts, o) => __ptr(document.querySelector('.ed-cv'), __edXY(pts), o);
window.__line = (x0, y0, x1, y1, n = 40, pr = 0.6) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, pr]);
window.__px = (li, x, y) => [...__ed().doc.layers[li].ctx.getImageData(x, y, 1, 1).data];
window.__clickText = (sel, txt) => { const b = [...document.querySelectorAll(sel)].find(e => e.textContent.trim().startsWith(txt)); if (!b) throw new Error('no ' + txt); b.click(); };
"""

def make_signature_photo(path):
    w, h = 1600, 900
    im = Image.new('RGB', (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            v = int(232 - 60 * x / w - 25 * y / h)
            px[x, y] = (v, v - 2, v - 7)
    d = ImageDraw.Draw(im)
    pts = [(250 + 1100 * t / 400, 450 + 160 * math.sin(t / 400 * 16) * (1 - t / 900)) for t in range(401)]
    d.line(pts, fill=(28, 36, 92), width=9, joint='curve')
    d.line([(400, 640), (1250, 600)], fill=(28, 36, 92), width=6)
    d.ellipse((80, 80, 84, 84), fill=(90, 90, 90))  # polvo
    im = im.filter(ImageFilter.GaussianBlur(1.2))
    im.save(path, quality=92)

def make_registro_photo(path):
    """Hoja de registro con tabla, dos firmas en celdas distintas y texto impreso."""
    w, h = 2400, 1700
    im = Image.new('RGB', (w, h), (238, 236, 230))
    d = ImageDraw.Draw(im)
    for y in (300, 650, 1000, 1350): d.line([(80, y), (2320, y + 6)], fill=(30, 30, 40), width=5)   # renglones algo torcidos
    for x in (150, 1200, 2250): d.line([(x, 250), (x + 4, 1400)], fill=(30, 30, 40), width=5)
    # firma A (celda izquierda) que cruza el renglón de y≈1000
    pts = [(300 + 700 * t / 300, 820 + 110 * math.sin(t / 300 * 12) + 260 * (t / 300) ** 3) for t in range(301)]
    d.line(pts, fill=(28, 40, 120), width=8, joint='curve')
    d.line([(420, 700), (380, 960)], fill=(28, 40, 120), width=7)
    # firma B (celda derecha)
    pts = [(1350 + 700 * t / 300, 480 + 90 * math.cos(t / 300 * 10)) for t in range(301)]
    d.line(pts, fill=(28, 40, 120), width=8, joint='curve')
    # texto impreso junto a la firma A
    for i in range(6): d.rectangle([200 + i * 26, 690, 216 + i * 26, 722], fill=(20, 20, 20))
    im = im.filter(ImageFilter.GaussianBlur(1.0))
    im.save(path, quality=92)

def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(0.8)
    sig = os.path.join(OUT, 'firma.jpg'); make_signature_photo(sig)
    regp = os.path.join(OUT, 'registro.jpg'); make_registro_photo(regp)
    errors = []
    try:
        with sync_playwright() as pw:
            br = pw.chromium.launch()
            ctx = br.new_context(viewport={'width': 1024, 'height': 768}, device_scale_factor=2, has_touch=True,
                                 user_agent='Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
            page.goto(URL); page.wait_for_function('window.__lienzo'); page.add_script_tag(content=HELP)
            page.wait_for_timeout(400)
            page.screenshot(path=f'{OUT}/01-inicio.png')
            check(page.locator('.ed-empty').is_visible(), 'inicio: editor vacío visible')

            # ---------- editor ----------
            page.evaluate("() => window.__lienzo.editor.newDoc(1200, 900, '#ffffff', 'Prueba')")
            page.wait_for_timeout(200)
            check(page.evaluate('__ed().doc.layers.length') == 1, 'nuevo documento con capa Fondo')
            page.evaluate("() => { __ed().setTool('brush'); }")
            # color rojo y trazo con presión
            page.evaluate("async () => { const core = await import('./js/core.js'); core.settings.tools.color = '#ff0000'; core.settings.tools.brush.size = 30; }")
            page.evaluate("() => __edStroke(__line(100, 100, 600, 400))")
            px = page.evaluate('__px(0, 350, 250)')
            check(px[0] > 200 and px[1] < 60, 'pincel pinta en la capa', px)
            check(page.evaluate('__ed().H.u.length') == 1, 'historial registra el trazo')
            undo_bytes = page.evaluate('__ed().H.bytes')
            check(undo_bytes < 1200 * 900 * 4 / 2, 'deshacer guarda solo mosaicos tocados', f'{undo_bytes/1e6:.2f} MB')
            page.click('#bUndo'); page.wait_for_timeout(50)
            check(page.evaluate('__px(0, 350, 250)')[1] > 200, 'deshacer restaura')
            page.click('#bRedo'); page.wait_for_timeout(50)
            check(page.evaluate('__px(0, 350, 250)')[1] < 60, 'rehacer vuelve a pintar')

            # toque con dos dedos = deshacer
            page.evaluate("""async () => { const cv = document.querySelector('.ed-cv'), r = cv.getBoundingClientRect();
              const ev = (t, id, x) => new PointerEvent(t, {bubbles:true, pointerId:id, pointerType:'touch', clientX:r.left+x, clientY:r.top+300, buttons: t==='pointerup'?0:1});
              cv.dispatchEvent(ev('pointerdown', 21, 300)); cv.dispatchEvent(ev('pointerdown', 22, 420));
              cv.dispatchEvent(ev('pointerup', 21, 300)); cv.dispatchEvent(ev('pointerup', 22, 420)); }""")
            page.wait_for_timeout(60)
            check(page.evaluate('__px(0, 350, 250)')[1] > 200, 'toque con 2 dedos deshace')
            page.click('#bRedo')

            # borrador
            page.evaluate("() => { __ed().setTool('eraser'); }")
            page.evaluate("() => __edStroke(__line(340, 150, 360, 350))")
            check(page.evaluate('__px(0, 350, 250)')[3] < 30, 'borrador deja transparente')
            page.click('#bUndo')

            # capas
            page.evaluate("async () => { document.querySelector('#bLayers').click(); }")
            page.wait_for_timeout(250)
            if not page.evaluate("document.querySelector('.ed-layers').classList.contains('open')"): page.click('#bLayers')
            page.click('.ed-layers [title="Nueva capa"]')
            check(page.evaluate('__ed().doc.layers.length') == 2 and page.evaluate('__ed().doc.active') == 1, 'nueva capa activa')
            # bote de pintura (todas las capas) sobre la capa nueva
            page.evaluate("async () => { const core = await import('./js/core.js'); core.settings.tools.color = '#00aa00'; __ed().setTool('fill'); }")
            page.evaluate("() => __edStroke([[1000, 800, .5]])")
            page.wait_for_timeout(250)
            p1 = page.evaluate('__px(1, 1000, 800)'); p_line = page.evaluate('__px(1, 350, 250)')
            check(p1[1] > 150 and p1[0] < 30, 'bote rellena en capa nueva', p1)
            check(p_line[3] == 0, 'bote respeta el trazo (muestreo de todas las capas)', p_line)
            # borrador mágico
            page.evaluate("() => __ed().setTool('magic')")
            page.evaluate("() => __edStroke([[1000, 800, .5]])"); page.wait_for_timeout(250)
            check(page.evaluate('__px(1, 1000, 800)')[3] == 0, 'borrador mágico quita el color')
            page.click('#bUndo'); page.wait_for_timeout(50)
            # fusión, opacidad
            page.select_option('.ed-layers select', 'multiply')
            check(page.evaluate('__ed().doc.layers[1].blend') == 'multiply', 'modo de fusión')
            page.click('.ed-layers [title="Combinar hacia abajo"]')
            check(page.evaluate('__ed().doc.layers.length') == 1, 'combinar hacia abajo')
            page.click('#bUndo'); page.wait_for_timeout(50)
            check(page.evaluate('__ed().doc.layers.length') == 2 and page.evaluate('__px(1, 1000, 800)')[1] > 150, 'deshacer combinar restaura la capa')
            page.click('.ed-layers [title="Eliminar capa"]')
            check(page.evaluate('__ed().doc.layers.length') == 1, 'eliminar capa')
            page.click('#bUndo'); page.wait_for_timeout(50)
            check(page.evaluate('__ed().doc.layers.length') == 2, 'deshacer eliminar capa')
            page.click('.ed-layers [title="Eliminar capa"]')
            page.screenshot(path=f'{OUT}/02-editor-capas.png')

            # tampón de clonar: origen en el trazo rojo, pintar en zona blanca
            page.evaluate("() => { __ed().doc.active = 0; __ed().setTool('clone'); }")
            page.wait_for_timeout(50)
            page.click('.ed-opts button.btn')        # Fijar origen
            page.evaluate("() => __edStroke([[350, 250, .5]])")
            check(page.evaluate('!!__ed().cloneSrc'), 'tampón: origen fijado')
            page.evaluate("() => __edStroke(__line(800, 650, 820, 660, 10))")
            pc = page.evaluate('__px(0, 805, 652)')
            check(pc[0] > 180 and pc[1] < 120, 'tampón copia el rojo al destino', pc)
            # tampón con origen fijo: todo el trazo copia del mismo punto (rojo), aunque el lápiz se aleje
            page.evaluate("() => { const b = [...document.querySelectorAll('.ed-opts .seg button')].find(x => x.textContent === 'Origen fijo'); b.click(); }")
            page.evaluate("() => __edStroke(__line(820, 760, 1150, 760, 40))")
            pf = page.evaluate('__px(0, 1140, 761)')
            check(pf[0] > 180 and pf[1] < 120, 'tampón con origen fijo copia siempre del mismo punto', pf)
            page.evaluate("() => { const b = [...document.querySelectorAll('.ed-opts .seg button')].find(x => x.textContent === 'Sigue al lápiz'); b.click(); }")
            # corrector, desenfocar, dedo: sin errores y modifican píxeles
            before = page.evaluate('__px(0, 300, 220)')
            page.evaluate("() => { __ed().setTool('blur'); }")
            page.evaluate("() => __edStroke(__line(250, 150, 450, 330, 30))")
            page.evaluate("() => { __ed().setTool('smudge'); }")
            page.evaluate("() => __edStroke(__line(200, 300, 500, 100, 30))")
            page.evaluate("() => { __ed().setTool('heal'); }")
            page.evaluate("() => __edStroke(__line(900, 200, 950, 230, 10))")
            after = page.evaluate('__px(0, 300, 220)')
            check(before != after, 'desenfocar/dedo modifican la imagen', f'{before}→{after}')
            # cuentagotas
            page.evaluate("() => __ed().setTool('picker')")
            page.evaluate("() => __edStroke([[100, 800, .5]])")
            check(page.evaluate("import('./js/core.js').then(c => c.settings.tools.color)") == '#ffffff', 'cuentagotas toma el blanco')

            # mover / transformar
            page.evaluate("async () => { const core = await import('./js/core.js'); core.settings.tools.color = '#0000ff'; }")
            page.click('.ed-layers [title="Nueva capa"]')
            page.evaluate("() => __ed().setTool('brush')")
            page.evaluate("() => __edStroke(__line(100, 700, 200, 700, 10))")
            page.evaluate("() => __ed().setTool('move')")
            page.evaluate("() => __edStroke(__line(150, 700, 650, 500, 10))")
            page.click('.ed-opts .btn.primary')       # Aplicar
            moved = page.evaluate('__px(1, 650, 500)'); old = page.evaluate('__px(1, 150, 700)')
            check(moved[2] > 200 and old[3] == 0, 'mover capa y aplicar', f'{moved} {old}')

            # ajustes de imagen en la capa fondo
            page.evaluate("() => { __ed().doc.active = 0; }")
            page.click('#bMenu'); page.evaluate("__clickText('.pop button', 'Ajustes de imagen')")
            page.wait_for_timeout(150)
            page.evaluate("""() => { const r = document.querySelector('.ed-adjust input[type=range]'); r.value = 80; r.dispatchEvent(new Event('input')); }""")
            page.wait_for_timeout(150)
            page.screenshot(path=f'{OUT}/03-ajustes.png')
            page.evaluate("__clickText('.ed-adjust .btn', 'Aplicar')")
            page.wait_for_timeout(600)
            check(page.evaluate('__px(0, 100, 850)')[0] == 255 and page.evaluate('__px(0, 350, 250)')[1] > 60, 'ajuste de brillo aplicado', page.evaluate('__px(0, 350, 250)'))

            # texto
            page.evaluate("() => __ed().setTool('text')")
            page.evaluate("() => __edStroke([[100, 60, .5]])")
            page.wait_for_selector('.modal textarea'); page.fill('.modal textarea', 'Hola Lienzo')
            page.evaluate("__clickText('.modal .btn', 'Añadir')"); page.wait_for_timeout(150)
            check(page.evaluate("__ed().doc.layers.some(l => l.name.startsWith('Texto'))"), 'texto crea capa')

            # recorte
            page.evaluate("() => __ed().setTool('crop')")
            page.evaluate("() => __edStroke(__line(100, 100, 900, 700, 10))")
            page.evaluate("__clickText('.ed-opts .btn', 'Recortar')")
            page.wait_for_selector('.modal'); page.evaluate("__clickText('.modal .btn', 'Recortar')"); page.wait_for_timeout(200)
            check(page.evaluate('[__ed().doc.w, __ed().doc.h]') == [800, 600], 'recorte cambia tamaño', page.evaluate('[__ed().doc.w, __ed().doc.h]'))
            page.screenshot(path=f'{OUT}/04-editor.png')

            # guardar y reabrir
            page.evaluate("() => window.__lienzo.editor.saveProject(true)")
            page.wait_for_timeout(500)
            n = page.evaluate("import('./js/core.js').then(c => c.repo.all('projects')).then(l => l.length)")
            check(n == 1, 'proyecto guardado en IndexedDB')
            page.evaluate("() => window.__lienzo.editor.closeDoc()")
            mem_closed = page.evaluate("import('./js/core.js').then(c => c.canvasBytes('layer') + c.canvasBytes('scratch'))")
            check(mem_closed == 0, 'cerrar documento libera la memoria de capas', mem_closed)
            page.click('#bProjects'); page.wait_for_selector('.pcard'); page.click('.pcard button'); page.wait_for_timeout(700)
            check(page.evaluate('__ed().doc && __ed().doc.layers.length') == 3, 'reabrir proyecto con sus capas', page.evaluate('__ed().doc && __ed().doc.layers.length'))
            check(page.evaluate('__ed().doc.layers.some((l, i) => __px(i, 550, 400)[2] > 200)'), 'contenido de capa intacto tras reabrir')

            # presupuesto de memoria: documento grande limita capas
            page.evaluate("() => window.__lienzo.editor.newDoc(2900, 2170, '#ffffff', 'Grande')")
            for _ in range(8): page.click('.ed-layers [title="Nueva capa"]')
            nl = page.evaluate('__ed().doc.layers.length')
            mem = page.evaluate("import('./js/core.js').then(c => c.canvasBytes('layer') + c.canvasBytes('scratch'))")
            check(nl <= 7 and mem <= 200 * 1048576, 'límite de capas según memoria (6,3 MP)', f'{nl} capas, {mem/1048576:.0f} MB')
            # rendimiento de trazo en documento grande con varias capas
            t = page.evaluate("""async () => { __ed().setTool('brush'); const t0 = performance.now();
                await __edStroke(__line(200, 200, 2600, 1900, 300)); return performance.now() - t0; }""")
            check(t < 4000, 'trazo de 300 puntos en documento de 6,3 MP', f'{t:.0f} ms')
            page.evaluate("() => window.__lienzo.editor.closeDoc()")

            # ---------- firmas ----------
            page.click('.tabs [data-tab=firmas]'); page.wait_for_timeout(150)
            page.screenshot(path=f'{OUT}/05-firmas-vacio.png')
            with page.expect_file_chooser() as fc:
                page.click('.sg-empty [data-a=photo]')
            fc.value.set_files(sig); page.wait_for_function("window.__lienzo.firmas._test.step === 'crop'")
            page.wait_for_timeout(200)
            page.screenshot(path=f'{OUT}/06-firmas-recorte.png')
            page.evaluate("__clickText('.sg-panel .btn', 'Continuar')"); page.wait_for_timeout(400)
            check(page.evaluate('window.__lienzo.firmas._test.step') == 'adjust', 'firmas: paso de ajuste')
            page.evaluate("() => document.querySelectorAll('.sg-panel .swrow .sw')[2].click()")   # azul real
            page.wait_for_timeout(300)
            page.screenshot(path=f'{OUT}/07-firmas-ajuste.png')
            info = page.evaluate("""() => { const c = window.__lienzo.firmas._test.renderFinal(), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data;
                let ink = 0, corner = d[3]; const col = new Set();
                for (let i = 3; i < d.length; i += 4) if (d[i] > 200) { ink++; col.add(d[i-3] + ',' + d[i-2] + ',' + d[i-1]); }
                return { w: c.width, h: c.height, ink, corner, colors: [...col].slice(0, 3) }; }""")
            check(info['corner'] == 0, 'firma: fondo transparente', info)
            check(info['ink'] > 3000 and info['colors'][0] == '29,78,216', 'firma: tinta con el color elegido', info['colors'])
            check(info['w'] < 1400 and info['h'] < 700, 'firma: recortada al contenido', f"{info['w']}×{info['h']}")
            page.evaluate("__clickText('.sg-panel .btn', 'PNG')")
            page.wait_for_selector('.modal .deliver'); txt = page.inner_text('.modal .deliver')
            check('firma-' in txt and '.png' in txt, 'firma: exportar PNG listo para compartir', txt.split('\n')[0])
            page.evaluate("__clickText('.modal .btn', 'Cerrar')"); page.wait_for_timeout(250)
            page.evaluate("__clickText('.sg-panel .btn', 'Guardar')"); page.wait_for_selector('.modal input')
            page.evaluate("__clickText('.modal .btn', 'Aceptar')"); page.wait_for_timeout(500)
            check(page.evaluate("import('./js/core.js').then(c => c.repo.all('signatures')).then(l => l.length)") == 1, 'firma guardada en biblioteca')
            page.evaluate("__clickText('.sg-panel .btn', 'Al editor')"); page.wait_for_timeout(700)
            check(page.evaluate("document.querySelector('.tabs .on').dataset.tab") == 'editor' and page.evaluate('__ed().doc.layers[0].name') == 'Firma', 'firma enviada al editor como capa')
            page.screenshot(path=f'{OUT}/08-firma-en-editor.png')

            # ---------- firmas desde un registro: zoom, recortar lo visible, quitar líneas, herramientas ----------
            page.click('.tabs [data-tab=firmas]'); page.wait_for_timeout(150)
            page.click('#bMenu'); 
            with page.expect_file_chooser() as fc:
                page.evaluate("__clickText('.pop button', 'Nueva firma desde foto')")
            fc.value.set_files(regp); page.wait_for_function("window.__lienzo.firmas._test.step === 'crop'"); page.wait_for_timeout(250)
            F = "window.__lienzo.firmas._test"
            fw = page.evaluate(f"{F}.frame.w")
            check(fw == 2400, 'registro: hoja completa a resolución alta', fw)
            page.screenshot(path=f'{OUT}/16-registro-hoja.png')
            # pellizco con dos dedos: acerca
            s0 = page.evaluate(f"{F}.Z.s")
            page.evaluate("""async () => { const cv = document.querySelector('.sg-cv'), r = cv.getBoundingClientRect(), cx = r.left + r.width * 0.3, cy = r.top + r.height * 0.5;
              const ev = (t, id, x, y) => new PointerEvent(t, {bubbles:true, pointerId:id, pointerType:'touch', clientX:x, clientY:y, buttons: t==='pointerup'?0:1});
              cv.dispatchEvent(ev('pointerdown', 31, cx - 40, cy)); cv.dispatchEvent(ev('pointerdown', 32, cx + 40, cy));
              for (let k = 1; k <= 10; k++) { cv.dispatchEvent(ev('pointermove', 31, cx - 40 - k * 12, cy)); cv.dispatchEvent(ev('pointermove', 32, cx + 40 + k * 12, cy)); await new Promise(r => requestAnimationFrame(r)); }
              cv.dispatchEvent(ev('pointerup', 31, cx - 160, cy)); cv.dispatchEvent(ev('pointerup', 32, cx + 160, cy)); }""")
            s1 = page.evaluate(f"{F}.Z.s")
            check(s1 > s0 * 2, 'registro: pellizco hace zoom', f'{s0:.3f}→{s1:.3f}')
            # encuadrar la celda de la firma A y "Recortar lo visible"
            page.evaluate(f"""() => {{ const Z = {F}.Z, r = document.querySelector('.sg-stage').getBoundingClientRect();
              const x0 = 140, y0 = 640, x1 = 1210, y1 = 1100; Z.s = Math.min(r.width / (x1 - x0), r.height / (y1 - y0));
              Z.ox = -x0 * Z.s + (r.width - (x1 - x0) * Z.s) / 2; Z.oy = -y0 * Z.s + (r.height - (y1 - y0) * Z.s) / 2; Z.fitted = false; }}""")
            page.click('.sg-cropvis'); page.wait_for_timeout(100)
            cr = page.evaluate(f"{F}.cropR")
            check(cr['x'] < 160 and cr['x'] > 60 and cr['w'] < 1300, 'registro: recortar lo visible', {k: round(v) for k, v in cr.items()})
            page.screenshot(path=f'{OUT}/17-registro-zoom.png')
            page.evaluate("__clickText('.sg-panel .btn', 'Continuar')"); page.wait_for_timeout(500)
            check(page.locator('.hintbox').count() == 1, 'registro: detecta líneas de formulario y sugiere quitarlas')
            page.screenshot(path=f'{OUT}/18-registro-antes.png')
            page.click('.hintbox .btn'); page.wait_for_timeout(500)
            check(page.evaluate(f"{F}.S.lines"), 'registro: quitar líneas activado')
            page.screenshot(path=f'{OUT}/19-registro-sin-lineas.png')
            # comprobar el PNG final: sin filas ni columnas largas de tinta (líneas), con la firma completa
            info = page.evaluate(f"""() => {{ const c = {F}.renderFinal(), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, w = c.width, h = c.height;
              let maxRow = 0, maxCol = 0, ink = 0;
              for (let y = 0; y < h; y++) {{ let n = 0; for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 128) n++; maxRow = Math.max(maxRow, n / w); ink += n; }}
              for (let x = 0; x < w; x++) {{ let n = 0; for (let y = 0; y < h; y++) if (d[(y * w + x) * 4 + 3] > 128) n++; maxCol = Math.max(maxCol, n / h); }}
              return {{ w, h, maxRow, maxCol, ink }}; }}""")
            check(info['maxRow'] < 0.5 and info['maxCol'] < 0.6, 'registro: el PNG ya no tiene renglones ni bordes', {k: round(v, 2) for k, v in info.items()})
            # quitar trozo: tocar el texto impreso
            page.click('.sg-tools [data-tool=blob]')
            pos = page.evaluate(f"""() => {{ const T = {F}, k = T.work.width / T.cropR.w, ks = T.ks, Z = T.Z, r = document.querySelector('.sg-cv').getBoundingClientRect();
              const fx = 200 + 2 * 26 + 8, fy = 706, px = (fx - T.cropR.x) * k * ks, py = (fy - T.cropR.y) * k * ks;
              return {{ x: r.left + Z.ox + px * Z.s, y: r.top + Z.oy + py * Z.s, px, py, before: T.pv.alpha[Math.round(py) * T.pv.w + Math.round(px)] }}; }}""")
            page.evaluate("(p) => __ptr(document.querySelector('.sg-cv'), [[p.x, p.y, .5]])", pos)
            after = page.evaluate(f"(p) => {F}.pv.alpha[Math.round(p.py) * {F}.pv.w + Math.round(p.px)]", pos)
            check(pos['before'] > 128 and after == 0 and page.evaluate(f"{F}.ops.length") == 1, 'herramientas: quitar trozo borra la letra impresa', f"{pos['before']}→{after}")
            # borrador y deshacer
            page.click('.sg-tools [data-tool=erase]')
            page.evaluate("""() => { const r = document.querySelector('.sg-cv').getBoundingClientRect(); return __ptr(document.querySelector('.sg-cv'), __line(r.left + r.width * 0.3, r.top + r.height * 0.3, r.left + r.width * 0.5, r.top + r.height * 0.7, 20)); }""")
            check(page.evaluate(f"{F}.ops.length") == 2, 'herramientas: trazo de borrador registrado')
            page.click('.sg-undo'); page.wait_for_timeout(100)
            check(page.evaluate(f"{F}.ops.length") == 1, 'herramientas: deshacer edición')
            page.click('.sg-redo'); page.wait_for_timeout(100)
            check(page.evaluate(f"{F}.ops.length") == 2, 'herramientas: rehacer edición')
            # conservar área alrededor de la firma: todo lo de afuera se borra
            page.click('.sg-tools [data-tool=keep]')
            page.evaluate("""() => { const r = document.querySelector('.sg-cv').getBoundingClientRect(), L = r.left, T = r.top, W = r.width, H = r.height;
               return __ptr(document.querySelector('.sg-cv'), [[L+W*.15,T+H*.12,.5],[L+W*.8,T+H*.12,.5],[L+W*.8,T+H*.92,.5],[L+W*.15,T+H*.92,.5],[L+W*.15,T+H*.13,.5]]); }""")
            check(page.evaluate(f"{F}.ops.length") == 3 and page.evaluate(f"{F}.ops[2].t") == 'keep', 'herramientas: conservar área')
            page.screenshot(path=f'{OUT}/20-registro-editado.png')
            # recorte de salida: el PNG sale solo con lo marcado
            full = page.evaluate(f"{F}.renderFinal().width")
            page.click('.sg-tools [data-tool=crop]')
            page.evaluate("""() => { const r = document.querySelector('.sg-cv').getBoundingClientRect();
               return __ptr(document.querySelector('.sg-cv'), __line(r.left + r.width * 0.3, r.top + r.height * 0.35, r.left + r.width * 0.62, r.top + r.height * 0.85, 12)); }""")
            orr = page.evaluate(f"{F}.outRect")
            cut = page.evaluate(f"{F}.renderFinal().width")
            check(orr and cut < full * 0.8, 'firmas: recortar en el paso 2 limita el PNG a lo marcado', f'{full}→{cut}')
            page.screenshot(path=f'{OUT}/21-firmas-recorte-salida.png')
            # tampón en firmas con origen fijo en papel limpio: borra la tinta por donde pasa
            page.click('.sg-tools [data-tool=clone]')
            page.evaluate("() => { const b = [...document.querySelectorAll('.sg-tools .seg button')].find(x => x.textContent === 'Fijo'); b.click(); }")
            page.click('.sg-origin')
            page.evaluate("() => { const r = document.querySelector('.sg-cv').getBoundingClientRect(); return __ptr(document.querySelector('.sg-cv'), [[r.left + r.width * 0.5, r.top + r.height * 0.15, .5]]); }")
            check(page.evaluate(f"!!{F}.cloneSrc"), 'firmas: origen del tampón fijado')
            before = page.evaluate(f"{F}.pv.alpha.reduce((s, v) => s + (v > 128), 0)")
            page.evaluate("""() => { const r = document.querySelector('.sg-cv').getBoundingClientRect();
               return __ptr(document.querySelector('.sg-cv'), __line(r.left + r.width * 0.25, r.top + r.height * 0.55, r.left + r.width * 0.75, r.top + r.height * 0.55, 30)); }""")
            after = page.evaluate(f"{F}.pv.alpha.reduce((s, v) => s + (v > 128), 0)")
            lastop = page.evaluate(f"{F}.ops.at(-1)")
            check(lastop['t'] == 'clone' and 'fix' in lastop and after < before, 'firmas: tampón fijo limpia con papel', f'{before}→{after}')
            page.screenshot(path=f'{OUT}/22-firmas-tampon.png')
            same = page.evaluate(f"""() => {{ const c = {F}.renderFinal(); return c ? c.width : 0; }}""")
            check(same > 0, 'firmas: exporta tras tampón y recorte', same)
            n_ink = page.evaluate(f"{F}.pv.alpha.reduce((s, v) => s + (v > 128), 0)")
            check(n_ink > 2000, 'herramientas: la firma sigue presente tras editar', n_ink)

            # ---------- animación ----------
            page.click('.tabs [data-tab=anim]'); page.wait_for_timeout(150)
            page.evaluate("() => window.__lienzo.anim.newAnim(800, 600, '#ffffff', 'Pelota')")
            page.wait_for_timeout(150)
            A = "window.__lienzo.anim._test"
            for i in range(4):
                cxp = 150 + i * 150
                page.evaluate("""async (cx) => { const cv = document.querySelector('.an-cv'), r = cv.getBoundingClientRect();
                    const P = window.__lienzo.anim._test.P, s = Math.min((r.width - 40) / P.w, (r.height - 40) / P.h), ox = (r.width - P.w * s) / 2, oy = (r.height - P.h * s) / 2;
                    const pts = Array.from({length: 40}, (_, k) => { const t = k / 39 * Math.PI * 2; return [r.left + ox + (cx + 60 * Math.cos(t)) * s, r.top + oy + (300 + 60 * Math.sin(t)) * s, .6]; });
                    await __ptr(cv, pts); }""", cxp)
                if i < 3: page.evaluate(f"{A}.addFrame(false)")
            check(page.evaluate(f"{A}.P.frames.length") == 4 and page.evaluate(f"{A}.P.frames.every(f => f.strokes.length === 1)"), 'animación: 4 cuadros dibujados')
            page.evaluate(f"{A}.goto(2)"); page.wait_for_timeout(100)
            page.screenshot(path=f'{OUT}/09-animacion.png')
            size = page.evaluate(f"JSON.stringify({A}.P.frames).length")
            check(size < 40000, 'animación: cuadros vectoriales livianos', f'{size} bytes')
            page.click('#bUndo'); check(page.evaluate(f"{A}.P.frames[3].strokes.length") == 0, 'animación: deshacer trazo')
            page.click('#bRedo')
            page.evaluate("__clickText('.an-opts .btn', 'Reproducir')"); page.wait_for_timeout(600)
            page.screenshot(path=f'{OUT}/10-reproduciendo.png')
            page.evaluate("__clickText('.an-opts .btn', 'Pausa')")
            page.click('#bMenu'); page.evaluate("__clickText('.pop button', 'Exportar GIF')")
            page.wait_for_selector('.modal'); page.evaluate("__clickText('.modal .btn', 'Crear GIF')")
            page.wait_for_selector('.modal .deliver', timeout=20000); txt = page.inner_text('.modal .deliver')
            check('.gif' in txt, 'animación: GIF exportado', txt.split('\n')[0])
            page.evaluate("__clickText('.modal .btn', 'Cerrar')"); page.wait_for_timeout(250)
            page.evaluate("() => window.__lienzo.anim.saveProject(true)"); page.wait_for_timeout(400)

            # ---------- selector de color ----------
            page.click('.an-opts .colorbtn'); page.wait_for_selector('.cp-sv')
            page.screenshot(path=f'{OUT}/11-color.png')
            page.evaluate("__clickText('.modal .btn', 'Cancelar')"); page.wait_for_timeout(200)

            # ---------- vertical ----------
            page.set_viewport_size({'width': 768, 'height': 1024}); page.wait_for_timeout(300)
            page.screenshot(path=f'{OUT}/12-anim-vertical.png')
            page.click('.tabs [data-tab=firmas]'); page.wait_for_timeout(300)
            page.screenshot(path=f'{OUT}/13-firmas-vertical.png')
            page.click('.tabs [data-tab=editor]'); page.wait_for_timeout(300)
            page.screenshot(path=f'{OUT}/14-editor-vertical.png')
            page.click('#bProjects'); page.wait_for_selector('.pcard'); page.wait_for_timeout(300)
            page.screenshot(path=f'{OUT}/15-proyectos.png')
            check(page.locator('.pcard').count() >= 2, 'proyectos lista imagen y animación', page.locator('.pcard').count())

            # sin conexión
            page.wait_for_function("navigator.serviceWorker.controller || navigator.serviceWorker.ready", timeout=8000)
            page.goto(URL); page.wait_for_timeout(800)
            ctx.set_offline(True)
            page.reload(); page.wait_for_function('window.__lienzo', timeout=8000)
            check(True, 'abre sin conexión (service worker)')
            ctx.set_offline(False)
            br.close()
    finally:
        srv.terminate()
    real = [e for e in errors if 'favicon' not in e]
    check(not real, 'sin errores en consola', '; '.join(real[:3]))
    ok = sum(1 for r in results if r[0])
    print(f'\n{ok}/{len(results)} OK · capturas en {OUT}')
    sys.exit(0 if ok == len(results) else 1)

if __name__ == '__main__':
    main()
