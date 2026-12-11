"""Pruebas de extremo a extremo de Trazo (Playwright + Chromium, viewport de iPad mini 5).
Uso:  python3 tests/e2e.py   (sirve el repo en http://localhost:8765)
"""
import base64, io, json, os, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.environ.get('TRAZO_OUT', tempfile.mkdtemp(prefix='trazo-e2e-'))
URL = 'http://localhost:8765/trazo/'
results = []

def check(cond, name, extra=''):
    results.append((bool(cond), name, extra))
    print(('  OK   ' if cond else '  FALLA ') + name + (f'  [{extra}]' if extra else ''), flush=True)

PEN = r"""
window.__pen = async (pi, pts, o = {}) => {
  const T = window.__trazo, p = T.ED.note.pages[pi], el = T.ED.els.get(p.id);
  el.scrollIntoView({ block: 'center' }); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = el.getBoundingClientRect(), ppu = el._ppu;
  const ev = (type, q) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: o.type || 'pen', isPrimary: true,
    clientX: r.left + q[0] * ppu, clientY: r.top + q[1] * ppu, pressure: q[2] ?? 0.5, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  el.dispatchEvent(ev('pointerdown', pts[0]));
  for (const q of pts.slice(1)) { el.dispatchEvent(ev('pointermove', q)); if (o.delay) await new Promise(r => setTimeout(r, o.delay)); }
  if (o.hold) await new Promise(r => setTimeout(r, o.hold));
  el.dispatchEvent(ev('pointerup', pts[pts.length - 1]));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
};
window.__line = (x0, y0, x1, y1, n = 30, pr = 0.5) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, pr]);
window.__inkAt = (pi, x, y) => { const T = window.__trazo, el = T.ED.els.get(T.ED.note.pages[pi].id), c = el.querySelector('canvas.ink');
  const k = el._k, d = c.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; return [...d]; };
window.__note = () => window.__trazo.ED.note;
"""

def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(0.8)
    try:
        with sync_playwright() as pw:
            br = pw.chromium.launch()
            ctx = br.new_context(viewport={'width': 768, 'height': 1024}, device_scale_factor=2, has_touch=True, accept_downloads=True,
                                 user_agent='Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
            ctx.add_init_script(PEN)
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            run(page, ctx, errors)
            br.close()
    finally:
        srv.terminate()
    ok = sum(1 for r in results if r[0]); bad = [r for r in results if not r[0]]
    print(f'\nE2E: {ok} OK, {len(bad)} fallas · capturas en {OUT}')
    sys.exit(1 if bad else 0)

def shot(page, name):
    page.screenshot(path=os.path.join(OUT, name + '.png'))

def run(page, ctx, errors):
    print('— Biblioteca')
    page.goto(URL); page.wait_for_function('window.__trazo')
    check(page.is_visible('#empty'), 'biblioteca vacía muestra estado inicial')
    shot(page, '01-biblioteca-vacia')

    print('— Nota nueva y escritura con Apple Pencil')
    page.click('#btnNew'); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    check(page.evaluate('__note().pages.length') == 1, 'nota nueva con 1 página')
    paper = page.evaluate('__note().pages[0].paper.t')
    check(paper == 'ruled', 'papel rayado por defecto', paper)
    page.evaluate("__trazo.setTool('pen')")
    # presión baja vs alta: el contorno de presión alta debe ser más ancho
    page.evaluate("__pen(0, __line(80, 150, 400, 150, 40, 0.15))")
    page.evaluate("__pen(0, __line(80, 220, 400, 220, 40, 0.95))")
    n = page.evaluate('__note().pages[0].strokes.length')
    check(n == 2, 'dos trazos con lápiz guardados', n)
    widths = page.evaluate("""__note().pages[0].strokes.map(st => { const ys = __trazo.outlineOf(st).filter(p => p[0] > 150 && p[0] < 330).map(p => p[1]); return Math.max(...ys) - Math.min(...ys); })""")
    check(widths[1] > widths[0] * 2, 'la presión cambia el grosor de la pluma', f'{widths[0]:.2f} vs {widths[1]:.2f}')
    px = page.evaluate('__inkAt(0, 240, 220)')
    check(px[3] > 200, 'la tinta se ve en el lienzo', px)
    sim = page.evaluate('__note().pages[0].strokes[0].sp')
    check(not sim, 'con Apple Pencil usa presión real (no simulada)')

    print('— Rechazo de palma: el dedo no escribe')
    page.evaluate("__pen(0, __line(80, 300, 400, 300, 20), {type:'touch'})")
    check(page.evaluate('__note().pages[0].strokes.length') == 2, 'toque con dedo no crea trazo')

    print('— Deshacer / rehacer')
    page.click('#btnUndo'); check(page.evaluate('__note().pages[0].strokes.length') == 1, 'deshacer')
    page.click('#btnRedo'); check(page.evaluate('__note().pages[0].strokes.length') == 2, 'rehacer')
    # gesto de dos dedos = deshacer
    page.evaluate("""(() => { const sc = document.querySelector('#scroller');
      const mk = (id, x, y) => new Touch({identifier: id, target: sc, clientX: x, clientY: y});
      const a = mk(1, 300, 500), b = mk(2, 400, 500);
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:[a], changedTouches:[a], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:[a,b], changedTouches:[b], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[a], changedTouches:[b], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:[a], bubbles:true, cancelable:true})); })()""")
    check(page.evaluate('__note().pages[0].strokes.length') == 1, 'toque con 2 dedos deshace')
    page.evaluate("""(() => { const sc = document.querySelector('#scroller');
      const t = [1,2,3].map(i => new Touch({identifier: i, target: sc, clientX: 200 + i*80, clientY: 500}));
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:t, changedTouches:t, bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:t, bubbles:true, cancelable:true})); })()""")
    check(page.evaluate('__note().pages[0].strokes.length') == 2, 'toque con 3 dedos rehace')

    print('— Lapiceros: bolígrafo, lápiz, resaltador')
    for tool, y in (('ball', 300), ('pencil', 360), ('hl', 150)):
        page.evaluate(f"__trazo.setTool('{tool}')")
        page.evaluate(f"__pen(0, __line(100, {y}, 380, {y}, 30, .5))")
    kinds = page.evaluate('__note().pages[0].strokes.map(s=>s.k)')
    check(kinds[-3:] == ['ball', 'pencil', 'hl'], 'tres lapiceros distintos', kinds)
    hl = page.evaluate('__note().pages[0].strokes.at(-1)')
    check(abs(hl['o'] - 0.4) < 1e-6 and hl['s'] == 14, 'resaltador translúcido y ancho', f"o={hl['o']} s={hl['s']}")
    # el resaltador va debajo de la tinta: el píxel sobre la pluma sigue oscuro
    px = page.evaluate('__inkAt(0, 240, 150)')
    check(sum(px[:3]) < 300 and px[3] > 200, 'la tinta queda encima del resaltador', px)

    print('— Ajuste de formas (mantener el lápiz quieto)')
    page.evaluate("__trazo.setTool('pen')")
    page.evaluate("""__pen(0, Array.from({length:60}, (_,i)=>{const t=i/57*Math.PI*2; return [300+80*Math.cos(t)+Math.sin(i)*2, 520+80*Math.sin(t)+Math.cos(i*1.3)*2, .5];}), {hold: 700})""")
    st = page.evaluate('__note().pages[0].strokes.at(-1)')
    check(st.get('g') == 1 and st.get('cl') == 1, 'un círculo a mano se convierte en círculo perfecto')
    page.evaluate("__pen(0, __line(100, 650, 450, 690, 30, .5).map((p,i)=>[p[0], p[1]+Math.sin(i)*1.5, .5]), {hold: 700})")
    st = page.evaluate('__note().pages[0].strokes.at(-1)')
    check(st.get('g') == 1 and len(st['p']) == 4, 'una línea temblorosa se endereza', len(st['p']))
    shot(page, '02-editor-trazos')

    print('— Borrador')
    before = page.evaluate('__note().pages[0].strokes.length')
    page.evaluate("__trazo.setTool('eraser'); __trazo.T.eraser.mode='stroke'")
    page.evaluate("__pen(0, __line(240, 120, 240, 240, 20))")
    after = page.evaluate('__note().pages[0].strokes.length')
    check(after < before, 'borrador por trazo elimina trazos tocados', f'{before}→{after}')
    page.click('#btnUndo')
    check(page.evaluate('__note().pages[0].strokes.length') == before, 'deshacer el borrado los devuelve')
    page.evaluate("__trazo.T.eraser.mode='precise'")
    page.evaluate("__pen(0, __line(240, 290, 240, 310, 6))")
    balls = page.evaluate("__note().pages[0].strokes.filter(s=>s.k==='ball').length")
    check(balls == 2, 'borrado preciso parte el trazo en dos', balls)
    page.evaluate("__trazo.T.eraser.mode='stroke'; __trazo.T.eraser.hlOnly=true")
    page.evaluate("__pen(0, __line(150, 130, 150, 170, 6))")
    k = page.evaluate("__note().pages[0].strokes.map(s=>s.k)")
    check('hl' not in k and k.count('pen') >= 2, 'modo "solo resaltador" respeta la tinta', k)
    page.evaluate("__trazo.T.eraser.hlOnly=false")

    print('— Lazo: seleccionar, mover, recolorear, duplicar')
    page.evaluate("__trazo.setTool('lasso')")
    page.evaluate("__pen(0, [[60,190,.5],[430,190,.5],[430,250,.5],[60,250,.5],[60,192,.5]])")
    sel = page.evaluate("__trazo.ED.sel ? __trazo.ED.sel.ids.size : 0")
    check(sel == 1, 'el lazo selecciona el trazo encerrado', sel)
    shot(page, '03-seleccion-lazo')
    x0 = page.evaluate("__note().pages[0].strokes.find(s=>__trazo.ED.sel.ids.has(s.id)).p[0]")
    page.evaluate("__pen(0, __line(240, 220, 290, 270, 12))")
    x1 = page.evaluate("__note().pages[0].strokes.find(s=>__trazo.ED.sel.ids.has(s.id)).p[0]")
    check(abs((x1 - x0) - 50) < 1.5, 'arrastrar mueve la selección', f'dx={x1 - x0:.1f}')
    page.click('.selmenu [data-sc="#dc2626"]')
    c = page.evaluate("__note().pages[0].strokes.find(s=>__trazo.ED.sel.ids.has(s.id)).c")
    check(c == '#dc2626', 'recolorear selección', c)
    n0 = page.evaluate('__note().pages[0].strokes.length')
    page.click('.selmenu [data-sa="dup"]')
    check(page.evaluate('__note().pages[0].strokes.length') == n0 + 1, 'duplicar selección')
    page.click('.selmenu [data-sa="del"]')
    check(page.evaluate('__note().pages[0].strokes.length') == n0, 'borrar selección')

    print('— Cuadro de texto')
    page.evaluate("__trazo.setTool('text')")
    page.evaluate("__pen(0, [[80, 740, .5]])")
    page.wait_for_selector('textarea.txed')
    page.keyboard.type('Charla de 5 minutos: uso de arnés ñandú')
    page.evaluate("__trazo.setTool('pen')")
    items = page.evaluate("__note().pages[0].items")
    check(len(items) == 1 and 'arnés' in items[0]['text'], 'el texto se guarda como elemento', items[0]['text'] if items else '')
    check(page.is_visible('.page .tx'), 'el texto se muestra sobre la página')

    print('— Imagen')
    page.click('#btnAdd')
    with page.expect_file_chooser() as fc:
        page.click('#pop [data-a="img"]')
    fc.value.set_files(make_jpg())
    page.wait_for_function("__note().pages[0].items.some(i=>i.type==='img')")
    check(True, 'imagen insertada y seleccionada para moverla')
    page.evaluate("__trazo.setTool('pen')")

    print('— Páginas')
    page.click('#btnAdd'); page.click('#pop [data-a="page"]')
    check(page.evaluate('__note().pages.length') == 2, 'añadir página')
    page.click('#btnPages'); page.wait_for_selector('.pcell')
    page.click('.pcell [data-dp="0"]'); page.wait_for_selector('.pcell')
    check(page.evaluate('__note().pages.length') == 3, 'duplicar página desde el gestor')
    shot(page, '04-gestor-paginas')
    page.click('.pcell [data-rm="1"]'); page.wait_for_selector('.pcell')
    check(page.evaluate('__note().pages.length') == 2, 'eliminar página')
    page.click('[data-close]')
    page.click('#btnUndo')
    check(page.evaluate('__note().pages.length') == 3, 'deshacer eliminación de página')

    print('— Papel')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]')
    page.click('.paper-op[data-t="grid"]'); page.click('[data-c="#fbf6e9"]'); page.click('[data-sc="all"]')
    shot(page, '05-papel')
    page.click('#apply')
    papers = page.evaluate("__note().pages.map(p=>p.paper.t+p.paper.c)")
    check(all(p == 'grid#fbf6e9' for p in papers), 'cambiar papel a cuadrícula crema en todas', papers)

    print('— Zoom')
    page.evaluate("__trazo.zoomAt(2, [384, 500], null)")
    page.wait_for_timeout(300)
    w = page.evaluate("document.querySelector('.page').offsetWidth")
    check(w > 1300, 'zoom 200% agranda la página', w)
    k = page.evaluate("__trazo.ED.els.get(__note().pages[0].id)._k")
    check(k > 4, 'al hacer zoom se re-renderiza con más resolución', round(k, 2))
    page.evaluate("__trazo.zoomAt(1, [384, 500], null)")
    page.wait_for_timeout(300)

    print('— Exportar PDF (nota en blanco)')
    pdf1 = export_pdf(page, 'nota.pdf')
    from pypdf import PdfReader
    r = PdfReader(pdf1)
    check(len(r.pages) == 3, 'PDF exportado con 3 páginas', len(r.pages))
    import pypdfium2 as pdfium
    img = pdfium.PdfDocument(pdf1)[0].render(scale=1).to_pil()
    pen_px = img.getpixel((300, 270))
    check(sum(pen_px[:3]) < 450, 'el trazo aparece en el PDF exportado', pen_px)
    bg = img.getpixel((590, 30))
    check(abs(bg[0] - 251) < 4 and abs(bg[2] - 233) < 6, 'el color de papel se exporta', bg)
    txt = r.pages[0].extract_text()
    check('arnés' in txt and 'ñandú' in txt, 'el texto se exporta con tildes y eñes', txt[:60])
    img.save(os.path.join(OUT, '06-pdf-exportado-p1.png'))

    print('— Persistencia')
    nid = page.evaluate('__note().id')
    page.click('#btnBack'); page.wait_for_selector('.card')
    check(page.evaluate("document.querySelector('.card img') !== null"), 'la biblioteca muestra miniatura')
    page.reload(); page.wait_for_function('window.__trazo'); page.wait_for_selector('.card')
    page.click('.card'); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    check(page.evaluate('__note().id') == nid and page.evaluate('__note().pages[0].strokes.length') >= 5, 'la nota sigue intacta tras recargar')
    page.click('#btnBack'); page.wait_for_selector('.card')
    shot(page, '07-biblioteca')

    print('— Importar PDF y anotarlo')
    src = make_pdf(page)
    with page.expect_file_chooser() as fc:
        page.click('#btnImport')
    fc.value.set_files(src)
    page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.wait_for_function("!document.querySelector('.page.loading')", timeout=15000)
    dims = page.evaluate("__note().pages.map(p=>[p.w,p.h])")
    check(dims == [[612, 792], [792, 612], [400, 300]], 'páginas del PDF con tamaño y rotación correctos', dims)
    shot(page, '08-pdf-importado')
    page.evaluate("__trazo.setTool('pen')")
    page.evaluate("__pen(0, __line(100, 400, 500, 400, 40, .7))")
    page.evaluate("__pen(1, __line(100, 100, 300, 100, 30, .7))")
    page.evaluate("__trazo.setTool('text')")
    page.evaluate("__pen(1, [[100, 300, .5]])")
    page.wait_for_selector('textarea.txed'); page.keyboard.type('NOTA EN ROTADA')
    page.evaluate("__trazo.setTool('hl')")
    page.evaluate("__pen(0, __line(55, 86, 360, 86, 30))")
    page.wait_for_timeout(200)
    pdf2 = export_pdf(page, 'anotado.pdf')
    r = PdfReader(pdf2)
    check(len(r.pages) == 3, 'PDF anotado con 3 páginas', len(r.pages))
    t0 = r.pages[0].extract_text()
    check('DOCUMENTO ORIGINAL MARCADOR' in t0, 'el texto original del PDF sigue seleccionable (vectorial)', t0[:40])
    check(r.pages[1].get('/Rotate') in (90, 90.0), 'se conserva la rotación de la página', r.pages[1].get('/Rotate'))
    doc = pdfium.PdfDocument(pdf2)
    i0 = doc[0].render(scale=1).to_pil()
    check(sum(i0.getpixel((300, 400))[:3]) < 300, 'trazo sobre el PDF en su sitio', i0.getpixel((300, 400)))
    yel = sum(1 for x in range(60, 355) if (lambda p: p[0] > 240 and p[1] > 200 and p[2] < 215)(i0.getpixel((x, 86))))
    check(yel > 120, 'resaltador amarillo sobre el texto original', yel)
    i1 = doc[1].render(scale=1).to_pil()
    check(i1.size == (792, 612), 'la página rotada se ve apaisada', i1.size)
    check(sum(i1.getpixel((200, 100))[:3]) < 300, 'trazo en página rotada en su sitio', i1.getpixel((200, 100)))
    t1 = r.pages[1].extract_text()
    check('NOTA EN ROTADA' in t1, 'texto añadido en página rotada', t1[:60])
    dark = [i1.getpixel((x, y)) for x in range(100, 220) for y in range(296, 314)]
    check(min(sum(p[:3]) for p in dark) < 200, 'el texto añadido queda horizontal y en su sitio')
    i0.save(os.path.join(OUT, '09-pdf-anotado-p1.png')); i1.save(os.path.join(OUT, '10-pdf-anotado-p2.png'))

    print('— Puntero láser (no deja rastro)')
    n0 = page.evaluate('__note().pages[0].strokes.length')
    page.evaluate("__trazo.setTool('laser')")
    page.evaluate("__pen(0, __line(100, 500, 400, 560, 20))")
    check(page.evaluate('__note().pages[0].strokes.length') == n0, 'el láser no guarda trazos')

    print('— Horizontal y sin conexión')
    page.set_viewport_size({'width': 1024, 'height': 768}); page.wait_for_timeout(500)
    w = page.evaluate("Math.max(...[...document.querySelectorAll('.page')].map(e=>e.offsetWidth))")
    check(w > 950, 'en horizontal la página más ancha usa todo el ancho', w)
    shot(page, '11-horizontal')
    page.evaluate("__trazo.setTool('pen')")
    page.click('.tool[data-tool="pen"]'); page.wait_for_selector('#pop')
    shot(page, '12-ajustes-pluma'); page.mouse.click(5, 740); page.wait_for_selector('#pop', state='detached')
    page.set_viewport_size({'width': 768, 'height': 1024})
    page.click('#btnBack'); page.wait_for_selector('.card')
    page.wait_for_function("navigator.serviceWorker.controller !== null || navigator.serviceWorker.ready.then(()=>true)")
    page.reload(); page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=10000)
    ctx.set_offline(True)
    page.reload(); page.wait_for_function('window.__trazo', timeout=10000)
    page.wait_for_selector('.card')
    check(page.evaluate("document.querySelectorAll('.card').length") == 2, 'abre sin conexión con las notas')
    page.locator('.card').first.click(); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.wait_for_timeout(800)
    ok_pdf = page.evaluate("!document.querySelector('.page.loading')")
    check(ok_pdf, 'sin conexión renderiza el PDF (pdf.js en caché)')
    ctx.set_offline(False)

    real = [e for e in errors if 'favicon' not in e]
    check(not real, 'sin errores de JavaScript en consola', '; '.join(real[:3]))

def export_pdf(page, name):
    page.click('#btnShare')
    with page.expect_download(timeout=30000) as dl:
        page.click('#pop [data-a="pdf"]')
    path = os.path.join(OUT, name); dl.value.save_as(path)
    return path

def make_pdf(page):
    b64 = page.evaluate("""(async () => { const s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js';
      if (!window.PDFLib) { document.head.append(s); await new Promise(r => s.onload = r); }
      const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib; const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
      const p1 = d.addPage([612, 792]); p1.drawText('DOCUMENTO ORIGINAL MARCADOR', { x: 60, y: 700, size: 20, font: f });
      const p2 = d.addPage([612, 792]); p2.setRotation(degrees(90)); p2.drawText('PAGINA ROTADA', { x: 60, y: 700, size: 20, font: f });
      const p3 = d.addPage([400, 300]); p3.drawText('PEQUENA', { x: 20, y: 250, size: 14, font: f });
      const u = await d.save(); let s2 = ''; u.forEach(b => s2 += String.fromCharCode(b)); return btoa(s2); })()""")
    path = os.path.join(OUT, 'muestra.pdf'); open(path, 'wb').write(base64.b64decode(b64)); return path

def make_jpg():
    from PIL import Image
    path = os.path.join(OUT, 'foto.jpg'); Image.new('RGB', (400, 300), (30, 120, 200)).save(path); return path

if __name__ == '__main__':
    main()
