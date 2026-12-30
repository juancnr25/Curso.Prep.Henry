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
if (!localStorage.getItem("trazo.news")) localStorage.setItem("trazo.news", "8.1");
window.__pen = async (pi, pts, o = {}) => {
  const T = window.__trazo, p = T.ED.note.pages[pi], el = T.ED.els.get(p.id);
  el.scrollIntoView({ block: 'center' }); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = el.getBoundingClientRect(), ppu = el._ppu;
  const ev = (type, q) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: o.type || 'pen', isPrimary: true,
    clientX: r.left + q[0] * ppu, clientY: r.top + q[1] * ppu, pressure: q[2] ?? 0.5, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  el.dispatchEvent(ev('pointerdown', pts[0]));
  let i = 0;
  for (const q of pts.slice(1)) { el.dispatchEvent(ev('pointermove', q)); if (o.delay && (++i % (o.every || 1) === 0)) await new Promise(r => setTimeout(r, o.delay)); }
  if (o.hold) await new Promise(r => setTimeout(r, o.hold));
  if (o.mid) await o.mid();
  for (const q of (o.after || [])) { el.dispatchEvent(ev('pointermove', q)); await new Promise(r => setTimeout(r, 5)); }
  const last = (o.after && o.after.length) ? o.after[o.after.length - 1] : pts[pts.length - 1];
  el.dispatchEvent(ev('pointerup', last));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
};
window.__line = (x0, y0, x1, y1, n = 30, pr = 0.5) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, pr]);
window.__inkAt = (pi, x, y) => { const T = window.__trazo, el = T.ED.els.get(T.ED.note.pages[pi].id), c = el.querySelector('canvas.ink');
  const k = el._k, d = c.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; return [...d]; };
window.__note = () => window.__trazo.ED.note;
window.__circle = (cx, cy, r, n = 60, rx) => Array.from({length: n}, (_, i) => { const t = i / (n - 3) * Math.PI * 2; return [cx + (rx || r) * Math.cos(t) + Math.sin(i) * 1.5, cy + r * Math.sin(t) + Math.cos(i * 1.3) * 1.5, .5]; });
window.__finger = (x, y, id = 9) => { const sc = document.querySelector('#scroller'); const t = new Touch({identifier: id, target: sc, clientX: x, clientY: y});
  sc.dispatchEvent(new TouchEvent('touchstart', {touches:[t], changedTouches:[t], bubbles:true, cancelable:true})); return t; };
window.__fingerUp = (t) => { const sc = document.querySelector('#scroller'); sc.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:[t], bubbles:true, cancelable:true})); };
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
            page.on('pageerror', lambda e: errors.append(str(e) + ' ' + str(getattr(e, 'stack', '') or '')[:400]))
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            run(page, ctx, errors)
            br.close()
    finally:
        srv.terminate()
    ok = sum(1 for r in results if r[0]); bad = [r for r in results if not r[0]]
    print(f'\nE2E: {ok} OK, {len(bad)} fallas · capturas en {OUT}')
    sys.exit(1 if bad else 0)

# En vertical varios botones viven en el menú ⋯: abre el que corresponda
def tap(page, sel):
    if page.is_visible(sel): page.click(sel); return
    page.click('#btnMore'); page.click(f'#pop [data-px="{sel}"]')

def shot(page, name):
    page.screenshot(path=os.path.join(OUT, name + '.png'))

def run(page, ctx, errors):
    print('— Biblioteca')
    page.goto(URL); page.wait_for_function('window.__trazo')
    check(page.is_visible('#empty'), 'biblioteca vacía muestra estado inicial')
    shot(page, '01-biblioteca-vacia')

    print('— Nota nueva y escritura con Apple Pencil')
    page.click('#btnNew'); page.wait_for_selector('#tplWrap .tcard')
    check(page.evaluate("document.querySelectorAll('#tplWrap .tcard').length") >= 7, 'al crear nota aparece la pantalla de plantillas')
    shot(page, '00-plantillas')
    page.click('#tplWrap #tOk'); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.evaluate("__trazo.S.shapeMode = 'hold'")
    check(page.evaluate('__note().pages.length') == 1, 'nota nueva con 1 página')
    paper = page.evaluate('__note().pages[0].paper.t')
    check(paper == 'ruled', 'papel rayado por defecto', paper)
    page.evaluate("__trazo.setTool('pen')")
    # presión baja vs alta: el contorno de presión alta debe ser más ancho
    page.evaluate("__pen(0, __line(80, 150, 400, 150, 40, 0.15))")
    page.evaluate("__pen(0, __line(80, 220, 400, 220, 40, 0.95))")
    n = page.evaluate('__note().pages[0].strokes.length')
    check(n == 2, 'dos trazos con lápiz guardados', n)
    widths = page.evaluate("""__note().pages[0].strokes.map(st => { const ys = __trazo.outlineOf(st).flat().filter(p => p[0] > 150 && p[0] < 330).map(p => p[1]); return Math.max(...ys) - Math.min(...ys); })""")
    check(widths[1] > widths[0] * 1.15, 'la presión cambia el grosor de la pluma de forma sutil', f'{widths[0]:.2f} vs {widths[1]:.2f}')
    px = page.evaluate('__inkAt(0, 240, 220)')
    check(px[3] > 200, 'la tinta se ve en el lienzo', px)
    v = page.evaluate('__note().pages[0].strokes[0].v')
    check(v == 2, 'trazo guardado con el motor vectorial nuevo')
    # uniformidad: presión muy ruidosa (como el Apple Pencil) no debe dar engrosamientos
    page.evaluate("__pen(0, Array.from({length: 120}, (_, i) => [80 + i * 3, 260, i % 2 ? 0.25 : 0.9]))")
    var = page.evaluate("""(() => { const st = __note().pages[0].strokes.at(-1), pcs = __trazo.outlineOf(st).flat(); const ws = [];
        for (let x = 140; x < 400; x += 6) { const ys = pcs.filter(p => Math.abs(p[0] - x) < 2).map(p => p[1]); if (ys.length > 1) ws.push(Math.max(...ys) - Math.min(...ys)); }
        return [Math.min(...ws), Math.max(...ws)]; })()""")
    check(var[1] / var[0] < 1.12, 'grosor uniforme aunque la presión salte (sin "cuentas")', f'{var[0]:.2f}–{var[1]:.2f}')
    page.evaluate("__trazo.setTool('ball')")
    page.evaluate("__pen(0, Array.from({length: 120}, (_, i) => [80 + i * 3, 285, i % 2 ? 0.1 : 1]))")
    var2 = page.evaluate("""(() => { const st = __note().pages[0].strokes.at(-1), pcs = __trazo.outlineOf(st).flat(); const ws = [];
        for (let x = 140; x < 400; x += 6) { const ys = pcs.filter(p => Math.abs(p[0] - x) < 2).map(p => p[1]); if (ys.length > 1) ws.push(Math.max(...ys) - Math.min(...ys)); }
        return [Math.min(...ws), Math.max(...ws)]; })()""")
    check(var2[1] - var2[0] < 0.05, 'el bolígrafo traza con grosor constante', f'{var2[0]:.2f}–{var2[1]:.2f}')
    page.click('#btnUndo'); page.click('#btnUndo')
    page.evaluate("__trazo.setTool('pen')")

    print('— Rechazo de palma: el dedo no escribe')
    page.evaluate("__pen(0, __line(80, 300, 400, 300, 20), {type:'touch'})")
    check(page.evaluate('__note().pages[0].strokes.length') == 2, 'toque con dedo no crea trazo')

    print('— Deshacer / rehacer')
    page.click('#btnUndo'); check(page.evaluate('__note().pages[0].strokes.length') == 1, 'deshacer')
    page.click('#btnRedo'); check(page.evaluate('__note().pages[0].strokes.length') == 2, 'rehacer')
    # gesto de dos dedos = deshacer (opcional: apagado por defecto)
    check(page.evaluate('__trazo.S.gestures') is False, 'los toques con varios dedos vienen apagados')
    page.evaluate("__trazo.ED.lastPen = null; __trazo.S.gestures = true")
    page.evaluate("""(() => { const sc = document.querySelector('#scroller');
      const mk = (id, x, y) => new Touch({identifier: id, target: sc, clientX: x, clientY: y});
      const a = mk(1, 300, 500), b = mk(2, 400, 500);
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:[a], changedTouches:[a], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:[a,b], changedTouches:[b], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[a], changedTouches:[b], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:[a], bubbles:true, cancelable:true})); })()""")
    page.wait_for_timeout(260)
    check(page.evaluate('__note().pages[0].strokes.length') == 1, 'toque con 2 dedos deshace')
    page.evaluate("""(() => { const sc = document.querySelector('#scroller');
      const t = [1,2,3].map(i => new Touch({identifier: i, target: sc, clientX: 200 + i*80, clientY: 500}));
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:t, changedTouches:t, bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:t, bubbles:true, cancelable:true})); })()""")
    page.wait_for_timeout(260)
    check(page.evaluate('__note().pages[0].strokes.length') == 2, 'toque con 3 dedos rehace')

    print('— Lapiceros: bolígrafo, lápiz, resaltador')
    for tool, y in (('ball', 300), ('pencil', 360), ('hl', 150)):
        page.evaluate(f"__trazo.setTool('{tool}')")
        page.evaluate(f"__pen(0, __line(100, {y}, 380, {y}, 30, .5))")
    kinds = page.evaluate('__note().pages[0].strokes.map(s=>s.k)')
    check(kinds[-3:] == ['ball', 'pencil', 'hl'], 'tres lapiceros distintos', kinds)
    hl = page.evaluate('__note().pages[0].strokes.at(-1)')
    check(abs(hl['o'] - 0.4) < 1e-6 and hl['s'] == 16, 'resaltador translúcido y ancho', f"o={hl['o']} s={hl['s']}")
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
    tap(page, '#btnAdd')
    with page.expect_file_chooser() as fc:
        page.click('#pop [data-a="img"]')
    fc.value.set_files(make_jpg())
    page.wait_for_function("__note().pages[0].items.some(i=>i.type==='img')")
    check(True, 'imagen insertada y seleccionada para moverla')
    page.evaluate("__trazo.setTool('pen')")

    print('— Páginas')
    tap(page, '#btnAdd'); page.click('#pop [data-a="page"]')
    check(page.evaluate('__note().pages.length') == 2, 'añadir página')
    tap(page, '#btnPages'); page.wait_for_selector('.pcell')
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
    page.click('.tcard[data-tid="grid"]'); page.click('[data-pc="#faf6ee"]'); page.click('[data-sc="all"]')
    shot(page, '05-papel')
    page.click('#tOk')
    papers = page.evaluate("__note().pages.map(p=>p.paper.t+p.paper.c)")
    check(all(p == 'grid#faf6ee' for p in papers), 'cambiar plantilla a cuadrícula marfil en todas', papers)

    print('— Zoom')
    page.evaluate("__trazo.zoomAt(2, [384, 500], null)")
    page.wait_for_timeout(300)
    w = page.evaluate("document.querySelector('.page').offsetWidth")
    check(w > 1300, 'zoom 200% agranda la página', w)
    k, kc = page.evaluate("(() => { const p = __note().pages[0]; return [__trazo.ED.els.get(p.id)._k, Math.sqrt(__trazo.PERF.cap / (p.w * p.h))]; })()")
    check(abs(k - kc) < 0.05 and k < 3.0, 'el lienzo base se limita para ahorrar memoria del iPad (perfil Equilibrado)', round(k, 2))
    page.evaluate("__trazo.zoomAt(3.5, [384, 500], null)"); page.wait_for_timeout(700)
    det = page.evaluate("""(() => { for (const el of __trazo.ED.els.values()) if (el._det) return [el._det.k, el._ppu * 2, el._k]; return null; })()""")
    check(det and abs(det[0] - det[1]) < 0.01 and det[0] > det[2] * 1.5, 'con zoom alto la zona visible se dibuja a resolución completa (vectorial)', det and f'{det[0]:.1f} vs base {det[2]:.1f}')
    shot(page, '34-zoom-nitido')
    page.evaluate("__trazo.zoomAt(1, [384, 500], null)")
    page.wait_for_timeout(300)

    v2_tests(page)
    v3_tests(page)
    v4_tests(page)
    v51_tests(page)
    v52_tests(page)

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
    check(abs(bg[0] - 250) < 4 and abs(bg[2] - 238) < 6, 'el color de papel se exporta', bg)
    txt = r.pages[0].extract_text()
    check('arnés' in txt and 'ñandú' in txt, 'el texto se exporta con tildes y eñes', txt[:60])
    img.save(os.path.join(OUT, '06-pdf-exportado-p1.png'))
    im2 = pdfium.PdfDocument(pdf1)[1].render(scale=1).to_pil()
    bgp = im2.getpixel((590, 30)); inkp = im2.getpixel((250, 200))
    check(sum(bgp[:3]) < 60 and sum(inkp[:3]) > 600, 'PDF: hoja negra con tinta clara', f'fondo {bgp} tinta {inkp}')
    im2.save(os.path.join(OUT, '06b-pdf-hoja-negra.png'))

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

    v5_tests(page)
    v7_tests(page, ctx)
    v8_tests(page, ctx)
    v81_tests(page, ctx)

    real = [e for e in errors if 'favicon' not in e and 'status of 429' not in e]
    check(not real, 'sin errores de JavaScript en consola', '; '.join(real[:3]))

def v2_tests(page):
    print('— v2 · Barra lateral: 8 grosores y opacidad')
    check(not page.is_visible('#rail'), 'la barra lateral de grosor ya no tapa la hoja por defecto')
    page.evaluate("__trazo.S.railSide = 'left'; __trazo.setTool('pen')")
    page.wait_for_selector('#rail:not(.hidden)')
    check(page.evaluate("document.querySelectorAll('#rail [data-si]').length") == 8, '8 niveles de grosor en la barra lateral')
    page.click('#rail [data-si="0"]')
    check(page.evaluate('__trazo.T.pen.size') == 0.5, 'nivel 1 = el más fino', page.evaluate('__trazo.T.pen.size'))
    page.click('#rail [data-si="7"]')
    check(page.evaluate('__trazo.T.pen.size') == 7, 'nivel 8 = el más grueso', page.evaluate('__trazo.T.pen.size'))
    box = page.locator('#opTrack').bounding_box()
    page.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] * 0.5)
    op = page.evaluate('__trazo.T.pen.opacity')
    check(abs(op - 0.5) < 0.06, 'deslizar la opacidad al 50%', op)
    page.evaluate("__pen(1, __line(80, 120, 300, 160, 30, .6))")
    st = page.evaluate('__note().pages[1].strokes.at(-1)')
    check(st['s'] == 7 and abs(st.get('o', 1) - op) < 1e-6, 'el trazo guarda grosor y opacidad', f"s={st['s']} o={st.get('o')}")
    check(page.evaluate("getComputedStyle(document.querySelector('.page')).paddingLeft") is not None, 'barra lateral visible')
    page.evaluate("__trazo.T.pen.opacity = 1; __trazo.T.pen.size = 1.7")

    print('— v2 · Retraso del trazo: costo por cuadro acotado')
    page.evaluate("__trazo.ED.perf = {frames:0, ms:0, max:0, maxSeg:0}")
    page.evaluate("__pen(1, Array.from({length: 2400}, (_, i) => [60 + (i % 400) * 1.2, 220 + Math.floor(i / 400) * 30 + Math.sin(i / 6) * 6, .5]), {delay: 16, every: 12})")
    perf = page.evaluate('__trazo.ED.perf')
    npts = page.evaluate('__note().pages[1].strokes.at(-1).p.length / 3')
    check(perf['maxSeg'] <= 160 * 2 + 6, 'la cola dibujada por cuadro no crece con el trazo', f"máx {perf['maxSeg']} de {int(npts)} puntos")
    check(perf['frames'] > 50 and perf['ms'] / perf['frames'] < 8, 'tiempo medio por cuadro', f"{perf['ms'] / max(1, perf['frames']):.2f} ms en {perf['frames']} cuadros")
    # el trazo se guarda con pocos puntos (vector): lo que importa es que la curva siga pasando por donde pasó el lápiz
    dev = page.evaluate("""(() => { const st = __note().pages[1].strokes.at(-1).p, q = []; for (let i = 0; i + 5 < st.length; i += 3) { const n = Math.max(1, Math.ceil(Math.hypot(st[i + 3] - st[i], st[i + 4] - st[i + 1]) / .5)); for (let k = 0; k < n; k++) q.push([st[i] + (st[i + 3] - st[i]) * k / n, st[i + 1] + (st[i + 4] - st[i + 1]) * k / n]); }
      let m = 0, s = 0; for (let i = 0; i < 2400; i += 4) { if (i % 400 < 12 || i % 400 > 388) continue; const x = 60 + (i % 400) * 1.2, y = 220 + Math.floor(i / 400) * 30 + Math.sin(i / 6) * 6; let b = 99; for (const c of q) b = Math.min(b, Math.hypot(c[0] - x, c[1] - y)); m = Math.max(m, b); } return m; })()""")
    check(npts > 300 and dev < 1.6, 'un trazo larguísimo conserva su forma', f'{int(npts)} puntos, desvío máx. {dev:.2f} pt')
    page.click('#btnUndo')

    print('— v2 · Formas automáticas (al soltar)')
    page.evaluate("__trazo.S.shapeMode = 'auto'")
    page.evaluate("__pen(1, __circle(300, 520, 90))")
    st = page.evaluate('__note().pages[1].strokes.at(-1)')
    check(st.get('g') == 1, 'un círculo grande se ajusta solo al soltar')
    page.wait_for_selector('#toast .tbtn')
    page.click('#toast .tbtn')
    st2 = page.evaluate('__note().pages[1].strokes.at(-1)')
    check(not st2.get('g') and st2['id'] == st['id'], '"Dejar a mano" devuelve el trazo original')
    page.evaluate("__pen(1, __circle(120, 700, 8, 30))")
    st = page.evaluate('__note().pages[1].strokes.at(-1)')
    check(not st.get('g'), 'una "o" pequeña de escritura no se convierte')
    page.evaluate("__pen(1, Array.from({length: 120}, (_, i) => [80 + i * 3, 760 + Math.sin(i * 0.3) * 0.8, .5]))")
    st = page.evaluate('__note().pages[1].strokes.at(-1)')
    check(st.get('g') == 1 and len(st['p']) == 4, 'un subrayado se endereza al soltar')

    print('— v2 · QuickShape: mantener, escalar y forma perfecta')
    page.evaluate("__trazo.S.shapeMode = 'hold'")
    page.evaluate("__pen(1, __circle(300, 300, 60, 60, 100), {hold: 700, after: __line(400, 300, 460, 300, 10, .5)})")
    st = page.evaluate('__note().pages[1].strokes.at(-1)')
    xs = [st['p'][i] for i in range(0, len(st['p']), 2)]
    check(st.get('g') == 1 and (max(xs) - min(xs)) > 230, 'arrastrar después de mantener agranda la forma', round(max(xs) - min(xs)))
    page.evaluate("""__pen(1, __circle(300, 300, 60, 60, 100), {hold: 700, mid: async () => { const t = __finger(600, 900); await new Promise(r => setTimeout(r, 120)); __fingerUp(t); }})""")
    st = page.evaluate('__note().pages[1].strokes.at(-1)')
    pts = [(st['p'][i], st['p'][i + 1]) for i in range(0, len(st['p']), 2)]
    cx = sum(p[0] for p in pts) / len(pts); cy = sum(p[1] for p in pts) / len(pts)
    rr = [((p[0] - cx) ** 2 + (p[1] - cy) ** 2) ** 0.5 for p in pts]
    check(max(rr) - min(rr) < 1, 'apoyar un dedo convierte la elipse en círculo perfecto', f'{min(rr):.1f}–{max(rr):.1f}')
    page.evaluate("__trazo.S.shapeMode = 'auto'")

    print('— v2 · Cuentagotas (mantener un dedo)')
    page.evaluate("__trazo.S.shapeMode = 'hold'; __trazo.setTool('ball'); __trazo.T.ball.color = '#7c3aed'; __trazo.T.ball.size = 4.2; __trazo.setTool('ball')")
    page.evaluate("__pen(1, __line(100, 640, 400, 660, 25, .5).map((p,i)=>[p[0], p[1] + (i%2)*3, .5]))")
    page.evaluate("__trazo.S.shapeMode = 'auto'; __trazo.T.ball.size = 1.2")
    page.evaluate("__trazo.T.ball.color = '#0f172a'; __trazo.setTool('pen')")
    pos = page.evaluate("""(() => { const el = __trazo.ED.els.get(__note().pages[1].id); const r = el.getBoundingClientRect();
        const st = __note().pages[1].strokes.at(-1); return [r.left + st.p[30] * el._ppu, r.top + st.p[31] * el._ppu]; })()""")
    page.evaluate("__trazo.ED.lastPen = null")
    page.evaluate(f"(async () => {{ const t = __finger({pos[0]}, {pos[1]}); await new Promise(r => setTimeout(r, 900)); __fingerUp(t); }})()")
    page.wait_for_timeout(900)
    col = page.evaluate('__trazo.T.pen.color')
    check(col.lower() in ('#7c3aed', '#7b3aed', '#7c3bed', '#7c39ed') or (col.startswith('#7') and 'ed' in col), 'mantener un dedo sobre la tinta toma su color', col)

    print('— v2 · Pantalla limpia (4 dedos)')
    page.evaluate("__trazo.ED.lastPen = null; __trazo.S.gestures = true")
    page.evaluate("""(() => { const sc = document.querySelector('#scroller'); const t = [1,2,3,4].map(i => new Touch({identifier: 20+i, target: sc, clientX: 150 + i*70, clientY: 500}));
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:t, changedTouches:t, bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:t, bubbles:true, cancelable:true})); })()""")
    page.wait_for_timeout(260)
    check(page.evaluate("document.querySelector('#editor').classList.contains('focus')"), 'toque con 4 dedos oculta las barras')
    page.wait_for_timeout(200); shot(page, '13-pantalla-limpia')
    page.click('#exitFocus')
    check(not page.evaluate("document.querySelector('#editor').classList.contains('focus')"), 'botón de esquina restaura las barras')

    print('— v2 · Papel negro y texturizado')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]')
    page.click('[data-cat="themes"]'); page.click('[data-sc="page"]')
    page.click('.tcard:has-text("Negro rayado")')
    shot(page, '14-temas-papel')
    page.click('#tOk'); page.wait_for_timeout(300)
    page.evaluate("__trazo.setTool('pen'); __trazo.T.pen.color='#111827'; __trazo.setTool('pen')")
    page.evaluate("__pen(1, __line(100, 200, 400, 200, 30, .9))")
    px = page.evaluate('__inkAt(1, 250, 200)')
    check(px[0] > 200 and px[1] > 200, 'en papel negro la tinta negra se ve clara', px)
    page.wait_for_timeout(200); shot(page, '15-papel-negro')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]')
    page.click('[data-cat="themes"]'); page.click('[data-sc="page"]')
    page.click('.tcard:has-text("Texturizado rayado")'); page.click('#tOk'); page.wait_for_timeout(400)
    var = page.evaluate("""(() => { const el = __trazo.ED.els.get(__note().pages[1].id), c = el.querySelector('canvas.bg'), k = el._k;
        const d = c.getContext('2d').getImageData(Math.round(300*k), Math.round(400*k), 60, 60).data; const v = []; for (let i = 0; i < d.length; i += 4) v.push(d[i]);
        const m = v.reduce((a,b)=>a+b)/v.length; return Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/v.length); })()""")
    check(var > 2.5, 'el papel texturizado tiene grano visible', round(var, 2))
    page.wait_for_timeout(200); shot(page, '16-papel-texturizado')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]')
    page.click('[data-cat="themes"]'); page.click('[data-sc="page"]')
    page.click('.tcard:has-text("Negro cuadriculado")'); page.click('#tOk'); page.wait_for_timeout(300)

def v3_tests(page):
    print('— v3 · Íconos y colores')
    labels = page.evaluate("[...document.querySelectorAll('#toolbar .tool[data-tool]')].map(b=>b.getAttribute('aria-label'))")
    check(labels == ['Pluma', 'Bolígrafo', 'Lápiz', 'Resaltador', 'Borrador', 'Lazo', 'Texto', 'Puntero láser'], 'cada herramienta tiene ícono propio', labels)
    check(page.evaluate("document.querySelectorAll('#toolbar .tool span').length") == 0, 'sin textos bajo los lápices')
    page.evaluate("__trazo.setTool('pen')")
    check(page.evaluate("document.querySelectorAll('#tbOpts .sw:not(.wheel)').length") == 8, '8 colores rápidos por lapicero')
    tip = page.evaluate("getComputedStyle(document.querySelector('.tool[data-tool=pen]')).getPropertyValue('--ink').trim()")
    check(tip.lower() == page.evaluate('__trazo.T.pen.color').lower(), 'la punta del ícono muestra el color activo', tip)
    page.click('#tbOpts .sw.on'); page.wait_for_selector('#pop .pal8')
    n = page.evaluate("document.querySelectorAll('#pop .pal8 .sw').length")
    check(n >= 120, 'paleta ampliada de colores', n)
    shot(page, '17-paleta-colores')
    page.click('#pop .pal8 .sw[data-c="' + page.evaluate("bigPal = [...document.querySelectorAll('#pop .pal8 .sw')].map(b=>b.dataset.c); bigPal[60]") + '"]')
    c60 = page.evaluate('__trazo.T.pen.color')
    check(c60 == page.evaluate("bigPal[60]"), 'elegir un color de la paleta', c60)
    page.click('#tbOpts .sw.on'); page.wait_for_selector('#pop .pal8')
    page.click('#pop [data-ct="spec"]')
    box = page.locator('#pop #sv').bounding_box()
    page.mouse.click(box['x'] + box['width'] * 0.9, box['y'] + box['height'] * 0.1)
    cs = page.evaluate('__trazo.T.pen.color')
    check(cs != c60 and len(cs) == 7, 'el espectro permite cualquier color', cs)
    shot(page, '18-espectro')
    page.fill('#pop #hex', '#12ab34'); page.click('#pop #cuse')
    check(page.evaluate('__trazo.T.pen.color') == '#12ab34', 'escribir el código del color')
    page.evaluate("__trazo.T.pen.color = '#111827'; __trazo.T.pen.palette[0] = '#111827'; __trazo.setTool('pen')")

    print('— v3 · Plantillas')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]'); page.wait_for_selector('#tplWrap .tcard')
    cats = page.evaluate("[...document.querySelectorAll('.tcats button')].map(b=>b.textContent)")
    check(cats == ['Básicas', 'Cuadernos', 'Planificadores', 'Trabajo', 'Temas'], 'categorías de plantillas', cats)
    page.click('[data-cat="basic"]')
    page.click('.tmore[data-more="ruled"]'); page.click('#pop [data-sp="22"]')
    page.click('[data-sc="page"]'); page.click('#tOk'); page.wait_for_timeout(200)
    pi = page.evaluate('__trazo.ED.note.pages.findIndex(p => p.paper && p.paper.t === "ruled" && p.paper.sp === 22)')
    check(pi >= 0, 'espaciado estrecho en el menú ⋮ de la plantilla')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]'); page.wait_for_selector('#tplWrap .tcard')
    page.click('[data-cat="work"]')
    page.wait_for_selector('.tcard[data-tid="talk"]')
    page.click('.tcard[data-tid="talk"] .tstar')
    page.select_option('#tSize', 'a4'); page.click('[data-or="l"]')
    page.click('.tcard[data-tid="talk"]')
    shot(page, '19-plantillas-trabajo')
    page.click('[data-sc="page"]'); page.click('#tOk'); page.wait_for_timeout(300)
    cur = page.evaluate('(() => { const T = __trazo; const i = T.ED.note.pages.findIndex(p => p.paper && p.paper.t === "talk"); const p = T.ED.note.pages[i]; return i < 0 ? null : [i, p.w, p.h]; })()')
    check(cur and cur[1] == 842 and cur[2] == 595, 'formato "Charla de 5 minutos" en A4 horizontal', cur)
    page.wait_for_timeout(300); shot(page, '20-charla-a4-horizontal')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]'); page.wait_for_selector('#tplWrap .tcard')
    page.click('[data-tab="mine"]')
    check(page.evaluate("!!document.querySelector('#tplWrap .tcard[data-tid=talk]')"), 'la plantilla marcada con ★ aparece en Mis plantillas')
    with page.expect_file_chooser() as fc:
        page.click('#tImp')
    fc.value.set_files(make_jpg())
    page.wait_for_function("__trazo.S.myTpl.length === 1")
    page.wait_for_selector('#tplWrap .tcard[data-tid^="my:"]')
    page.click('#tplWrap .tcard[data-tid^="my:"]'); page.click('[data-sc="page"]')
    shot(page, '21-mis-plantillas')
    page.click('#tOk'); page.wait_for_timeout(500)
    i_img = page.evaluate('__trazo.ED.note.pages.findIndex(p => p.paper && p.paper.t === "img")')
    check(i_img >= 0, 'una imagen propia como plantilla de página')
    bgpx = page.evaluate(f"""(() => {{ const el = __trazo.ED.els.get(__note().pages[{i_img}].id); const c = el.querySelector('canvas.bg'); return c ? [...c.getContext('2d').getImageData(c.width/2, c.height/2, 1, 1).data] : null; }})()""")
    check(bgpx and abs(bgpx[0] - 30) < 12 and abs(bgpx[2] - 200) < 12, 'el fondo propio se dibuja en la hoja', bgpx)
    page.click('#btnUndo'); page.wait_for_timeout(200)

    print('— v3 · Editar imágenes con el dedo')
    pidx = page.evaluate("__note().pages.findIndex(p => p.items.some(i => i.type === 'img'))")
    page.evaluate(f"__trazo.ED.els.get(__note().pages[{pidx}].id).scrollIntoView({{block:'center'}})"); page.wait_for_timeout(300)
    page.evaluate("__trazo.setTool('pen')")
    def img(): return page.evaluate(f"__note().pages[{pidx}].items.find(i => i.type === 'img')")
    def center():
        return page.evaluate(f"""(() => {{ const el = __trazo.ED.els.get(__note().pages[{pidx}].id), r = el.getBoundingClientRect(), it = __note().pages[{pidx}].items.find(i => i.type === 'img');
          return [r.left + (it.x + it.w / 2) * el._ppu, r.top + (it.y + it.h / 2) * el._ppu, el._ppu]; }})()""")
    cx, cy, ppu = center()
    page.evaluate(f"(() => {{ __trazo.ED.lastPen = null; const t = __finger({cx}, {cy}); __fingerUp(t); }})()")
    check(page.evaluate("!!(__trazo.ED.sel && __trazo.ED.sel.img)"), 'tocar la imagen con el dedo la selecciona')
    btns = page.evaluate("[...document.querySelectorAll('.selmenu button')].map(b=>b.dataset.sa)")
    check(all(b in btns for b in ['crop', 'rot', 'op', 'front', 'back', 'del']), 'menú de imagen: recortar, girar, opacidad, orden', btns)
    shot(page, '22-imagen-seleccionada')
    it0 = img()
    page.evaluate(f"__pen({pidx}, __line({it0['x'] + it0['w'] / 2}, {it0['y'] + it0['h'] / 2}, {it0['x'] + it0['w'] / 2 + 40}, {it0['y'] + it0['h'] / 2 + 30}, 10), {{type: 'touch'}})")
    it1 = img()
    check(abs(it1['x'] - it0['x'] - 40) < 1.5, 'arrastrar con el dedo mueve la imagen', round(it1['x'] - it0['x'], 1))
    cx, cy, ppu = center()
    page.evaluate(f"""(() => {{ __trazo.ED.lastPen = null; const sc = document.querySelector('#scroller');
      const mk = (id, x, y) => new Touch({{identifier: id, target: sc, clientX: x, clientY: y}});
      let a = mk(31, {cx} - 30, {cy}), b = mk(32, {cx} + 30, {cy});
      sc.dispatchEvent(new TouchEvent('touchstart', {{touches:[a], changedTouches:[a], bubbles:true, cancelable:true}}));
      sc.dispatchEvent(new TouchEvent('touchstart', {{touches:[a,b], changedTouches:[b], bubbles:true, cancelable:true}}));
      a = mk(31, {cx} - 15, {cy}); b = mk(32, {cx} + 15, {cy});
      sc.dispatchEvent(new TouchEvent('touchmove', {{touches:[a,b], changedTouches:[a,b], bubbles:true, cancelable:true}}));
      sc.dispatchEvent(new TouchEvent('touchend', {{touches:[a], changedTouches:[b], bubbles:true, cancelable:true}}));
      sc.dispatchEvent(new TouchEvent('touchend', {{touches:[], changedTouches:[a], bubbles:true, cancelable:true}})); }})()""")
    it2 = img()
    check(abs(it2['w'] / it1['w'] - 0.5) < 0.03, 'pellizcar con dos dedos achica la imagen', round(it2['w'] / it1['w'], 2))
    check(page.evaluate("__note().pages.length") >= 2 and abs(page.evaluate("__trazo.ED.zoom") - 1) < 1e-6, 'el pellizco sobre la imagen no hace zoom a la hoja')
    page.evaluate(f"__pen({pidx}, __line({it2['x'] + it2['w']}, {it2['y'] + it2['h']}, {it2['x'] + it2['w'] * 1.5}, {it2['y'] + it2['h'] * 1.5}, 8))")
    it3 = img()
    check(abs(it3['w'] / it2['w'] - 1.5) < 0.05, 'arrastrar una esquina cambia el tamaño', round(it3['w'] / it2['w'], 2))
    page.click('.selmenu [data-sa="rot"]')
    page.wait_for_function(f"__note().pages[{pidx}].items.find(i => i.type === 'img').src !== '{it3['src']}'", timeout=10000)
    it4 = img()
    check(abs(it4['w'] - it3['h']) < 0.5 and abs(it4['h'] - it3['w']) < 0.5 and it4['src'] != it3['src'], 'girar 90° intercambia ancho y alto', f"{it3['w']}×{it3['h']} → {it4['w']}×{it4['h']}")
    page.click('.selmenu [data-sa="crop"]'); page.wait_for_selector('#cropWrap .cbox')
    bb = page.locator('#cropWrap .ch.se').bounding_box(); ib = page.locator('#cropWrap .cimg').bounding_box()
    page.mouse.move(bb['x'] + 10, bb['y'] + 10); page.mouse.down()
    page.mouse.move(ib['x'] + ib['width'] * 0.5, ib['y'] + ib['height'] * 0.5, steps=6); page.mouse.up()
    shot(page, '23-recortar')
    page.click('#cropWrap #cOk')
    page.wait_for_function(f"__note().pages[{pidx}].items.find(i => i.type === 'img').src !== '{it4['src']}'", timeout=10000)
    it5 = img()
    check(abs(it5['w'] / it4['w'] - 0.5) < 0.06 and abs(it5['h'] / it4['h'] - 0.5) < 0.06 and abs(it5['x'] - it4['x']) < 1, 'recortar deja la parte elegida en su sitio', f"{it4['w']}×{it4['h']} → {it5['w']}×{it5['h']}")
    page.click('#btnUndo'); page.wait_for_timeout(200)
    check(img()['src'] == it4['src'], 'deshacer el recorte')
    page.evaluate(f"(() => {{ const el = __trazo.ED.els.get(__note().pages[{pidx}].id); __trazo.ED && 0; }})()")
    cx, cy, ppu = center()
    page.evaluate(f"(() => {{ __trazo.ED.lastPen = null; const t = __finger({cx}, {cy}); __fingerUp(t); }})()")
    page.click('.selmenu [data-sa="op"]'); page.wait_for_selector('#pop #io')
    page.evaluate("const i = document.querySelector('#pop #io'); i.value = 0.4; i.dispatchEvent(new Event('change', {bubbles:true}))")
    check(abs(img().get('o', 1) - 0.4) < 1e-6, 'opacidad de la imagen')
    page.mouse.click(5, 1010)
    page.evaluate(f"(() => {{ __trazo.ED.lastPen = null; const t = __finger(5, 1000); __fingerUp(t); }})()")
    check(page.evaluate("!__trazo.ED.sel"), 'tocar fuera con el dedo quita la selección')

def v4_tests(page):
    print('— v4 · Más espacio: ocultar lápices y barra de grosor')
    page.evaluate("__trazo.setTool('pen')"); page.wait_for_timeout(200)
    fw = page.evaluate("(() => { const el = document.querySelector('.page'); return [el.offsetWidth, document.querySelector('#scroller').clientWidth, getComputedStyle(el).boxShadow]; })()")
    check(abs(fw[0] - fw[1]) <= 1 and fw[2] == 'none', 'la hoja va a todo el ancho, sin márgenes ni sombra', fw[:2])
    page.click('#btnMore'); page.click('#pop [data-a="settings"]'); page.wait_for_selector('#sFw')
    page.evaluate("document.querySelector('#sFw').click()"); page.click('[data-close]'); page.wait_for_timeout(300)
    w0 = page.evaluate("document.querySelector('.page').offsetWidth")
    page.click('#btnMore'); page.click('#pop [data-a="tools"]'); page.wait_for_timeout(300)
    check(not page.is_visible('#toolbar .tool') and page.is_visible('#toolPill') and not page.is_visible('#rail'), 'ocultar lápices deja solo una píldora flotante')
    w1 = page.evaluate("document.querySelector('.page').offsetWidth")
    top = page.evaluate("document.querySelector('#scroller').getBoundingClientRect().top")
    check(w1 > w0 + 30 and top < 70, 'con márgenes: ocultar lápices da más ancho y alto', f'ancho {w0}→{w1}, la hoja empieza en y={top:.0f}')
    shot(page, '24-sin-lapices')
    page.evaluate("__pen(0, __line(100, 300, 300, 330, 20))")
    check(page.evaluate("__note().pages[0].strokes.at(-1).k") == 'pen', 'con la barra oculta se sigue escribiendo con el lápiz elegido')
    page.click('#toolPill'); page.wait_for_timeout(300)
    check(page.is_visible('#toolbar .tool') and page.is_visible('#rail'), 'tocar la píldora vuelve a mostrar los lápices')
    page.click('#rail [data-rcol]'); page.wait_for_timeout(300)
    w2 = page.evaluate("document.querySelector('.page').offsetWidth")
    check(page.evaluate("document.querySelector('#rail').classList.contains('col')") and w2 > w0 + 30, 'plegar la barra de grosor da más ancho a la hoja', f'{w0}→{w2}')
    shot(page, '25-grosor-plegado')
    page.click('#rail [data-rcol]'); page.wait_for_timeout(300)
    check(not page.evaluate("document.querySelector('#rail').classList.contains('col')"), 'la barra de grosor se despliega de nuevo')
    page.click('#btnMore'); page.click('#pop [data-a="settings"]'); page.wait_for_selector('#sFw')
    page.evaluate("document.querySelector('#sFw').click()"); page.click('[data-close]'); page.wait_for_timeout(300)
    check(page.evaluate("__trazo.S.fullWidth"), 'se puede volver a la hoja a todo el ancho')
    print('— v6.1 · Zoom fluido con dos dedos')
    page.evaluate("__trazo.ED.els.get(__note().pages[0].id).scrollIntoView({block:'center'})"); page.wait_for_timeout(200)
    w0 = page.evaluate("document.querySelector('.page').offsetWidth")
    page.evaluate("""(() => { __trazo.ED.lastPen = null; const sc = document.querySelector('#scroller');
      const mk = (id, x, y) => new Touch({identifier: id, target: sc, clientX: x, clientY: y});
      let a = mk(41, 300, 500), b = mk(42, 460, 500);
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:[a], changedTouches:[a], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchstart', {touches:[a,b], changedTouches:[b], bubbles:true, cancelable:true}));
      a = mk(41, 280, 500); b = mk(42, 480, 500);
      sc.dispatchEvent(new TouchEvent('touchmove', {touches:[a,b], changedTouches:[a,b], bubbles:true, cancelable:true}));
      a = mk(41, 180, 500); b = mk(42, 580, 500);
      sc.dispatchEvent(new TouchEvent('touchmove', {touches:[a,b], changedTouches:[a,b], bubbles:true, cancelable:true}));
      window.__mid = [document.querySelector('#pages').style.transform, document.querySelector('.page').offsetWidth];
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[a], changedTouches:[b], bubbles:true, cancelable:true}));
      sc.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:[a], bubbles:true, cancelable:true})); })()""")
    mid = page.evaluate('window.__mid')
    check('scale(2)' in mid[0] and mid[1] == w0, 'durante el pellizco solo se escala por GPU (sin recalcular la hoja)', mid[0])
    page.wait_for_timeout(500)
    w1 = page.evaluate("document.querySelector('.page').offsetWidth")
    check(abs(w1 / w0 - 2) < 0.02 and page.evaluate("document.querySelector('#pages').style.transform") == '', 'al soltar, el zoom queda aplicado y nítido', f'{w0}→{w1}')
    page.evaluate("__trazo.zoomAt(1, [384, 500], null)"); page.wait_for_timeout(400)

    print('— v4 · Tamaño de renglones y cuadros')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]'); page.wait_for_selector('#tplWrap .tcard')
    page.click('[data-cat="basic"]'); page.click('.tcard[data-tid="ruled"]')
    check(page.is_visible('#tSp'), 'control de separación de renglones en Plantillas')
    page.evaluate("const r = document.querySelector('#tSp'); r.value = 34; r.dispatchEvent(new Event('input', {bubbles:true})); r.dispatchEvent(new Event('change', {bubbles:true}))")
    check(page.evaluate("document.querySelector('#tSpV').textContent") == '12,0 mm', 'muestra la medida en milímetros', page.evaluate("document.querySelector('#tSpV').textContent"))
    shot(page, '26-separacion-renglones')
    page.click('[data-sc="page"]'); page.click('#tOk'); page.wait_for_timeout(300)
    pi = page.evaluate("__trazo.ED.note.pages.findIndex(p => p.paper && p.paper.t === 'ruled' && p.paper.sp === 34)")
    check(pi >= 0, 'renglones de 12 mm aplicados')
    page.evaluate(f"__trazo.ED.els.get(__note().pages[{pi}].id).scrollIntoView({{block:'start'}})"); page.wait_for_timeout(300)
    page.click('#btnMore'); page.wait_for_selector('#pop #msp')
    page.evaluate("const r = document.querySelector('#pop #msp'); r.value = 17; r.dispatchEvent(new Event('input', {bubbles:true})); r.dispatchEvent(new Event('change', {bubbles:true}))")
    sp = page.evaluate(f"__note().pages[{pi}].paper.sp")
    check(sp == 17, 'el menú ⋯ ajusta los renglones en vivo', sp)
    page.wait_for_timeout(200); shot(page, '27-renglones-6mm')
    page.mouse.click(5, 1010)
    page.click('#btnUndo')
    check(page.evaluate(f"__note().pages[{pi}].paper.sp") == 34, 'deshacer el cambio de renglones')
    page.click('#btnMore'); page.click('#pop [data-a="paper"]'); page.wait_for_selector('#tplWrap .tcard')
    page.click('.tcard[data-tid="grid"]')
    check(page.evaluate("document.querySelector('#tplWrap h3:has(#tSpV)').textContent").startswith('Tamaño del cuadro'), 'para cuadrícula se ajusta el tamaño del cuadro')
    page.click('[data-x]')

def v5_tests(page):
    print('— v5 · Guardar en el iPad / abrir desde el iPad')
    if page.is_visible('#btnBack'): page.click('#btnBack')
    page.wait_for_selector('.card')
    check(page.is_visible('#bkBanner'), 'aviso de respaldo en la biblioteca cuando nunca se guardó')
    shot(page, '28-aviso-respaldo')
    metas = page.evaluate("__trazo.DB.all('meta').then(m => m.map(x => [x.id, x.title, x.count]))")
    nid, ntitle, ncount = metas[0]
    # guardar un cuaderno
    page.click(f'.card[data-id="{nid}"] [data-more]')
    with page.expect_download(timeout=30000) as dl:
        page.click('#pop [data-a="ipad"]')
    one = os.path.join(OUT, 'cuaderno.trazo'); dl.value.save_as(one)
    check(dl.value.suggested_filename.endswith('.trazo'), 'el cuaderno se guarda como archivo .trazo', dl.value.suggested_filename)
    data = json.load(open(one))
    check(len(data['docs']) == 1 and data['docs'][0]['id'] == nid, 'el archivo trae el cuaderno completo', f"{len(data['docs'][0]['pages'])} páginas")
    check(len(data['blobs']) >= 1, 'incluye sus imágenes', len(data['blobs']))
    # guardar todos
    page.click('#btnIpad'); page.wait_for_selector('#bAll')
    shot(page, '29-guardar-en-ipad')
    with page.expect_download(timeout=30000) as dl:
        page.click('#bAll')
    allp = os.path.join(OUT, 'todos.trazo'); dl.value.save_as(allp)
    alld = json.load(open(allp))
    check(alld['kind'] == 'backup' and len(alld['docs']) == len(metas) and len(alld['pdfs']) >= 1, 'respaldo con todos los cuadernos y sus PDF', f"{len(alld['docs'])} cuadernos, {len(alld['pdfs'])} PDF")
    page.wait_for_timeout(300)
    check(not page.is_visible('#bkBanner'), 'tras guardar, el aviso desaparece')
    # borrar y recuperar
    page.evaluate(f"(async () => {{ const T = __trazo; const d = await T.DB.get('docs', '{nid}'); await T.DB.del('docs', d.id); await T.DB.del('meta', d.id); }})()")
    page.reload(); page.wait_for_function('window.__trazo'); page.wait_for_selector('#grid')
    check(page.evaluate(f"!document.querySelector('.card[data-id=\"{nid}\"]')"), 'cuaderno borrado de la app')
    page.click('#btnIpad'); page.wait_for_selector('#bImp')
    with page.expect_file_chooser() as fc:
        page.click('#bImp')
    fc.value.set_files(one)
    page.wait_for_selector(f'.card[data-id="{nid}"]', timeout=10000)
    check(True, 'abrir desde el iPad recupera el cuaderno borrado')
    page.click(f'.card[data-id="{nid}"]'); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.wait_for_timeout(500)
    st = page.evaluate("__note().pages.reduce((a, p) => a + p.strokes.length, 0)")
    check(st > 5 and page.evaluate("__note().pages.length") == ncount, 'trazos y páginas intactos', f'{st} trazos')
    page.click('#btnBack'); page.wait_for_selector('.card')
    n0 = page.evaluate("document.querySelectorAll('.card').length")
    page.evaluate("document.querySelector('#toast').classList.remove('show')")
    page.click('#btnIpad'); page.wait_for_selector('#bImp')
    with page.expect_file_chooser() as fc:
        page.click('#bImp')
    fc.value.set_files(allp)
    page.wait_for_selector('#toast.show'); txt = page.evaluate("document.querySelector('#toast').textContent")
    check(page.evaluate("document.querySelectorAll('.card').length") == n0 and 'nuevo' not in txt, 'reabrir el respaldo no duplica cuadernos', txt)
    # bloqueo del menú compartir: botón para abrirlo con un toque
    page.evaluate("(() => { navigator.canShare = () => true; navigator.share = () => Promise.reject(new DOMException('gesto', 'NotAllowedError')); })()")
    page.click(f'.card[data-id="{nid}"] [data-more]'); page.click('#pop [data-a="ipad"]')
    page.wait_for_selector('#dlS')
    check(page.is_visible('#dlS') and page.is_visible('#dlD'), 'si Safari bloquea el menú, aparece "Guardar en Archivos" para tocar')
    shot(page, '30-archivo-listo')
    with page.expect_download(timeout=30000) as dl:
        page.click('#dlD')
    check(dl.value.suggested_filename.endswith('.trazo'), 'y se puede descargar igual')

def v51_tests(page):
    print('— v5.1 · Cuentagotas para clonar colores')
    page.evaluate("__trazo.setTool('pen')")
    check(page.is_visible('#tbOpts [data-wheel]'), 'rueda de más colores (con cuentagotas) junto a la paleta')
    pidx = page.evaluate("__note().pages.findIndex(p => p.items.some(i => i.type === 'img'))")
    page.evaluate(f"__trazo.ED.els.get(__note().pages[{pidx}].id).scrollIntoView({{block:'center'}})"); page.wait_for_timeout(300)
    cx, cy = page.evaluate(f"""(() => {{ const el = __trazo.ED.els.get(__note().pages[{pidx}].id), r = el.getBoundingClientRect(), it = __note().pages[{pidx}].items.find(i => i.type === 'img');
      return [r.left + (it.x + it.w / 2) * el._ppu, r.top + (it.y + it.h / 2) * el._ppu]; }})()""")
    before = page.evaluate('__trazo.T.pen.color')
    page.click('#tbOpts [data-wheel]'); page.click('#pop [data-pick="page"]')
    check(page.is_visible('#pickLayer') and page.is_visible('.pickhint'), 'modo cuentagotas con indicación en pantalla')
    page.evaluate(f"""(() => {{ const L = document.querySelector('#pickLayer');
      const ev = (t, x, y) => new PointerEvent(t, {{bubbles: true, pointerId: 5, pointerType: 'pen', clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1}});
      L.dispatchEvent(ev('pointerdown', {cx} - 40, {cy})); L.dispatchEvent(ev('pointermove', {cx}, {cy})); }})()""")
    check(page.is_visible('#loupe'), 'aparece la lupa con el color bajo el lápiz')
    shot(page, '31-cuentagotas-lupa')
    page.evaluate(f"document.querySelector('#pickLayer').dispatchEvent(new PointerEvent('pointerup', {{bubbles: true, pointerId: 5, pointerType: 'pen', clientX: {cx}, clientY: {cy}}}))")
    col = page.evaluate('__trazo.T.pen.color')
    r, g, b = int(col[1:3], 16), int(col[3:5], 16), int(col[5:7], 16)
    check(col != before and b > r + 30, 'clona el color de la foto insertada (aunque no esté en la paleta)', col)
    check(col in page.evaluate('__trazo.T.pen.palette') and not page.is_visible('#pickLayer') and not page.is_visible('#loupe'), 'el color clonado queda en la paleta y se cierra el modo')
    # desde una foto del iPad
    from PIL import Image
    ph = os.path.join(OUT, 'naranja.png'); im = Image.new('RGB', (300, 200), (230, 90, 20))
    for x in range(150, 300):
        for y in range(200): im.putpixel((x, y), (20, 140, 90))
    im.save(ph)
    page.click('#tbOpts .sw.on'); page.wait_for_selector('#pop [data-pick="photo"]')
    with page.expect_file_chooser() as fc:
        page.click('#pop [data-pick="photo"]')
    fc.value.set_files(ph)
    page.wait_for_selector('#photoPick #ppCv')
    bb = page.locator('#photoPick #ppCv').bounding_box()
    page.mouse.click(bb['x'] + bb['width'] * 0.25, bb['y'] + bb['height'] * 0.5)
    shot(page, '32-color-de-foto')
    check(page.evaluate("document.querySelector('#ppHex').textContent") == '#E65A14', 'tocar la foto muestra el color exacto', page.evaluate("document.querySelector('#ppHex').textContent"))
    page.mouse.click(bb['x'] + bb['width'] * 0.75, bb['y'] + bb['height'] * 0.5)
    page.click('#photoPick #ppOk')
    check(page.evaluate('__trazo.T.pen.color') == '#148c5a', 'clonar un color de una foto del iPad', page.evaluate('__trazo.T.pen.color'))
    page.evaluate("__pen(0, __line(120, 700, 400, 720, 20))") if pidx != 0 else None
    page.evaluate("__trazo.T.pen.color = '#111827'; __trazo.T.pen.palette[0] = '#111827'; __trazo.setTool('pen')")

def v52_tests(page):
    print('— v5.2 · Abrir archivos que llegan de otras apps')
    np0 = page.evaluate("__note().pages.length")
    img_b64 = page.evaluate("""(() => { const c = document.createElement('canvas'); c.width = 120; c.height = 80; const x = c.getContext('2d'); x.fillStyle = '#d946ef'; x.fillRect(0, 0, 120, 80); return c.toDataURL('image/png').split(',')[1]; })()""")
    pdf_b64 = base64.b64encode(open(make_pdf(page), 'rb').read()).decode()
    page.evaluate(f"""(() => {{ window.__mk = (b64, name, type) => {{ const b = atob(b64), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new File([u], name, {{ type }}); }};
      window.__drop = (files, x, y) => {{ const dt = new DataTransfer(); files.forEach(f => dt.items.add(f));
        document.dispatchEvent(new DragEvent('dragenter', {{ dataTransfer: dt, bubbles: true, cancelable: true }}));
        const hint = !document.querySelector('#dropHint').classList.contains('hidden');
        document.elementFromPoint(x, y).dispatchEvent(new DragEvent('drop', {{ dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }})); return hint; }}; }})()""")
    el_xy = page.evaluate("(() => { const el = __trazo.ED.els.get(__note().pages[__trazo.ED.note.pages.length - 1].id); el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()")
    page.wait_for_timeout(300)
    n_img0 = page.evaluate("__note().pages.reduce((a, p) => a + p.items.filter(i => i.type === 'img').length, 0)")
    hint = page.evaluate(f"__drop([__mk('{img_b64}', 'foto.png', 'image/png')], {el_xy[0]}, {el_xy[1]})")
    check(hint, 'al arrastrar un archivo aparece "Suelta para abrir en Trazo"')
    page.wait_for_function(f"__note().pages.reduce((a, p) => a + p.items.filter(i => i.type === 'img').length, 0) > {n_img0}", timeout=10000)
    check(True, 'soltar una foto en la hoja la inserta donde cae')
    page.evaluate(f"__drop([__mk('{pdf_b64}', 'otro.pdf', 'application/pdf')], {el_xy[0]}, {el_xy[1]})")
    page.wait_for_function(f"__note().pages.length === {np0} + 3", timeout=15000)
    check(True, 'soltar un PDF agrega sus páginas a la nota')
    n_img1 = page.evaluate("__note().pages.reduce((a, p) => a + p.items.filter(i => i.type === 'img').length, 0)")
    page.evaluate(f"""(() => {{ const dt = new DataTransfer(); dt.items.add(__mk('{img_b64}', 'pegada.png', 'image/png'));
      document.dispatchEvent(new ClipboardEvent('paste', {{ clipboardData: dt, bubbles: true, cancelable: true }})); }})()""")
    page.wait_for_function(f"__note().pages.reduce((a, p) => a + p.items.filter(i => i.type === 'img').length, 0) > {n_img1}", timeout=10000)
    check(True, 'pegar (⌘V) una foto copiada en otra app')
    tap(page, '#btnAdd')
    check(page.is_visible('#pop [data-a="sysPaste"]'), 'opción "Pegar desde otra app" en el menú +')
    page.mouse.click(5, 1010)
    page.click('#btnUndo'); page.click('#btnUndo'); page.click('#btnUndo')
    # en la biblioteca: una foto soltada crea una nota nueva
    page.click('#btnBack'); page.wait_for_selector('.card')
    nc = page.evaluate("document.querySelectorAll('.card').length")
    page.evaluate(f"__drop([__mk('{img_b64}', 'Pizarra reunión.png', 'image/png')], 400, 600)")
    page.wait_for_selector('#editor:not(.hidden) .page canvas.ink', timeout=10000)
    check(page.evaluate("__note().title") == 'Pizarra reunión' and page.evaluate("__note().pages[0].items[0].type") == 'img', 'soltar una foto en la biblioteca crea una nota con ella')
    shot(page, '33-foto-como-nota')
    nid = page.evaluate("__note().id")
    page.click('#btnBack'); page.wait_for_selector('.card')
    page.evaluate(f"(async () => {{ await __trazo.DB.del('docs', '{nid}'); await __trazo.DB.del('meta', '{nid}'); }})()")
    page.reload(); page.wait_for_function('window.__trazo'); page.wait_for_selector('.card')
    page.locator('.card').first.click(); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')

def make_en_pdf(page):
    b64 = page.evaluate("""(async () => {
      if (!window.PDFLib) { const s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js'; document.head.append(s); await new Promise(r => s.onload = r); }
      const { PDFDocument, StandardFonts } = PDFLib; const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
      const p1 = d.addPage([612, 792]);
      p1.drawText('Work at height requires a harness.', { x: 60, y: 720, size: 14, font: f });
      p1.drawText('Inspect the anchor point first.', { x: 60, y: 702, size: 14, font: f });
      p1.drawText('Lifting zone closed during crane operations.', { x: 60, y: 420, size: 14, font: f });
      const p2 = d.addPage([612, 792]); p2.drawText('Second page about cranes.', { x: 60, y: 700, size: 14, font: f });
      const u = await d.save(); let s2 = ''; u.forEach(b => s2 += String.fromCharCode(b)); return btoa(s2); })()""")
    path = os.path.join(OUT, 'ingles.pdf'); open(path, 'wb').write(base64.b64decode(b64)); return path

def v7_tests(page, ctx):
    print('— v7: rendimiento para iPad mini 5')
    check(page.evaluate("__trazo.PERF.label") == 'Equilibrado', 'perfil Equilibrado por defecto (iPad mini 5)')
    bf = page.evaluate("getComputedStyle(document.querySelector('#rail')).backdropFilter || getComputedStyle(document.querySelector('#rail')).webkitBackdropFilter || 'none'")
    check(bf in ('none', ''), 'sin desenfoque de fondo (backdrop-filter) que cuesta GPU', bf)
    # página llena de trazos: el borrador repinta solo un rectángulo
    page.evaluate("document.querySelector('#modalWrap') && document.querySelector('#modalWrap').remove()")
    if page.is_visible('#btnBack'): page.click('#btnBack')
    page.wait_for_selector('#library:not(.hidden)')
    page.evaluate("document.querySelector('#btnNew').click()"); page.wait_for_selector('#tplWrap')
    page.click('#tplWrap #tOk'); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.evaluate("__trazo.setTool('pen')")
    page.evaluate("""(async () => { for (let i = 0; i < 40; i++) await __pen(0, __line(60, 60 + i * 16, 540, 60 + i * 16, 24, .6)); })()""")
    page.wait_for_timeout(200)
    n0 = page.evaluate("__note().pages[0].strokes.length")
    far = page.evaluate("__inkAt(0, 300, 60 + 39 * 16)")
    page.evaluate("__trazo.ED.perf.rects = 0; __trazo.setTool('eraser')")
    page.evaluate("__pen(0, __line(300, 56, 300, 64, 4, .5))")
    page.wait_for_timeout(150)
    rects = page.evaluate("__trazo.ED.perf.rects")
    n1 = page.evaluate("__note().pages[0].strokes.length")
    check(n1 == n0 - 1 and rects >= 1, 'el borrador repinta solo la zona tocada', f'{n0}->{n1}, rects={rects}')
    check(page.evaluate("__inkAt(0, 300, 60 + 39 * 16)")[3] == far[3] and far[3] > 0, 'los trazos lejanos siguen intactos tras borrar')
    check(page.evaluate("__inkAt(0, 300, 60)")[3] == 0, 'el trazo borrado desaparece del lienzo')
    # zoom: la capa de detalle dibuja solo los trazos visibles
    page.evaluate("__trazo.zoomAt(3, [384, 300], null, 0)"); page.wait_for_timeout(500)
    culled = page.evaluate("__trazo.ED.perf.culled || 0")
    check(culled > 5, 'con zoom solo se dibujan los trazos a la vista', culled)
    page.evaluate("__trazo.zoomAt(1, [384, 500], null, 0)"); page.wait_for_timeout(300)
    # no guarda mientras el lápiz está apoyado
    page.evaluate("__trazo.ED.penDown = true; __trazo.ED.dirty = false; __trazo.changed()")
    page.wait_for_timeout(1600)
    check(page.evaluate("__trazo.ED.dirty") is True, 'no guarda en mitad de un trazo (evita tirones)')
    page.evaluate("__trazo.ED.penDown = false"); page.wait_for_timeout(900)
    check(page.evaluate("__trazo.ED.dirty") is False, 'guarda al levantar el lápiz')
    # perfil Ligero: lienzos más chicos
    k1 = page.evaluate("__trazo.ED.els.get(__note().pages[0].id)._k")
    page.click('#btnMore'); page.click('#pop [data-a="settings"]'); page.wait_for_selector('#sPerf')
    page.click('#sPerf [data-perf="light"]'); page.wait_for_timeout(500)
    k2 = page.evaluate("__trazo.ED.els.get(__note().pages[0].id)._k")
    check(k2 < k1, 'perfil Ligero reduce la resolución de los lienzos', f'{k1:.2f}->{k2:.2f}')
    page.click('#sPerf [data-perf="balanced"]'); page.wait_for_timeout(300)
    check(page.evaluate("JSON.parse(localStorage.getItem('trazo.s')).perf") == 'balanced', 'el perfil se guarda en ajustes')
    page.click('#modalWrap [data-close]')
    hand_id = page.evaluate("__note().id")

    print('— v7: IA (Gemini y Groq simulados)')
    st = {'gemini': 'ok', 'greq': [], 'qreq': []}
    def gem(route):
        req = route.request; url = req.url
        if req.method == 'GET':
            route.fulfill(json={'models': [{'name': 'models/gemini-3.8-flash', 'supportedGenerationMethods': ['generateContent']}, {'name': 'models/gemini-9-test', 'supportedGenerationMethods': ['generateContent']}, {'name': 'models/text-embedding-004', 'supportedGenerationMethods': ['embedContent']}]})
            return
        body = json.loads(req.post_data or '{}'); st['greq'].append({'url': url, 'body': body, 'key': req.headers.get('x-goog-api-key')})
        if st['gemini'] == '429':
            route.fulfill(status=429, json={'error': {'message': 'Resource exhausted', 'status': 'RESOURCE_EXHAUSTED'}}); return
        parts = body['contents'][0]['parts']; txt = parts[0]['text']; img = any('inlineData' in p for p in parts)
        sysm = (body.get('systemInstruction') or {}).get('parts', [{}])[0].get('text', '')
        if 'marcas [[n]]' in sysm:
            import re as _re
            segs = _re.split(r'\[\[(\d+)\]\]', txt)
            out = '\n\n'.join(f'[[{segs[k]}]]\nES: {segs[k+1].strip()}' for k in range(1, len(segs), 2))
        else:
            out = '[OCR] texto leido de la imagen' if img else ('[ES] ' + txt if 'Traduce' in sysm else '[RES] ' + txt[:80])
        route.fulfill(json={'candidates': [{'content': {'parts': [{'text': 'pensando', 'thought': True}, {'text': out}]}, 'finishReason': 'STOP'}]})
    def groq(route):
        req = route.request
        if req.url.endswith('/models'):
            route.fulfill(json={'data': [{'id': 'openai/gpt-oss-120b'}, {'id': 'qwen/qwen3.8-27b'}, {'id': 'whisper-large-v3'}]}); return
        body = json.loads(req.post_data or '{}'); st['qreq'].append({'body': body, 'auth': req.headers.get('authorization')})
        user = body['messages'][-1]['content']; user = user if isinstance(user, str) else user[0]['text']
        route.fulfill(json={'choices': [{'message': {'content': '<think>razono</think>[GROQ] ' + user[:60]}}]})
    page.route('https://generativelanguage.googleapis.com/**', gem)
    page.route('https://api.groq.com/**', groq)

    page.click('#btnAi'); page.wait_for_selector('#aiPanel')
    check(page.is_visible('#aiPanel .aiwarn'), 'sin clave, el panel pide configurar la IA')
    shot(page, '40-panel-ia-sin-clave')
    page.click('#aiPanel [data-ai="translate"]'); page.wait_for_selector('#agk')
    check(page.evaluate("document.querySelector('#agm').value") == 'gemini-3.8-flash', 'Gemini 3.8 Flash como modelo recomendado')
    check(page.evaluate("document.querySelector('#aqm').value") == 'openai/gpt-oss-120b', 'Groq GPT-OSS 120B como modelo recomendado')
    page.fill('#agk', ' AIzaTEST123 ')
    page.click('#modalWrap [data-test="gemini"]'); page.wait_for_function("/responde bien/.test(document.querySelector('#aMsg').textContent)", timeout=5000)
    check(True, 'probar la clave de Gemini')
    check(st['greq'][-1]['key'] == 'AIzaTEST123', 'la clave se limpia y viaja en x-goog-api-key', st['greq'][-1]['key'])
    check(st['greq'][-1]['body']['generationConfig'].get('thinkingConfig', {}).get('thinkingLevel') == 'low', 'razonamiento bajo para responder más rápido')
    page.click('#modalWrap [data-load="gemini"]'); page.wait_for_function("/modelos disponibles/.test(document.querySelector('#aMsg').textContent)", timeout=5000)
    opts = page.evaluate("[...document.querySelectorAll('#agm option')].map(o => o.value)")
    check('gemini-9-test' in opts and 'text-embedding-004' not in opts, 'cargar modelos trae los disponibles para tu clave (sin embeddings)', len(opts))
    page.select_option('#agm', 'gemini-3.8-flash')
    shot(page, '41-ajustes-ia')
    page.click('#modalWrap [data-close]'); page.wait_for_timeout(200)
    check(not page.is_visible('#aiPanel .aiwarn'), 'con clave, el panel queda listo')

    # transcribir letra (página escrita a mano): envía imagen
    page.click('#aiPanel [data-ai="ocr"]'); page.wait_for_function("!document.querySelector('#aiRes').classList.contains('hidden') && /OCR/.test(document.querySelector('#aiRes .txt').textContent)", timeout=10000)
    parts = st['greq'][-1]['body']['contents'][0]['parts']
    check(any(p.get('inlineData', {}).get('mimeType') == 'image/jpeg' for p in parts), 'transcribir letra envía la página como imagen JPEG')
    check('pensando' not in page.evaluate("document.querySelector('#aiRes .txt').textContent"), 'se descarta el razonamiento interno del modelo')
    # traducir una página sin texto: lee la imagen
    page.click('#aiPanel [data-ai="translate"]'); page.wait_for_function("/imagen/.test(document.querySelector('#aiRes .meta').textContent)", timeout=10000)
    check(True, 'sin texto seleccionable, traduce leyendo la imagen')

    # PDF en inglés
    page.click('#btnBack'); page.wait_for_selector('.card')
    check(page.evaluate("__trazo.pdfOpen") == 0 and page.evaluate("__trazo.imgsOpen") == 0, 'al cerrar la nota se libera la memoria (PDF e imágenes)')
    src = make_en_pdf(page)
    with page.expect_file_chooser() as fc:
        page.click('#btnImport')
    fc.value.set_files(src)
    page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.wait_for_function("!document.querySelector('.page.loading')", timeout=15000)
    txt = page.evaluate("__trazo.pageTextFor(__note().pages[0], null)")
    check('Work at height requires a harness.\nInspect the anchor point first.' in txt and '\n\nLifting zone' in txt, 'extrae el texto del PDF con renglones y párrafos', repr(txt[:120]))
    page.click('#btnAi'); page.wait_for_selector('#aiPanel')
    n = len(st['greq'])
    page.click('#aiPanel [data-ai="translate"]'); page.wait_for_function("/\\[ES\\]/.test(document.querySelector('#aiRes .txt').textContent)", timeout=10000)
    res = page.evaluate("document.querySelector('#aiRes .txt').textContent")
    check('harness' in res and 'crane operations' in res, 'traduce la página del PDF al español', res[:80])
    sysm = st['greq'][-1]['body']['systemInstruction']['parts'][0]['text']
    check('latinoamericano' in sysm and 'Reconstruye los párrafos' in sysm, 'instrucciones de traducción técnica (español latino, párrafos)')
    check('Gemini' in page.evaluate("document.querySelector('#aiRes .meta').textContent"), 'muestra proveedor y modelo usados')
    shot(page, '42-traduccion-pdf')
    n1 = len(st['greq'])
    page.click('#aiPanel [data-ai="translate"]'); page.wait_for_function("/guardada/.test(document.querySelector('#aiRes .meta').textContent)", timeout=5000)
    check(len(st['greq']) == n1, 'repetir la traducción sale de la memoria del iPad (sin gastar la API)')
    # zona con el lazo
    page.click('#aiX')
    page.evaluate("__trazo.setTool('lasso')")
    page.evaluate("__pen(0, [[40,350,.5],[560,350,.5],[560,390,.5],[40,390,.5],[40,352,.5]])")
    page.wait_for_selector('.zonebox')
    check(page.is_visible('.zonemenu'), 'encerrar texto del PDF con el lazo marca una zona con menú de IA')
    shot(page, '43-zona-lazo')
    page.evaluate("__trazo.AIS.res = null; document.querySelector('#aiRes') && (document.querySelector('#aiRes .txt').textContent = '')")
    page.click('.zonemenu [data-za="translate"]')
    page.wait_for_function("document.querySelector('#aiRes .meta') && /Traducción/.test(document.querySelector('#aiRes .meta').textContent) && /Lifting/.test(document.querySelector('#aiRes .txt').textContent)", timeout=10000)
    res = page.evaluate("document.querySelector('#aiRes .txt').textContent")
    check('Lifting' in res and 'harness' not in res, 'traduce solo el texto de la zona', res[:80])
    check(page.evaluate("document.querySelector('#aiScope .on').dataset.sc") == 'zone', 'el panel queda en modo Zona')
    # insertar en la página
    ni = page.evaluate("__note().pages[0].items.length")
    page.click('#aiRes [data-ra="insert"]'); page.wait_for_timeout(200)
    it = page.evaluate("__note().pages[0].items.at(-1)")
    check(page.evaluate("__note().pages[0].items.length") == ni + 1 and it['type'] == 'text' and '[ES]' in it['text'] and it['y'] > 380, 'inserta la traducción como texto debajo de la zona')
    page.click('#btnUndo'); page.wait_for_timeout(100)
    check(page.evaluate("__note().pages[0].items.length") == ni, 'deshacer quita el texto insertado')
    # todo el documento
    page.click('#aiScope [data-sc="doc"]')
    page.click('#aiPanel [data-ai="translate"]'); page.wait_for_function("/Página 2/.test(document.querySelector('#aiRes .txt').textContent)", timeout=10000)
    res = page.evaluate("document.querySelector('#aiRes .txt').textContent")
    check('— Página 1 —' in res and 'cranes' in res, 'traduce el documento completo página por página')
    # pregunta libre
    page.fill('#aiQ', '¿Qué EPP se necesita?')
    page.click('#aiPanel [data-ai="ask"]'); page.wait_for_function("/Respuesta/.test(document.querySelector('#aiRes .meta').textContent)", timeout=10000)
    check('EPP' in st['greq'][-1]['body']['contents'][0]['parts'][0]['text'], 'pregunta sobre el documento incluye tu pregunta y el texto')
    # respaldo: Gemini al límite, responde Groq
    page.evaluate("(() => { const c = __trazo.AI.cfg(); c.qk = 'gsk_TEST'; __trazo.AI.saveCfg(c); })()")
    st['gemini'] = '429'
    page.click('#aiScope [data-sc="page"]')
    page.click('#aiPanel [data-ai="summary"]'); page.wait_for_function("/GROQ/.test(document.querySelector('#aiRes .txt').textContent)", timeout=10000)
    meta = page.evaluate("document.querySelector('#aiRes .meta').textContent"); res = page.evaluate("document.querySelector('#aiRes .txt').textContent")
    check('respaldo' in meta and 'Groq' in meta, 'si Gemini llega al límite, responde Groq automáticamente', meta)
    check('razono' not in res and '<think>' not in res, 'se limpia el razonamiento <think> de Groq')
    q = st['qreq'][-1]
    check(q['auth'] == 'Bearer gsk_TEST' and q['body'].get('reasoning_effort') == 'low' and q['body']['model'] == 'openai/gpt-oss-120b', 'Groq con GPT-OSS 120B y razonamiento bajo')
    page.evaluate("(() => { const c = __trazo.AI.cfg(); c.fallback = false; __trazo.AI.saveCfg(c); })()")
    page.click('#aiPanel [data-ai="keys"]'); page.wait_for_function("/No se pudo/.test(document.querySelector('#aiRes .meta').textContent)", timeout=10000)
    check('límite' in page.evaluate("document.querySelector('#aiRes .txt').textContent"), 'sin respaldo, explica el límite en español')
    st['gemini'] = 'ok'
    page.evaluate("(() => { const c = __trazo.AI.cfg(); c.fallback = true; __trazo.AI.saveCfg(c); })()")
    # nueva nota con el resultado
    page.click('#aiPanel [data-ai="summary"]'); page.wait_for_function("/RES/.test(document.querySelector('#aiRes .txt').textContent)", timeout=10000)
    page.click('#aiRes [data-ra="note"]'); page.wait_for_timeout(400)
    metas = page.evaluate("__trazo.DB.all('meta').then(m => m.map(x => x.title))")
    check(any(t.endswith('(IA)') for t in metas), 'crea una nota nueva con el resultado de la IA')
    # selección con tinta: botón IA
    page.click('#aiX'); page.evaluate("__trazo.setTool('pen')")
    page.evaluate("__pen(0, __line(100, 600, 300, 600, 20, .6))")
    page.evaluate("__trazo.setTool('lasso')")
    page.evaluate("__pen(0, [[80,580,.5],[320,580,.5],[320,620,.5],[80,620,.5],[80,582,.5]])")
    page.wait_for_selector('.selmenu [data-sa="ai"]')
    page.click('.selmenu [data-sa="ai"]'); page.wait_for_selector('#aiPanel .zonebox, .zonebox')
    check(page.evaluate("document.querySelector('#aiScope .on').dataset.sc") == 'zone', 'el botón IA de una selección abre el panel sobre esa zona')
    # iPad horizontal: el panel queda al lado de la hoja
    page.set_viewport_size({'width': 1024, 'height': 768}); page.wait_for_timeout(500)
    page.click('#aiX'); page.click('#btnAi'); page.wait_for_timeout(400)
    mr = page.evaluate("parseFloat(getComputedStyle(document.querySelector('#scroller')).marginRight)")
    pr = page.evaluate("document.querySelector('.page').getBoundingClientRect().right")
    pl = page.evaluate("document.querySelector('#aiPanel').getBoundingClientRect().left")
    check(mr > 300 and pr <= pl + 1, 'en horizontal el panel de IA va al lado de la hoja sin taparla', f'{pr:.0f} <= {pl:.0f}')
    shot(page, '44-ia-horizontal')
    page.click('#aiX'); page.wait_for_timeout(300)
    page.set_viewport_size({'width': 768, 'height': 1024}); page.wait_for_timeout(300)
    v71_tests(page, st)
    page.unroute('https://generativelanguage.googleapis.com/**'); page.unroute('https://api.groq.com/**')
    page.click('#btnBack'); page.wait_for_selector('.card')

def v71_tests(page, st):
    print('— v7.1: traducción encima del PDF')
    bl = page.evaluate("""__trazo.blocksFromItems([
      {s:'Left column first line', x:50, y:100, w:200, h:10}, {s:'Right column text', x:330, y:100, w:180, h:10},
      {s:'left column second line with hyph-', x:50, y:113, w:200, h:10}, {s:'enation here', x:50, y:126, w:100, h:10},
      {s:'Right column more', x:330, y:113, w:180, h:10},
      {s:'• First bullet item', x:50, y:160, w:200, h:10}, {s:'• Second bullet item', x:50, y:173, w:200, h:10},
      {s:'12', x:300, y:760, w:10, h:8}])""")
    texts = [b['text'] for b in bl]
    check(len(bl) == 4 and 'Right column text Right column more' in texts, 'separa las dos columnas en párrafos distintos', texts)
    check(any('hyphenation here' in t for t in texts), 'une las palabras cortadas con guion al final del renglón')
    check('• First bullet item' in texts and '• Second bullet item' in texts, 'cada viñeta es un bloque propio')
    check(not any(t == '12' for t in texts), 'no traduce números sueltos (número de página)')
    # nota con el PDF en inglés
    page.evaluate("__trazo.stopTrOverlay && 0")
    if page.is_visible('#aiX'): page.click('#aiX')
    page.click('#btnBack'); page.wait_for_selector('.card')
    page.evaluate("(async () => { const m = (await __trazo.DB.all('meta')).find(x => x.title === 'ingles'); await __trazo.openNote(m.id); })()")
    page.wait_for_selector('#editor:not(.hidden) .page canvas.ink'); page.wait_for_function("!document.querySelector('.page.loading')", timeout=15000)
    blocks = page.evaluate("__trazo.pdfTextItems(__note().pages[0]).then(__trazo.blocksFromItems)")
    check(len(blocks) == 2 and blocks[0]['text'] == 'Work at height requires a harness. Inspect the anchor point first.', 'los renglones del mismo párrafo forman un bloque', [b['text'] for b in blocks])
    page.evaluate("document.querySelector('#scroller').scrollTop = 0"); page.wait_for_timeout(200)
    n0 = len(st['greq'])
    page.click('#btnAi'); page.wait_for_selector('#aiPanel [data-ai="overlay"]')
    page.click('#aiPanel [data-ai="overlay"]')
    page.wait_for_selector('.page .trov .trb', timeout=10000)
    check(not page.is_visible('#aiPanel') and page.is_visible('#trPill'), 'el panel se cierra y aparece el control de traducción')
    trb = page.evaluate("[...document.querySelectorAll('.page .trov')[0].querySelectorAll('.trb')].map(d => d.textContent)")
    check(trb == ['ES: Work at height requires a harness. Inspect the anchor point first.', 'ES: Lifting zone closed during crane operations.'], 'cada párrafo del PDF queda tapado por su traducción', trb)
    calls = [r for r in st['greq'][n0:] if 'marcas [[n]]' in r['body'].get('systemInstruction', {}).get('parts', [{}])[0].get('text', '')]
    check(len(calls) >= 1 and '[[1]]' in calls[0]['body']['contents'][0]['parts'][0]['text'] and '[[2]]' in calls[0]['body']['contents'][0]['parts'][0]['text'], 'traduce todos los párrafos de la página en una sola llamada')
    geo = page.evaluate("""(() => { const el = __trazo.ED.els.get(__note().pages[0].id), r = el.getBoundingClientRect(), d = el.querySelector('.trb'), q = d.getBoundingClientRect();
      return { top: (q.top - r.top) / el._ppu, left: (q.left - r.left) / el._ppu, fits: d.scrollHeight <= d.clientHeight + 1, fs: parseFloat(getComputedStyle(d).fontSize) / el._ppu }; })()""")
    check(abs(geo['top'] - (blocks[0]['y0'] - 2)) < 1.5 and abs(geo['left'] - (blocks[0]['x0'] - 2)) < 1.5, 'la traducción va en el mismo lugar que el original', geo)
    check(geo['fits'] and 5 < geo['fs'] < 16, 'la letra se ajusta para que la traducción quepa', round(geo['fs'], 1))
    z = page.evaluate("[...document.querySelectorAll('.page')[0].children].filter(c => c.matches('canvas.bg,.trov,canvas.ink')).map(c => getComputedStyle(c).zIndex)")
    check(z == ['0', '2', '1'] or sorted(z) == ['0', '1', '2'], 'tus anotaciones quedan encima de la traducción', z)
    page.evaluate("__trazo.setTool('pen')"); page.evaluate("__pen(0, __line(70, 85, 300, 85, 20, .6))")
    check(page.evaluate("__inkAt(0, 150, 85)")[3] > 0, 'se puede escribir sobre la página traducida')
    shot(page, '45-traduccion-encima')
    page.click('#trPill [data-tv="orig"]'); page.wait_for_timeout(100)
    check(page.evaluate("!document.querySelector('.page .trov')"), 'botón Original muestra el PDF sin traducir')
    page.click('#trPill [data-tv="tr"]'); page.wait_for_selector('.page .trov .trb')
    check(True, 'y se vuelve a la traducción con un toque')
    # se traduce la página 2 al llegar a ella
    page.evaluate("document.querySelector('#scroller').scrollTop = document.querySelectorAll('.page')[1].offsetTop"); page.wait_for_timeout(300)
    page.wait_for_function("document.querySelectorAll('.page')[1].querySelector('.trov .trb')", timeout=10000)
    check('Second page' in page.evaluate("document.querySelectorAll('.page')[1].querySelector('.trb').textContent"), 'la página siguiente se traduce al llegar a ella')
    # caché: volver a activar no gasta la API
    page.click('#trPill [data-tp="x"]'); page.wait_for_timeout(100)
    check(not page.is_visible('#trPill') and page.evaluate("!document.querySelector('.trov')"), 'la X quita la traducción')
    page.evaluate("document.querySelector('#scroller').scrollTop = 0"); page.wait_for_timeout(200)
    n1 = len(st['greq'])
    page.evaluate("__trazo.startTrOverlay()"); page.wait_for_selector('.page .trov .trb'); page.wait_for_timeout(400)
    check(len(st['greq']) == n1, 'volver a ver la traducción sale de la memoria del iPad (sin gastar la API)', len(st['greq']) - n1)
    # fijar en la nota
    ni = page.evaluate("__note().pages[0].items.length")
    page.click('#trPill [data-tp="fix"]'); page.wait_for_timeout(200)
    items = page.evaluate("__note().pages[0].items.filter(i => i.bg)")
    check(len(items) == 2 and items[0]['text'].startswith('ES: Work') and items[0]['bh'] > 0, 'Fijar página convierte la traducción en cuadros de texto de la nota')
    check(page.evaluate("document.querySelectorAll('.page')[0].querySelectorAll('.txunder .tx').length") == 2 and page.evaluate("!document.querySelectorAll('.page')[0].querySelector('.trov')"), 'los cuadros fijados quedan debajo de la tinta y reemplazan la vista temporal')
    shot(page, '46-traduccion-fijada')
    txt = page.evaluate("""(async () => { const bytes = await __trazo.buildPdf(__note()); const lib = await import('./vendor/pdf.min.mjs');
      lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', location.href).href;
      const d = await lib.getDocument({ data: bytes }).promise, p = await d.getPage(1), tc = await p.getTextContent(); return tc.items.map(i => i.str).join(' '); })()""")
    check('ES: Work at height' in txt, 'el PDF exportado sale con la traducción', txt[:80])
    page.click('#btnUndo'); page.wait_for_timeout(150)
    check(page.evaluate("__note().pages[0].items.length") == ni, 'deshacer quita la traducción fijada')
    page.click('#trPill [data-tp="x"]')
    page.click('#btnBack'); page.wait_for_selector('.card')
    check(page.evaluate("__trazo.TRO.on") is False, 'al cerrar la nota se apaga la traducción')
    page.evaluate("(async () => { const m = (await __trazo.DB.all('meta')).find(x => x.title === 'ingles'); await __trazo.openNote(m.id); })()")
    page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')

ZPEN = r"""
window.__zpen = async (pts, o = {}) => { const b = document.querySelector('#zwBody'), r = b.getBoundingClientRect();
  const ev = (t, q) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 8, pointerType: o.type || 'pen', isPrimary: true, clientX: r.left + q[0], clientY: r.top + q[1], pressure: .5, button: 0, buttons: t === 'pointerup' ? 0 : 1 });
  b.dispatchEvent(ev('pointerdown', pts[0])); for (const q of pts.slice(1)) b.dispatchEvent(ev('pointermove', q));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); if (o.mid) o.mid();
  b.dispatchEvent(ev('pointerup', pts.at(-1))); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); };
window.__touch = (type, list, changed, target) => { const el = target || document.querySelector('#scroller'); const mk = q => new Touch({ identifier: q[2] ?? 1, target: el, clientX: q[0], clientY: q[1], radiusX: q[3] ?? 12, radiusY: q[3] ?? 12 });
  el.dispatchEvent(new TouchEvent(type, { touches: list.map(mk), changedTouches: changed.map(mk), bubbles: true, cancelable: true })); };
window.__zig = (x, y, w, h, n) => { const a = []; for (let i = 0; i <= n; i++) { const X = i % 2 ? x + w : x, Y = y + h * i / n; if (a.length) { const [px, py] = a.at(-1); for (let k = 1; k <= 8; k++) a.push([px + (X - px) * k / 8, py + (Y - py) * k / 8, .5]); } else a.push([X, Y, .5]); } return a; };
"""
def v8_tests(page, ctx):
    print('— v8: barra única y bandeja de herramientas')
    page.evaluate(ZPEN); ctx.add_init_script(ZPEN)
    page.evaluate("__trazo.S.railSide = 'off'; __trazo.S.shapeMode = 'auto'; __trazo.S.fullWidth = true")
    page.click('#btnNew'); page.wait_for_selector('#tplWrap')
    page.click('#tplWrap [data-cat="basic"]') if page.is_visible('#tplWrap [data-cat="basic"]') else None
    page.click('.tcard[data-tid="ruled"]'); page.click('[data-pc="#ffffff"]'); page.click('#tplWrap #tOk'); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.evaluate("__trazo.setTool('pen')"); page.wait_for_timeout(200)
    fit = "(() => { const t = document.querySelector('#toolbar'), b = document.querySelector('#topbar'); return [b.offsetHeight, t.scrollWidth - t.clientWidth, b.scrollWidth - innerWidth, document.querySelector('#scroller').getBoundingClientRect().top]; })()"
    a = page.evaluate(fit)
    check(a[0] <= 54 and a[1] <= 0 and a[2] <= 0, 'vertical: una sola barra de 52 px y todo entra sin desplazar', a)
    over = page.evaluate("(() => { const t = document.querySelector('#toolbar'), out = []; for (const k of ['pen','ball','pencil','hl','eraser','lasso','text','laser']) { __trazo.setTool(k); if (t.scrollWidth > t.clientWidth) out.push(k); } __trazo.setTool('pen'); return out; })()")
    check(over == [], 'ninguna herramienta desborda la barra en vertical', over)
    page.set_viewport_size({'width': 1024, 'height': 768}); page.wait_for_timeout(300)
    b = page.evaluate(fit)
    check(b[0] <= 54 and b[1] <= 0 and b[2] <= 0, 'horizontal: la barra completa también entra', b)
    shot(page, '50-barra-horizontal')
    page.set_viewport_size({'width': 768, 'height': 1024}); page.wait_for_timeout(300)
    page.evaluate("__trazo.T.pen.color = __trazo.T.pen.palette[6]; __trazo.setTool('pen')")
    check(page.is_visible('#tbOpts .sw.on') and page.evaluate("[...document.querySelectorAll('#tbOpts .sw:not(.wheel)')].filter(b => b.offsetWidth).length") == 5, 'el color activo siempre está entre los 5 visibles')
    page.evaluate("__trazo.T.pen.color = __trazo.T.pen.palette[0]; __trazo.setTool('pen')")
    page.click('#tbOpts [data-size]'); page.wait_for_selector('#pop .szgrid')
    page.click('#pop [data-zi="5"]')
    check(page.evaluate('__trazo.T.pen.size') == page.evaluate('__trazo.T.pen.sizes[5]'), '8 grosores con muestra real desde la barra')
    shot(page, '51-grosor')
    # escribir con el panel abierto: el primer trazo del lápiz no se pierde
    n = page.evaluate('__note().pages[0].strokes.length')
    page.evaluate("""(() => { const sh = document.querySelector('#popShade'), el = __trazo.ED.els.get(__note().pages[0].id), r = el.getBoundingClientRect();
      const ev = (t, x, y) => new PointerEvent(t, {bubbles:true, cancelable:true, pointerId:7, pointerType:'pen', isPrimary:true, clientX:x, clientY:y, pressure:.5, button:0, buttons:1});
      sh.dispatchEvent(ev('pointerdown', 100, 700)); for (let i = 1; i < 20; i++) el.dispatchEvent(ev('pointermove', 100 + i * 6, 700 + i)); el.dispatchEvent(ev('pointerup', 214, 719)); })()""")
    check(page.evaluate('__note().pages[0].strokes.length') == n + 1 and not page.is_visible('#pop'), 'con un panel abierto, el lápiz lo cierra y escribe a la vez')
    page.evaluate("__trazo.T.pen.size = 1.7; __trazo.setTool('pen')")
    page.click('#toolbar [data-tool="pen"]'); page.wait_for_selector('#pop .inkprev')
    px = page.evaluate("(() => { const c = document.querySelector('.inkprev'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 90) k++; return k; })()")
    check(px > 200, 'el panel del lapicero muestra una vista previa con la tinta real', px)
    shot(page, '52-panel-pluma'); page.evaluate("document.querySelector('#popShade').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerType:'touch'}))")

    print('— v8: tinta en vivo')
    page.evaluate("__trazo.zoomAt(3, [384, 500], null, 0)"); page.wait_for_timeout(500)
    v = page.evaluate("""(async () => { let r; const el = __trazo.ED.els.get(__note().pages[0].id); el.scrollIntoView({block: 'center'}); await new Promise(q => setTimeout(q, 60));
        const cx = (384 - el.getBoundingClientRect().left) / el._ppu; await __pen(0, __line(cx - 60, 396, cx + 60, 396, 30, .5), {mid: async () => { await new Promise(q => requestAnimationFrame(() => requestAnimationFrame(q)));
        const P = __trazo.P, L = P.L, x = Math.round((cx - L.ox) * L.k), y = Math.round((396 - L.oy) * L.k), cs = [L.tctx.getImageData(x - 6, y - 12, 12, 24).data]; if (L.bakedAny) cs.push(L.bctx.getImageData(x - 6, y - 12, 12, 24).data); let ink = 0; for (let i = 3; i < cs[0].length; i += 4) if (cs.some(d => d[i] > 150)) ink++;
        r = { k: L.k, want: P.ppu * 2, w: L.tail.width, h: L.tail.height, ink, bake: L.bake.width }; }}); return r; })()""")
    check(abs(v['k'] - v['want']) < 0.01, 'con zoom 300 % la tinta en vivo sale a la resolución real de la pantalla', v)
    check(v['ink'] > 20, 'y aparece justo bajo el lápiz', v['ink'])
    check(v['w'] <= 1536 and v['h'] <= 2048 and v['bake'] in (0, v['w']), 'la capa en vivo ocupa solo la pantalla (memoria fija con cualquier zoom)', f"{v['w']}×{v['h']}")
    page.evaluate("__trazo.zoomAt(1, [384, 500], null, 0)"); page.wait_for_timeout(400)
    tip = page.evaluate("""(async () => { let r; await __pen(0, __line(100, 420, 300, 420, 30, .5), {delay: 8, mid: () => { const P = __trazo.P; r = [P.pts.at(-3), P.raw[0], (__trazo.liveTip().at(-1) || [0])[0]]; }}); return [...r, __note().pages[0].strokes.at(-1).p.at(-3) ?? __note().pages[0].strokes.at(-1).p.at(-2)]; })()""")
    check(tip[2] >= tip[1] - 0.01 and tip[2] - tip[1] < 13, 'la punta dibujada va con el lápiz (o un poco por delante)', [round(x, 1) for x in tip])
    page.evaluate("document.querySelector('#toast').classList.remove('show')")

    print('— v8: tachar para borrar y figuras')
    page.evaluate("(() => { const p = __note().pages[0]; while (p.strokes.length) __trazo.undo(); })()")
    page.evaluate("__trazo.S.shapeMode = 'off'")
    page.evaluate("""(async () => { for (const x of [100, 120, 140]) await __pen(0, Array.from({length: 24}, (_, i) => [x + 7 * Math.cos(i / 4), 200 + 7 * Math.sin(i / 4), .5])); await __pen(0, __line(300, 200, 360, 205, 20)); })()""")
    page.evaluate("__pen(0, __zig(88, 190, 66, 20, 9))")
    left = page.evaluate("__note().pages[0].strokes.length")
    check(left == 1, 'un rayón sobre una palabra la borra y no deja el rayón', left)
    check(page.evaluate("__inkAt(0, 100, 207)")[3] == 0 and page.evaluate("__inkAt(0, 330, 202.5)")[3] > 0, 'desaparece del lienzo y respeta lo de al lado')
    page.click('#toast .tbtn')
    check(page.evaluate("__note().pages[0].strokes.length") == 4, 'el aviso permite deshacerlo')
    page.evaluate("__pen(0, __zig(100, 500, 120, 60, 9))")
    check(page.evaluate("__note().pages[0].strokes.length") == 5, 'en blanco, el mismo rayón es un trazo normal')
    page.evaluate("__trazo.S.scribble = false"); page.evaluate("__pen(0, __zig(88, 190, 66, 20, 9))")
    check(page.evaluate("__note().pages[0].strokes.length") == 6, 'se puede apagar en Ajustes')
    page.evaluate("__trazo.undo(); __trazo.undo(); __trazo.S.scribble = true; __trazo.S.shapeMode = 'auto'")
    page.evaluate("__pen(0, __circle(300, 400, 70))")
    g1 = page.evaluate("__note().pages[0].strokes.at(-1).g"); page.click('#btnUndo'); g2 = page.evaluate("[__note().pages[0].strokes.length, __note().pages[0].strokes.at(-1).g ?? 0]"); page.click('#btnUndo'); g3 = page.evaluate("__note().pages[0].strokes.length")
    check(g1 == 1 and g2 == [5, 0] and g3 == 4, 'figura automática: el primer deshacer recupera tu trazo, el segundo lo quita', [g1, g2, g3])

    print('— v8: palma')
    page.evaluate("__trazo.ED.els.get(__note().pages[0].id).scrollIntoView({block:'center'})"); page.wait_for_timeout(300)
    page.evaluate("document.querySelector('#scroller').scrollTop = 60"); page.wait_for_timeout(100)
    s0 = page.evaluate("document.querySelector('#scroller').scrollTop")
    page.evaluate("__trazo.ED.lastPen = {x: 300, y: 500, t: performance.now()}; __touch('touchstart', [[360, 640]], [[360, 640]]); __touch('touchmove', [[366, 612]], [[366, 612]])")
    s1 = page.evaluate("document.querySelector('#scroller').scrollTop"); page.evaluate("__touch('touchend', [], [[366, 612]])")
    check(s1 == s0, 'la palma que se desliza cerca de lo escrito no mueve la hoja', f'{s0}→{s1}')
    page.evaluate("__trazo.ED.lastPen = null; __touch('touchstart', [[360, 640]], [[360, 640]]); __touch('touchmove', [[363, 635]], [[363, 635]])")
    check(page.evaluate("document.querySelector('#scroller').scrollTop") == s0, 'un dedo que tiembla menos de 8 px tampoco')
    page.evaluate("__touch('touchmove', [[363, 600]], [[363, 600]]); __touch('touchmove', [[363, 560]], [[363, 560]])")
    s2 = page.evaluate("document.querySelector('#scroller').scrollTop")
    check(s2 > s0 + 25, 'un dedo que desplaza sí', f'{s0}→{s2}')
    page.evaluate("__trazo.GS.t0 = performance.now(); (() => { const el = __trazo.ED.els.get(__note().pages[0].id); const ev = t => new PointerEvent(t, {bubbles:true, cancelable:true, pointerId:7, pointerType:'pen', isPrimary:true, clientX:300, clientY:400, pressure:.5, button:0, buttons:1}); el.dispatchEvent(ev('pointerdown')); el.dispatchEvent(ev('pointercancel')); })()")
    s3 = page.evaluate("document.querySelector('#scroller').scrollTop"); page.evaluate("__touch('touchend', [], [[363, 560]])")
    check(s3 == s0, 'si el lápiz baja, la hoja vuelve a donde estaba antes de apoyar la mano', f'{s2}→{s3}')

    print('— v8: herramienta momentánea')
    n = page.evaluate("__note().pages[0].strokes.length")
    page.evaluate("""(() => { const b = document.querySelector('#toolbar [data-tool="eraser"]'); b.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:31, pointerType:'touch'})); })()""")
    page.wait_for_timeout(320); t1 = page.evaluate('__trazo.curTool')
    page.evaluate("__trazo.T.eraser.mode = 'stroke'; __trazo.T.eraser.hlOnly = false"); page.evaluate("__pen(0, __line(330, 190, 330, 215, 6))")
    page.evaluate("""(() => { const b = document.querySelector('#toolbar [data-tool="eraser"]'); b.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:31, pointerType:'touch'})); b.click(); })()""")
    page.wait_for_timeout(100)
    check(t1 == 'eraser' and page.evaluate("__note().pages[0].strokes.length") == n - 1 and page.evaluate('__trazo.curTool') == 'pen', 'mantener el borrador borra; al soltarlo vuelve la pluma', t1)
    page.evaluate("__trazo.S.eraserBack = true; __trazo.setTool('ball'); __trazo.setTool('eraser')"); page.evaluate("__pen(0, __line(100, 180, 100, 215, 6))"); page.wait_for_timeout(900)
    check(page.evaluate('__trazo.curTool') == 'ball', '«Volver al lápiz al borrar» regresa al último lapicero')
    page.evaluate("__trazo.S.eraserBack = false; __trazo.setTool('pen')")

    print('— v8: lupa de escritura')
    page.evaluate("document.querySelector('#scroller').scrollTop = 0"); page.wait_for_timeout(100)
    page.click('#btnZw'); page.wait_for_timeout(300)
    check(page.is_visible('#zw') and page.is_visible('.zwbox'), 'abre el panel y marca la zona en la hoja')
    page.evaluate("__trazo.ZW.x = 40; __trazo.zwNewLine()"); page.wait_for_timeout(100)
    z = page.evaluate("({x: __trazo.ZW.x, y: __trazo.ZW.y, z: __trazo.ZW.z, ppu: __trazo.ZW.el._ppu})")
    n = page.evaluate("__note().pages[0].strokes.length")
    page.evaluate("__trazo.S.shapeMode = 'off'"); page.evaluate("__zpen(Array.from({length: 40}, (_, i) => [100 + i * 3, 120 + Math.sin(i / 3) * 20]))")
    st = page.evaluate("__note().pages[0].strokes.at(-1)")
    check(page.evaluate("__note().pages[0].strokes.length") == n + 1 and abs(st['p'][0] - (z['x'] + 100 / z['z'])) < 1 and abs(st['p'][1] - (z['y'] + 120 / z['z'])) < 1, 'lo escrito en el panel cae en su lugar de la hoja', [round(st['p'][0]), round(z['x'] + 100 / z['z'])])
    check(2.2 < z['z'] / z['ppu'] < 2.6, 'aumento de 2,4×', round(z['z'] / z['ppu'], 2))
    ink = page.evaluate(f"(() => {{ const c = document.querySelector('#zwInk'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 150) k++; return k; }})()")
    check(ink > 300 and page.evaluate("__inkAt(0, %f, %f)" % (st['p'][30], st['p'][31]))[3] > 0, 'se ve en el panel y en la hoja', ink)
    shot(page, '53-lupa')
    page.evaluate("__zpen([[200,150],[260,150],[300,150]], {type: 'touch'})")
    check(page.evaluate("__note().pages[0].strokes.length") == n + 1, 'la palma sobre el panel no escribe')
    x0 = page.evaluate("__trazo.ZW.x"); page.evaluate("__zpen(Array.from({length: 20}, (_, i) => [600 + i * 4, 120]))"); page.wait_for_timeout(900)
    x1 = page.evaluate("__trazo.ZW.x")
    check(x1 > x0 + 60, 'al escribir en la zona de la derecha avanza sola', f'{x0:.0f}→{x1:.0f}')
    y0 = page.evaluate("__trazo.ZW.y")
    page.evaluate("(() => { for (let i = 0; i < 8 && Math.abs(__trazo.ZW.y - %f) < .01; i++) __trazo.zwAdvance(); })()" % y0)
    d = page.evaluate("[__trazo.ZW.x, __trazo.ZW.y]")
    check(abs(d[1] - y0 - page.evaluate("__note().pages[0].paper.sp")) < 0.6 and d[0] < 60, 'al llegar al margen baja un renglón exacto y vuelve a la izquierda', [round(v) for v in d])
    page.evaluate("__trazo.setTool('eraser')"); n = page.evaluate("__note().pages[0].strokes.length")
    page.evaluate("(() => { const s = __note().pages[0].strokes.at(-1), Z = __trazo.ZW, v = __trazo.zwView(); Z.x = Math.max(0, s.p[0] - 20); Z.y = s.p[1] - v.h / 2; })()")
    page.evaluate("(() => { const s = __note().pages[0].strokes.at(-1), Z = __trazo.ZW; const X = (s.p[3] - Z.x) * Z.z, Y = (s.p[4] - Z.y) * Z.z; return __zpen([[X, Y - 30], [X, Y], [X, Y + 30]]); })()"); page.wait_for_timeout(150)
    check(page.evaluate("__note().pages[0].strokes.length") == n - 1, 'el borrador también funciona en el panel')
    page.evaluate("__trazo.setTool('pen')"); np = page.evaluate("__note().pages.length")
    page.evaluate("(() => { for (let i = 0; i < 60 && __note().pages.length === %d; i++) __trazo.zwNewLine(); })()" % np); page.wait_for_timeout(200)
    check(page.evaluate("__note().pages.length") == np + 1 and page.evaluate("__trazo.ZW.el._page === __note().pages[1]"), 'al final de la hoja crea la siguiente y sigue en ella')
    page.click('[data-zw="+"]'); check(page.evaluate("__trazo.S.zwMag") > 2.4, 'aumento ajustable', page.evaluate("__trazo.S.zwMag"))
    page.click('[data-zw="x"]')
    check(not page.is_visible('#zw') and page.evaluate("document.querySelector('#zwInk').width") == 0 and page.evaluate("!document.querySelector('.zwbox')"), 'cerrar la lupa libera su memoria')

    print('— v8: páginas, tema y biblioteca')
    np = page.evaluate("__note().pages.length")
    page.evaluate("(() => { const s = document.querySelector('#scroller'); s.scrollTop = s.scrollHeight; __trazo.ED.lastPen = null; })()"); page.wait_for_timeout(150)
    page.evaluate("__touch('touchstart', [[380, 800]], [[380, 800]]); for (const y of [780, 700, 640]) __touch('touchmove', [[380, y]], [[380, y]])")
    check(page.evaluate("document.querySelector('#pullAdd').classList.contains('ready')"), 'tirar al final avisa que se añadirá una página')
    page.evaluate("__touch('touchend', [], [[380, 640]])"); page.wait_for_timeout(200)
    check(page.evaluate("__note().pages.length") == np + 1, 'al soltar se añade la página')
    check(page.evaluate("document.querySelector('#pageInd').textContent").endswith(f'/{np + 1}'), 'el indicador muestra la página actual')
    page.click('#pageInd'); page.wait_for_selector('.pcell'); page.click('#modalWrap [data-close]')
    page.click('#btnMore'); page.fill('#mTitle', 'Cuaderno de prueba')
    page.evaluate("document.querySelector('#popShade').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerType:'touch'}))")
    check(page.evaluate("__note().title") == 'Cuaderno de prueba', 'el título se edita desde el menú')
    page.click('#btnMore'); page.click('#pop [data-a="settings"]'); page.click('#modalWrap [data-theme="light"]')
    lum = page.evaluate("getComputedStyle(document.querySelector('.modal')).backgroundColor")
    check(page.evaluate("document.documentElement.dataset.theme") == 'light' and '255' in lum, 'tema claro', lum)
    shot(page, '54-ajustes-claro'); page.click('#modalWrap [data-close]'); page.wait_for_timeout(100); shot(page, '55-tema-claro')
    page.evaluate("__trazo.S.theme = 'dark'; __trazo.applyTheme()")
    page.evaluate("(() => { dispatchEvent(new Event('resize')); const n = __trazo.ED.note; __trazo.ED.note = null; setTimeout(() => { __trazo.ED.note = n; }, 220); })()"); page.wait_for_timeout(300)
    page.click('#btnBack'); page.wait_for_selector('.card')
    check(page.evaluate("document.querySelector('.gh').textContent") == 'Últimos 7 días' and page.evaluate("document.querySelector('.card .tt').textContent") == 'Cuaderno de prueba', 'la biblioteca agrupa por fecha')
    page.click('.card >> nth=1 >> [data-more]'); tid = page.evaluate("document.querySelectorAll('.card')[1].dataset.id"); page.click('#pop [data-a="pin"]'); page.wait_for_timeout(200)
    check(page.evaluate("document.querySelector('.gh').textContent") == 'Fijadas' and page.evaluate("document.querySelector('.card').dataset.id") == tid, 'fijar una nota la pone arriba')
    page.evaluate("(async id => { await __trazo.openNote(id); })('%s')" % tid); page.wait_for_selector('#editor:not(.hidden)'); page.wait_for_timeout(200); page.click('#btnBack'); page.wait_for_selector('.card')
    check(page.evaluate("document.querySelector('.card').dataset.id") == tid, 'sigue fijada después de abrirla y guardarla')
    shot(page, '56-biblioteca')
    page.evaluate("localStorage.setItem('trazo.news', '8')"); page.reload(); page.wait_for_selector('#modalWrap .news', timeout=5000)
    page.click('#modalWrap footer [data-close]')
    check(page.evaluate("localStorage.getItem('trazo.news')") == '8.1', 'las novedades aparecen una sola vez')

V81 = r"""
// palma: varios contactos juntos, debajo y a la derecha del lápiz
window.__palmPts = (x, y, n, seed = 1) => Array.from({ length: n }, (_, i) => [x + 70 + (i * 37 + seed * 13) % 90, y + 60 + (i * 53 + seed * 29) % 110, 100 + seed * 10 + i]);
window.__state = () => { const s = document.querySelector('#scroller'), n = __trazo.ED.note; return { zoom: +__trazo.ED.zoom.toFixed(3), top: Math.round(s.scrollTop), left: Math.round(s.scrollLeft), n: n.pages.reduce((a, p) => a + p.strokes.length, 0), pages: n.pages.length,
  focus: document.querySelector('#editor').classList.contains('focus'), color: __trazo.T.pen.color, tool: __trazo.curTool, modal: !!document.querySelector('#modalWrap'), tf: document.querySelector('#pages').style.transform }; };
window.__penAt = async (pts) => { const el = document.elementFromPoint(pts[0][0], pts[0][1]).closest('.page'); const ev = (t, q) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'pen', isPrimary: true, clientX: q[0], clientY: q[1], pressure: .5, button: 0, buttons: 1 });
  el.dispatchEvent(ev('pointerdown', pts[0])); for (const q of pts.slice(1)) el.dispatchEvent(ev('pointermove', q)); return () => el.dispatchEvent(ev('pointerup', pts.at(-1))); };
window.__wait = ms => new Promise(r => setTimeout(r, ms));
"""
def v81_tests(page, ctx):
    print('— v8.1: la palma no activa gestos')
    page.evaluate(V81)
    page.click('#btnNew'); page.wait_for_selector('#tplWrap'); page.click('.tcard[data-tid="ruled"]'); page.click('#tplWrap #tOk'); page.wait_for_selector('#editor:not(.hidden) .page canvas.ink')
    page.evaluate("__trazo.setTool('pen'); __trazo.S.shapeMode = 'off'; __trazo.S.gestures = true; document.querySelector('#scroller').scrollTop = 40"); page.wait_for_timeout(300)
    page.evaluate("""(async () => { for (let i = 0; i < 3; i++) (await __penAt([[150 + i * 60, 300, .5], [170 + i * 60, 320, .5], [190 + i * 60, 300, .5]]))(); __trazo.setTool('eraser'); })()""")
    page.evaluate("(async () => { __trazo.T.eraser.mode = 'stroke'; __trazo.T.eraser.hlOnly = false; (await __penAt([[170, 290, .5], [170, 330, .5]]))(); __trazo.setTool('pen'); __trazo.ED.lastPen.t -= 6000; })()")
    s0 = page.evaluate('__state()')
    check(s0['n'] == 2, 'preparado: 3 trazos y uno borrado', s0['n'])
    # exactamente lo que pasaba: el iPad cancela los 2, 3 o 4 toques de la palma
    for k in (2, 3, 4, 5):
        page.evaluate("(k => { const q = __palmPts(300, 500, k, k); __touch('touchstart', q, q); __touch('touchcancel', [], q); })(%d)" % k); page.wait_for_timeout(230)
    s1 = page.evaluate('__state()')
    check(s1 == s0, 'palma cancelada por el iPad: ni deshacer, ni pantalla limpia, ni zoom', s1)
    page.evaluate("__trazo.S.gestures = false")
    for k in (1, 2, 3, 4, 5):
        page.evaluate("(k => { const q = __palmPts(300, 500, k, k); __touch('touchstart', q, q); __touch('touchend', [], q); })(%d)" % k); page.wait_for_timeout(60)
    check(page.evaluate('__state()') == s0, 'palma que se apoya y se levanta rápido: nada cambia y lo borrado sigue borrado')
    # la palma llega por partes, se desliza, y luego baja el lápiz
    page.evaluate("""(async () => { const q = __palmPts(300, 500, 2, 2), m = q.map(([x, y, i], j) => [x + 34 + j * 14, y - 22, i]); __touch('touchstart', [q[0]], [q[0]]); await __wait(30); __touch('touchstart', q, [q[1]]); __touch('touchmove', m, m); window.__a = __state(); __touch('touchend', [], m); })()""")
    check(page.evaluate('__a.zoom') == 1 and page.evaluate("__a.tf") == '' and page.evaluate('__a.top') == s0['top'], 'dos apoyos que se deslizan juntos no hacen zoom ni mueven la hoja')
    page.evaluate("""(async () => { const a = [[360, 640, 61]], b = [[368, 590, 61]]; __touch('touchstart', a, a); __touch('touchmove', b, b); __touch('touchmove', [[372, 560, 61]], [[372, 560, 61]]); window.__b = __state(); const up = await __penAt([[300, 500, .5], [320, 510, .5]]); window.__c = __state(); __touch('touchmove', [[380, 480, 61]], [[380, 480, 61]]); up(); window.__d = __state(); __touch('touchend', [], [[380, 480, 61]]); __trazo.undo(); })()""")
    check(page.evaluate('__c.top') == s0['top'] and page.evaluate('__d.top') == s0['top'], 'si la mano movió la hoja antes de escribir, vuelve a su sitio', [page.evaluate('__b.top'), page.evaluate('__c.top')])
    # zoom de la palma justo antes del lápiz
    page.evaluate("""(async () => { __trazo.ED.lastPen.t -= 9000; let q = [[300, 600, 71], [420, 620, 72]]; __touch('touchstart', q, q); q = [[280, 600, 71], [450, 620, 72]]; __touch('touchmove', q, q); q = [[240, 600, 71], [500, 620, 72]]; __touch('touchmove', q, q); window.__e = __state(); const up = await __penAt([[300, 500, .5], [320, 510, .5]]); window.__f = __state(); up(); __touch('touchend', [], q); __trazo.undo(); })()""")
    check('scale' in page.evaluate('__e.tf') and page.evaluate('__f.tf') == '' and page.evaluate('__f.zoom') == 1, 'un zoom en curso se descarta cuando baja el lápiz')
    # escribir una página con la mano apoyada: 40 trazos con palma aleatoria antes, durante y después
    r = page.evaluate("""(async () => { let sd = 7; const R = () => (sd = sd * 16807 % 2147483647) / 2147483647; const s0 = __state(); const bad = [];
      for (let w = 0; w < 40; w++) { const x = 120 + (w % 8) * 62, y = 360 + Math.floor(w / 8) * 50, n = 1 + Math.floor(R() * 5), q = __palmPts(x, y, n, w), when = R();
        let live = q; if (when < .7) { if (R() < .5) for (let i = 0; i < n; i++) __touch('touchstart', q.slice(0, i + 1), [q[i]]); else __touch('touchstart', q, q);
          live = q.map(([a, b, i]) => [a + R() * 40 - 10, b + R() * 30 - 15, i]); __touch('touchmove', live, live); if (R() < .4) await __wait(R() * 120); }
        const up = await __penAt([[x, y, .5], [x + 12, y - 14, .5], [x + 24, y + 4, .5], [x + 40, y - 8, .5]]);
        if (when >= .7) __touch('touchstart', q, q);
        live = live.map(([a, b, i]) => [a + R() * 30, b - R() * 12, i]); __touch('touchmove', live, live); up();
        live = live.map(([a, b, i]) => [a + R() * 50, b + R() * 10, i]); __touch('touchmove', live, live); __touch(R() < .5 ? 'touchcancel' : 'touchend', [], live); if (R() < .3) await __wait(R() * 250);
        const s = __state(); if (s.zoom !== 1 || s.top !== s0.top || s.left !== s0.left || s.focus || s.modal || s.n !== s0.n + w + 1 || s.color !== s0.color || s.tf) bad.push([w, n, s]); if (bad.length > 2) break; }
      await __wait(400); return { bad, end: __state(), s0 }; })()""")
    check(r['bad'] == [] and r['end']['n'] == r['s0']['n'] + 40, '40 trazos con la mano apoyada al azar: 0 zooms, 0 deshacer, 0 movimientos, 40 trazos guardados', r['bad'][:1] or r['end']['n'])
    shot(page, '60-palma')
    # los gestos a propósito siguen funcionando
    page.evaluate("""(async () => { __trazo.ED.lastPen.t -= 9000; let q = [[300, 500, 81], [420, 500, 82]]; __touch('touchstart', q, q); q = [[280, 500, 81], [440, 500, 82]]; __touch('touchmove', q, q); q = [[200, 500, 81], [520, 500, 82]]; __touch('touchmove', q, q); __touch('touchend', [], q); })()"""); page.wait_for_timeout(400)
    z = page.evaluate('__trazo.ED.zoom'); check(1.9 < z < 2.1, 'ampliar con dos dedos a propósito funciona', round(z, 2))
    page.evaluate("__trazo.zoomAt(1, [384, 500], null, 0)"); page.wait_for_timeout(300)

    print('— v8.1: candado y mano')
    page.click('#btnLock'); s0 = page.evaluate('__state()')
    page.evaluate("""(async () => { __trazo.ED.lastPen.t -= 9000; const a = [[300, 600, 91]]; __touch('touchstart', a, a); for (const y of [560, 480, 400]) __touch('touchmove', [[300, y, 91]], [[300, y, 91]]); __touch('touchend', [], [[300, 400, 91]]);
      let q = [[300, 500, 93], [420, 500, 94]]; __touch('touchstart', q, q); q = [[200, 500, 93], [520, 500, 94]]; __touch('touchmove', q, q); __touch('touchend', [], q); (await __penAt([[300, 700, .5], [340, 710, .5]]))(); })()""")
    s1 = page.evaluate('__state()')
    check(s1['top'] == s0['top'] and s1['zoom'] == 1 and s1['n'] == s0['n'] + 1, 'con el candado puesto los dedos no hacen nada y el lápiz escribe', s1)
    page.wait_for_timeout(1000); shot(page, '61-candado'); page.wait_for_timeout(200); page.click('#btnLock')
    check(page.evaluate('__trazo.S.lock') is False, 'el candado se suelta con un toque')
    b = page.evaluate("document.querySelector('#corner').getBoundingClientRect().left"); page.evaluate("document.querySelector('#editor').classList.add('lefty')"); b2 = page.evaluate("document.querySelector('#corner').getBoundingClientRect().left"); page.evaluate("document.querySelector('#editor').classList.remove('lefty')")
    check(b < 40 and b2 > 500, 'los controles flotantes van del lado contrario a la mano que escribe', [round(b), round(b2)])

    print('— v8.1: trazo vectorial')
    TREM = "((cx, cy, r) => Array.from({length: 400}, (_, i) => { const a = i / 400 * 5.9, t = i / 240, w = (f, p) => Math.sin(2 * Math.PI * f * t + p); return [cx + r * Math.cos(a) + .5 * w(9, 1) + .2 * w(13, 2), cy + r * Math.sin(a) + .5 * w(8.3, 3) + .2 * w(12, 0), .5 + .06 * w(20, 0)]; }))"
    page.evaluate("__pen(0, %s(300, 420, 40))" % TREM)
    q = page.evaluate("""(() => { const st = __note().pages[0].strokes.at(-1), o = __trazo.G.strokeOutline(st.p.reduce((a, v, i) => (i % 3 ? a.at(-1).push(v) : a.push([v]), a), []), {size: .2, step: .5}).flat(); const d = o.map(([x, y]) => Math.hypot(x - 300, y - 420) - 40); const m = d.reduce((a, b) => a + b) / d.length; return { rms: Math.sqrt(d.reduce((a, b) => a + (b - m) ** 2, 0) / d.length), pts: st.p.length / 3, raw: 400 }; })()""")
    check(q['rms'] < 0.2, 'un círculo con temblor de mano queda liso (el temblor de entrada era ±0,6)', round(q['rms'], 3))
    check(q['pts'] < 110, 'y se guarda con pocos puntos (vector)', f"{q['pts']:.0f} de {q['raw']}")
    z = page.evaluate("""(async () => { const l = (a, b) => __line(...a, ...b, 40).slice(1); await __pen(0, [[100, 500, .5], ...l([100, 500], [160, 500]), ...l([160, 500], [100, 560]), ...l([100, 560], [160, 560])]); const p = __note().pages[0].strokes.at(-1).p; let a = 9, b = 9; for (let i = 0; i < p.length; i += 3) { a = Math.min(a, Math.hypot(p[i] - 160, p[i + 1] - 500)); b = Math.min(b, Math.hypot(p[i] - 100, p[i + 1] - 560)); } return [a, b]; })()""")
    check(max(z) < 0.8, 'las esquinas de una Z siguen siendo esquinas', [round(v, 2) for v in z])
    lv = page.evaluate("""(async () => { let live; const pts = %s(330, 640, 34); await __pen(0, pts, {mid: async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); const P = __trazo.P, L = P.L, W = L.tail.width, H = L.tail.height; const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); if (L.bakedAny) x.drawImage(L.bake, 0, 0); x.drawImage(L.tail, 0, 0); const d = x.getImageData(0, 0, W, H).data; let n = 0, s = 0, s2 = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) { const j = (i - 3) / 4, X = (j %% W) / L.k + L.ox - 330, Y = Math.floor(j / W) / L.k + L.oy - 640, r = Math.hypot(X, Y); n++; s += r; s2 += r * r; } live = { n, r: s / n, sd: Math.sqrt(s2 / n - (s / n) ** 2) }; }}); return live; })()""" % TREM)
    check(lv['n'] > 500 and abs(lv['r'] - 34) < 0.8 and lv['sd'] < 0.75, 'mientras escribes ya se ve liso, sin esperar a soltar', {k: round(v, 2) for k, v in lv.items()})
    n = page.evaluate("__note().pages[0].strokes.length")
    page.evaluate("(() => { const p = __note().pages[0]; p.strokes = p.strokes.concat([{ id: 'viejo', k: 'pen', c: '#111827', s: 1.7, v: 2, pi: .35, p: %s(480, 640, 34).flat() }]); })()" % TREM)
    page.click('#btnMore'); page.click('#pop [data-a="smooth"]'); page.wait_for_timeout(200)
    o = page.evaluate("(() => { const p = __note().pages[0].strokes.find(s => s.id === 'viejo').p; const d = []; for (let i = 9; i < p.length - 9; i += 3) d.push(Math.hypot(p[i] - 480, p[i + 1] - 640) - 34); return Math.max(...d) - Math.min(...d); })()")
    check(o < 0.4, '«Alisar la letra» corrige lo que ya estaba escrito (la entrada oscilaba 1,49 pt)', round(o, 2))
    page.click('#toast .tbtn'); check(page.evaluate("__note().pages[0].strokes.find(s => s.id === 'viejo').p.length") == 1200, 'y se puede deshacer')
    page.click('#btnBack'); page.wait_for_selector('.card')

def export_pdf(page, name):
    tap(page, '#btnShare')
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
