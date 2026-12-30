// Lienzo · firmas digitales: foto de una firma (o de un registro con varias) → PNG transparente.
// Paso 1: hoja completa con zoom para ubicar y recortar la firma. Paso 2: quitar fondo, líneas de
// formulario y restos con herramientas manuales. Memoria: hoja ≤8 MP, recorte ≤1600 px, vista ≤900 px.
import {
  $, h, icon, uid, clamp, MEM, mkCanvas, freeCanvas, ctx2d, settings, saveSettings, toast, busy, modal, promptText, confirmBox,
  pickFiles, loadImage, toBlob, deliver, stamp, repo, PALETTES, slider, toggle, seg, hex2rgb, nextFrame, swatch, popMenu, cleanName,
} from './core.js';
import * as IP from './imgproc.js';
import { View, attachGestures } from './gestures.js';
import { pickColor } from './colorpanel.js';

const DPR = Math.min(window.devicePixelRatio || 1, MEM.maxDpr);
const SRC_PIXELS = 8e6, WORK_SIDE = 1600, PREV_SIDE = 900, UP_SIDE = 1200;
const S = settings.sig = {
  sensitivity: 0, softness: 0.35, speck: 14, thickness: 0, color: '#1f3a93', original: false, margin: 16, height: 0, view: 'checker',
  lines: false, lineLen: 0.3, bridge: true, showRemoved: true, tool: 'erase', brush: 28, cropTool: 'crop', cloneMode: 'follow', hard: 0.6, ...settings.sig,
};

let root, stage, cv, cx, panel, ctxEl, trayEl, steps;
const fire = (n) => root?.dispatchEvent(new Event(n));
let step = 'empty', visible = false, need = false;
let src = null, rot = 0, angle = 0, frame = null, cropR = null;
let work = null, small = null, smallData = null, result = null, rem = null, pv = null, lastT = 0, detected = 0;
let ops = [], redoOps = [];
let cloneSrc = null, cloneOff = null, armOrigin = false, outRect = null;   // tampón y recorte de salida (coordenadas del recorte)
let drag = null, act = null, G = null, hover = null, checker = null, photoName = '';
const Z = new View(() => req());

/* ---------- geometría del recorte (marco = foto girada) ---------- */
function updateFrame() {
  const th = (rot * 90 + angle) * Math.PI / 180, c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th));
  frame = { w: src.width * c + src.height * s, h: src.width * s + src.height * c, th };
}
function mapSrc(x) { x.translate(frame.w / 2, frame.h / 2); x.rotate(frame.th); x.translate(-src.width / 2, -src.height / 2); }

/* ---------- carga ---------- */
async function loadPhoto() { const [f] = await pickFiles('image/*'); if (f) await openPhoto(f); }
async function openPhoto(f) {
  photoName = cleanName(f.name.replace(/\.[^.]+$/, ''), 'Firma');
  const done = busy('Abriendo foto…');
  try {
    clearWork(); freeCanvas(src);
    const r = await loadImage(f, SRC_PIXELS, 4096, 'sig'); src = r.canvas;
    rot = 0; angle = 0; updateFrame();
    cropR = { x: 0, y: 0, w: frame.w, h: frame.h };
    setStep('crop');
  } catch (e) { console.error(e); toast('No se pudo abrir esa foto. Prueba con JPG, PNG o HEIC.', 3500); } finally { done(); }
}
function clearWork() { [work, small, result, rem].forEach(freeCanvas); work = small = result = rem = null; smallData = pv = null; ops = []; redoOps = []; cloneSrc = cloneOff = outRect = null; armOrigin = false; }
export function reset() { if (step !== 'empty') return; renderPanel(); }
function resetAll() { clearWork(); freeCanvas(src); src = null; setStep('empty'); }
async function backToSheet() {
  if (!src) return toast('La hoja ya no está en memoria: vuelve a cargar la foto');
  if (ops.length && !(await confirmBox('Volver a la hoja', 'Se perderán las ediciones manuales de este recorte.', 'Volver'))) return;
  clearWork(); setStep('crop');
}

function buildWork() {
  const c = { x: Math.max(0, cropR.x), y: Math.max(0, cropR.y) }; c.w = Math.min(frame.w, cropR.x + cropR.w) - c.x; c.h = Math.min(frame.h, cropR.y + cropR.h) - c.y;
  if (c.w < 8 || c.h < 8) { toast('El recorte es muy pequeño'); return false; }
  // una firma pequeña dentro de un registro se amplía antes de separar la tinta: el borde sale suave, sin escalones
  const big = Math.max(c.w, c.h), k = big < UP_SIDE ? Math.min(3, UP_SIDE / big) : Math.min(1, WORK_SIDE / big);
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
  rem = mkCanvas(small.width, small.height, 'sig');
  // ¿hay líneas de formulario? (para sugerir la limpieza automática)
  const raw = IP.extractSignature(smallData.data, small.width, small.height, { speck: 0 }).alpha;
  detected = IP.removeLines(raw, small.width, small.height, { minLen: S.lineLen, bridge: false }).count;
  return true;
}

/* ---------- procesamiento ---------- */
// Misma cadena para la vista previa y para el PNG final (scale = resolución / recorte)
function pipeline(data, w, hh, scale) {
  const raw = IP.extractSignature(data, w, hh, { sensitivity: S.sensitivity, softness: S.softness, speck: 0, thickness: 0 });
  let a = raw.alpha;
  if (S.lines) a = IP.removeLines(a, w, hh, { minLen: S.lineLen, bridge: S.bridge }).alpha;
  const sp = Math.round(S.speck * scale * scale);
  if (sp > 0) a = IP.despeckle(a, w, hh, sp);
  const t = S.thickness;
  if (t) a = IP.morph(a, w, hh, Math.max(1, Math.round(Math.abs(t) * Math.max(scale, 0.6))), t > 0);
  if (ops.length) { if (a === raw.alpha) a = Uint8ClampedArray.from(a); IP.applyOps(a, raw.alpha, w, hh, ops, scale); }
  return { raw: raw.alpha, alpha: a, threshold: raw.threshold };
}
let raf = 0;
function queue() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; preview(); }); }
function preview() {
  if (!smallData) return;
  const w = small.width, hh = small.height, r = pipeline(smallData.data, w, hh, small.ks);
  pv = { w, h: hh, raw: r.raw, alpha: r.alpha };
  lastT = r.threshold;
  recolor(0, 0, w, hh); drawRemoved();
  updTools(); req();
}
// repinta solo una región de la vista previa (edición en vivo sin recalcular todo)
function recolor(x0, y0, w, hh) {
  if (!pv || w <= 0 || hh <= 0) return;
  const [cr, cg, cb] = hex2rgb(S.color), d = smallData.data, out = new ImageData(w, hh), o = out.data;
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const i = (y0 + y) * pv.w + x0 + x, a = pv.alpha[i]; if (!a) continue;
    const k = (y * w + x) * 4;
    if (S.original) { o[k] = d[i * 4]; o[k + 1] = d[i * 4 + 1]; o[k + 2] = d[i * 4 + 2]; } else { o[k] = cr; o[k + 1] = cg; o[k + 2] = cb; }
    o[k + 3] = a;
  }
  ctx2d(result).putImageData(out, x0, y0);
}
function drawRemoved() {
  if (!pv || !rem) return;
  const out = new ImageData(pv.w, pv.h), o = out.data;
  for (let i = 0; i < pv.alpha.length; i++) if (pv.raw[i] >= 96 && pv.alpha[i] < 64) { o[i * 4] = 255; o[i * 4 + 1] = 70; o[i * 4 + 2] = 70; o[i * 4 + 3] = 150; }
  ctx2d(rem).putImageData(out, 0, 0);
}
// PNG final a resolución del recorte, recortado al contenido + margen y al alto pedido
function renderFinal(color = S.color, original = S.original) {
  const w = work.width, hh = work.height, data = ctx2d(work).getImageData(0, 0, w, hh).data;
  const { alpha } = pipeline(data, w, hh, 1);
  if (outRect) {   // solo la firma elegida dentro del recorte
    const x0 = Math.round(outRect.x), y0 = Math.round(outRect.y), x1 = Math.round(outRect.x + outRect.w), y1 = Math.round(outRect.y + outRect.h);
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (x < x0 || x >= x1 || y < y0 || y >= y1) alpha[y * w + x] = 0;
  }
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
  if (!c) return toast('No quedó tinta: baja la limpieza o deshaz la última edición');
  try { await fn(c); } finally { freeCanvas(c); }
}
const exportPNG = () => withFinal(async (c) => deliver(await toBlob(c), `firma-${stamp()}.png`, `${c.width}×${c.height} px, sin fondo`));
async function copyPNG() {
  if (!work || !navigator.clipboard?.write || !window.ClipboardItem) return toast('Copiar imagen no está disponible aquí');
  try {
    const p = (async () => { const c = renderFinal(); const b = await toBlob(c); freeCanvas(c); return b; })();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': p })]);
    toast('Firma copiada. Pégala en Word, Notas o Pages.');
  } catch (e) { console.error(e); toast('No se pudo copiar'); }
}
const saveToLibrary = () => withFinal(async (c) => {
  const name = await promptText('Nombre de la firma', photoName || 'Mi firma');
  if (name === null) return;
  await repo.put('signatures', { id: uid(), name: name || 'Firma', created: Date.now(), color: S.color, w: c.width, h: c.height, blob: await toBlob(c) });
  toast('Firma guardada en tu galería');
});
const sendToEditor = () => withFinal(async (c) => { await toEditor(c, 'Firma'); });
async function toEditor(c, name) { const ed = await import('./editor.js'); if (await ed.placeCanvas(c, name)) { ed.setTool('move'); root.dispatchEvent(new CustomEvent('goto', { detail: 'editor' })); toast('La firma quedó como una capa nueva'); } }

/* ---------- ediciones manuales ---------- */
function pushOp(op) { ops.push(op); redoOps = []; updTools(); }
export function undo() { const op = ops.pop(); if (!op) return toast('Nada que deshacer'); redoOps.push(op); preview(); }
export function redo() { const op = redoOps.pop(); if (!op) return; ops.push(op); preview(); }
export const canUndo = () => step === 'adjust' && ops.length > 0, canRedo = () => step === 'adjust' && redoOps.length > 0;
const prevToWork = (p) => [p.x / small.ks, p.y / small.ks];
function startEdit(e, p) {
  const t = S.tool, wp = prevToWork(p);
  if (armOrigin) {   // fijar el origen del tampón
    cloneSrc = { x: wp[0], y: wp[1] }; cloneOff = null; armOrigin = false; renderTools(); toast('Origen fijado'); req(); return;
  }
  if (t === 'erase' || t === 'restore') {
    const rWork = (S.brush / 2) / Z.s / small.ks;
    act = { kind: 'brush', op: { t, r: Math.round(rWork * 10) / 10, pts: [wp] }, last: p };
    brushSeg(p, p);
  } else if (t === 'clone') {
    if (!cloneSrc) { armOrigin = true; renderTools(); toast('Toca primero el punto que quieres copiar', 3000); return; }
    const r = Math.round((S.brush / 2) / Z.s / small.ks * 10) / 10, fixed = S.cloneMode === 'fixed';
    if (!fixed && !cloneOff) cloneOff = [cloneSrc.x - wp[0], cloneSrc.y - wp[1]];   // alineado entre trazos
    const op = { t: 'clone', r, hard: S.hard, pts: [wp], ...(fixed ? { fix: [cloneSrc.x, cloneSrc.y] } : { off: cloneOff.slice() }) };
    act = { kind: 'clone', op, snap: Uint8ClampedArray.from(pv.alpha), last: p, rem: 0, cur: p };
    cloneAt(p);
  } else if (t === 'crop') {
    const k = small.ks, c = outRect && { x: outRect.x * k, y: outRect.y * k, w: outRect.w * k, h: outRect.h * k }, hs = 28 / Z.s;
    const hit = c && corners(c).find(([x, y]) => Math.abs(p.x - x) < hs && Math.abs(p.y - y) < hs);
    const mode = hit ? hit[2] : c && p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h ? 'move' : 'new';
    act = { kind: 'crop', mode, p0: p, c0: c ? { ...c } : null };
  } else if (t === 'lasso' || t === 'keep') {
    act = { kind: 'lasso', pts: [[p.x, p.y]] };
  } else if (t === 'blob') {
    act = { kind: 'tap', p0: p };
  }
  req();
}
function brushSeg(a, b) {
  const r = (S.brush / 2) / Z.s, bb = IP.paintCapsule(pv.alpha, pv.raw, pv.w, pv.h, a.x, a.y, b.x, b.y, r, act.op.t);
  recolor(bb.x, bb.y, bb.w, bb.h);
}
// un toque de tampón en la vista previa (coordenadas de vista previa)
function cloneAt(q) {
  const k = small.ks, op = act.op, r = op.r * k;
  const sx = op.fix ? op.fix[0] * k : q.x + op.off[0] * k, sy = op.fix ? op.fix[1] * k : q.y + op.off[1] * k;
  const bb = IP.cloneDab(pv.alpha, act.snap, pv.w, pv.h, q.x, q.y, sx, sy, r, op.hard);
  recolor(bb.x, bb.y, bb.w, bb.h);
}
function moveEdit(p) {
  if (act.kind === 'brush') { brushSeg(act.last, p); act.last = p; act.op.pts.push(prevToWork(p)); }
  else if (act.kind === 'clone') {
    const a = act.last, L = Math.hypot(p.x - a.x, p.y - a.y), sp = Math.max(0.75, act.op.r * small.ks * 0.25);
    let t = act.rem || sp; while (t <= L) { cloneAt({ x: a.x + (p.x - a.x) * t / L, y: a.y + (p.y - a.y) * t / L }); t += sp; }
    act.rem = t - L; act.last = p; act.cur = p; act.op.pts.push(prevToWork(p));
  } else if (act.kind === 'crop') {
    const k = small.ks, W = pv.w, H = pv.h, c0 = act.c0;
    let c;
    if (act.mode === 'move') c = { x: clamp(c0.x + p.x - act.p0.x, 0, W - c0.w), y: clamp(c0.y + p.y - act.p0.y, 0, H - c0.h), w: c0.w, h: c0.h };
    else {
      let ax, ay;
      if (act.mode === 'new') { ax = act.p0.x; ay = act.p0.y; } else { ax = act.mode.includes('l') ? c0.x + c0.w : c0.x; ay = act.mode.includes('t') ? c0.y + c0.h : c0.y; }
      const bx = clamp(p.x, 0, W), by = clamp(p.y, 0, H); ax = clamp(ax, 0, W); ay = clamp(ay, 0, H);
      c = { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
    }
    outRect = { x: c.x / k, y: c.y / k, w: c.w / k, h: c.h / k };
  }
  else if (act.kind === 'lasso') { const l = act.pts[act.pts.length - 1]; if (Math.hypot(p.x - l[0], p.y - l[1]) * Z.s > 3) act.pts.push([p.x, p.y]); }
  req();
}
function endEdit(p) {
  const a = act; act = null;
  if (a.kind === 'brush') { a.op.pts = a.op.pts.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]); pushOp(a.op); drawRemoved(); }
  else if (a.kind === 'clone') { a.op.pts = a.op.pts.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]); pushOp(a.op); drawRemoved(); }
  else if (a.kind === 'crop') {
    if (!outRect || outRect.w * small.ks * Z.s < 16 || outRect.h * small.ks * Z.s < 16) outRect = null;
    renderTools();
  }
  else if (a.kind === 'lasso') {
    if (a.pts.length < 3) return req();
    const op = { t: S.tool, pts: a.pts.map(([x, y]) => [x / small.ks, y / small.ks]) };
    IP.applyOps(pv.alpha, pv.raw, pv.w, pv.h, [op], small.ks);
    recolor(0, 0, pv.w, pv.h); drawRemoved(); pushOp(op);
  } else if (a.kind === 'tap') {
    if (Math.hypot(p.x - a.p0.x, p.y - a.p0.y) * Z.s > 14) return req();
    const op = { t: 'blob', x: a.p0.x / small.ks, y: a.p0.y / small.ks, sr: 18 / Z.s / small.ks };
    const n = IP.removeComponentAt(pv.alpha, pv.w, pv.h, a.p0.x, a.p0.y, Math.max(3, Math.round(op.sr * small.ks)));
    if (!n) { toast('Toca encima de la mancha o letra que quieres quitar'); return req(); }
    recolor(0, 0, pv.w, pv.h); drawRemoved(); pushOp(op);
  }
  req();
}
function zoomToOut() {
  if (!outRect) return;
  const k = small.ks, r = stage.getBoundingClientRect(), pad = 30, c = { x: outRect.x * k, y: outRect.y * k, w: outRect.w * k, h: outRect.h * k };
  Z.s = Math.min((r.width - pad * 2) / c.w, (r.height - pad * 2) / c.h); Z.ox = (r.width - c.w * Z.s) / 2 - c.x * Z.s; Z.oy = (r.height - c.h * Z.s) / 2 - c.y * Z.s; Z.fitted = false; req();
}

/* ---------- biblioteca ---------- */
let urls = [];
async function libraryCards() {
  urls.forEach(URL.revokeObjectURL); urls = []; const list = (await repo.all('signatures')).sort((a, b) => b.created - a.created);
  if (!list.length) return h('p', { class: 'say2' }, 'Las firmas que guardes aparecen aquí para volver a usarlas con otro color.');
  return h('div', { class: 'sg-lib' }, list.map((it) => { const u = URL.createObjectURL(it.blob); urls.push(u);
    return h('div', { class: 'sg-card' }, h('button', { class: 'im', 'aria-label': 'Exportar ' + it.name, onclick: () => openSaved(it) }, h('img', { src: u, alt: '' })), h('div', { class: 'cap' }, h('b', {}, it.name), h('button', { class: 'ib', 'aria-label': 'Opciones de ' + it.name, html: icon('more'), onclick: (e) => popMenu(e.currentTarget, [{ label: 'Exportar PNG', icon: 'share', run: () => openSaved(it) }, { label: 'Llevar al editor', icon: 'layers', run: () => savedToEditor(it) }, { label: 'Renombrar', icon: 'text', run: async () => { const n = await promptText('Nombre', it.name); if (n) { it.name = n; await repo.put('signatures', it); renderPanel(); } } }, '-', { label: 'Eliminar', icon: 'trash', danger: true, run: async () => { if (await confirmBox('Eliminar firma', `Se borrará «${it.name}» de este iPad.`, 'Eliminar', 'danger')) { await repo.del('signatures', it.id); renderPanel(); } } }]) }))); }));
}
async function savedCanvas(it, color) {
  const b = await createImageBitmap(it.blob), c = mkCanvas(b.width, b.height, 'tmp'), x = ctx2d(c);
  x.drawImage(b, 0, 0); b.close?.();
  if (color) { x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height); }
  return c;
}
export async function openSaved(it) {
  let color = it.color; const c = await savedCanvas(it), pv = h('canvas', { width: c.width, height: c.height, class: 'prev' }), draw = () => { const x = ctx2d(c); x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height); x.globalCompositeOperation = 'source-over'; const y = pv.getContext('2d'); y.clearRect(0, 0, pv.width, pv.height); y.drawImage(c, 0, 0); };
  let first = true; const row = h('div', { class: 'swrow' }), paint = () => row.replaceChildren(...PALETTES['Tintas de firma'].map((k) => swatch(k, sel, k === color)), h('button', { class: 'sw add', title: 'Otro color', 'aria-label': 'Otro color', html: icon('plus'), onclick: async () => { const k = await pickColor(color, 'Color de la firma'); if (k) sel(k); } })), sel = (k) => { color = k; first = false; paint(); draw(); }; paint(); pv.getContext('2d').drawImage(c, 0, 0);
  const r = await modal({ title: it.name, body: h('div', { class: 'deliver' }, pv, row), actions: [{ label: 'Llevar al editor', value: 'ed' }, { label: 'Exportar PNG', kind: 'primary', value: 'png' }] });
  if (r === 'ed') await toEditor(c, it.name); else if (r === 'png') deliver(first ? it.blob : await toBlob(c), cleanName(it.name, 'firma') + '.png', `${it.w}×${it.h} px, sin fondo`); freeCanvas(c);
}
async function savedToEditor(it) { const c = await savedCanvas(it); await toEditor(c, it.name); freeCanvas(c); }

/* ---------- vista con zoom ---------- */
const req = () => { if (!need) { need = true; requestAnimationFrame(render); } };
const content = () => (step === 'crop' && frame ? { w: frame.w, h: frame.h } : step === 'adjust' && result ? { w: result.width, h: result.height } : null);
function fit(ms = 240) { const c = content(), r = stage.getBoundingClientRect(); if (!c || r.width < 40) return; Z.to(Z.fitBox(c.w, c.h, { x: 0, y: 0, w: r.width, h: r.height - trayEl.offsetHeight - (ctxEl.childElementCount ? ctxEl.offsetHeight + 10 : 0) }, 20), ms); Z.fitted = true; }
function zoomBy(k) { const r = stage.getBoundingClientRect(); Z.zoomAt(k, r.width / 2, r.height / 2); }
const setZ = (x) => Z.apply(x, DPR);
function render() {
  need = false; if (!visible) return;
  const x = cx, W = cv.width, HH = cv.height;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
  x.fillStyle = settings.surround; x.fillRect(0, 0, W, HH);
  const px = 1 / Z.s;
  if (step === 'crop' && src) {
    setZ(x); x.imageSmoothingEnabled = Z.s < 2;
    x.save(); mapSrc(x); x.drawImage(src, 0, 0); x.restore();
    const c = cropR;
    x.fillStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.rect(0, 0, frame.w, frame.h); x.rect(c.x, c.y, c.w, c.h); x.fill('evenodd');
    x.strokeStyle = '#f59e0b'; x.lineWidth = 2 * px; x.strokeRect(c.x, c.y, c.w, c.h);
    x.fillStyle = '#f59e0b'; const hs = 14 * px;
    for (const [qx, qy] of corners(c)) x.fillRect(qx - hs / 2, qy - hs / 2, hs, hs);
  } else if (step === 'adjust' && result) {
    const rw = result.width, rh = result.height;
    setZ(x);
    if (S.view === 'checker') {
      if (!checker) { const t = mkCanvas(20, 20, 'ui'), y = ctx2d(t); y.fillStyle = '#fff'; y.fillRect(0, 0, 20, 20); y.fillStyle = '#e4e4e4'; y.fillRect(0, 0, 10, 10); y.fillRect(10, 10, 10, 10); checker = x.createPattern(t, 'repeat'); }
      x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = checker; x.fillRect(DPR * Z.ox, DPR * Z.oy, DPR * Z.s * rw, DPR * Z.s * rh); x.restore();
    } else { x.fillStyle = S.view === 'white' ? '#ffffff' : '#1b1f26'; x.fillRect(0, 0, rw, rh); }
    x.imageSmoothingEnabled = Z.s < 2.5; x.imageSmoothingQuality = 'high';
    if (S.showRemoved && rem) x.drawImage(rem, 0, 0);
    x.drawImage(result, 0, 0);
    if (act?.kind === 'lasso' && act.pts.length > 1) {
      x.beginPath(); act.pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath();
      x.fillStyle = S.tool === 'keep' ? 'rgba(6,182,212,.15)' : 'rgba(239,68,68,.18)'; x.fill();
      x.setLineDash([6 * px, 4 * px]); x.lineWidth = 2 * px; x.strokeStyle = S.tool === 'keep' ? '#22b8cf' : '#ef4444'; x.stroke(); x.setLineDash([]);
    }
    if (outRect) {
      const k = small.ks, c = { x: outRect.x * k, y: outRect.y * k, w: outRect.w * k, h: outRect.h * k };
      x.fillStyle = 'rgba(10,12,15,.62)'; x.beginPath(); x.rect(0, 0, rw, rh); x.rect(c.x, c.y, c.w, c.h); x.fill('evenodd');
      x.strokeStyle = '#f59e0b'; x.lineWidth = 2 * px; x.strokeRect(c.x, c.y, c.w, c.h);
      if (S.tool === 'crop') { x.fillStyle = '#f59e0b'; const hs = 14 * px; for (const [qx, qy] of corners(c)) x.fillRect(qx - hs / 2, qy - hs / 2, hs, hs); }
    }
    if (S.tool === 'clone' && cloneSrc) {
      const k = small.ks, fixed = S.cloneMode === 'fixed';
      const q = act?.kind === 'clone' ? (fixed ? { x: cloneSrc.x * k, y: cloneSrc.y * k } : { x: act.cur.x + act.op.off[0] * k, y: act.cur.y + act.op.off[1] * k }) : { x: cloneSrc.x * k, y: cloneSrc.y * k };
      const rr = 10 * px;
      x.lineWidth = 3 * px; x.strokeStyle = '#000'; x.beginPath(); x.moveTo(q.x - rr, q.y); x.lineTo(q.x + rr, q.y); x.moveTo(q.x, q.y - rr); x.lineTo(q.x, q.y + rr); x.stroke();
      x.lineWidth = 1.5 * px; x.strokeStyle = act ? '#22b8cf' : '#f59e0b'; x.stroke(); x.beginPath(); x.arc(q.x, q.y, rr * 0.6, 0, 7); x.stroke();
    }
    if (hover && (S.tool === 'erase' || S.tool === 'restore' || S.tool === 'clone')) {
      const r = (S.brush / 2) * px;
      x.lineWidth = 1.5 * px; x.strokeStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.arc(hover.x, hover.y, r, 0, 7); x.stroke();
      x.strokeStyle = S.tool === 'erase' ? '#ef4444' : S.tool === 'clone' ? '#22b8cf' : '#22c55e'; x.beginPath(); x.arc(hover.x, hover.y, r + px, 0, 7); x.stroke();
    }
    x.lineWidth = px; x.strokeStyle = 'rgba(255,255,255,.2)'; x.strokeRect(0, 0, rw, rh);
  }
}
const corners = (c) => [[c.x, c.y, 'tl'], [c.x + c.w, c.y, 'tr'], [c.x, c.y + c.h, 'bl'], [c.x + c.w, c.y + c.h, 'br']];
function resize() { const r = stage.getBoundingClientRect(); if (r.width < 40) return; const w = Math.round(r.width * DPR), q = Math.round(r.height * DPR); if (cv.width !== w || cv.height !== q) { cv.width = w; cv.height = q; if (Z.fitted) fit(0); } render(); }
const panTool = () => (step === 'crop' ? S.cropTool === 'hand' : S.tool === 'hand');

/* ---------- punteros ---------- */
function down(e, p) { if (step === 'crop') startCrop(e, p); else startEdit(e, p); }
function move(e, p) { if (drag) moveCrop(p); else if (act) { if (e.pointerType !== 'touch') hover = p; moveEdit(p); } }
function up(e, p) { if (drag) endCrop(); else if (act) endEdit(p); }
function cancelEdit() { if (drag) { if (drag.r0) cropR = drag.r0; drag = null; return req(); } if (!act) return; const pix = act.kind === 'brush' || act.kind === 'clone'; act = null; if (pix) preview(); else req(); }
function startCrop(e, p) {
  const hs = 28 / Z.s, c = cropR, base = { p0: p, r0: { ...cropR } };
  const hit = corners(c).find(([x, y]) => Math.abs(p.x - x) < hs && Math.abs(p.y - y) < hs);
  if (hit) drag = { ...base, mode: hit[2], c0: { ...c } };
  else if (p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h && !(c.w >= frame.w * 0.98 && c.h >= frame.h * 0.98)) drag = { ...base, mode: 'move', c0: { ...c } };
  else drag = { ...base, mode: 'new' };
}
function moveCrop(p) {
  const d = drag, c0 = d.c0;
  if (d.mode === 'move') { cropR.x = clamp(c0.x + p.x - d.p0.x, 0, frame.w - c0.w); cropR.y = clamp(c0.y + p.y - d.p0.y, 0, frame.h - c0.h); return req(); }
  let ax, ay;
  if (d.mode === 'new') { ax = d.p0.x; ay = d.p0.y; } else { ax = d.mode.includes('l') ? c0.x + c0.w : c0.x; ay = d.mode.includes('t') ? c0.y + c0.h : c0.y; }
  const bx = clamp(p.x, 0, frame.w), by = clamp(p.y, 0, frame.h);
  ax = clamp(ax, 0, frame.w); ay = clamp(ay, 0, frame.h);
  cropR = { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
  req();
}
function endCrop() { drag = null; if (cropR.w * Z.s < 12 || cropR.h * Z.s < 12) { cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; } req(); }
function cropVisible() {
  const r = stage.getBoundingClientRect();
  const x0 = clamp(-Z.ox / Z.s, 0, frame.w), y0 = clamp(-Z.oy / Z.s, 0, frame.h), x1 = clamp((r.width - Z.ox) / Z.s, 0, frame.w), y1 = clamp((r.height - trayEl.offsetHeight - Z.oy) / Z.s, 0, frame.h);
  cropR = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; req();
}
function continueToAdjust() {
  if (!buildWork()) return;
  setStep('adjust'); preview(); fit(0);
}

/* ---------- bandeja, opciones y panel ---------- */
function updTools() { fire('undo-change'); }
const T = (cur, k, ic, l, run) => h('button', { class: 'tb' + (cur === k ? ' on' : ''), 'data-tool': k, 'aria-label': l, 'aria-pressed': cur === k, html: icon(ic) + `<span>${l}</span>`, onclick: run });
function renderTools() {
  trayEl.classList.toggle('hidden', step === 'empty'); const zoom = [T(0, 'zo', 'zoom-out', 'Alejar', () => zoomBy(1 / 1.5)), T(0, 'zi', 'zoom-in', 'Acercar', () => zoomBy(1.5)), T(0, 'fit', 'fit', 'Ver todo', () => fit())]; let ctx = [], tools = [];
  if (step === 'crop') {
    tools = [['crop', 'crop', 'Marcar'], ['hand', 'hand', 'Mover']].map(([k, ic, l]) => T(S.cropTool, k, ic, l, () => { S.cropTool = k; saveSettings(); renderTools(); })); ctx = [h('span', { class: 'hint' }, 'Acércate a la firma con dos dedos'), h('button', { class: 'btn sm sg-cropvis', onclick: cropVisible, html: icon('keep') + 'Usar lo que se ve' })];
  } else if (step === 'adjust') {
    const L = [['hand', 'hand', 'Mover'], ['crop', 'crop', 'Marco'], ['erase', 'eraser', 'Borrar'], ['restore', 'brush', 'Restaurar'], ['clone', 'stamp', 'Tampón'], ['lasso', 'lasso', 'Lazo'], ['keep', 'keep', 'Conservar'], ['blob', 'magic', 'Quitar']]; tools = L.map(([k, ic, l]) => T(S.tool, k, ic, l, () => { S.tool = k; armOrigin = false; saveSettings(); renderTools(); req(); }));
    const brush = () => slider({ label: 'Pincel', min: 4, max: 120, value: S.brush, def: 28, fmt: (v) => v + ' px', onInput: (v) => { S.brush = v; saveSettings(); } }), hint = (t) => h('span', { class: 'hint' }, t), t = S.tool;
    if (t === 'erase' || t === 'restore') ctx = [brush()];
    else if (t === 'clone') ctx = [h('button', { class: 'btn sm sg-origin ' + (armOrigin ? 'primary' : 'guide'), html: icon('target') + (armOrigin ? 'Toca el punto a copiar' : cloneSrc ? 'Cambiar origen' : 'Fijar origen'), onclick: () => { armOrigin = !armOrigin; renderTools(); } }), seg([['follow', 'Sigue al lápiz'], ['fixed', 'Origen fijo']], S.cloneMode, (v) => { S.cloneMode = v; cloneOff = null; saveSettings(); req(); }), brush()];
    else if (t === 'crop') ctx = [hint(outRect ? 'Se exporta solo lo marcado' : 'Marca la firma que quieres exportar'), outRect && h('button', { class: 'btn sm', onclick: zoomToOut }, 'Acercar'), outRect && h('button', { class: 'btn sm', onclick: () => { outRect = null; renderTools(); req(); } }, 'Quitar marco')];
    else ctx = [hint({ hand: 'Arrastra para moverte', lasso: 'Rodea lo que quieres borrar', keep: 'Rodea la firma y se borra todo lo de afuera', blob: 'Toca una letra, un sello o una mancha para quitarla entera' }[t])];
  }
  ctxEl.replaceChildren(...ctx.filter(Boolean)); trayEl.replaceChildren(h('div', { class: 'tbtns', style: { border: 0, margin: 0 } }, tools), h('div', { class: 'tbtns' }, zoom)); updTools();
}
function setStep(v) { step = v; act = drag = null; G?.abort(); renderTools(); renderPanel(); fit(0); req(); fire('doc-change'); }
let panelN = 0;
async function renderPanel() {
  const my = ++panelN, P = panel, sc = P.querySelector('.pscroll')?.scrollTop || 0; $('.empty', root).classList.toggle('hidden', step !== 'empty'); steps.classList.toggle('hidden', step === 'empty');
  steps.replaceChildren(h('button', { class: step === 'crop' ? 'on' : 'ok', onclick: () => step === 'adjust' && backToSheet() }, 'Ubicar'), h('button', { class: step === 'adjust' ? 'on' : '', onclick: () => step === 'crop' && continueToAdjust() }, 'Limpiar')); let kids;
  if (step === 'empty') { const lib = await libraryCards(); if (my !== panelN) return; kids = [h('div', { class: 'phead' }, h('h3', {}, 'Tus firmas')), h('div', { class: 'pscroll' }, lib)]; }
  else if (step === 'crop') {
    const all = () => { cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; fit(); }, turn = (d) => () => { rot = (rot + d) % 4; updateFrame(); all(); };
    kids = [h('div', { class: 'pscroll', style: { paddingTop: '10px' } }, h('p', { class: 'say2' }, 'En un registro con varias firmas, acércate a la que necesitas y toca «Usar lo que se ve». También puedes marcarla con el lápiz.'), h('div', { class: 'row' }, h('button', { class: 'btn sm', style: { flex: 1 }, html: icon('rot-l') + 'Izquierda', onclick: turn(3) }), h('button', { class: 'btn sm', style: { flex: 1 }, html: icon('rot-r') + 'Derecha', onclick: turn(1) })), slider({ label: 'Enderezar', min: -20, max: 20, step: 0.5, value: angle, def: 0, fmt: (v) => v + '°', onInput: (v) => { const a = (cropR.x + cropR.w / 2) / frame.w, b = (cropR.y + cropR.h / 2) / frame.h, whole = cropR.w >= frame.w * 0.98 && cropR.h >= frame.h * 0.98; angle = v; updateFrame(); if (whole) cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; else { cropR.x = clamp(a * frame.w - cropR.w / 2, 0, frame.w); cropR.y = clamp(b * frame.h - cropR.h / 2, 0, frame.h); } req(); } }), h('button', { class: 'btn sm', style: { width: '100%', marginTop: '6px' }, onclick: all }, 'Marcar toda la hoja')),
      h('div', { class: 'pfoot' }, h('button', { class: 'btn', onclick: loadPhoto }, 'Otra foto'), h('button', { class: 'btn primary', 'data-a': 'next', onclick: continueToAdjust }, 'Continuar'))];
  } else {
    const color = (c) => { S.color = c; S.original = false; saveSettings(); renderPanel(); recolor(0, 0, pv.w, pv.h); req(); }, sl = (key, label, min, max, st, fmt, def) => slider({ label, min, max, step: st, value: S[key], def, fmt, onInput: (v) => { S[key] = v; saveSettings(); queue(); } }), sg = (v) => (v > 0 ? '+' : '') + v, tk = (key, label, fn = () => {}) => toggle({ label, value: S[key], onChange: (v) => { S[key] = v; saveSettings(); fn(); } }), inks = PALETTES['Tintas de firma'];
    kids = [h('div', { class: 'pscroll', style: { paddingTop: '10px' } },
      detected > 200 && !S.lines ? h('div', { class: 'tip' }, h('span', {}, 'Hay líneas de tabla en el recorte'), h('button', { class: 'btn sm', 'data-a': 'lines', onclick: () => { S.lines = true; saveSettings(); renderPanel(); preview(); } }, 'Quitarlas')) : null,
      h('div', { class: 'lbl' }, 'Color de la tinta'), h('div', { class: 'swrow' }, inks.map((c) => swatch(c, color, c === S.color && !S.original)), !inks.includes(S.color) ? swatch(S.color, color, !S.original) : null, h('button', { class: 'sw add', title: 'Otro color', 'aria-label': 'Otro color', html: icon('plus'), onclick: async () => { const c = await pickColor(S.color, 'Color de la firma'); if (c) color(c); } })), tk('original', 'Conservar la tinta original', () => { renderPanel(); recolor(0, 0, pv.w, pv.h); req(); }),
      h('div', { class: 'lbl' }, 'Trazo'), sl('sensitivity', 'Sensibilidad', -50, 50, 1, sg, 0), sl('thickness', 'Grosor', -3, 3, 1, sg, 0), sl('softness', 'Suavidad', 0, 1, 0.05, (v) => Math.round(v * 100) + '%', 0.35), sl('speck', 'Manchas', 0, 300, 2, (v) => v + ' px', 14),
      h('div', { class: 'lbl' }, 'Formulario'), tk('lines', 'Quitar líneas de tabla', () => { renderPanel(); preview(); }), S.lines ? sl('lineLen', 'Largo mínimo', 0.1, 0.8, 0.05, (v) => Math.round(v * 100) + '%', 0.3) : null, S.lines ? tk('bridge', 'Reparar los cruces con la firma', preview) : null, tk('showRemoved', 'Ver en rojo lo eliminado', req),
      h('div', { class: 'lbl' }, 'Archivo'), h('div', { class: 'fld' }, 'Alto en píxeles', seg([[0, 'Original'], [150, '150'], [300, '300'], [600, '600'], [1200, '1200']], S.height, (v) => { S.height = v; saveSettings(); }, 'fill')), slider({ label: 'Margen', min: 0, max: 80, value: S.margin, def: 16, fmt: (v) => v + ' px', onInput: (v) => { S.margin = v; saveSettings(); } }), h('div', { class: 'fld' }, 'Ver sobre', seg([['checker', 'Cuadros'], ['white', 'Blanco'], ['dark', 'Oscuro']], S.view, (v) => { S.view = v; saveSettings(); req(); }, 'fill'))),
      h('div', { class: 'pfoot' }, h('button', { class: 'btn', onclick: copyPNG }, 'Copiar'), h('button', { class: 'btn primary', 'data-a': 'save', onclick: saveToLibrary }, 'Guardar'))];
  }
  P.replaceChildren(...kids); const n = P.querySelector('.pscroll'); if (n) n.scrollTop = sc;
}
export const docName = () => (step === 'empty' ? '' : photoName);
export function topActions() { return step === 'empty' ? [] : [{ icon: 'more', label: 'Más', run: (b) => popMenu(b, [{ label: 'Otra foto', icon: 'image', run: loadPhoto }, step === 'adjust' && src && { label: 'Volver a la hoja', icon: 'left', run: backToSheet }, step === 'adjust' && ops.length > 0 && { label: 'Quitar las ediciones a mano', icon: 'undo', run: () => { ops = []; redoOps = []; preview(); } }, { label: 'Ver todas las firmas', icon: 'home', run: resetAll }]) }]; }
export const exportItems = () => (step === 'adjust' ? [{ label: 'PNG sin fondo', hint: 'Para pegar en documentos', icon: 'image', run: exportPNG }, { label: 'Llevar al editor', hint: 'Como una capa nueva', icon: 'layers', run: sendToEditor }] : []);

export function mount(el) {
  root = el; cv = h('canvas', { class: 'sg-cv', 'aria-label': 'Foto de la firma' }); cx = ctx2d(cv); stage = h('div', { class: 'stage' }, cv, h('div', { class: 'empty' }, h('div', {}, h('h2', {}, 'Tu firma, lista para documentos'), h('p', {}, 'Sirve una firma en hoja blanca o la foto de un registro completo. Lienzo separa la tinta, quita renglones y te entrega un PNG sin fondo.'), h('button', { class: 'btn primary', 'data-a': 'photo', onclick: loadPhoto, html: icon('image') + 'Elegir o tomar foto' }))));
  ctxEl = h('div', { class: 'ctx' }); trayEl = h('div', { class: 'tray hidden' }); steps = h('div', { class: 'steps hidden' }); panel = h('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }, class: 'sg-panel' }); root.append(h('div', { class: 'sg-main' }, stage, h('div', { class: 'dock' }, ctxEl, trayEl)), h('aside', { class: 'sg-side' }, steps, panel));
  G = attachGestures(cv, { view: Z, ready: () => step === 'crop' || step === 'adjust', pan: panTool, down, move, up, cancel: cancelEdit, tap2: () => step === 'adjust' && undo(), tap3: () => step === 'adjust' && redo(), dbl: () => (Z.fitted ? Z.zoomAt(2.5, stage.clientWidth / 2, stage.clientHeight / 2) : fit()), hover: (p) => { hover = p; if (!act && step === 'adjust') req(); } });
  new ResizeObserver(resize).observe(stage); renderTools(); renderPanel();
}
export function show() { visible = true; resize(); if (step === 'empty') renderPanel(); updTools(); }
export async function hide() { visible = false; G?.abort(); cancelEdit(); }
export function onKey(e) { if (step !== 'adjust' && step !== 'crop') return false; const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey; if (mod && k === 'z' && step === 'adjust') { e.shiftKey ? redo() : undo(); return true; } if (k === '+' || k === '=') { zoomBy(1.5); return true; } if (k === '-') { zoomBy(1 / 1.5); return true; } if (k === '0') { fit(); return true; } return false; }
export const _test = { get step() { return step; }, get ops() { return ops; }, Z, get pv() { return pv; }, get cropR() { return cropR; }, get frame() { return frame; }, get ks() { return small?.ks; }, get work() { return work; }, get outRect() { return outRect; }, get cloneSrc() { return cloneSrc; }, buildWork, preview, renderFinal, setStep, S, cropVisible, continueToAdjust, openPhoto };
