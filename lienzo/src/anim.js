// Lienzo · animación cuadro por cuadro dibujada a mano.
// Cada cuadro guarda trazos vectoriales (pocos KB). Solo el cuadro actual y el papel cebolla son canvas
// grandes; las miniaturas quedan en caché y se redibujan solo cuando su cuadro cambia.
import {
  $, h, icon, uid, clamp, MEM, mkCanvas, freeCanvas, ctx2d, settings, saveSettings, toast, busy, modal, promptText,
  pickFiles, loadImage, toBlob, deliver, stamp, repo, pushRecent, slider, toggle, seg, popMenu, nextFrame, cleanName, swatch,
} from './core.js';
import { View, attachGestures } from './gestures.js';
import { instrument } from './instruments.js';
import { pickColor } from './colorpanel.js';
import { record } from './timelapse.js';
import { getStroke } from '../vendor/perfect-freehand.mjs';
import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.esm.js';

const DPR = Math.min(window.devicePixelRatio || 1, MEM.maxDpr);
const BRUSHES = { pencil: { label: 'Lápiz', ins: 'lapiz', size: 4, opacity: 0.95, th: 0.6 }, ink: { label: 'Tinta', ins: 'tinta', size: 12, opacity: 1, th: 0.8 }, brush: { label: 'Pincel', ins: 'pincel', size: 40, opacity: 1, th: 0.55 }, marker: { label: 'Marcador', ins: 'marcador', size: 22, opacity: 0.6, th: 0 }, eraser: { label: 'Goma', ins: 'goma', size: 30, opacity: 1, th: 0 } };
const ST = settings.anim = { tool: 'pencil', color: '#111111', onion: true, onionN: 1, fps: 12, loop: true, b: {}, ...settings.anim };
if (!BRUSHES[ST.tool]) ST.tool = 'pencil'; for (const k in BRUSHES) ST.b[k] = { size: BRUSHES[k].size, opacity: BRUSHES[k].opacity, ...(ST.b[k] || {}) };

let root, stage, cv, cx, strip, ctxEl, trayEl, playBtn, P = null, cur = 0, visible = false, need = false, G = null, hover = null;
let fc = null, onPrev = null, onNext = null, tmp = null, bgImg = null, live = null, playing = false, playT = 0, playI = 0, left = 0, checker = null;
const V = new View(() => req()), hist = [], redoS = [], paths = new WeakMap(), thumbs = new WeakMap(), fire = (n) => root?.dispatchEvent(new Event(n));

/* ---------- trazos ---------- */
const ptsOf = (st) => { const a = st.pts, o = []; for (let i = 0; i < a.length; i += 3) o.push([a[i], a[i + 1], a[i + 2]]); return o; };
const outline = (pts, st, last = true) => getStroke(pts, { size: st.s, thinning: st.pen ? st.th : 0, smoothing: 0.55, streamline: 0.4, simulatePressure: false, last, start: { cap: true }, end: { cap: true } });
function toPath(o) { const p = new Path2D(), n = o.length; if (!n) return p; p.moveTo(o[0][0], o[0][1]); for (let i = 0; i < n; i++) { const a = o[i], b = o[(i + 1) % n]; p.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); } p.closePath(); return p; }
function pathOf(st) { let p = paths.get(st); if (!p) { p = toPath(outline(ptsOf(st), st)); paths.set(st, p); } return p; }
function drawStroke(x, st, path = pathOf(st)) { x.globalCompositeOperation = st.t === 'eraser' ? 'destination-out' : 'source-over'; x.globalAlpha = st.o; x.fillStyle = st.c; x.fill(path); }
function renderFrame(x, f, k = 1, paper = null, bg = false) {
  x.save(); x.setTransform(k, 0, 0, k, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, P.w, P.h); for (const st of f.strokes) drawStroke(x, st); x.globalCompositeOperation = 'destination-over'; x.globalAlpha = 1;
  if (bg && P.bgExport && bgImg) x.drawImage(bgImg, 0, 0, P.w, P.h); if (paper) { x.fillStyle = paper; x.fillRect(0, 0, P.w, P.h); } x.restore();
}

/* ---------- proyecto ---------- */
function alloc() { [fc, onPrev, onNext, tmp].forEach(freeCanvas); fc = mkCanvas(P.w, P.h, 'anim'); onPrev = mkCanvas(P.w, P.h, 'anim'); onNext = mkCanvas(P.w, P.h, 'anim'); tmp = null; }
export async function newAnim(w = 800, q = 600, paper = '#ffffff', name = 'Animación') { await closeAnim(); P = { id: uid(), name, w, h: q, fps: ST.fps, paper, frames: [{ id: uid(), strokes: [] }], created: Date.now(), bgExport: false, bgBlob: null, dirty: true }; cur = 0; alloc(); goto(0); fit(0); renderAll(); touch(); }
export async function closeAnim() { if (!P) return; stop(); await saveProject(); [fc, onPrev, onNext, tmp, bgImg].forEach(freeCanvas); fc = onPrev = onNext = tmp = bgImg = null; P = null; hist.length = redoS.length = 0; renderAll(); }
export const hasAnim = () => !!P;
function rebuildFC() { if (P) renderFrame(ctx2d(fc), P.frames[cur]); }
function rebuildOnion() {
  if (!P) return; const tint = (c, dir, col) => {
    const x = ctx2d(c); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.clearRect(0, 0, P.w, P.h); if (!ST.onion) return; tmp ||= mkCanvas(P.w, P.h, 'anim'); let any = false;
    for (let k = ST.onionN; k >= 1; k--) { const f = P.frames[cur + dir * k]; if (!f || !f.strokes.length) continue; any = true; renderFrame(ctx2d(tmp), f); x.globalAlpha = 1 - (k - 1) / (ST.onionN + 0.5); x.drawImage(tmp, 0, 0); }   // el cuadro real, con lo borrado incluido
    if (any) { x.globalCompositeOperation = 'source-in'; x.globalAlpha = 1; x.fillStyle = col; x.fillRect(0, 0, P.w, P.h); } }; tint(onPrev, -1, '#ff5a4f'); tint(onNext, 1, '#12b886');
}
function goto(i) { if (!P) return; cur = clamp(i, 0, P.frames.length - 1); rebuildFC(); rebuildOnion(); mark(); req(); }
let saveT = 0, saving = null; const status = (t) => root.dispatchEvent(new CustomEvent('status', { detail: t }));
function touch() { if (!P) return; P.dirty = true; clearTimeout(saveT); saveT = setTimeout(saveProject, 2500); fire('undo-change'); }
export function saveProject(force) { if (!P) return Promise.resolve(); if (force) P.dirty = true; if (saving) return saving; if (!P.dirty) return Promise.resolve(); return (saving = write(P).finally(() => { saving = null; })); }
async function write(p) {
  status('Guardando…'); try { p.dirty = false; const k = Math.min(1, 480 / Math.max(p.w, p.h)), t = mkCanvas(p.w * k, p.h * k, 'tmp'), f = p.frames.find((q) => q.strokes.length) || p.frames[0]; renderFrame(ctx2d(t), f, k, p.paper === 'transparent' ? '#ffffff' : p.paper, true); const thumb = await toBlob(t, 'image/jpeg', 0.84); freeCanvas(t);
    await repo.put('projects', { id: p.id, kind: 'anim', name: p.name, w: p.w, h: p.h, fps: p.fps, paper: p.paper, created: p.created, updated: Date.now(), thumb, bgExport: p.bgExport, bgBlob: p.bgBlob, frames: p.frames.map((q) => ({ id: q.id, strokes: q.strokes, hold: q.hold || 1 })), count: p.frames.length }); status('Guardado'); } catch (e) { p.dirty = true; console.error(e); status('Sin guardar'); toast('No se pudo guardar la animación. Revisa el espacio libre del iPad.', 4000); }
}
export async function openProject(r) { if (P?.id === r.id) { P.name = r.name; renderAll(); return true; } try { await closeAnim(); P = { id: r.id, name: r.name, w: r.w, h: r.h, fps: r.fps || 12, paper: r.paper, created: r.created, frames: r.frames.map((f) => ({ id: f.id, strokes: f.strokes, hold: f.hold || 1 })), bgExport: !!r.bgExport, bgBlob: r.bgBlob || null }; ST.fps = P.fps; alloc(); if (P.bgBlob) await setBg(P.bgBlob, false); goto(0); fit(0); renderAll(); return true; } catch (e) { console.error(e); toast('No se pudo abrir la animación'); P = null; renderAll(); return false; } }

/* ---------- historial: guarda referencias a trazos, casi sin memoria ---------- */
function rec(e) { hist.push(e); if (hist.length > 400) hist.shift(); redoS.length = 0; touch(); }
export function undo() { if (live || playing) return stop(); const e = hist.pop(); if (!e) return; redoS.push(e); apply(e, true); }
export function redo() { if (live || playing) return stop(); const e = redoS.pop(); if (!e) return; hist.push(e); apply(e, false); }
function apply(e, back) {
  let i = P.frames.indexOf(e.f); switch (e.t) { case 'stroke': if (back) e.f.strokes.pop(); else e.f.strokes.push(e.st); break; case 'clear': e.f.strokes = back ? e.old : []; break; case 'hold': e.f.hold = back ? e.a : e.b; break;
    case 'add': case 'del': if ((e.t === 'add') === back) { P.frames.splice(e.i, 1); i = Math.min(e.i, P.frames.length - 1); } else { P.frames.splice(e.i, 0, e.f); i = e.i; } break; case 'move': { const [a, b] = back ? [e.j, e.i] : [e.i, e.j], [f] = P.frames.splice(a, 1); P.frames.splice(b, 0, f); i = b; } }
  thumbs.delete(e.f); goto(i < 0 ? cur : i); renderStrip(); touch();
}
export const canUndo = () => !!P && hist.length > 0, canRedo = () => !!P && redoS.length > 0;

/* ---------- cuadros ---------- */
function addFrame(dup = false) { stop(); const f = { id: uid(), strokes: dup ? P.frames[cur].strokes.slice() : [], hold: 1 }, i = cur + 1; P.frames.splice(i, 0, f); rec({ t: 'add', f, i }); goto(i); renderStrip(); }
function delFrame() { stop(); if (P.frames.length === 1) return clearFrame(); const i = cur, [f] = P.frames.splice(i, 1); rec({ t: 'del', f, i }); goto(Math.min(i, P.frames.length - 1)); renderStrip(); toast('Cuadro eliminado', 0, { label: 'Deshacer', run: undo }); }
function clearFrame() { const f = P.frames[cur]; if (!f.strokes.length) return; rec({ t: 'clear', f, old: f.strokes }); f.strokes = []; thumbs.delete(f); goto(cur); renderStrip(); }
function moveFrame(d) { const i = cur, j = i + d; if (j < 0 || j >= P.frames.length) return; const [f] = P.frames.splice(i, 1); P.frames.splice(j, 0, f); rec({ t: 'move', f, i, j }); goto(j); renderStrip(); }
function setHold(v) { const f = P.frames[cur], a = f.hold || 1; if (a === v) return; f.hold = v; rec({ t: 'hold', f, a, b: v }); renderStrip(); }

/* ---------- reproducción ---------- */
function play() { if (!P || playing) return; if (P.frames.length < 2) return toast('Añade otro cuadro para ver movimiento'); G.abort(); playing = true; root.classList.add('playing'); playI = cur >= P.frames.length - 1 ? 0 : cur; left = P.frames[playI].hold || 1; playT = performance.now(); renderFrame(ctx2d(fc), P.frames[playI]); sync(); tick(); }
function stop() { if (!playing) return; playing = false; root.classList.remove('playing'); cur = playI; sync(); goto(cur); }
function sync() { playBtn.innerHTML = icon(playing ? 'pause' : 'play'); playBtn.setAttribute('aria-label', playing ? 'Pausar' : 'Reproducir'); }
function tick() {
  if (!playing) return; const now = performance.now(), dt = 1000 / P.fps; if (now - playT >= dt) { playT = now - playT > dt * 3 ? now : playT + dt; if (--left <= 0) { playI++; if (playI >= P.frames.length) { if (ST.loop) playI = 0; else { playI = P.frames.length - 1; return stop(); } } left = P.frames[playI].hold || 1; renderFrame(ctx2d(fc), P.frames[playI]); mark(playI); req(); } } requestAnimationFrame(tick);
}

/* ---------- vista y dibujo ---------- */
const req = () => { if (!need) { need = true; requestAnimationFrame(render); } };
let pendingFit = false;
function fit(ms = 240) { if (!P) return; const r = stage.getBoundingClientRect(); if (r.width < 40) { pendingFit = true; return; } pendingFit = false; V.to(V.fitBox(P.w, P.h, { x: 0, y: 0, w: r.width, h: r.height - $('.an-dock', root).offsetHeight }, 18), ms); V.fitted = true; }
function resize() { const r = stage.getBoundingClientRect(); if (r.width < 40) return; const w = Math.round(r.width * DPR), q = Math.round(r.height * DPR); if (cv.width !== w || cv.height !== q) { cv.width = w; cv.height = q; if (V.fitted) fit(0); } if (pendingFit) fit(0); render(); }
function render() {
  need = false; if (!visible || !cv.width) return; const x = cx; if (live?.pts) live.path = toPath(outline(live.pts, live.st, false)); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.fillStyle = settings.surround; x.fillRect(0, 0, cv.width, cv.height); if (!P) return; V.apply(x, DPR);
  if (P.paper === 'transparent') { if (!checker) { const t = mkCanvas(20, 20, 'ui'), y = ctx2d(t); y.fillStyle = '#fff'; y.fillRect(0, 0, 20, 20); y.fillStyle = '#e2e2e2'; y.fillRect(0, 0, 10, 10); y.fillRect(10, 10, 10, 10); checker = x.createPattern(t, 'repeat'); } x.fillStyle = checker; } else x.fillStyle = P.paper; x.fillRect(0, 0, P.w, P.h);
  if (bgImg) { x.globalAlpha = P.bgExport ? 1 : 0.4; x.drawImage(bgImg, 0, 0, P.w, P.h); x.globalAlpha = 1; } if (ST.onion && !playing) { x.globalAlpha = 0.3; x.drawImage(onPrev, 0, 0); x.drawImage(onNext, 0, 0); x.globalAlpha = 1; } x.imageSmoothingEnabled = V.s * DPR < 4;
  if (live?.st.t === 'eraser') { tmp ||= mkCanvas(P.w, P.h, 'anim'); const t = ctx2d(tmp); t.setTransform(1, 0, 0, 1, 0, 0); t.globalAlpha = 1; t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, P.w, P.h); t.drawImage(fc, 0, 0); t.globalCompositeOperation = 'destination-out'; t.fill(live.path); t.globalCompositeOperation = 'source-over'; x.drawImage(tmp, 0, 0); }
  else { x.drawImage(fc, 0, 0); if (live) { x.save(); x.beginPath(); x.rect(0, 0, P.w, P.h); x.clip(); x.globalAlpha = live.st.o; x.fillStyle = live.st.c; x.fill(live.path); x.restore(); } }
  if (hover && !live && !playing) { const px = 1 / V.s, r = ST.b[ST.tool].size / 2; x.lineWidth = px; x.strokeStyle = '#0009'; x.beginPath(); x.arc(hover.x, hover.y, r, 0, 7); x.stroke(); x.strokeStyle = '#fffb'; x.beginPath(); x.arc(hover.x, hover.y, r + px, 0, 7); x.stroke(); }
}
const pr = (e) => (e.pointerType === 'pen' ? e.pressure || 0.4 : 0.5);
function down(e, p) { if (playing) return stop(); const b = ST.b[ST.tool], pen = e.pointerType === 'pen'; live = { pts: [[p.x, p.y, pr(e)]], st: { t: ST.tool === 'eraser' ? 'eraser' : 'pen', c: ST.color, s: b.size, o: ST.tool === 'eraser' ? 1 : b.opacity, th: BRUSHES[ST.tool].th, pen } }; req(); }
function move(e, p) { if (!live) return; const l = live.pts.at(-1); if (Math.hypot(p.x - l[0], p.y - l[1]) < 0.4) return; live.pts.push([p.x, p.y, pr(e)]); req(); }
function up() {
  if (!live) return; const path = toPath(outline(live.pts, live.st, true)), st = { ...live.st, pts: live.pts.flatMap(([x, y, q]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(q * 100) / 100]) }; paths.set(st, path); live = null; const f = P.frames[cur]; f.strokes.push(st); const x = ctx2d(fc); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); drawStroke(x, st, path); x.restore(); rec({ t: 'stroke', f, st }); thumbs.delete(f); clearTimeout(thT); thT = setTimeout(renderStrip, 220); if (st.t === 'pen') pushRecent(st.c); req();
}
let thT = 0;

/* ---------- referencia y exportación ---------- */
async function setBg(blob, record = true) { const { canvas } = await loadImage(blob, P.w * P.h * 1.2, 4096, 'anim'); freeCanvas(bgImg); bgImg = mkCanvas(P.w, P.h, 'anim'); const k = Math.max(P.w / canvas.width, P.h / canvas.height); ctx2d(bgImg).drawImage(canvas, (P.w - canvas.width * k) / 2, (P.h - canvas.height * k) / 2, canvas.width * k, canvas.height * k); freeCanvas(canvas); if (record) { P.bgBlob = await toBlob(bgImg, 'image/jpeg', 0.85); touch(); } req(); }
const paperFor = (op) => (P.paper === 'transparent' ? (op ? '#ffffff' : null) : P.paper);
async function exportGIF() {
  let k = 1; const ok = await modal({ title: 'Exportar GIF', body: h('div', { class: 'col' }, seg([[1, `Completo, ${P.w}×${P.h}`], [0.5, `Mitad, ${Math.round(P.w / 2)}×${Math.round(P.h / 2)}`]], 1, (v) => (k = v), 'fill'), h('p', {}, 'La mitad pesa mucho menos y basta para WhatsApp.')), actions: [{ label: 'Cancelar', value: false }, { label: 'Crear GIF', kind: 'primary', value: true }] }); if (!ok) return; stop();
  const w = Math.round(P.w * k), q = Math.round(P.h * k), c = mkCanvas(w, q, 'tmp'), x = ctx2d(c, { willReadFrequently: true }), done = busy('Creando el GIF…');
  try { const g = GIFEncoder(); for (let i = 0; i < P.frames.length; i++) { const f = P.frames[i]; renderFrame(x, f, k, paperFor(true), true); const d = x.getImageData(0, 0, w, q).data, pal = quantize(d, 256, { format: 'rgb444' }); g.writeFrame(applyPalette(d, pal, 'rgb444'), w, q, { palette: pal, delay: Math.round(1000 / P.fps * (f.hold || 1)), repeat: ST.loop ? 0 : -1 }); done.text(`Creando el GIF… ${i + 1} de ${P.frames.length}`); if (i % 2) await nextFrame(); } g.finish(); const b = new Blob([g.bytesView()], { type: 'image/gif' }); done(); deliver(b, `${cleanName(P.name, 'animacion')}-${stamp()}.gif`, `${w}×${q} px, ${P.frames.length} cuadros`); } catch (e) { done(); console.error(e); toast('No se pudo crear el GIF'); } finally { freeCanvas(c); }
}
async function exportVideo() { stop(); const w = P.w - (P.w % 2), q = P.h - (P.h % 2), c = mkCanvas(w, q, 'tmp'), x = ctx2d(c), one = P.frames.flatMap((f) => Array(f.hold || 1).fill(f)), loops = ST.loop ? Math.max(1, Math.ceil(3 * P.fps / one.length)) : 1, seq = Array(loops).fill(one).flat(); await record(c, (i) => renderFrame(x, seq[i], 1, paperFor(true), true), seq.length, P.fps, cleanName(P.name, 'animacion'), `${w}×${q} px`); freeCanvas(c); }
async function exportSprites() { stop(); const n = P.frames.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), k = Math.min(1, MEM.maxSide / (cols * P.w), MEM.maxSide / (rows * P.h), Math.sqrt(16e6 / (cols * P.w * rows * P.h))), a = Math.floor(P.w * k), b = Math.floor(P.h * k), c = mkCanvas(cols * a, rows * b, 'tmp'), o = mkCanvas(a, b, 'tmp'), x = ctx2d(c), y = ctx2d(o); P.frames.forEach((f, i) => { renderFrame(y, f, k, paperFor(false), true); x.drawImage(o, (i % cols) * a, (i / cols | 0) * b); }); const bl = await toBlob(c); freeCanvas(c); freeCanvas(o); deliver(bl, `${cleanName(P.name, 'animacion')} cuadros-${stamp()}.png`, `${cols}×${rows} cuadros de ${a}×${b} px`); }
async function exportFrame() { const c = mkCanvas(P.w, P.h, 'tmp'); renderFrame(ctx2d(c), P.frames[cur], 1, paperFor(false), true); const b = await toBlob(c); freeCanvas(c); deliver(b, `${cleanName(P.name, 'animacion')} cuadro ${cur + 1}.png`); }
export const exportItems = () => (P ? [{ label: 'GIF', hint: 'Se mueve solo en cualquier chat', icon: 'film', run: exportGIF }, { label: 'Video', hint: 'Para redes y presentaciones', icon: 'play', run: exportVideo }, '-', { label: 'Hoja de cuadros PNG', icon: 'image', run: exportSprites }, { label: 'Solo este cuadro', icon: 'image', run: exportFrame }] : []);

/* ---------- interfaz ---------- */
function renderTray() {
  root.style.setProperty('--ink', ST.color); const b = ST.b[ST.tool], T = (ic, l, run) => h('button', { class: 'tb', 'aria-label': l, html: icon(ic) + `<span>${l}</span>`, onclick: run });
  if (!trayEl.childElementCount) trayEl.append(h('div', { class: 'bin' }, Object.entries(BRUSHES).map(([k, v]) => h('button', { class: 'tl', 'data-ins': k, 'aria-label': v.label, title: v.label, html: instrument(v.ins), onclick: () => { ST.tool = k; saveSettings(); renderTray(); } }))), h('div', { class: 'tbtns' }, T('plus', 'Cuadro', () => addFrame(false)), T('copy', 'Duplicar', () => addFrame(true)), T('left', 'Antes', () => moveFrame(-1)), T('right', 'Después', () => moveFrame(1)), T('trash', 'Eliminar', delFrame)), h('button', { class: 'puck', 'aria-label': 'Color', onclick: async () => { const c = await pickColor(ST.color, 'Color del trazo'); if (c) setCol(c); } }));
  trayEl.querySelectorAll('.tl').forEach((e) => e.classList.toggle('on', e.dataset.ins === ST.tool)); const setCol = (c) => { ST.color = c; if (ST.tool === 'eraser') ST.tool = 'pencil'; saveSettings(); renderTray(); };
  ctxEl.replaceChildren(slider({ label: 'Tamaño', min: 1, max: 160, value: b.size, def: BRUSHES[ST.tool].size, curve: 2, fmt: (v) => v + ' px', onInput: (v) => { b.size = v; saveSettings(); } }), ...(ST.tool === 'eraser' ? [] : [h('div', { class: 'swrow' }, settings.recent.slice(0, 6).map((c) => swatch(c, setCol, c === ST.color)))]), h('div', { class: 'row' }, h('button', { class: 'btn sm', 'aria-label': 'Dura menos', onclick: () => { setHold(Math.max(1, (P.frames[cur].hold || 1) - 1)); } }, '−'), h('span', { class: 'hint hold' }, ''), h('button', { class: 'btn sm', 'aria-label': 'Dura más', onclick: () => { setHold(Math.min(24, (P.frames[cur].hold || 1) + 1)); } }, '+'))); mark();
}
function mark(i = cur) { if (!P) return; strip.querySelectorAll('.fr[data-i]').forEach((e) => { const on = +e.dataset.i === i; e.classList.toggle('on', on && !playing); e.classList.toggle('play', on && playing); if (on && (playing || visible)) { const l = e.offsetLeft - strip.clientWidth / 2 + e.offsetWidth / 2; if (Math.abs(strip.scrollLeft - l) > strip.clientWidth / 3) strip.scrollLeft = l; } }); const n = P.frames[cur]?.hold || 1, t = $('.hold', ctxEl); if (t) t.textContent = n === 1 ? 'Dura 1 tiempo' : `Dura ${n} tiempos`; }
function thumb(f) { let c = thumbs.get(f); if (!c) { const q = 58, w = Math.round(clamp(q * P.w / P.h, 34, 112)); c = document.createElement('canvas'); c.width = w * 2; c.height = q * 2; c.style.width = w + 'px'; c.style.height = q + 'px'; renderFrame(c.getContext('2d'), f, c.width / P.w, P.paper === 'transparent' ? '#ffffff' : P.paper); thumbs.set(f, c); } return c; }
function renderStrip() { if (!P) { strip.replaceChildren(); return; } const sc = strip.scrollLeft; strip.replaceChildren(...P.frames.map((f, i) => h('button', { class: 'fr', 'data-i': i, 'aria-label': 'Cuadro ' + (i + 1), onclick: () => { stop(); goto(i); } }, thumb(f), h('span', { class: 'mono' }, i + 1), f.hold > 1 ? h('em', {}, '×' + f.hold) : null)), h('button', { class: 'fr add', 'aria-label': 'Añadir cuadro', onclick: () => { goto(P.frames.length - 1); addFrame(false); }, html: icon('plus') })); strip.scrollLeft = sc; mark(playing ? playI : cur); }
function renderAll() { if (!root) return; if (P) { renderTray(); renderStrip(); } fire('doc-change'); fire('undo-change'); req(); }
export async function newAnimDialog() {
  const Z = [['Pantalla', 1024, 768], ['Clásica', 800, 600], ['Cuadrada', 800, 800], ['Reel', 720, 1280], ['Video', 1280, 720], ['Ligera', 640, 480]]; let sel = 0, paper = '#ffffff'; const g = h('div', { class: 'presets' }), draw = () => g.replaceChildren(...Z.map(([n, a, b], i) => { const k = 50 / Math.max(a, b); return h('button', { class: 'preset' + (i === sel ? ' on' : ''), onclick: () => { sel = i; draw(); } }, h('div', { class: 'sheet' }, h('i', { style: { width: a * k + 'px', height: b * k + 'px' } })), h('b', {}, n), h('small', { class: 'mono' }, `${a}×${b}`)); })); draw();
  const ok = await modal({ title: 'Animación nueva', wide: true, body: h('div', { class: 'col' }, g, h('div', { class: 'fld' }, 'Papel', seg([['#ffffff', 'Blanco'], ['#fbf3df', 'Crema'], ['#111111', 'Negro'], ['transparent', 'Sin fondo']], paper, (v) => (paper = v), 'fill'))), actions: [{ label: 'Cancelar', value: false }, { label: 'Crear', kind: 'primary', value: true }] }); if (!ok) return false; const [, w, q] = Z[sel]; if (paper === '#111111' && ST.color === '#111111') ST.color = '#ffffff'; await newAnim(w, q, paper); return true;
}
export async function rename() { const n = await promptText('Nombre de la animación', P.name); if (n) { P.name = n; saveProject(true); fire('doc-change'); } }
export const docName = () => P?.name || '';
async function options() {
  let o = null; await modal({ title: 'Animación', body: h('div', { class: 'col' }, slider({ label: 'Velocidad', min: 1, max: 24, value: P.fps, def: 12, fmt: (v) => v + ' por s', onInput: (v) => { P.fps = ST.fps = v; saveSettings(); touch(); } }), h('div', { class: 'fld' }, 'Papel cebolla', seg([[0, 'Apagado'], [1, '1 cuadro'], [2, '2'], [3, '3']], ST.onion ? ST.onionN : 0, (v) => { ST.onion = v > 0; if (v) ST.onionN = v; saveSettings(); rebuildOnion(); req(); }, 'fill')), h('div', { class: 'setg' }, toggle({ label: 'Repetir sin parar', value: ST.loop, onChange: (v) => { ST.loop = v; saveSettings(); } }), bgImg ? toggle({ label: 'Incluir la referencia al exportar', value: P.bgExport, onChange: (v) => { P.bgExport = v; touch(); req(); } }) : null)), actions: [{ label: 'Listo', kind: 'primary', value: null }] }); return o;
}
export function topActions() { return P ? [{ icon: 'onion', label: 'Papel cebolla', on: ST.onion, run: () => { ST.onion = !ST.onion; saveSettings(); rebuildOnion(); req(); fire('undo-change'); } }, { icon: 'sliders', label: 'Velocidad y opciones', run: options }, { icon: 'more', label: 'Más', run: (b) => popMenu(b, [{ label: 'Imagen de referencia', hint: 'Para calcar encima', icon: 'image', run: async () => { const [f] = await pickFiles('image/*'); if (f) await setBg(f); } }, bgImg && { label: 'Quitar la referencia', icon: 'x', run: () => { freeCanvas(bgImg); bgImg = null; P.bgBlob = null; P.bgExport = false; touch(); req(); } }, { label: 'Vaciar este cuadro', icon: 'clear', run: clearFrame }, { label: 'Ver completo', icon: 'fit', run: () => fit() }]) }] : []; }

export function mount(el) {
  root = el; cv = h('canvas', { class: 'an-cv', 'aria-label': 'Cuadro de animación' }); cx = ctx2d(cv); stage = h('div', { class: 'stage' }, cv); ctxEl = h('div', { class: 'ctx' }); trayEl = h('div', { class: 'tray' }); strip = h('div', { class: 'frames' }); playBtn = h('button', { class: 'play', onclick: () => (playing ? stop() : play()) }); root.append(stage, h('div', { class: 'dock an-dock' }, ctxEl, trayEl, h('div', { class: 'film' }, playBtn, strip))); sync();
  G = attachGestures(cv, { view: V, rotate: true, ready: () => !!P, down, move, up, cancel: () => { live = null; req(); }, tap2: undo, tap3: redo, dbl: () => fit(), hover: (p) => { hover = p; if (!live) req(); } }); new ResizeObserver(resize).observe(stage);
}
export function show() { visible = true; resize(); if (P) { renderTray(); renderStrip(); if (V.fitted) fit(0); } req(); }
export async function hide() { visible = false; stop(); G?.abort(); live = null; freeCanvas(tmp); tmp = null; await saveProject(); }
export function onKey(e) { if (!P) return false; const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey; if (mod && k === 'z') { e.shiftKey ? redo() : undo(); return true; } if (mod) return false; if (k === ' ') { playing ? stop() : play(); return true; } if (k === 'arrowleft') { goto(cur - 1); return true; } if (k === 'arrowright') { goto(cur + 1); return true; } if (k === 'n') { addFrame(false); return true; } if (k === '0') { fit(); return true; } return false; }
export const _test = { get P() { return P; }, get cur() { return cur; }, V, ST, goto, addFrame, setHold, play, stop, get playing() { return playing; }, fc: () => fc, onPrev: () => onPrev };
