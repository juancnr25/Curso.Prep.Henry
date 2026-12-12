// Lienzo · firmas digitales: foto de una firma → PNG transparente del color que elijas.
// La foto se reduce a ≤3 MP, el recorte a ≤1600 px y la vista previa se calcula a ≤900 px.
import {
  $, h, icon, uid, clamp, MEM, mkCanvas, freeCanvas, ctx2d, settings, saveSettings, toast, busy, modal, promptText, confirmBox,
  pickFiles, loadImage, toBlob, deliver, stamp, repo, pickColor, PALETTES, slider, toggle, seg, hex2rgb, nextFrame, esc,
} from './core.js';
import * as IP from './imgproc.js';

const DPR = Math.min(window.devicePixelRatio || 1, MEM.maxDpr);
const SRC_PIXELS = 3e6, WORK_SIDE = 1600, PREV_SIDE = 900;
const S = settings.sig = { sensitivity: 0, softness: 0.35, speck: 14, thickness: 0, color: '#1f3a93', original: false, margin: 16, height: 0, view: 'checker', ...settings.sig };

let root, stage, cv, cx, panel;
let step = 'empty', visible = false, need = false;
let src = null, rot = 0, angle = 0, frame = null, cropR = null;
let work = null, small = null, smallData = null, result = null, lastT = 0;
let drag = null, checker = null;
const V = { s: 1, ox: 0, oy: 0 };

/* ---------- geometría del recorte (marco = foto girada) ---------- */
function updateFrame() {
  const th = (rot * 90 + angle) * Math.PI / 180, c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th));
  const fw = src.width * c + src.height * s, fh = src.width * s + src.height * c;
  frame = { w: fw, h: fh, th };
}
function mapSrc(x) { x.translate(frame.w / 2, frame.h / 2); x.rotate(frame.th); x.translate(-src.width / 2, -src.height / 2); }

/* ---------- carga ---------- */
async function loadPhoto() {
  const [f] = await pickFiles('image/*'); if (!f) return;
  const done = busy('Abriendo foto…');
  try {
    clearWork(); freeCanvas(src);
    ({ canvas: src } = await loadImage(f, SRC_PIXELS, 2400, 'sig'));
    rot = 0; angle = 0; updateFrame();
    cropR = { x: frame.w * 0.04, y: frame.h * 0.04, w: frame.w * 0.92, h: frame.h * 0.92 };
    setStep('crop');
  } catch (e) { console.error(e); toast('No se pudo abrir la foto'); } finally { done(); }
}
function clearWork() { [work, small, result].forEach(freeCanvas); work = small = result = null; smallData = null; }

function buildWork() {
  const c = { x: Math.max(0, cropR.x), y: Math.max(0, cropR.y) }; c.w = Math.min(frame.w, cropR.x + cropR.w) - c.x; c.h = Math.min(frame.h, cropR.y + cropR.h) - c.y;
  if (c.w < 8 || c.h < 8) { toast('El recorte es muy pequeño'); return false; }
  const k = Math.min(1, WORK_SIDE / Math.max(c.w, c.h));
  clearWork();
  work = mkCanvas(c.w * k, c.h * k, 'sig');
  const x = ctx2d(work);
  x.fillStyle = '#fff'; x.fillRect(0, 0, work.width, work.height);
  x.imageSmoothingQuality = 'high'; x.scale(k, k); x.translate(-c.x, -c.y); mapSrc(x); x.drawImage(src, 0, 0);
  const ks = Math.min(1, PREV_SIDE / Math.max(work.width, work.height));
  small = mkCanvas(work.width * ks, work.height * ks, 'sig');
  const y = ctx2d(small); y.imageSmoothingQuality = 'high'; y.drawImage(work, 0, 0, small.width, small.height);
  smallData = y.getImageData(0, 0, small.width, small.height);
  small.ks = ks;
  result = mkCanvas(small.width, small.height, 'sig');
  return true;
}

/* ---------- procesamiento ---------- */
function params(scale) {
  const t = S.thickness;
  return { sensitivity: S.sensitivity, softness: S.softness, speck: Math.round(S.speck * scale * scale), thickness: t ? Math.sign(t) * Math.max(1, Math.round(Math.abs(t) * scale)) : 0 };
}
let raf = 0;
function queue() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; preview(); }); }
function preview() {
  if (!smallData) return;
  const w = small.width, hh = small.height;
  const { alpha, threshold } = IP.extractSignature(smallData.data, w, hh, params(small.ks));
  lastT = threshold;
  const out = IP.colorize(alpha, smallData.data, w, hh, hex2rgb(S.color), S.original);
  ctx2d(result).putImageData(new ImageData(out, w, hh), 0, 0);
  const info = $('.sg-info', root); if (info) info.textContent = `umbral ${(threshold * 100).toFixed(0)} %`;
  req();
}
// Firma final a resolución completa, recortada al contenido + margen y al alto pedido
function renderFinal(color = S.color, original = S.original) {
  const w = work.width, hh = work.height, data = ctx2d(work).getImageData(0, 0, w, hh).data;
  const { alpha } = IP.extractSignature(data, w, hh, params(1));
  const bb = IP.alphaBBox(alpha, w, hh, 6);
  if (!bb) return null;
  const rgba = IP.colorize(alpha, data, w, hh, hex2rgb(color), original);
  const full = mkCanvas(bb.w, bb.h, 'tmp');
  ctx2d(full).putImageData(new ImageData(rgba, w, hh), -bb.x, -bb.y, bb.x, bb.y, bb.w, bb.h);
  const k = S.height ? S.height / bb.h : 1, m = Math.round(S.margin);
  const out = mkCanvas(Math.round(bb.w * k) + m * 2, Math.round(bb.h * k) + m * 2, 'tmp'), x = ctx2d(out);
  x.imageSmoothingQuality = 'high'; x.drawImage(full, m, m, Math.round(bb.w * k), Math.round(bb.h * k));
  freeCanvas(full);
  return out;
}
async function withFinal(fn) {
  if (!work) return;
  const done = busy('Procesando firma…'); await nextFrame();
  let c;
  try { c = renderFinal(); } finally { done(); }
  if (!c) return toast('No se detectó tinta: sube la sensibilidad');
  try { await fn(c); } finally { freeCanvas(c); }
}
const exportPNG = () => withFinal(async (c) => deliver(await toBlob(c), `firma-${stamp()}.png`, `${c.width}×${c.height} px · fondo transparente`));
async function copyPNG() {
  if (!work || !navigator.clipboard?.write || !window.ClipboardItem) return toast('Copiar imagen no está disponible aquí');
  try {
    const p = (async () => { const c = renderFinal(); const b = await toBlob(c); freeCanvas(c); return b; })();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': p })]);
    toast('Firma copiada: pégala en Notas, Pages o Word');
  } catch (e) { console.error(e); toast('No se pudo copiar'); }
}
const saveToLibrary = () => withFinal(async (c) => {
  const name = await promptText('Nombre de la firma', 'Mi firma ' + new Date().toLocaleDateString('es-PE'));
  if (name === null) return;
  await repo.put('signatures', { id: uid(), name: name || 'Firma', created: Date.now(), color: S.color, w: c.width, h: c.height, blob: await toBlob(c) });
  toast('Guardada en tu biblioteca'); renderPanel();
});
const sendToEditor = () => withFinal(async (c) => { const ed = await import('./editor.js'); if (ed.placeCanvas(c, 'Firma')) { root.dispatchEvent(new CustomEvent('goto', { bubbles: true, detail: 'editor' })); toast('Firma añadida como capa'); } });

/* ---------- biblioteca ---------- */
let urls = [];
async function libraryCards() {
  urls.forEach(URL.revokeObjectURL); urls = [];
  const list = (await repo.all('signatures')).sort((a, b) => b.created - a.created);
  if (!list.length) return h('p', { class: 'mut' }, 'Aún no guardaste firmas.');
  return h('div', { class: 'sg-lib' }, list.map((it) => {
    const u = URL.createObjectURL(it.blob); urls.push(u);
    return h('div', { class: 'sg-card' },
      h('div', { class: 'sg-img checker' }, h('img', { src: u, alt: it.name })),
      h('div', { class: 'sg-meta' }, h('b', {}, it.name), h('small', { class: 'mono mut' }, `${it.w}×${it.h}`)),
      h('div', { class: 'row' },
        h('button', { class: 'ib', title: 'Exportar PNG', html: icon('download'), onclick: () => exportSaved(it) }),
        h('button', { class: 'ib', title: 'Al editor', html: icon('layers'), onclick: () => savedToEditor(it) }),
        h('button', { class: 'ib', title: 'Renombrar', html: icon('text'), onclick: async () => { const n = await promptText('Nombre', it.name); if (n) { it.name = n; await repo.put('signatures', it); renderPanel(); } } }),
        h('button', { class: 'ib danger', title: 'Eliminar', html: icon('trash'), onclick: async () => { if (await confirmBox('Eliminar firma', `¿Eliminar “${it.name}”?`, 'Eliminar', 'danger')) { await repo.del('signatures', it.id); renderPanel(); } } })));
  }));
}
async function savedCanvas(it, color) {
  const b = await createImageBitmap(it.blob), c = mkCanvas(b.width, b.height, 'tmp'), x = ctx2d(c);
  x.drawImage(b, 0, 0); b.close?.();
  if (color) { x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height); }
  return c;
}
async function exportSaved(it) {
  let color = it.color;
  const row = h('div', { class: 'swrow' });
  const prev = h('div', { class: 'sw big', style: { background: color } });
  const sel = (c) => { color = c; prev.style.background = c; };
  row.append(...PALETTES['Tintas de firma'].map((c) => h('button', { class: 'sw', style: { background: c }, onclick: () => sel(c) })),
    h('button', { class: 'btn', onclick: async () => { const c = await pickColor(color, 'Color de la firma'); if (c) sel(c); } }, 'Más…'));
  const ok = await modal({ title: 'Exportar “' + it.name + '”', body: h('div', { class: 'col' }, h('div', { class: 'row' }, prev, h('span', { class: 'mut' }, 'Elige el color del PNG')), row), actions: [{ label: 'Cancelar', value: false }, { label: 'Exportar', kind: 'primary', value: true }] });
  if (!ok) return;
  const c = await savedCanvas(it, color);
  const b = await toBlob(c); freeCanvas(c);
  deliver(b, `${it.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'firma'}.png`, `${it.w}×${it.h} px`);
}
async function savedToEditor(it) {
  const c = await savedCanvas(it), ed = await import('./editor.js');
  if (ed.placeCanvas(c, it.name)) { root.dispatchEvent(new CustomEvent('goto', { bubbles: true, detail: 'editor' })); toast('Firma añadida como capa'); }
  freeCanvas(c);
}

/* ---------- vista ---------- */
const req = () => { if (!need) { need = true; requestAnimationFrame(render); } };
function viewFor(w, hh) {
  const r = stage.getBoundingClientRect(), pad = 28;
  V.s = Math.min((r.width - pad * 2) / w, (r.height - pad * 2) / hh);
  V.ox = (r.width - w * V.s) / 2; V.oy = (r.height - hh * V.s) / 2;
}
function render() {
  need = false; if (!visible) return;
  const x = cx, W = cv.width, HH = cv.height;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
  x.fillStyle = '#0a0c0f'; x.fillRect(0, 0, W, HH);
  if (step === 'crop' && src) {
    viewFor(frame.w, frame.h);
    x.setTransform(DPR * V.s, 0, 0, DPR * V.s, DPR * V.ox, DPR * V.oy);
    x.save(); mapSrc(x); x.drawImage(src, 0, 0); x.restore();
    const c = cropR, px = 1 / V.s;
    x.fillStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.rect(-1e5, -1e5, 2e5, 2e5); x.rect(c.x, c.y, c.w, c.h); x.fill('evenodd');
    x.strokeStyle = '#f59e0b'; x.lineWidth = 2 * px; x.strokeRect(c.x, c.y, c.w, c.h);
    x.fillStyle = '#f59e0b'; const hs = 14 * px;
    for (const [qx, qy] of corners(c)) x.fillRect(qx - hs / 2, qy - hs / 2, hs, hs);
  } else if (step === 'adjust' && result) {
    viewFor(result.width, result.height);
    const rx = DPR * V.ox, ry = DPR * V.oy, rw = DPR * V.s * result.width, rh = DPR * V.s * result.height;
    if (S.view === 'checker') {
      if (!checker) { const t = mkCanvas(16, 16, 'ui'), y = ctx2d(t); y.fillStyle = '#dcdcdc'; y.fillRect(0, 0, 16, 16); y.fillStyle = '#f6f6f6'; y.fillRect(0, 0, 8, 8); y.fillRect(8, 8, 8, 8); checker = x.createPattern(t, 'repeat'); }
      x.fillStyle = checker;
    } else x.fillStyle = S.view === 'white' ? '#ffffff' : '#1b1f26';
    x.fillRect(rx, ry, rw, rh);
    x.imageSmoothingQuality = 'high'; x.drawImage(result, rx, ry, rw, rh);
  }
}
const corners = (c) => [[c.x, c.y, 'tl'], [c.x + c.w, c.y, 'tr'], [c.x, c.y + c.h, 'bl'], [c.x + c.w, c.y + c.h, 'br']];
function resize() {
  const r = stage.getBoundingClientRect(); if (r.width < 40) return;
  cv.width = Math.round(r.width * DPR); cv.height = Math.round(r.height * DPR); req();
}
function toFrame(e) { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - V.ox) / V.s, y: (e.clientY - r.top - V.oy) / V.s }; }
function onDown(e) {
  if (step !== 'crop') return;
  e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {}
  const p = toFrame(e), hs = 28 / V.s, c = cropR;
  const hit = corners(c).find(([x, y]) => Math.abs(p.x - x) < hs && Math.abs(p.y - y) < hs);
  if (hit) drag = { mode: hit[2], c0: { ...c }, p0: p, id: e.pointerId };
  else if (p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h) drag = { mode: 'move', c0: { ...c }, p0: p, id: e.pointerId };
  else drag = { mode: 'new', p0: p, id: e.pointerId };
}
function onMove(e) {
  if (!drag || drag.id !== e.pointerId) return;
  const p = toFrame(e), d = drag, c0 = d.c0;
  if (d.mode === 'move') { cropR.x = clamp(c0.x + p.x - d.p0.x, 0, frame.w - c0.w); cropR.y = clamp(c0.y + p.y - d.p0.y, 0, frame.h - c0.h); return req(); }
  let ax, ay;
  if (d.mode === 'new') { ax = d.p0.x; ay = d.p0.y; } else { ax = d.mode.includes('l') ? c0.x + c0.w : c0.x; ay = d.mode.includes('t') ? c0.y + c0.h : c0.y; }
  const bx = clamp(p.x, 0, frame.w), by = clamp(p.y, 0, frame.h);
  ax = clamp(ax, 0, frame.w); ay = clamp(ay, 0, frame.h);
  cropR = { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
  req();
}
function onUp(e) { if (drag && drag.id === e.pointerId) { drag = null; if (cropR.w < 10 || cropR.h < 10) { cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; req(); } } }

/* ---------- panel ---------- */
function setStep(s) { step = s; renderPanel(); req(); root?.dispatchEvent(new Event('doc-change')); }
async function renderPanel() {
  const P = panel;
  if (step === 'empty') {
    $('.sg-empty', root).classList.remove('hidden');
    P.replaceChildren(h('div', { class: 'phead' }, h('b', {}, 'Mis firmas')), h('div', { class: 'pscroll' }, await libraryCards()));
    return;
  }
  $('.sg-empty', root).classList.add('hidden');
  if (step === 'crop') {
    P.replaceChildren(
      h('div', { class: 'phead' }, h('b', {}, '1 · Recorta la firma')),
      h('div', { class: 'pscroll' },
        h('p', { class: 'mut' }, 'Arrastra las esquinas para dejar solo la firma. Si salió torcida, endereza con el control.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn', html: icon('rot-l') + 'Girar', onclick: () => { rot = (rot + 3) % 4; updateFrame(); cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; req(); } }),
          h('button', { class: 'btn', html: icon('rot-r') + 'Girar', onclick: () => { rot = (rot + 1) % 4; updateFrame(); cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; req(); } }),
          h('button', { class: 'btn', onclick: () => { cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; req(); } }, 'Todo')),
        slider({ label: 'Enderezar', min: -20, max: 20, step: 0.5, value: angle, fmt: (v) => v + '°', onInput: (v) => { const cxr = (cropR.x + cropR.w / 2) / frame.w, cyr = (cropR.y + cropR.h / 2) / frame.h; angle = v; updateFrame(); cropR.x = clamp(cxr * frame.w - cropR.w / 2, 0, frame.w); cropR.y = clamp(cyr * frame.h - cropR.h / 2, 0, frame.h); req(); } })),
      h('div', { class: 'pfoot' },
        h('button', { class: 'btn', onclick: loadPhoto }, 'Otra foto'),
        h('button', { class: 'btn primary', onclick: () => { if (buildWork()) { freeCanvas(src); src = null; setStep('adjust'); preview(); } } }, 'Continuar', h('span', { html: icon('right') }))));
    return;
  }
  // ajustar
  const sw = (c) => h('button', { class: 'sw' + (c === S.color && !S.original ? ' on' : ''), style: { background: c }, title: c, onclick: () => { S.color = c; S.original = false; saveSettings(); renderPanel(); preview(); } });
  const sl = (key, label, min, max, step, fmt) => slider({ label, min, max, step, value: S[key], fmt, onInput: (v) => { S[key] = v; saveSettings(); queue(); } });
  P.replaceChildren(
    h('div', { class: 'phead' }, h('b', {}, '2 · Ajusta y exporta'), h('span', { class: 'mono mut sg-info' })),
    h('div', { class: 'pscroll' },
      h('div', { class: 'lbl' }, 'Quitar fondo'),
      sl('sensitivity', 'Sensibilidad', -50, 50, 1, (v) => (v > 0 ? '+' : '') + v),
      sl('softness', 'Bordes suaves', 0, 1, 0.05, (v) => Math.round(v * 100) + '%'),
      sl('speck', 'Limpiar manchas', 0, 200, 2, (v) => v + ' px'),
      sl('thickness', 'Grosor del trazo', -3, 3, 1, (v) => (v > 0 ? '+' : '') + v),
      h('div', { class: 'lbl' }, 'Color de la tinta'),
      h('div', { class: 'swrow' }, ...PALETTES['Tintas de firma'].map(sw), ...settings.recent.filter((c) => !PALETTES['Tintas de firma'].includes(c)).slice(0, 4).map(sw),
        h('button', { class: 'btn sm', onclick: async () => { const c = await pickColor(S.color, 'Color de la firma'); if (c) { S.color = c; S.original = false; saveSettings(); renderPanel(); preview(); } } }, 'Más colores…')),
      toggle({ label: 'Conservar tinta original', value: S.original, onChange: (v) => { S.original = v; saveSettings(); renderPanel(); preview(); } }),
      h('div', { class: 'lbl' }, 'Salida PNG'),
      slider({ label: 'Margen', min: 0, max: 80, value: S.margin, fmt: (v) => v + ' px', onInput: (v) => { S.margin = v; saveSettings(); } }),
      h('label', { class: 'fld' }, 'Alto final', seg([[0, 'Original'], [150, '150'], [300, '300'], [600, '600'], [1200, '1200']], S.height, (v) => { S.height = v; saveSettings(); })),
      h('label', { class: 'fld' }, 'Vista', seg([['checker', 'Cuadros'], ['white', 'Blanco'], ['dark', 'Oscuro']], S.view, (v) => { S.view = v; saveSettings(); req(); }))),
    h('div', { class: 'pfoot wrap' },
      h('button', { class: 'btn', onclick: () => setStep('empty') }, 'Biblioteca'),
      h('button', { class: 'btn', onclick: copyPNG }, 'Copiar'),
      h('button', { class: 'btn', onclick: saveToLibrary }, 'Guardar'),
      h('button', { class: 'btn cyan', onclick: sendToEditor }, 'Al editor'),
      h('button', { class: 'btn primary', onclick: exportPNG, html: icon('download') + 'PNG' })));
  if (lastT) $('.sg-info', root).textContent = `umbral ${(lastT * 100).toFixed(0)} %`;
}

export function menuItems() {
  return [
    { label: 'Nueva firma desde foto…', icon: 'image', run: loadPhoto },
    { label: 'Mis firmas guardadas', icon: 'folder', run: () => setStep('empty') },
    work && { label: 'Exportar PNG', icon: 'download', run: exportPNG },
    work && { label: 'Volver a empezar', icon: 'x', run: () => { clearWork(); setStep('empty'); } },
  ];
}
export const stepName = () => step;

export function mount(el) {
  root = el;
  root.innerHTML = `
    <div class="sg-body">
      <div class="stage sg-stage">
        <canvas class="sg-cv"></canvas>
        <div class="empty sg-empty">
          <div class="emp-card">
            <div class="emp-ic">${icon('sign')}</div>
            <h2>Firma digital desde una foto</h2>
            <p>Firma en una hoja blanca con bolígrafo, toma la foto con buena luz y sin sombras. Lienzo quita el fondo y te entrega un PNG transparente del color que elijas.</p>
            <div class="row center wrap"><button class="btn primary" data-a="photo">${icon('image')}Elegir o tomar foto</button></div>
          </div>
        </div>
      </div>
      <aside class="panel sg-panel"></aside>
    </div>`;
  stage = $('.sg-stage', root); cv = $('.sg-cv', root); cx = ctx2d(cv); panel = $('.sg-panel', root);
  $('[data-a=photo]', root).addEventListener('click', loadPhoto);
  cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp);
  new ResizeObserver(resize).observe(stage);
  renderPanel();
}
export function show() { visible = true; resize(); if (step === 'empty') renderPanel(); }
export function hide() { visible = false; }
export const _test = { get step() { return step; }, loadCanvas(c) { clearWork(); freeCanvas(src); src = c; rot = 0; angle = 0; updateFrame(); cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; setStep('crop'); }, buildWork, preview, renderFinal, setStep, S };
