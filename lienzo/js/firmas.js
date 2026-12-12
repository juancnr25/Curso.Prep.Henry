// Lienzo · firmas digitales: foto de una firma (o de un registro con varias) → PNG transparente.
// Paso 1: hoja completa con zoom para ubicar y recortar la firma. Paso 2: quitar fondo, líneas de
// formulario y restos con herramientas manuales. Memoria: hoja ≤8 MP, recorte ≤1600 px, vista ≤900 px.
import {
  $, h, icon, uid, clamp, MEM, mkCanvas, freeCanvas, ctx2d, settings, saveSettings, toast, busy, modal, promptText, confirmBox,
  pickFiles, loadImage, toBlob, deliver, stamp, repo, pickColor, PALETTES, slider, toggle, seg, hex2rgb, nextFrame, fingersNavigate, notePen,
} from './core.js';
import * as IP from './imgproc.js';

const DPR = Math.min(window.devicePixelRatio || 1, MEM.maxDpr);
const SRC_PIXELS = 8e6, WORK_SIDE = 1600, PREV_SIDE = 900;
const S = settings.sig = {
  sensitivity: 0, softness: 0.35, speck: 14, thickness: 0, color: '#1f3a93', original: false, margin: 16, height: 0, view: 'checker',
  lines: false, lineLen: 0.3, bridge: true, showRemoved: true, tool: 'erase', brush: 28, cropTool: 'crop', cloneMode: 'follow', hard: 0.6, ...settings.sig,
};

let root, stage, cv, cx, panel, toolsEl;
let step = 'empty', visible = false, need = false;
let src = null, rot = 0, angle = 0, frame = null, cropR = null;
let work = null, small = null, smallData = null, result = null, rem = null, pv = null, lastT = 0, detected = 0;
let ops = [], redoOps = [];
let cloneSrc = null, cloneOff = null, armOrigin = false, outRect = null;   // tampón y recorte de salida (coordenadas del recorte)
let drag = null, act = null, gesture = null, hover = null, checker = null;
const ptrs = new Map();
const Z = { s: 1, ox: 0, oy: 0, fitted: true };

/* ---------- geometría del recorte (marco = foto girada) ---------- */
function updateFrame() {
  const th = (rot * 90 + angle) * Math.PI / 180, c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th));
  frame = { w: src.width * c + src.height * s, h: src.width * s + src.height * c, th };
}
function mapSrc(x) { x.translate(frame.w / 2, frame.h / 2); x.rotate(frame.th); x.translate(-src.width / 2, -src.height / 2); }

/* ---------- carga ---------- */
async function loadPhoto() {
  const [f] = await pickFiles('image/*'); if (!f) return;
  const done = busy('Abriendo foto…');
  try {
    clearWork(); freeCanvas(src);
    const r = await loadImage(f, SRC_PIXELS, 4096, 'sig'); src = r.canvas;
    rot = 0; angle = 0; updateFrame();
    cropR = { x: 0, y: 0, w: frame.w, h: frame.h };
    setStep('crop');
    if (Math.max(src.width, src.height) > 1800) toast('Pellizca para hacer zoom a la firma que necesitas y toca “Recortar lo visible”', 4200);
  } catch (e) { console.error(e); toast('No se pudo abrir la foto'); } finally { done(); }
}
function clearWork() { [work, small, result, rem].forEach(freeCanvas); work = small = result = rem = null; smallData = pv = null; ops = []; redoOps = []; cloneSrc = cloneOff = outRect = null; armOrigin = false; }
function resetAll() { clearWork(); freeCanvas(src); src = null; setStep('empty'); }
async function backToSheet() {
  if (!src) return toast('La hoja ya no está en memoria: vuelve a cargar la foto');
  if (ops.length && !(await confirmBox('Volver a la hoja', 'Se perderán las ediciones manuales de este recorte.', 'Volver'))) return;
  clearWork(); setStep('crop');
}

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
  const info = $('.sg-info', root); if (info) info.textContent = `umbral ${(r.threshold * 100).toFixed(0)} %`;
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
  toast('Guardada en tu biblioteca');
});
const sendToEditor = () => withFinal(async (c) => { const ed = await import('./editor.js'); if (ed.placeCanvas(c, 'Firma')) { root.dispatchEvent(new CustomEvent('goto', { bubbles: true, detail: 'editor' })); toast('Firma añadida como capa'); } });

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
    act = { kind: 'brush', pid: e.pointerId, ptype: e.pointerType, op: { t, r: Math.round(rWork * 10) / 10, pts: [wp] }, last: p };
    brushSeg(p, p);
  } else if (t === 'clone') {
    if (!cloneSrc) { toast('Primero toca “Fijar origen” y luego el punto que quieres copiar', 3500); return; }
    const r = Math.round((S.brush / 2) / Z.s / small.ks * 10) / 10, fixed = S.cloneMode === 'fixed';
    if (!fixed && !cloneOff) cloneOff = [cloneSrc.x - wp[0], cloneSrc.y - wp[1]];   // alineado entre trazos
    const op = { t: 'clone', r, hard: S.hard, pts: [wp], ...(fixed ? { fix: [cloneSrc.x, cloneSrc.y] } : { off: cloneOff.slice() }) };
    act = { kind: 'clone', pid: e.pointerId, ptype: e.pointerType, op, snap: Uint8ClampedArray.from(pv.alpha), last: p, rem: 0, cur: p };
    cloneAt(p);
  } else if (t === 'crop') {
    const k = small.ks, c = outRect && { x: outRect.x * k, y: outRect.y * k, w: outRect.w * k, h: outRect.h * k }, hs = 28 / Z.s;
    const hit = c && corners(c).find(([x, y]) => Math.abs(p.x - x) < hs && Math.abs(p.y - y) < hs);
    const mode = hit ? hit[2] : c && p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h ? 'move' : 'new';
    act = { kind: 'crop', pid: e.pointerId, ptype: e.pointerType, mode, p0: p, c0: c ? { ...c } : null };
  } else if (t === 'lasso' || t === 'keep') {
    act = { kind: 'lasso', pid: e.pointerId, ptype: e.pointerType, pts: [[p.x, p.y]] };
  } else if (t === 'blob') {
    act = { kind: 'tap', pid: e.pointerId, ptype: e.pointerType, p0: p };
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

/* ---------- vista con zoom ---------- */
const req = () => { if (!need) { need = true; requestAnimationFrame(render); } };
const content = () => (step === 'crop' && frame ? { w: frame.w, h: frame.h } : step === 'adjust' && result ? { w: result.width, h: result.height } : null);
function fit() {
  const c = content(), r = stage.getBoundingClientRect(); if (!c || r.width < 40) return;
  const pad = 24;
  Z.s = Math.min((r.width - pad * 2) / c.w, (r.height - pad * 2) / c.h);
  Z.ox = (r.width - c.w * Z.s) / 2; Z.oy = (r.height - c.h * Z.s) / 2; Z.fitted = true; req();
}
function zoomBy(k, cxp, cyp) {
  const r = stage.getBoundingClientRect(); cxp ??= r.width / 2; cyp ??= r.height / 2;
  const ax = (cxp - Z.ox) / Z.s, ay = (cyp - Z.oy) / Z.s;
  Z.s = clamp(Z.s * k, 0.05, 40); Z.ox = cxp - ax * Z.s; Z.oy = cyp - ay * Z.s; Z.fitted = false; req();
}
const setZ = (x) => x.setTransform(DPR * Z.s, 0, 0, DPR * Z.s, DPR * Z.ox, DPR * Z.oy);
function render() {
  need = false; if (!visible) return;
  const x = cx, W = cv.width, HH = cv.height;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
  x.fillStyle = '#0a0c0f'; x.fillRect(0, 0, W, HH);
  const px = 1 / Z.s;
  if (step === 'crop' && src) {
    setZ(x); x.imageSmoothingEnabled = Z.s < 2;
    x.save(); mapSrc(x); x.drawImage(src, 0, 0); x.restore();
    const c = cropR;
    x.fillStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.rect(-1e5, -1e5, 2e5, 2e5); x.rect(c.x, c.y, c.w, c.h); x.fill('evenodd');
    x.strokeStyle = '#f59e0b'; x.lineWidth = 2 * px; x.strokeRect(c.x, c.y, c.w, c.h);
    x.fillStyle = '#f59e0b'; const hs = 14 * px;
    for (const [qx, qy] of corners(c)) x.fillRect(qx - hs / 2, qy - hs / 2, hs, hs);
  } else if (step === 'adjust' && result) {
    const rw = result.width, rh = result.height;
    setZ(x);
    if (S.view === 'checker') {
      if (!checker) { const t = mkCanvas(16, 16, 'ui'), y = ctx2d(t); y.fillStyle = '#dcdcdc'; y.fillRect(0, 0, 16, 16); y.fillStyle = '#f6f6f6'; y.fillRect(0, 0, 8, 8); y.fillRect(8, 8, 8, 8); checker = x.createPattern(t, 'repeat'); }
      x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = checker; x.fillRect(DPR * Z.ox, DPR * Z.oy, DPR * Z.s * rw, DPR * Z.s * rh); x.restore();
    } else { x.fillStyle = S.view === 'white' ? '#ffffff' : '#1b1f26'; x.fillRect(0, 0, rw, rh); }
    x.imageSmoothingEnabled = Z.s < 2.5; x.imageSmoothingQuality = 'high';
    if (S.showRemoved && rem) x.drawImage(rem, 0, 0);
    x.drawImage(result, 0, 0);
    if (act?.kind === 'lasso' && act.pts.length > 1) {
      x.beginPath(); act.pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath();
      x.fillStyle = S.tool === 'keep' ? 'rgba(6,182,212,.15)' : 'rgba(239,68,68,.18)'; x.fill();
      x.setLineDash([6 * px, 4 * px]); x.lineWidth = 2 * px; x.strokeStyle = S.tool === 'keep' ? '#06b6d4' : '#ef4444'; x.stroke(); x.setLineDash([]);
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
      x.lineWidth = 1.5 * px; x.strokeStyle = act ? '#06b6d4' : '#f59e0b'; x.stroke(); x.beginPath(); x.arc(q.x, q.y, rr * 0.6, 0, 7); x.stroke();
    }
    if (hover && (S.tool === 'erase' || S.tool === 'restore' || S.tool === 'clone')) {
      const r = (S.brush / 2) * px;
      x.lineWidth = 1.5 * px; x.strokeStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.arc(hover.x, hover.y, r, 0, 7); x.stroke();
      x.strokeStyle = S.tool === 'erase' ? '#ef4444' : S.tool === 'clone' ? '#06b6d4' : '#22c55e'; x.beginPath(); x.arc(hover.x, hover.y, r + px, 0, 7); x.stroke();
    }
    x.lineWidth = px; x.strokeStyle = 'rgba(255,255,255,.2)'; x.strokeRect(0, 0, rw, rh);
  }
}
const corners = (c) => [[c.x, c.y, 'tl'], [c.x + c.w, c.y, 'tr'], [c.x, c.y + c.h, 'bl'], [c.x + c.w, c.y + c.h, 'br']];
function resize() {
  const r = stage.getBoundingClientRect(); if (r.width < 40) return;
  cv.width = Math.round(r.width * DPR); cv.height = Math.round(r.height * DPR);
  if (Z.fitted) fit(); req();
}
function toLocal(e) { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - Z.ox) / Z.s, y: (e.clientY - r.top - Z.oy) / Z.s }; }
const panTool = () => (step === 'crop' ? S.cropTool === 'hand' : S.tool === 'hand');

/* ---------- punteros: pellizco, desplazamiento, recorte y edición ---------- */
function onDown(e) {
  if (step !== 'crop' && step !== 'adjust') return;
  e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {}
  if (e.pointerType === 'pen') notePen();
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  const touches = [...ptrs.entries()].filter(([, p]) => p.type === 'touch');
  if (e.pointerType === 'touch' && (touches.length >= 2 || fingersNavigate() || panTool())) {
    if (act && act.ptype === 'touch') cancelEdit();
    if (drag && drag.ptype === 'touch') drag = null;
    startGesture(touches); return;
  }
  if (e.pointerType !== 'touch' && (e.button === 1 || e.button === 2 || panTool())) { startGesture([[e.pointerId, ptrs.get(e.pointerId)]]); return; }
  if (gesture || act || drag) return;
  const p = toLocal(e);
  if (step === 'crop') startCrop(e, p); else startEdit(e, p);
}
function onMove(e) {
  if (e.pointerType !== 'touch' && step === 'adjust') { hover = toLocal(e); if (!act) req(); }
  const q = ptrs.get(e.pointerId); if (!q) return;
  q.x = e.clientX; q.y = e.clientY;
  if (gesture) { if (gesture.ids.includes(e.pointerId)) moveGesture(); return; }
  const p = toLocal(e);
  if (drag && drag.id === e.pointerId) moveCrop(p);
  else if (act && act.pid === e.pointerId) { if (e.pointerType !== 'touch') hover = p; moveEdit(p); }
}
function onUp(e) {
  const had = ptrs.delete(e.pointerId);
  if (gesture && gesture.ids.includes(e.pointerId)) {
    gesture.maxN = Math.max(gesture.maxN, gesture.ids.length);
    gesture.ids = gesture.ids.filter((i) => i !== e.pointerId);
    if (!gesture.ids.length) {
      const g = gesture; gesture = null;
      if (step === 'adjust' && performance.now() - g.t0 < 320 && g.moved < 12) { if (g.maxN === 2) undo(); else if (g.maxN >= 3) redo(); }
    } else startGesture([...ptrs.entries()].filter(([id]) => gesture.ids.includes(id)), gesture);
    return;
  }
  if (!had) return;
  if (drag && drag.id === e.pointerId) endCrop();
  else if (act && act.pid === e.pointerId) { if (e.type === 'pointercancel') cancelEdit(); else endEdit(toLocal(e)); }
}
function cancelEdit() { if (!act) return; const brush = act.kind === 'brush'; act = null; if (brush) preview(); else req(); }
function startGesture(list, prev) {
  const pts = list.map(([, p]) => p), ids = list.map(([id]) => id);
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  const r = cv.getBoundingClientRect();
  gesture = { ids, dist: pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0, s0: Z.s, anchor: { x: (mid.x - r.left - Z.ox) / Z.s, y: (mid.y - r.top - Z.oy) / Z.s },
    t0: prev?.t0 ?? performance.now(), moved: prev?.moved ?? 0, maxN: Math.max(prev?.maxN ?? 0, ids.length), start: prev?.start ?? mid };
}
function moveGesture() {
  const g = gesture, pts = g.ids.map((i) => ptrs.get(i)).filter(Boolean); if (!pts.length) return;
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  g.moved = Math.max(g.moved, Math.hypot(mid.x - g.start.x, mid.y - g.start.y));
  if (pts.length > 1 && g.dist) { const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); Z.s = clamp(g.s0 * d / g.dist, 0.05, 40); g.moved = Math.max(g.moved, Math.abs(d - g.dist)); }
  const r = cv.getBoundingClientRect(); Z.ox = mid.x - r.left - g.anchor.x * Z.s; Z.oy = mid.y - r.top - g.anchor.y * Z.s; Z.fitted = false; req();
}
function startCrop(e, p) {
  const hs = 28 / Z.s, c = cropR, base = { id: e.pointerId, ptype: e.pointerType, p0: p };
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
  const x0 = clamp(-Z.ox / Z.s, 0, frame.w), y0 = clamp(-Z.oy / Z.s, 0, frame.h), x1 = clamp((r.width - Z.ox) / Z.s, 0, frame.w), y1 = clamp((r.height - Z.oy) / Z.s, 0, frame.h);
  cropR = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; req();
}
function continueToAdjust() {
  if (!buildWork()) return;
  setStep('adjust'); preview(); fit();
  if (detected > 200 && !S.lines) toast('Se detectaron líneas de formulario: activa “Quitar líneas” en el panel', 4200);
}

/* ---------- barra de herramientas y panel ---------- */
function updTools() {
  root?.dispatchEvent(new Event('undo-change'));
  const u = $('.sg-undo', root), r = $('.sg-redo', root);
  if (u) u.disabled = !ops.length; if (r) r.disabled = !redoOps.length;
}
function zoomBtns() {
  return [h('button', { class: 'ib', title: 'Alejar', html: icon('zoom-out'), onclick: () => zoomBy(1 / 1.5) }),
    h('button', { class: 'ib', title: 'Acercar', html: icon('zoom-in'), onclick: () => zoomBy(1.5) }),
    h('button', { class: 'ib', title: 'Ver todo', html: icon('fit'), onclick: fit })];
}
// selector de herramienta con ícono y texto (seg solo acepta texto)
function toolSeg(list, value, onPick) {
  const el = h('div', { class: 'seg' });
  const draw = (v) => el.replaceChildren(...list.map(([k, ic, l]) => h('button', { class: k === v ? 'on' : '', title: l, 'aria-label': l, 'data-tool': k, html: icon(ic) + `<span>${l}</span>`, onclick: () => { draw(k); onPick(k); } })));
  draw(value);
  return el;
}
function renderTools() {
  if (step === 'crop') {
    toolsEl.classList.remove('hidden');
    toolsEl.replaceChildren(
      h('div', { class: 'tname' }, '1 · Ubica la firma'),
      toolSeg([['crop', 'crop', 'Recortar'], ['hand', 'hand', 'Mover']], S.cropTool, (v) => { S.cropTool = v; saveSettings(); }),
      ...zoomBtns(),
      h('button', { class: 'btn cyan sg-cropvis', onclick: cropVisible, html: icon('crop') + 'Recortar lo visible' }),
      h('span', { class: 'hint' }, 'Pellizca para zoom · arrastra con 2 dedos para desplazarte'));
  } else if (step === 'adjust') {
    toolsEl.classList.remove('hidden');
    const tools = [['hand', 'hand', 'Mover'], ['crop', 'crop', 'Recortar'], ['erase', 'eraser', 'Borrar'], ['restore', 'brush', 'Restaurar'], ['clone', 'stamp', 'Tampón'], ['lasso', 'lasso', 'Lazo'], ['keep', 'keep', 'Conservar'], ['blob', 'magic', 'Quitar trozo']];
    const hints = { hand: 'Arrastra para moverte, pellizca para zoom', lasso: 'Rodea lo que quieres borrar', keep: 'Rodea la firma: se borra lo de afuera', blob: 'Toca una letra, sello o mancha' };
    const brush = () => slider({ label: 'Pincel', min: 4, max: 120, value: S.brush, fmt: (v) => v + ' px', onInput: (v) => { S.brush = v; saveSettings(); } });
    let extra;
    if (S.tool === 'erase' || S.tool === 'restore') extra = [brush()];
    else if (S.tool === 'clone') extra = [
      h('button', { class: 'btn sm sg-origin ' + (armOrigin ? 'primary' : 'cyan'), html: icon('target') + (armOrigin ? 'Toca el origen…' : 'Fijar origen'), onclick: () => { armOrigin = !armOrigin; renderTools(); if (armOrigin) toast('Toca el punto que quieres copiar'); } }),
      seg([['follow', 'Sigue al lápiz'], ['fixed', 'Fijo']], S.cloneMode, (v) => { S.cloneMode = v; cloneOff = null; saveSettings(); req(); }),
      brush()];
    else if (S.tool === 'crop') extra = [
      h('span', { class: 'hint' }, outRect ? 'El PNG saldrá solo con lo marcado' : 'Marca la firma que quieres exportar'),
      outRect ? h('button', { class: 'btn sm', onclick: zoomToOut }, 'Zoom') : null,
      outRect ? h('button', { class: 'btn sm', onclick: () => { outRect = null; renderTools(); req(); } }, 'Quitar recorte') : null];
    else extra = [h('span', { class: 'hint' }, hints[S.tool] || '')];
    toolsEl.replaceChildren(
      toolSeg(tools, S.tool, (v) => { S.tool = v; armOrigin = false; saveSettings(); renderTools(); req(); }),
      ...extra.filter(Boolean),
      h('button', { class: 'ib sg-undo', title: 'Deshacer edición', html: icon('undo'), onclick: undo }),
      h('button', { class: 'ib sg-redo', title: 'Rehacer edición', html: icon('redo'), onclick: redo }),
      ...zoomBtns());
    updTools();
  } else toolsEl.classList.add('hidden');
}
function setStep(s) { step = s; act = null; drag = null; Z.fitted = true; renderTools(); renderPanel(); fit(); req(); root?.dispatchEvent(new Event('doc-change')); updTools(); }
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
        h('p', { class: 'mut' }, 'Si es un registro con varias firmas, haz zoom a la que necesitas y toca “Recortar lo visible”, o dibuja el rectángulo con el lápiz o el dedo. Ajusta las esquinas si hace falta.'),
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn', html: icon('rot-l') + 'Girar', onclick: () => { rot = (rot + 3) % 4; updateFrame(); cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; fit(); } }),
          h('button', { class: 'btn', html: icon('rot-r') + 'Girar', onclick: () => { rot = (rot + 1) % 4; updateFrame(); cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; fit(); } }),
          h('button', { class: 'btn', onclick: () => { cropR = { x: 0, y: 0, w: frame.w, h: frame.h }; req(); } }, 'Toda la hoja')),
        slider({ label: 'Enderezar', min: -20, max: 20, step: 0.5, value: angle, fmt: (v) => v + '°', onInput: (v) => { const cxr = (cropR.x + cropR.w / 2) / frame.w, cyr = (cropR.y + cropR.h / 2) / frame.h; angle = v; updateFrame(); cropR.x = clamp(cxr * frame.w - cropR.w / 2, 0, frame.w); cropR.y = clamp(cyr * frame.h - cropR.h / 2, 0, frame.h); req(); } })),
      h('div', { class: 'pfoot' },
        h('button', { class: 'btn', onclick: loadPhoto }, 'Otra foto'),
        h('button', { class: 'btn primary', onclick: continueToAdjust }, 'Continuar', h('span', { html: icon('right') }))));
    return;
  }
  // ajustar y limpiar
  const sw = (c) => h('button', { class: 'sw' + (c === S.color && !S.original ? ' on' : ''), style: { background: c }, title: c, onclick: () => { S.color = c; S.original = false; saveSettings(); renderPanel(); recolor(0, 0, pv.w, pv.h); req(); } });
  const sl = (key, label, min, max, step, fmt) => slider({ label, min, max, step, value: S[key], fmt, onInput: (v) => { S[key] = v; saveSettings(); queue(); } });
  P.replaceChildren(
    h('div', { class: 'phead' }, h('b', {}, '2 · Limpia y exporta'), h('span', { class: 'mono mut sg-info' }, lastT ? `umbral ${(lastT * 100).toFixed(0)} %` : '')),
    h('div', { class: 'pscroll' },
      h('div', { class: 'lbl' }, 'Limpiar formulario'),
      detected > 200 && !S.lines ? h('div', { class: 'hintbox' }, h('span', {}, 'Hay líneas de tabla o renglones en el recorte'), h('button', { class: 'btn sm', onclick: () => { S.lines = true; saveSettings(); renderPanel(); preview(); } }, 'Quitar')) : null,
      toggle({ label: 'Quitar líneas de tabla y renglones', value: S.lines, onChange: (v) => { S.lines = v; saveSettings(); renderPanel(); preview(); } }),
      S.lines ? sl('lineLen', 'Largo mínimo', 0.1, 0.8, 0.05, (v) => Math.round(v * 100) + '%') : null,
      S.lines ? toggle({ label: 'Reparar donde la firma cruza la línea', value: S.bridge, onChange: (v) => { S.bridge = v; saveSettings(); preview(); } }) : null,
      toggle({ label: 'Ver en rojo lo eliminado', value: S.showRemoved, onChange: (v) => { S.showRemoved = v; saveSettings(); req(); } }),
      h('p', { class: 'mut' }, 'Para lo demás usa la barra de arriba: Recortar marca la firma que se exporta; Borrar, Tampón, Lazo, Conservar y Quitar trozo limpian; Restaurar devuelve la tinta borrada.'),
      src ? h('button', { class: 'btn sm', onclick: backToSheet, html: icon('left') + 'Volver a la hoja' }) : null,
      h('div', { class: 'lbl' }, 'Quitar fondo'),
      sl('sensitivity', 'Sensibilidad', -50, 50, 1, (v) => (v > 0 ? '+' : '') + v),
      sl('softness', 'Bordes suaves', 0, 1, 0.05, (v) => Math.round(v * 100) + '%'),
      sl('speck', 'Limpiar manchas', 0, 300, 2, (v) => v + ' px'),
      sl('thickness', 'Grosor del trazo', -3, 3, 1, (v) => (v > 0 ? '+' : '') + v),
      h('div', { class: 'lbl' }, 'Color de la tinta'),
      h('div', { class: 'swrow' }, ...PALETTES['Tintas de firma'].map(sw), ...settings.recent.filter((c) => !PALETTES['Tintas de firma'].includes(c)).slice(0, 4).map(sw),
        h('button', { class: 'btn sm', onclick: async () => { const c = await pickColor(S.color, 'Color de la firma'); if (c) { S.color = c; S.original = false; saveSettings(); renderPanel(); recolor(0, 0, pv.w, pv.h); req(); } } }, 'Más colores…')),
      toggle({ label: 'Conservar tinta original', value: S.original, onChange: (v) => { S.original = v; saveSettings(); renderPanel(); recolor(0, 0, pv.w, pv.h); req(); } }),
      h('div', { class: 'lbl' }, 'Salida PNG'),
      slider({ label: 'Margen', min: 0, max: 80, value: S.margin, fmt: (v) => v + ' px', onInput: (v) => { S.margin = v; saveSettings(); } }),
      h('label', { class: 'fld' }, 'Alto final', seg([[0, 'Original'], [150, '150'], [300, '300'], [600, '600'], [1200, '1200']], S.height, (v) => { S.height = v; saveSettings(); })),
      h('label', { class: 'fld' }, 'Fondo de la vista', seg([['checker', 'Cuadros'], ['white', 'Blanco'], ['dark', 'Oscuro']], S.view, (v) => { S.view = v; saveSettings(); req(); }))),
    h('div', { class: 'pfoot wrap' },
      h('button', { class: 'btn', onclick: resetAll }, 'Biblioteca'),
      h('button', { class: 'btn', onclick: copyPNG }, 'Copiar'),
      h('button', { class: 'btn', onclick: saveToLibrary }, 'Guardar'),
      h('button', { class: 'btn cyan', onclick: sendToEditor }, 'Al editor'),
      h('button', { class: 'btn primary', onclick: exportPNG, html: icon('download') + 'PNG' })));
}

export function menuItems() {
  return [
    { label: 'Nueva firma desde foto…', icon: 'image', run: loadPhoto },
    { label: 'Mis firmas guardadas', icon: 'folder', run: resetAll },
    step === 'adjust' && src && { label: 'Volver a la hoja completa', icon: 'left', run: backToSheet },
    step === 'adjust' && ops.length > 0 && { label: 'Quitar todas las ediciones manuales', icon: 'x', run: () => { redoOps = []; ops = []; preview(); } },
    work && { label: 'Exportar PNG', icon: 'download', run: exportPNG },
    work && { label: 'Volver a empezar', icon: 'x', run: resetAll },
  ];
}
export const stepName = () => step;

export function mount(el) {
  root = el;
  root.innerHTML = `
    <div class="sg-body">
      <div class="sg-wrap">
        <div class="optbar sg-tools hidden"></div>
        <div class="stage sg-stage">
          <canvas class="sg-cv"></canvas>
          <div class="empty sg-empty">
            <div class="emp-card">
              <div class="emp-ic">${icon('sign')}</div>
              <h2>Firma digital desde una foto</h2>
              <p>Sirve con una firma en hoja blanca o con la foto de un registro completo: ubicas la firma con zoom, quitas renglones, bordes de tabla y restos, y obtienes un PNG transparente del color que elijas.</p>
              <div class="row center wrap"><button class="btn primary" data-a="photo">${icon('image')}Elegir o tomar foto</button></div>
            </div>
          </div>
        </div>
      </div>
      <aside class="panel sg-panel"></aside>
    </div>`;
  stage = $('.sg-stage', root); cv = $('.sg-cv', root); cx = ctx2d(cv); panel = $('.sg-panel', root); toolsEl = $('.sg-tools', root);
  $('[data-a=photo]', root).addEventListener('click', loadPhoto);
  cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') { hover = null; req(); } });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('wheel', (e) => {
    if (step !== 'crop' && step !== 'adjust') return; e.preventDefault();
    const r = cv.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
    else { Z.ox -= e.deltaX; Z.oy -= e.deltaY; Z.fitted = false; req(); }
  }, { passive: false });
  new ResizeObserver(resize).observe(stage);
  renderTools(); renderPanel();
}
export function show() { visible = true; resize(); if (step === 'empty') renderPanel(); updTools(); }
export function hide() { visible = false; act = null; drag = null; }
export function onKey(e) {
  if (step !== 'adjust' && step !== 'crop') return false;
  const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
  if (mod && k === 'z' && step === 'adjust') { e.shiftKey ? redo() : undo(); return true; }
  if (k === '+' || k === '=') { zoomBy(1.5); return true; }
  if (k === '-') { zoomBy(1 / 1.5); return true; }
  if (k === '0') { fit(); return true; }
  return false;
}
export const _test = { get step() { return step; }, get ops() { return ops; }, get Z() { return Z; }, get pv() { return pv; }, get cropR() { return cropR; }, get frame() { return frame; },
  get ks() { return small?.ks; }, get work() { return work; }, get outRect() { return outRect; }, get cloneSrc() { return cloneSrc; }, buildWork, preview, renderFinal, setStep, S, cropVisible, zoomBy, continueToAdjust };
