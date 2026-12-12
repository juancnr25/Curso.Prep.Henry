// Lienzo · animación cuadro por cuadro dibujada a mano.
// Cada cuadro guarda trazos vectoriales (pocos KB); solo el cuadro actual y el papel cebolla
// viven como canvas, así 100 cuadros no llenan la memoria del iPad mini 5.
import {
  $, h, icon, uid, clamp, MEM, mkCanvas, freeCanvas, ctx2d, settings, saveSettings, toast, busy, modal, promptText, confirmBox,
  pickFiles, loadImage, toBlob, deliver, stamp, repo, pickColor, pushRecent, slider, toggle, seg, fingersNavigate, notePen, nextFrame, sleep,
} from './core.js';
import { getStroke } from '../vendor/perfect-freehand.mjs';
import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.esm.js';

const DPR = Math.min(window.devicePixelRatio || 1, MEM.maxDpr);
const BRUSHES = {
  pencil: { label: 'Lápiz', icon: 'pencil', size: 4, opacity: 0.95, th: 0.6 },
  ink: { label: 'Tinta', icon: 'brush', size: 12, opacity: 1, th: 0.8 },
  marker: { label: 'Rotulador', icon: 'marker', size: 14, opacity: 0.7, th: 0 },
  eraser: { label: 'Borrador', icon: 'eraser', size: 26, opacity: 1, th: 0 },
};
const ST = settings.anim = { tool: 'pencil', color: '#111111', onion: true, onionN: 1, fps: 12, loop: true, b: {}, ...settings.anim };
for (const k in BRUSHES) ST.b[k] = { size: BRUSHES[k].size, opacity: BRUSHES[k].opacity, ...(ST.b[k] || {}) };

let root, stage, cv, cx, strip, optsEl;
let P = null, cur = 0, visible = false, need = false;
let fc = null, onPrev = null, onNext = null, tmp = null, bgImg = null;
let live = null, gesture = null, playing = false, playT = 0, playI = 0;
const ptrs = new Map(), V = { s: 1, ox: 0, oy: 0 }, hist = [], redoS = [];
const paths = new WeakMap();

/* ---------- trazos ---------- */
const ptsOf = (st) => { const a = st.pts, out = []; for (let i = 0; i < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]]); return out; };
function outline(pts, st, last = true) {
  return getStroke(pts, { size: st.s, thinning: st.pen ? st.th : 0, smoothing: 0.55, streamline: 0.4, simulatePressure: false, last, start: { cap: true }, end: { cap: true } });
}
function toPath(o) {
  const p = new Path2D(), n = o.length; if (!n) return p;
  p.moveTo(o[0][0], o[0][1]);
  for (let i = 0; i < n; i++) { const a = o[i], b = o[(i + 1) % n]; p.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
  p.closePath(); return p;
}
function pathOf(st) { let p = paths.get(st); if (!p) { p = toPath(outline(ptsOf(st), st)); paths.set(st, p); } return p; }
function drawStroke(x, st, path = pathOf(st)) {
  x.globalCompositeOperation = st.t === 'eraser' ? 'destination-out' : 'source-over';
  x.globalAlpha = st.o; x.fillStyle = st.c; x.fill(path);
}
function renderFrame(x, f, scale = 1, paper = null, withBg = false) {
  x.save(); x.setTransform(scale, 0, 0, scale, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  x.clearRect(0, 0, P.w, P.h);
  for (const st of f.strokes) drawStroke(x, st);
  const bg = withBg && P.bgExport && bgImg;
  if (paper || bg) {  // papel y fondo por debajo de la tinta
    x.globalCompositeOperation = 'destination-over'; x.globalAlpha = 1;
    if (bg) x.drawImage(bgImg, 0, 0, P.w, P.h);
    if (paper) { x.fillStyle = paper; x.fillRect(0, 0, P.w, P.h); }
  }
  x.restore();
}

/* ---------- proyecto ---------- */
function alloc() {
  [fc, onPrev, onNext, tmp].forEach(freeCanvas);
  fc = mkCanvas(P.w, P.h, 'anim'); onPrev = mkCanvas(P.w, P.h, 'anim'); onNext = mkCanvas(P.w, P.h, 'anim'); tmp = null;
}
export function newAnim(w = 800, hh = 600, paper = '#ffffff', name = 'Animación') {
  closeAnim();
  P = { id: uid(), name, w, h: hh, fps: ST.fps, paper, frames: [{ id: uid(), strokes: [] }], created: Date.now(), bgExport: false, bgBlob: null };
  cur = 0; hist.length = 0; redoS.length = 0; alloc(); afterChange(true); fit(); renderAll();
}
export function closeAnim() {
  stop(); [fc, onPrev, onNext, tmp, bgImg].forEach(freeCanvas); fc = onPrev = onNext = tmp = bgImg = null; P = null; hist.length = 0; redoS.length = 0; renderAll();
}
export const hasAnim = () => !!P;
function rebuildFC() { if (P) renderFrame(ctx2d(fc), P.frames[cur]); }
function rebuildOnion() {
  if (!P) return;
  const tint = (c, list, col) => {
    const x = ctx2d(c); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.clearRect(0, 0, P.w, P.h);
    list.forEach(([f, a]) => { x.globalAlpha = a; for (const st of f.strokes) if (st.t !== 'eraser') { x.globalCompositeOperation = 'source-over'; x.fillStyle = '#000'; x.globalAlpha = a; x.fill(pathOf(st)); } });
    x.globalCompositeOperation = 'source-in'; x.globalAlpha = 1; x.fillStyle = col; x.fillRect(0, 0, P.w, P.h);
  };
  const prev = [], next = [];
  for (let k = ST.onionN; k >= 1; k--) { const f = P.frames[cur - k]; if (f) prev.push([f, 1 - (k - 1) / (ST.onionN + 0.5)]); const g = P.frames[cur + k]; if (g) next.push([g, 1 - (k - 1) / (ST.onionN + 0.5)]); }
  tint(onPrev, prev, '#ef4444'); tint(onNext, next, '#10b981');
}
function goto(i) { if (!P) return; cur = clamp(i, 0, P.frames.length - 1); rebuildFC(); rebuildOnion(); renderStrip(); req(); }

let saveT = 0, thumbT = 0;
function afterChange(structure = false) {
  if (!P) return;
  P.dirty = true; clearTimeout(saveT); saveT = setTimeout(saveProject, 3000);
  if (structure) renderStrip(); else { clearTimeout(thumbT); thumbT = setTimeout(() => drawThumb(cur), 250); }
  root?.dispatchEvent(new Event('undo-change'));
}
export async function saveProject(force) {
  if (!P || (!P.dirty && !force)) return;
  const p = P;
  try {
    const k = Math.min(1, 320 / Math.max(p.w, p.h)), t = mkCanvas(p.w * k, p.h * k, 'tmp');
    renderFrame(ctx2d(t), p.frames[0], k, p.paper === 'transparent' ? '#ffffff' : p.paper);
    const thumb = await toBlob(t, 'image/jpeg', 0.8); freeCanvas(t);
    await repo.put('projects', { id: p.id, kind: 'anim', name: p.name, w: p.w, h: p.h, fps: p.fps, paper: p.paper, created: p.created, updated: Date.now(), thumb,
      bgExport: p.bgExport, bgBlob: p.bgBlob, frames: p.frames.map((f) => ({ id: f.id, strokes: f.strokes })), count: p.frames.length });
    p.dirty = false;
  } catch (e) { console.error(e); toast('No se pudo guardar la animación'); }
}
export async function openProject(rec) {
  await saveProject();
  closeAnim();
  P = { id: rec.id, name: rec.name, w: rec.w, h: rec.h, fps: rec.fps || 12, paper: rec.paper, created: rec.created, frames: rec.frames.map((f) => ({ id: f.id, strokes: f.strokes })), bgExport: !!rec.bgExport, bgBlob: rec.bgBlob || null };
  ST.fps = P.fps;
  alloc();
  if (P.bgBlob) await setBg(P.bgBlob, false);
  cur = 0; goto(0); fit(); renderAll();
}

/* ---------- historial (memoria mínima: guarda referencias a trazos) ---------- */
function rec(e) { hist.push(e); if (hist.length > 300) hist.shift(); redoS.length = 0; }
export function undo() {
  const e = hist.pop(); if (!e) return toast('Nada que deshacer');
  redoS.push(e); apply(e, true);
}
export function redo() { const e = redoS.pop(); if (!e) return; hist.push(e); apply(e, false); }
function apply(e, back) {
  const fi = P.frames.indexOf(e.f);
  switch (e.t) {
    case 'stroke': if (back) e.f.strokes.pop(); else e.f.strokes.push(e.st); if (fi >= 0) goto(fi); break;
    case 'clear': e.f.strokes = back ? e.old : []; if (fi >= 0) goto(fi); break;
    case 'add': if (back) { P.frames.splice(e.i, 1); goto(Math.min(e.i, P.frames.length - 1)); } else { P.frames.splice(e.i, 0, e.f); goto(e.i); } break;
    case 'del': if (back) { P.frames.splice(e.i, 0, e.f); goto(e.i); } else { P.frames.splice(e.i, 1); goto(Math.min(e.i, P.frames.length - 1)); } break;
    case 'move': { const [a, b] = back ? [e.j, e.i] : [e.i, e.j]; const [f] = P.frames.splice(a, 1); P.frames.splice(b, 0, f); goto(b); break; }
  }
  afterChange(true);
}
export const canUndo = () => hist.length > 0, canRedo = () => redoS.length > 0;

/* ---------- cuadros ---------- */
function addFrame(dup = false) {
  stop();
  const f = { id: uid(), strokes: dup ? P.frames[cur].strokes.slice() : [] }, i = cur + 1;
  P.frames.splice(i, 0, f); rec({ t: 'add', f, i }); goto(i); afterChange(true);
}
function delFrame() {
  stop();
  if (P.frames.length === 1) return clearFrame();
  const i = cur, [f] = P.frames.splice(i, 1); rec({ t: 'del', f, i }); goto(Math.min(i, P.frames.length - 1)); afterChange(true);
}
function clearFrame() { const f = P.frames[cur]; if (!f.strokes.length) return; rec({ t: 'clear', f, old: f.strokes }); f.strokes = []; rebuildFC(); req(); afterChange(); }
function moveFrame(d) { const i = cur, j = i + d; if (j < 0 || j >= P.frames.length) return; const [f] = P.frames.splice(i, 1); P.frames.splice(j, 0, f); rec({ t: 'move', i, j }); goto(j); afterChange(true); }

/* ---------- reproducción ---------- */
function play() {
  if (!P || P.frames.length < 2) return toast('Añade al menos 2 cuadros');
  playing = true; playI = cur; playT = performance.now(); renderOpts(); tick();
}
function stop() { if (!playing) return; playing = false; renderOpts(); goto(cur); }
function tick() {
  if (!playing) return;
  const now = performance.now(), dt = 1000 / P.fps;
  if (now - playT >= dt) {
    playT += dt * Math.max(1, Math.floor((now - playT) / dt));
    playI++;
    if (playI >= P.frames.length) { if (ST.loop) playI = 0; else { playing = false; playI = P.frames.length - 1; cur = playI; renderOpts(); goto(cur); return; } }
    renderFrame(ctx2d(fc), P.frames[playI]); req();
    highlightStrip(playI);
  }
  requestAnimationFrame(tick);
}

/* ---------- vista y dibujo ---------- */
const req = () => { if (!need) { need = true; requestAnimationFrame(render); } };
let pendingFit = false;
function fit() {
  if (!P || !stage) return;
  const r = stage.getBoundingClientRect(); if (r.width < 40) { pendingFit = true; return; }
  pendingFit = false;
  V.s = Math.min((r.width - 40) / P.w, (r.height - 40) / P.h); V.ox = (r.width - P.w * V.s) / 2; V.oy = (r.height - P.h * V.s) / 2; V.fitted = true; req();
}
function resize() {
  const r = stage.getBoundingClientRect(); if (r.width < 40) return;
  cv.width = Math.round(r.width * DPR); cv.height = Math.round(r.height * DPR);
  if (pendingFit || V.fitted) fit();
  req();
}
const setView = (x) => x.setTransform(DPR * V.s, 0, 0, DPR * V.s, DPR * V.ox, DPR * V.oy);
let checker = null;
function render() {
  need = false; if (!visible) return;
  const x = cx;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  x.fillStyle = '#0a0c0f'; x.fillRect(0, 0, cv.width, cv.height);
  if (!P) return;
  setView(x);
  if (P.paper === 'transparent') {
    if (!checker) { const t = mkCanvas(16, 16, 'ui'), y = ctx2d(t); y.fillStyle = '#dcdcdc'; y.fillRect(0, 0, 16, 16); y.fillStyle = '#f6f6f6'; y.fillRect(0, 0, 8, 8); y.fillRect(8, 8, 8, 8); checker = x.createPattern(t, 'repeat'); }
    x.fillStyle = checker;
  } else x.fillStyle = P.paper;
  x.fillRect(0, 0, P.w, P.h);
  if (bgImg && P.bgShow !== false) { x.globalAlpha = P.bgExport ? 1 : 0.45; x.drawImage(bgImg, 0, 0, P.w, P.h); x.globalAlpha = 1; }
  if (ST.onion && !playing) { x.globalAlpha = 0.32; x.drawImage(onPrev, 0, 0); x.drawImage(onNext, 0, 0); x.globalAlpha = 1; }
  x.imageSmoothingEnabled = V.s < 2;
  if (live && live.st.t === 'eraser' && live.path) {
    tmp ||= mkCanvas(P.w, P.h, 'anim');
    const t = ctx2d(tmp); t.globalCompositeOperation = 'copy'; t.globalAlpha = 1; t.drawImage(fc, 0, 0);
    t.globalCompositeOperation = 'destination-out'; t.fill(live.path); t.globalCompositeOperation = 'source-over';
    x.drawImage(tmp, 0, 0);
  } else {
    x.drawImage(fc, 0, 0);
    if (live && live.path) { x.globalAlpha = live.st.o; x.fillStyle = live.st.c; x.fill(live.path); x.globalAlpha = 1; }
  }
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.strokeStyle = 'rgba(255,255,255,.15)'; x.lineWidth = 1; x.strokeRect(DPR * V.ox - 0.5, DPR * V.oy - 0.5, DPR * V.s * P.w + 1, DPR * V.s * P.h + 1);
  if (playing) { x.fillStyle = 'rgba(0,0,0,.55)'; x.fillRect(12, 12, 150 * DPR / 2 + 40, 34); x.fillStyle = '#f59e0b'; x.font = `${13 * DPR / 1.4}px ui-monospace,Menlo,monospace`; x.fillText(`▶ ${playI + 1}/${P.frames.length} · ${P.fps} fps`, 22, 34); }
}
const toDoc = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - V.ox) / V.s, y: (e.clientY - r.top - V.oy) / V.s }; };
function onDown(e) {
  if (!P) return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {}
  if (e.pointerType === 'pen') notePen();
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  const touches = [...ptrs.entries()].filter(([, p]) => p.type === 'touch');
  if (e.pointerType === 'touch' && (touches.length >= 2 || fingersNavigate())) { if (live && live.ptype === 'touch') live = null; startGesture(touches); req(); return; }
  if (gesture || live) return;
  if (playing) stop();
  const p = toDoc(e), b = ST.b[ST.tool], pen = e.pointerType === 'pen';
  live = { pid: e.pointerId, ptype: e.pointerType, pts: [[p.x, p.y, pen ? e.pressure || 0.5 : 0.5]], st: { t: ST.tool === 'eraser' ? 'eraser' : 'pen', c: ST.color, s: b.size, o: ST.tool === 'eraser' ? 1 : b.opacity, th: BRUSHES[ST.tool].th, pen } };
  livePath(false); req();
}
function livePath(last) { live.path = toPath(outline(live.pts, live.st, last)); }
function onMove(e) {
  const p = ptrs.get(e.pointerId); if (!p) return;
  p.x = e.clientX; p.y = e.clientY;
  if (gesture) { if (gesture.ids.includes(e.pointerId)) moveGesture(); return; }
  if (!live || live.pid !== e.pointerId) return;
  const evs = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
  for (const ev of evs) { const q = toDoc(ev); live.pts.push([q.x, q.y, live.st.pen ? ev.pressure || 0.5 : 0.5]); }
  livePath(false); req();
}
function onUp(e) {
  const had = ptrs.delete(e.pointerId);
  if (gesture && gesture.ids.includes(e.pointerId)) {
    gesture.maxN = Math.max(gesture.maxN, gesture.ids.length);
    gesture.ids = gesture.ids.filter((i) => i !== e.pointerId);
    if (!gesture.ids.length) { const g = gesture; gesture = null; if (performance.now() - g.t0 < 320 && g.moved < 12) { if (g.maxN === 2) undo(); else if (g.maxN >= 3) redo(); } }
    else startGesture([...ptrs.entries()].filter(([id]) => gesture.ids.includes(id)), gesture);
    return;
  }
  if (!had || !live || live.pid !== e.pointerId) return;
  if (e.type === 'pointercancel') { live = null; req(); return; }
  livePath(true);
  const st = { ...live.st, pts: live.pts.flatMap(([x, y, pr]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(pr * 100) / 100]) };
  paths.set(st, live.path);
  const f = P.frames[cur]; f.strokes.push(st); rec({ t: 'stroke', f, st });
  const x = ctx2d(fc); x.save(); drawStroke(x, st, live.path); x.restore();
  live = null; if (st.t === 'pen') pushRecent(st.c);
  req(); afterChange();
}
function startGesture(list, prev) {
  const pts = list.map(([, p]) => p), ids = list.map(([id]) => id);
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  const r = cv.getBoundingClientRect();
  gesture = { ids, mid, dist: pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0, s0: V.s, anchor: { x: (mid.x - r.left - V.ox) / V.s, y: (mid.y - r.top - V.oy) / V.s },
    t0: prev?.t0 ?? performance.now(), moved: prev?.moved ?? 0, maxN: Math.max(prev?.maxN ?? 0, ids.length), start: prev?.start ?? mid };
}
function moveGesture() {
  V.fitted = false;
  const g = gesture, pts = g.ids.map((i) => ptrs.get(i)).filter(Boolean); if (!pts.length) return;
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  g.moved = Math.max(g.moved, Math.hypot(mid.x - g.start.x, mid.y - g.start.y));
  if (pts.length > 1 && g.dist) { const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); V.s = clamp(g.s0 * d / g.dist, 0.1, 20); g.moved = Math.max(g.moved, Math.abs(d - g.dist)); }
  const r = cv.getBoundingClientRect(); V.ox = mid.x - r.left - g.anchor.x * V.s; V.oy = mid.y - r.top - g.anchor.y * V.s; req();
}

/* ---------- fondo de referencia ---------- */
async function setBg(blobOrFile, record = true) {
  const { canvas } = await loadImage(blobOrFile, P.w * P.h * 1.2, 4096, 'anim');
  freeCanvas(bgImg); bgImg = mkCanvas(P.w, P.h, 'anim');
  const x = ctx2d(bgImg), k = Math.max(P.w / canvas.width, P.h / canvas.height);
  x.drawImage(canvas, (P.w - canvas.width * k) / 2, (P.h - canvas.height * k) / 2, canvas.width * k, canvas.height * k);
  freeCanvas(canvas);
  if (record) { P.bgBlob = await toBlob(bgImg, 'image/jpeg', 0.85); afterChange(); }
  req();
}

/* ---------- exportar ---------- */
const paperFor = (forceOpaque) => (P.paper === 'transparent' ? (forceOpaque ? '#ffffff' : null) : P.paper);
async function exportGIF() {
  let scale = 1;
  const ok = await modal({ title: 'Exportar GIF', body: h('div', { class: 'col' }, h('label', { class: 'fld' }, 'Tamaño', seg([[1, `100 % (${P.w}×${P.h})`], [0.5, `50 % (${Math.round(P.w / 2)}×${Math.round(P.h / 2)})`]], 1, (v) => (scale = v))),
    h('p', { class: 'mut' }, `${P.frames.length} cuadros · ${P.fps} fps · ${ST.loop ? 'en bucle' : 'una vez'}`)), actions: [{ label: 'Cancelar', value: false }, { label: 'Crear GIF', kind: 'primary', value: true }] });
  if (!ok) return;
  stop();
  const w = Math.round(P.w * scale), hh = Math.round(P.h * scale), c = mkCanvas(w, hh, 'tmp'), x = ctx2d(c, { willReadFrequently: true });
  const done = busy('Creando GIF…'), label = document.querySelector('.busy div:last-child');
  try {
    const g = GIFEncoder();
    for (let i = 0; i < P.frames.length; i++) {
      renderFrame(x, P.frames[i], scale, paperFor(true), true);
      const d = x.getImageData(0, 0, w, hh).data;
      const pal = quantize(d, 256, { format: 'rgb444' });
      g.writeFrame(applyPalette(d, pal, 'rgb444'), w, hh, { palette: pal, delay: Math.round(1000 / P.fps), repeat: ST.loop ? 0 : -1 });
      if (label) label.textContent = `Creando GIF… ${i + 1}/${P.frames.length}`;
      if (i % 2 === 1) await nextFrame();
    }
    g.finish();
    const blob = new Blob([g.bytesView()], { type: 'image/gif' });
    done(); freeCanvas(c);
    deliver(blob, `${safeName()}-${stamp()}.gif`, `${w}×${hh} · ${P.frames.length} cuadros`);
  } catch (e) { done(); freeCanvas(c); console.error(e); toast('No se pudo crear el GIF'); }
}
async function exportVideo() {
  const c0 = document.createElement('canvas');
  if (!window.MediaRecorder || !c0.captureStream) return toast('Este navegador no puede grabar video; usa GIF');
  const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported?.(m));
  if (!mime) return toast('Sin formato de video disponible; usa GIF');
  stop();
  const w = P.w - (P.w % 2), hh = P.h - (P.h % 2), c = mkCanvas(w, hh, 'tmp'), x = ctx2d(c);
  renderFrame(x, P.frames[0], 1, paperFor(true), true);
  const stream = c.captureStream(P.fps), recd = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5e6 }), chunks = [];
  recd.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (recd.onstop = r));
  const loops = ST.loop ? Math.max(1, Math.ceil((3 * P.fps) / P.frames.length)) : 1;
  const done = busy('Grabando video…');
  try {
    recd.start();
    const dt = 1000 / P.fps; let t = performance.now();
    for (let l = 0; l < loops; l++) for (const f of P.frames) { renderFrame(x, f, 1, paperFor(true), true); stream.getVideoTracks()[0]?.requestFrame?.(); t += dt; await sleep(Math.max(0, t - performance.now())); }
    await sleep(dt); recd.stop(); await stopped;
  } finally { done(); stream.getTracks().forEach((t) => t.stop()); freeCanvas(c); }
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  deliver(blob, `${safeName()}-${stamp()}.${mime.includes('mp4') ? 'mp4' : 'webm'}`, `${w}×${hh} · ${loops > 1 ? loops + ' vueltas' : '1 vuelta'}`);
}
async function exportSprites() {
  stop();
  const n = P.frames.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
  const k = Math.min(1, MEM.maxSide / (cols * P.w), MEM.maxSide / (rows * P.h), Math.sqrt(16e6 / (cols * P.w * rows * P.h)));
  const fw = Math.floor(P.w * k), fh = Math.floor(P.h * k), c = mkCanvas(cols * fw, rows * fh, 'tmp'), x = ctx2d(c), f1 = mkCanvas(fw, fh, 'tmp'), y = ctx2d(f1);
  const done = busy('Creando hoja de cuadros…');
  try {
    P.frames.forEach((f, i) => { renderFrame(y, f, k, paperFor(false), true); x.drawImage(f1, (i % cols) * fw, Math.floor(i / cols) * fh); });
    const blob = await toBlob(c); done();
    deliver(blob, `${safeName()}-cuadros-${stamp()}.png`, `${cols}×${rows} cuadros de ${fw}×${fh}`);
  } finally { done(); freeCanvas(c); freeCanvas(f1); }
}
async function exportFramePNG() {
  const c = mkCanvas(P.w, P.h, 'tmp'); renderFrame(ctx2d(c), P.frames[cur], 1, paperFor(false), true);
  const b = await toBlob(c); freeCanvas(c); deliver(b, `${safeName()}-cuadro${cur + 1}.png`);
}
const safeName = () => (P.name || 'animacion').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'animacion';

/* ---------- interfaz ---------- */
function renderOpts() {
  if (!optsEl) return;
  const b = ST.b[ST.tool];
  optsEl.replaceChildren(
    h('div', { class: 'seg tools' }, Object.entries(BRUSHES).map(([k, v]) => h('button', { class: ST.tool === k ? 'on' : '', title: v.label, onclick: () => { ST.tool = k; saveSettings(); renderOpts(); }, html: icon(v.icon) + `<span>${v.label}</span>` }))),
    slider({ label: 'Tamaño', min: 1, max: 120, value: b.size, fmt: (v) => v + ' px', onInput: (v) => { b.size = v; saveSettings(); } }),
    ST.tool !== 'eraser' ? slider({ label: 'Opacidad', min: 0.05, max: 1, step: 0.05, value: b.opacity, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => { b.opacity = v; saveSettings(); } }) : null,
    h('button', { class: 'colorbtn sm', style: { background: ST.color }, title: 'Color', onclick: async () => { const c = await pickColor(ST.color, 'Color del trazo'); if (c) { ST.color = c; saveSettings(); renderOpts(); } } }),
    h('div', { class: 'swrow mini' }, settings.recent.slice(0, 6).map((c) => h('button', { class: 'sw' + (c === ST.color ? ' on' : ''), style: { background: c }, onclick: () => { ST.color = c; saveSettings(); renderOpts(); } }))),
    h('div', { class: 'grow' }),
    toggle({ label: 'Cebolla', value: ST.onion, onChange: (v) => { ST.onion = v; saveSettings(); req(); } }),
    slider({ label: 'FPS', min: 1, max: 24, value: P?.fps || ST.fps, onInput: (v) => { ST.fps = v; saveSettings(); if (P) { P.fps = v; afterChange(); } } }),
    h('button', { class: 'btn ' + (playing ? 'primary' : 'cyan'), onclick: () => (playing ? stop() : play()), html: icon(playing ? 'pause' : 'play') + (playing ? 'Pausa' : 'Reproducir') }));
}
function drawThumb(i) {
  const c = strip?.querySelector(`[data-i="${i}"] canvas`); if (!c || !P) return;
  const x = c.getContext('2d'), k = c.width / P.w;
  renderFrame(x, P.frames[i], k, P.paper === 'transparent' ? '#ffffff' : P.paper);
}
function highlightStrip(i) { strip?.querySelectorAll('.fr').forEach((el) => el.classList.toggle('play', +el.dataset.i === i)); }
function renderStrip() {
  if (!strip) return;
  if (!P) { strip.replaceChildren(); return; }
  const tw = 88, th = Math.round(tw * P.h / P.w);
  const B = (ic, title, fn, cls = '') => h('button', { class: 'ib ' + cls, title, 'aria-label': title, html: icon(ic), onclick: fn });
  const cells = P.frames.map((f, i) => {
    const c = h('canvas', { width: tw, height: th });
    return h('button', { class: 'fr' + (i === cur ? ' on' : ''), 'data-i': i, onclick: () => { stop(); goto(i); } }, c, h('span', { class: 'mono' }, i + 1));
  });
  strip.replaceChildren(
    h('div', { class: 'sbar' }, B('plus', 'Cuadro nuevo', () => addFrame(false)), B('copy', 'Duplicar cuadro', () => addFrame(true)), B('left', 'Mover a la izquierda', () => moveFrame(-1)), B('right', 'Mover a la derecha', () => moveFrame(1)),
      B('clear', 'Limpiar cuadro', clearFrame), B('trash', 'Eliminar cuadro', delFrame, 'danger'), h('span', { class: 'mono mut' }, `${cur + 1}/${P.frames.length}`)),
    h('div', { class: 'frames' }, cells, h('button', { class: 'fr add', onclick: () => addFrame(false), html: icon('plus') })));
  P.frames.forEach((_, i) => drawThumb(i));
  strip.querySelector('.fr.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
function renderAll() {
  if (!root) return;
  $('.an-empty', root).classList.toggle('hidden', !!P);
  renderOpts(); renderStrip(); req();
  root.dispatchEvent(new Event('doc-change')); root.dispatchEvent(new Event('undo-change'));
}
export async function newAnimDialog() {
  const sizes = [[800, 600, '4:3'], [1024, 768, 'iPad'], [720, 720, '1:1'], [960, 540, '16:9'], [540, 960, '9:16 (reel)'], [640, 480, 'Ligera']];
  let sel = 0, paper = '#ffffff';
  const grid = h('div', { class: 'presets' }); const draw = () => grid.replaceChildren(...sizes.map(([w, hh, n], i) => h('button', { class: 'preset' + (i === sel ? ' on' : ''), onclick: () => { sel = i; draw(); } }, h('b', {}, n), h('small', { class: 'mono' }, `${w}×${hh}`)))); draw();
  const r = await modal({ title: 'Nueva animación', wide: true, body: h('div', { class: 'col' }, grid, h('label', { class: 'fld' }, 'Papel', seg([['#ffffff', 'Blanco'], ['#fdf6e3', 'Crema'], ['transparent', 'Transparente'], ['#111111', 'Negro']], paper, (v) => (paper = v))),
    h('p', { class: 'mut' }, 'Los cuadros se guardan como trazos: ocupan muy poca memoria aunque hagas muchos.')),
    actions: [{ label: 'Cancelar', value: false }, { label: 'Crear', kind: 'primary', value: true }] });
  if (!r) return;
  await saveProject();
  const [w, hh] = sizes[sel]; newAnim(w, hh, paper);
}
export async function renameAnim() { if (!P) return; const n = await promptText('Nombre de la animación', P.name); if (n) { P.name = n; afterChange(); root.dispatchEvent(new Event('doc-change')); } }
export const animName = () => P?.name || '';
export function menuItems() {
  return [
    { label: 'Nueva animación…', icon: 'plus', run: newAnimDialog },
    P && '-',
    P && { label: 'Exportar GIF…', icon: 'download', run: exportGIF },
    P && { label: 'Exportar video (MP4)', icon: 'film', run: exportVideo },
    P && { label: 'Exportar hoja de cuadros PNG', icon: 'download', run: exportSprites },
    P && { label: 'Exportar cuadro actual PNG', icon: 'download', run: exportFramePNG },
    P && '-',
    P && { label: 'Imagen de referencia…', icon: 'image', run: async () => { const [f] = await pickFiles('image/*'); if (f) await setBg(f); } },
    P && bgImg && { label: P.bgExport ? 'Referencia: no exportar' : 'Referencia: incluir al exportar', icon: 'layers', run: () => { P.bgExport = !P.bgExport; afterChange(); req(); } },
    P && bgImg && { label: 'Quitar imagen de referencia', icon: 'x', run: () => { freeCanvas(bgImg); bgImg = null; P.bgBlob = null; P.bgExport = false; afterChange(); req(); } },
    P && { label: ST.loop ? 'Bucle: activado' : 'Bucle: desactivado', icon: 'play', run: () => { ST.loop = !ST.loop; saveSettings(); } },
    P && { label: `Papel cebolla: ${ST.onionN} cuadro${ST.onionN > 1 ? 's' : ''}`, icon: 'onion', run: () => { ST.onionN = ST.onionN % 3 + 1; saveSettings(); rebuildOnion(); req(); toast(`Papel cebolla: ${ST.onionN} cuadro(s) antes y después`); } },
    P && { label: 'Renombrar…', icon: 'text', run: renameAnim },
    P && { label: 'Ajustar a la pantalla', icon: 'fit', run: fit },
    P && { label: 'Cerrar animación', icon: 'x', run: async () => { await saveProject(); closeAnim(); } },
  ];
}

export function mount(el) {
  root = el;
  root.innerHTML = `
    <div class="optbar an-opts"></div>
    <div class="stage an-stage">
      <canvas class="an-cv"></canvas>
      <div class="empty an-empty">
        <div class="emp-card">
          <div class="emp-ic">${icon('film')}</div>
          <h2>Animación cuadro por cuadro</h2>
          <p>Dibuja con el Apple Pencil, usa papel cebolla para ver el cuadro anterior y exporta tu clip como GIF o video.</p>
          <div class="row center wrap"><button class="btn primary" data-a="new">${icon('plus')}Nueva animación</button><button class="btn" data-a="projects">${icon('folder')}Mis proyectos</button></div>
        </div>
      </div>
    </div>
    <div class="strip an-strip"></div>`;
  stage = $('.an-stage', root); cv = $('.an-cv', root); cx = ctx2d(cv); strip = $('.an-strip', root); optsEl = $('.an-opts', root);
  $('.an-empty', root).addEventListener('click', (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'new') newAnimDialog(); else if (a === 'projects') root.dispatchEvent(new Event('open-projects')); });
  cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  new ResizeObserver(resize).observe(stage);
  renderAll();
}
export function show() { visible = true; resize(); req(); }
export function hide() { visible = false; stop(); live = null; freeCanvas(tmp); tmp = null; saveProject(); }
export function onKey(e) {
  if (!P) return false;
  const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
  if (mod && k === 'z') { e.shiftKey ? redo() : undo(); return true; }
  if (mod) return false;
  if (k === ' ') { playing ? stop() : play(); return true; }
  if (k === 'arrowleft' || k === ',') { goto(cur - 1); return true; }
  if (k === 'arrowright' || k === '.') { goto(cur + 1); return true; }
  if (k === 'n') { addFrame(false); return true; }
  return false;
}
export const _test = { get P() { return P; }, get cur() { return cur; }, goto, addFrame, exportGIF, render, fc: () => fc };
