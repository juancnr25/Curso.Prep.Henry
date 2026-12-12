// Lienzo · editor de imágenes con capas (tipo Photoshop), pensado para iPad mini 5.
// Memoria: capas = canvas del tamaño del documento; historial por mosaicos de 256 px en memoria JS;
// mientras dibujas, las capas de abajo/arriba se cachean a resolución de pantalla.
import {
  $, h, icon, uid, clamp, MEM, MB, mkCanvas, freeCanvas, ctx2d, canvasBytes, memHooks, settings, saveSettings,
  toast, busy, modal, promptText, confirmBox, pickFiles, loadImage, toBlob, deliver, stamp, repo, pickColor, pushRecent,
  slider, toggle, seg, popMenu, fingersNavigate, notePen, hex2rgb, rgb2hex, nextFrame,
} from './core.js';
import * as IP from './imgproc.js';
import { getStroke } from '../vendor/perfect-freehand.mjs';

const TILE = 256;
const DPR = Math.min(window.devicePixelRatio || 1, MEM.maxDpr);
export const BLENDS = [['source-over', 'Normal'], ['multiply', 'Multiplicar'], ['screen', 'Trama'], ['overlay', 'Superponer'], ['darken', 'Oscurecer'], ['lighten', 'Aclarar'],
  ['color-dodge', 'Sobreexponer color'], ['color-burn', 'Subexponer color'], ['soft-light', 'Luz suave'], ['hard-light', 'Luz fuerte'], ['difference', 'Diferencia'],
  ['hue', 'Tono'], ['saturation', 'Saturación'], ['color', 'Color'], ['luminosity', 'Luminosidad']];
const TOOLS = [
  ['move', 'move', 'Mover y transformar (V)'], ['brush', 'brush', 'Pincel (B)'], ['eraser', 'eraser', 'Borrador (E)'],
  ['clone', 'stamp', 'Tampón de clonar (S)'], ['heal', 'heal', 'Pincel corrector (J)'], ['blur', 'drop', 'Desenfocar (R)'], ['smudge', 'finger', 'Dedo (W)'],
  ['fill', 'bucket', 'Bote de pintura (G)'], ['magic', 'magic', 'Borrador mágico'], ['picker', 'picker', 'Cuentagotas (I)'], ['crop', 'crop', 'Recortar (C)'], ['text', 'text', 'Texto (T)'],
];
const DEF_OPTS = {
  brush: { size: 14, opacity: 1, hardness: 1, pressure: 0.6 },
  eraser: { size: 40, opacity: 1, hardness: 1, pressure: 0.3 },
  clone: { size: 70, opacity: 1, hardness: 0.5, mode: 'follow', merged: false },
  heal: { size: 50, hardness: 0.4, mode: 'follow' },
  blur: { size: 70, strength: 0.5 },
  smudge: { size: 50, strength: 0.6 },
  fill: { tol: 32, merged: true, contiguous: true, opacity: 1, expand: 1 },
  magic: { tol: 32, contiguous: true, expand: 1 },
};
for (const k in DEF_OPTS) settings.tools[k] = { ...DEF_OPTS[k], ...(settings.tools[k] || {}) };
settings.tools.color ||= '#111111';
for (const k of ['clone', 'heal']) if (!settings.tools[k].mode) settings.tools[k].mode = 'follow';
const O = settings.tools;

/* ================= estado ================= */
let root, cv, cx, stage, optsEl, layersEl, adjEl, emptyEl, statusEl;
let doc = null;                         // { id, name, w, h, layers, active, created, dirty }
let scratch = null, sctx = null;        // lienzo auxiliar del tamaño del documento (uno solo)
let tool = settings.tools.current || 'brush';
const V = { s: 1, ox: 0, oy: 0 };
let need = false, visible = false;
let cBelow = null, cAbove = null, cTemp = null, aboveOk = false, cachesOn = false;
let stroke = null, gesture = null;
const ptrs = new Map();
let cloneSrc = null, cloneOff = null, armOrigin = false;
let crop = null, hover = null, adjust = null;
let checker = null;

const layerBytes = () => (doc ? doc.w * doc.h * 4 : 0);
const A = () => doc.layers[doc.active];

/* ================= historial por mosaicos ================= */
const H = {
  u: [], r: [], bytes: 0, cur: null,
  begin(L) { this.cur = { k: 'pix', L, tiles: new Map(), bytes: 0 }; },
  touch(L, x0, y0, x1, y1) {
    const c = this.cur; if (!c || c.L !== L) return;
    const W = doc.w, Hh = doc.h;
    const tx0 = clamp(Math.floor(Math.min(x0, x1) / TILE), 0, Math.ceil(W / TILE) - 1), tx1 = clamp(Math.floor(Math.max(x0, x1) / TILE), 0, Math.ceil(W / TILE) - 1);
    const ty0 = clamp(Math.floor(Math.min(y0, y1) / TILE), 0, Math.ceil(Hh / TILE) - 1), ty1 = clamp(Math.floor(Math.max(y0, y1) / TILE), 0, Math.ceil(Hh / TILE) - 1);
    if (Math.max(x0, x1) < 0 || Math.max(y0, y1) < 0 || Math.min(x0, x1) >= W || Math.min(y0, y1) >= Hh) return;
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const key = ty * 4096 + tx; if (c.tiles.has(key)) continue;
      const x = tx * TILE, y = ty * TILE, d = L.ctx.getImageData(x, y, Math.min(TILE, W - x), Math.min(TILE, Hh - y));
      c.tiles.set(key, { x, y, d }); c.bytes += d.data.length;
    }
  },
  touchAll(L) { this.touch(L, 0, 0, doc.w - 1, doc.h - 1); },
  commit() { const c = this.cur; this.cur = null; if (c && c.tiles.size) this.push(c); },
  cancel() { const c = this.cur; this.cur = null; if (c) for (const t of c.tiles.values()) c.L.ctx.putImageData(t.d, t.x, t.y); },
  push(rec) { this.r.forEach((x) => (this.bytes -= x.bytes)); this.r = []; this.u.push(rec); this.bytes += rec.bytes || 0; this.trim(); updUndo(); },
  op(undo, redo, bytes = 0) { this.push({ k: 'op', undo, redo, bytes }); },
  trim() { while (this.u.length > 1 && (this.bytes > MEM.undoBudget || this.u.length > 40)) { const x = this.u.shift(); this.bytes -= x.bytes || 0; } },
  swap(rec) {
    const L = rec.L; if (!L.canvas) return;
    for (const t of rec.tiles.values()) { const now = L.ctx.getImageData(t.x, t.y, t.d.width, t.d.height); L.ctx.putImageData(t.d, t.x, t.y); t.d = now; }
    touched(L);
  },
  undo() { const r = this.u.pop(); if (!r) return false; r.k === 'pix' ? this.swap(r) : r.undo(); this.r.push(r); updUndo(); return true; },
  redo() { const r = this.r.pop(); if (!r) return false; r.k === 'pix' ? this.swap(r) : r.redo(); this.u.push(r); updUndo(); return true; },
  clear() { this.u = []; this.r = []; this.bytes = 0; this.cur = null; updUndo(); },
};
memHooks.push(() => H.bytes);
function updUndo() { root?.dispatchEvent(new Event('undo-change')); }
export const canUndo = () => H.u.length > 0, canRedo = () => H.r.length > 0;

/* ================= capas ================= */
function newLayer(name, fill) {
  const c = mkCanvas(doc.w, doc.h, 'layer'), x = ctx2d(c);
  if (fill) { x.fillStyle = fill; x.fillRect(0, 0, doc.w, doc.h); }
  return { id: uid(), name, canvas: c, ctx: x, visible: true, opacity: 1, blend: 'source-over', tf: null, rev: 1, savedRev: 0, blob: null, data: null };
}
const roomForLayer = () => (doc.layers.length + 2) * layerBytes() <= MEM.layerBudget;
function needRoom() {
  if (roomForLayer()) return true;
  toast(`Sin memoria para otra capa (${doc.w}×${doc.h}). Combina capas o reduce el tamaño de imagen.`, 4000);
  return false;
}
// guardar/restaurar el contenido de una capa retirada (pasa de canvas a memoria JS)
function stash(L) { if (!L.canvas) return; L.data = L.ctx.getImageData(0, 0, doc.w, doc.h); freeCanvas(L.canvas); L.canvas = L.ctx = null; }
function unstash(L) { if (L.canvas) return; L.canvas = mkCanvas(doc.w, doc.h, 'layer'); L.ctx = ctx2d(L.canvas); if (L.data) L.ctx.putImageData(L.data, 0, 0); L.data = null; L.rev++; }
function insertLayer(L, idx, record = true) {
  doc.layers.splice(idx, 0, L); doc.active = idx;
  if (record) H.op(() => { removeAt(doc.layers.indexOf(L)); stash(L); }, () => { unstash(L); doc.layers.splice(idx, 0, L); doc.active = idx; structure(); }, layerBytes());
  structure();
}
function removeAt(i) { doc.layers.splice(i, 1); doc.active = clamp(doc.active >= i ? doc.active - 1 : doc.active, 0, doc.layers.length - 1); structure(); }
function structure() { doc.dirty = true; scheduleSave(); renderLayers(); req(); }
function touched(L) { if (!L) return; L.rev++; doc.dirty = true; scheduleSave(); scheduleThumb(L); req(); }

function addLayer(name = `Capa ${doc.layers.length + 1}`) {
  if (!needRoom()) return null;
  bakeAll();
  const L = newLayer(name); insertLayer(L, doc.active + 1); return L;
}
function duplicateLayer() {
  if (!needRoom()) return; bakeAll();
  const S = A(), L = newLayer(S.name + ' copia');
  L.ctx.drawImage(S.canvas, 0, 0); L.opacity = S.opacity; L.blend = S.blend; L.visible = S.visible;
  insertLayer(L, doc.active + 1);
}
async function deleteLayer() {
  if (doc.layers.length === 1) { clearLayer(); return; }
  bakeAll();
  const L = A(), i = doc.active;
  removeAt(i); stash(L);
  H.op(() => { unstash(L); doc.layers.splice(i, 0, L); doc.active = i; structure(); }, () => { removeAt(doc.layers.indexOf(L)); stash(L); }, layerBytes());
}
function clearLayer() { const L = A(); bake(L); H.begin(L); H.touchAll(L); L.ctx.clearRect(0, 0, doc.w, doc.h); H.commit(); touched(L); }
function moveLayer(dir) {
  const i = doc.active, j = i + dir; if (j < 0 || j >= doc.layers.length) return;
  const sw = (a, b) => { const t = doc.layers[a]; doc.layers[a] = doc.layers[b]; doc.layers[b] = t; };
  sw(i, j); doc.active = j; structure();
  H.op(() => { sw(i, j); doc.active = i; structure(); }, () => { sw(i, j); doc.active = j; structure(); });
}
function mergeDown() {
  const i = doc.active; if (i === 0) return toast('No hay capa debajo');
  bakeAll();
  const U = doc.layers[i], D = doc.layers[i - 1];
  H.begin(D); H.touchAll(D);
  const dx = D.ctx; dx.save(); dx.globalAlpha = U.visible ? U.opacity : 0; dx.globalCompositeOperation = U.blend; dx.drawImage(U.canvas, 0, 0); dx.restore();
  const pix = H.cur; H.cur = null;
  removeAt(i); stash(U); touched(D);
  H.op(() => { H.swap(pix); unstash(U); doc.layers.splice(i, 0, U); doc.active = i; structure(); },
    () => { H.swap(pix); removeAt(doc.layers.indexOf(U)); stash(U); }, layerBytes() + pix.bytes);
}
function setProp(L, key, val, record = true, old = L[key]) {
  L[key] = val; doc.dirty = true; scheduleSave(); req();
  if (record && old !== val) H.op(() => { L[key] = old; renderLayers(); req(); }, () => { L[key] = val; renderLayers(); req(); });
}

/* ================= documento ================= */
export const hasDoc = () => !!doc;
function allocScratch() { freeCanvas(scratch); scratch = mkCanvas(doc.w, doc.h, 'scratch'); sctx = ctx2d(scratch); }
function fitDims(w, hh) {
  const k = Math.min(1, Math.sqrt(MEM.maxPixels / (w * hh)), MEM.maxSide / Math.max(w, hh));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(hh * k)), k < 1];
}
export function closeDoc() {
  if (!doc) return;
  for (const L of doc.layers) freeCanvas(L.canvas);
  freeCanvas(scratch); scratch = sctx = null; freeViewCaches(); endAdjust(false);
  doc = null; H.clear(); crop = null; cloneSrc = cloneOff = null;
  renderAll();
}
function startDoc(w, hh, name) {
  closeDoc();
  [w, hh] = fitDims(w, hh);
  doc = { id: uid(), name: name || 'Sin título', w, h: hh, layers: [], active: 0, created: Date.now(), dirty: true };
  allocScratch();
  return doc;
}
export function newDoc(w, hh, bg = '#ffffff', name) {
  startDoc(w, hh, name);
  doc.layers.push(newLayer('Fondo', bg === 'transparent' ? null : bg));
  if (bg === 'transparent') doc.layers.push(newLayer('Capa 1'));
  doc.active = doc.layers.length - 1;
  afterOpen();
}
async function newFromPhoto() {
  const [f] = await pickFiles('image/*'); if (!f) return;
  const done = busy('Abriendo foto…');
  try {
    const { canvas, origW, origH, scaled } = await loadImage(f);
    startDoc(canvas.width, canvas.height, f.name.replace(/\.[^.]+$/, ''));
    const L = newLayer('Foto'); L.ctx.drawImage(canvas, 0, 0); freeCanvas(canvas);
    doc.layers.push(L); doc.active = 0; afterOpen();
    if (scaled) toast(`Foto reducida de ${origW}×${origH} a ${doc.w}×${doc.h} para cuidar la memoria del iPad`, 4200);
  } catch (e) { toast('No se pudo abrir la imagen'); console.error(e); } finally { done(); }
}
function afterOpen() { H.clear(); fit(); renderAll(); scheduleSave(); }

export async function importLayerFromFile() {
  if (!doc) return newFromPhoto();
  const files = await pickFiles('image/*', true);
  for (const f of files) {
    const done = busy('Importando…');
    try { const { canvas } = await loadImage(f, MEM.maxPixels); placeCanvas(canvas, f.name.replace(/\.[^.]+$/, '')); freeCanvas(canvas); }
    catch (e) { toast('No se pudo importar ' + f.name); } finally { done(); }
  }
}
// Inserta un canvas como capa nueva, encajado y centrado. Lo usa el módulo de firmas.
export function placeCanvas(c, name = 'Imagen') {
  if (!doc) { startDoc(c.width, c.height, name); doc.layers.push(newLayer(name)); doc.active = 0; afterOpen(); }
  else if (!addLayer(name)) return false;
  const L = A(), k = Math.min(1, doc.w / c.width, doc.h / c.height), w = c.width * k, hh = c.height * k;
  L.ctx.imageSmoothingQuality = 'high';
  L.ctx.drawImage(c, (doc.w - w) / 2, (doc.h - hh) / 2, w, hh);
  touched(L); renderLayers();
  return true;
}

/* ================= vista y render ================= */
let pendingFit = false;
function fit() {
  if (!doc || !stage) return;
  const r = stage.getBoundingClientRect(), pad = 24;
  if (r.width < 40 || r.height < 40) { pendingFit = true; return; }
  pendingFit = false;
  // en horizontal el panel de capas abierto ocupa la derecha: encuadrar en el espacio libre
  const side = layersEl?.classList.contains('open') && r.width >= 900 ? layersEl.offsetWidth : 0, aw = r.width - side;
  V.s = Math.min((aw - pad * 2) / doc.w, (r.height - pad * 2) / doc.h);
  V.ox = (aw - doc.w * V.s) / 2; V.oy = (r.height - doc.h * V.s) / 2; V.fitted = true; req();
}
function actualSize() { if (!doc) return; const r = stage.getBoundingClientRect(); const c = toDoc(r.left + r.width / 2, r.top + r.height / 2); V.s = 1 / DPR; V.ox = r.width / 2 - c.x * V.s; V.oy = r.height / 2 - c.y * V.s; req(); }
function toDoc(clientX, clientY) { const r = cv.getBoundingClientRect(); return { x: (clientX - r.left - V.ox) / V.s, y: (clientY - r.top - V.oy) / V.s }; }
const req = () => { if (!need) { need = true; requestAnimationFrame(render); } };
let lastWide = null;
function resize() {
  const r = stage.getBoundingClientRect(), w = Math.round(r.width * DPR), hh = Math.round(r.height * DPR);
  if (r.width < 40 || r.height < 40) return;
  // al girar el iPad: en vertical el panel de capas se cierra solo; en horizontal vuelve
  const wide = innerWidth >= 1000;
  if (layersEl && wide !== lastWide) { if (lastWide !== null) layersEl.classList.toggle('open', wide); lastWide = wide; if (wide) renderLayers(); root.dispatchEvent(new Event('undo-change')); }
  if (pendingFit) { cv.width = w; cv.height = hh; freeViewCaches(); fit(); }
  if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; freeViewCaches(); if (V.fitted) fit(); }
  req();
}
function freeViewCaches() { freeCanvas(cBelow); freeCanvas(cAbove); freeCanvas(cTemp); cBelow = cAbove = cTemp = null; cachesOn = false; }
function viewCanvas(c) { if (!c || c.width !== cv.width || c.height !== cv.height) { freeCanvas(c); c = mkCanvas(cv.width, cv.height, 'view'); } return c; }
const setView = (x) => x.setTransform(DPR * V.s, 0, 0, DPR * V.s, DPR * V.ox, DPR * V.oy);
function applyTf(x, t) { x.translate(t.cx + t.dx, t.cy + t.dy); x.rotate(t.r * Math.PI / 180); x.scale(t.s * t.fx, t.s * t.fy); x.translate(-t.cx, -t.cy); }
function drawBg(x) {
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  x.fillStyle = '#0a0c0f'; x.fillRect(0, 0, x.canvas.width, x.canvas.height);
  if (!checker) { const t = mkCanvas(16, 16, 'ui'), y = ctx2d(t); y.fillStyle = '#d9d9d9'; y.fillRect(0, 0, 16, 16); y.fillStyle = '#f4f4f4'; y.fillRect(0, 0, 8, 8); y.fillRect(8, 8, 8, 8); checker = x.createPattern(t, 'repeat'); }
  x.fillStyle = checker; x.fillRect(Math.round(DPR * V.ox), Math.round(DPR * V.oy), Math.round(DPR * V.s * doc.w), Math.round(DPR * V.s * doc.h));
}
function drawLayer(x, L, src) {
  if (!L.visible || !L.canvas) return;
  x.save(); setView(x);
  x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend;
  x.imageSmoothingEnabled = V.s < 2 || !!L.tf; x.imageSmoothingQuality = 'low';
  if (L.tf) { x.beginPath(); x.rect(0, 0, doc.w, doc.h); x.clip(); applyTf(x, L.tf); }
  x.drawImage(src || L._preview || L.canvas, 0, 0, doc.w, doc.h);
  x.restore();
}
function buildCaches() {
  cBelow = viewCanvas(cBelow); const b = ctx2d(cBelow); drawBg(b);
  for (let i = 0; i < doc.active; i++) drawLayer(b, doc.layers[i]);
  const above = doc.layers.slice(doc.active + 1).filter((L) => L.visible);
  aboveOk = above.every((L) => L.blend === 'source-over');
  if (above.length && aboveOk) { cAbove = viewCanvas(cAbove); const a = ctx2d(cAbove); a.setTransform(1, 0, 0, 1, 0, 0); a.clearRect(0, 0, cAbove.width, cAbove.height); above.forEach((L) => drawLayer(a, L)); }
  else { freeCanvas(cAbove); cAbove = null; }
  cachesOn = true;
}
function render() {
  need = false;
  if (!visible) return;
  const x = cx;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  if (!doc || !doc.layers.length) { x.clearRect(0, 0, cv.width, cv.height); return; }
  const n = doc.layers.length, ai = doc.active;
  if (cachesOn && cBelow) x.drawImage(cBelow, 0, 0); else { drawBg(x); for (let i = 0; i < ai; i++) drawLayer(x, doc.layers[i]); }
  drawActive(x, A());
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  if (cachesOn && aboveOk) { if (cAbove) x.drawImage(cAbove, 0, 0); } else for (let i = ai + 1; i < n; i++) drawLayer(x, doc.layers[i]);
  drawOverlay(x);
}
function drawActive(x, L) {
  const s = stroke;
  if (!s || !s.scratch || !L.visible) return drawLayer(x, L);
  const b = s.bbox;
  if (s.tool === 'brush') {
    drawLayer(x, L);
    if (!b) return;
    x.save(); setView(x); x.globalAlpha = L.opacity * O.brush.opacity; x.globalCompositeOperation = L.blend;
    x.drawImage(scratch, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h); x.restore();
  } else { // borrador: capa − trazo en un temporal de pantalla
    cTemp = viewCanvas(cTemp); const t = ctx2d(cTemp);
    t.setTransform(1, 0, 0, 1, 0, 0); t.globalAlpha = 1; t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, cTemp.width, cTemp.height);
    setView(t); t.imageSmoothingEnabled = V.s < 2; t.drawImage(L.canvas, 0, 0);
    if (b) { t.globalCompositeOperation = 'destination-out'; t.globalAlpha = O.eraser.opacity; t.drawImage(scratch, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h); }
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend; x.drawImage(cTemp, 0, 0); x.restore();
  }
}
function drawOverlay(x) {
  x.save(); setView(x);
  const px = 1 / V.s;
  // borde del documento
  x.lineWidth = px; x.strokeStyle = 'rgba(255,255,255,.18)'; x.strokeRect(0, 0, doc.w, doc.h);
  const cross = (p, col) => { const r = 10 * px; x.strokeStyle = '#000'; x.lineWidth = 3 * px; x.beginPath(); x.moveTo(p.x - r, p.y); x.lineTo(p.x + r, p.y); x.moveTo(p.x, p.y - r); x.lineTo(p.x, p.y + r); x.stroke(); x.strokeStyle = col; x.lineWidth = 1.5 * px; x.stroke(); x.beginPath(); x.arc(p.x, p.y, r * 0.6, 0, 7); x.stroke(); };
  if ((tool === 'clone' || tool === 'heal') && cloneSrc) {
    if (stroke && stroke.fixed) cross(cloneSrc, '#06b6d4');
    else if (stroke && cloneOff) { cross({ x: stroke.lx + cloneOff.x, y: stroke.ly + cloneOff.y }, '#06b6d4'); }
    else if (tool === 'clone' || tool === 'heal') cross(cloneSrc, '#f59e0b');
  }
  if (hover && ['brush', 'eraser', 'clone', 'heal', 'blur', 'smudge'].includes(tool)) {
    x.lineWidth = px; x.strokeStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.arc(hover.x, hover.y, O[tool].size / 2, 0, 7); x.stroke();
    x.strokeStyle = 'rgba(255,255,255,.8)'; x.beginPath(); x.arc(hover.x, hover.y, O[tool].size / 2 + px, 0, 7); x.stroke();
  }
  if (tool === 'move' && A()?.tf) {
    const t = A().tf, bb = t.bb;
    x.save(); applyTf(x, t); x.lineWidth = 1.5 / (V.s * t.s); x.setLineDash([6 / (V.s * t.s), 4 / (V.s * t.s)]); x.strokeStyle = '#06b6d4';
    x.strokeRect(bb.x, bb.y, bb.w, bb.h); x.restore();
  }
  if (tool === 'crop' && crop) {
    x.fillStyle = 'rgba(0,0,0,.55)';
    x.beginPath(); x.rect(-1e5, -1e5, 2e5, 2e5); x.rect(crop.x, crop.y, crop.w, crop.h); x.fill('evenodd');
    x.strokeStyle = '#f59e0b'; x.lineWidth = 2 * px; x.strokeRect(crop.x, crop.y, crop.w, crop.h);
    x.lineWidth = px; x.strokeStyle = 'rgba(255,255,255,.4)';
    for (let i = 1; i < 3; i++) { x.beginPath(); x.moveTo(crop.x + crop.w * i / 3, crop.y); x.lineTo(crop.x + crop.w * i / 3, crop.y + crop.h); x.moveTo(crop.x, crop.y + crop.h * i / 3); x.lineTo(crop.x + crop.w, crop.y + crop.h * i / 3); x.stroke(); }
    x.fillStyle = '#f59e0b'; const hs = 12 * px;
    for (const [qx, qy] of [[crop.x, crop.y], [crop.x + crop.w, crop.y], [crop.x, crop.y + crop.h], [crop.x + crop.w, crop.y + crop.h]]) x.fillRect(qx - hs / 2, qy - hs / 2, hs, hs);
  }
  x.restore();
}

/* ================= punteros y gestos ================= */
function onDown(e) {
  if (!doc || !doc.layers.length || doc.loading) return;
  e.preventDefault();
  try { cv.setPointerCapture(e.pointerId); } catch {}
  if (e.pointerType === 'pen') notePen();
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  const touches = [...ptrs.entries()].filter(([, p]) => p.type === 'touch');
  if (e.pointerType === 'touch' && (touches.length >= 2 || fingersNavigate() || e.button === 1)) {
    if (stroke && stroke.ptype === 'touch') cancelStroke();
    startGesture(touches);
    return;
  }
  if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2 || e.altKey && tool !== 'clone')) { startGesture([[e.pointerId, ptrs.get(e.pointerId)]]); return; }
  if (gesture || stroke) return;
  startTool(e);
}
function onMove(e) {
  const p = ptrs.get(e.pointerId);
  if (e.pointerType !== 'touch') { hover = toDoc(e.clientX, e.clientY); if (!stroke) req(); }
  if (!p) return;
  p.x = e.clientX; p.y = e.clientY;
  if (gesture) { if (gesture.ids.includes(e.pointerId)) moveGesture(); return; }
  if (stroke && stroke.pid === e.pointerId) {
    const evs = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
    for (const ev of evs) moveTool(ev);
  }
}
function onUp(e) {
  const had = ptrs.delete(e.pointerId);
  if (gesture && gesture.ids.includes(e.pointerId)) {
    gesture.maxN = Math.max(gesture.maxN, gesture.ids.length);
    gesture.ids = gesture.ids.filter((i) => i !== e.pointerId);
    if (!gesture.ids.length) endGesture(); else startGesture([...ptrs.entries()].filter(([id]) => gesture.ids.includes(id)), gesture);
    return;
  }
  if (had && stroke && stroke.pid === e.pointerId) { if (e.type === 'pointercancel') cancelStroke(); else endTool(e); }
}
function startGesture(list, prev) {
  const pts = list.map(([, p]) => p), ids = list.map(([id]) => id);
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  const dist = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
  const r = cv.getBoundingClientRect();
  gesture = { ids, mid, dist, s0: V.s, anchor: { x: (mid.x - r.left - V.ox) / V.s, y: (mid.y - r.top - V.oy) / V.s },
    t0: prev?.t0 ?? performance.now(), moved: prev?.moved ?? 0, maxN: Math.max(prev?.maxN ?? 0, ids.length), start: prev?.start ?? mid };
}
function moveGesture() {
  V.fitted = false;
  const g = gesture, pts = g.ids.map((i) => ptrs.get(i)).filter(Boolean); if (!pts.length) return;
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  g.moved = Math.max(g.moved, Math.hypot(mid.x - g.start.x, mid.y - g.start.y));
  if (pts.length > 1 && g.dist > 0) { const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); V.s = clamp(g.s0 * d / g.dist, 0.03, 40); g.moved = Math.max(g.moved, Math.abs(d - g.dist)); }
  const r = cv.getBoundingClientRect();
  V.ox = mid.x - r.left - g.anchor.x * V.s; V.oy = mid.y - r.top - g.anchor.y * V.s;
  req();
}
function endGesture() {
  const g = gesture; gesture = null;
  // toque con 2 dedos = deshacer, con 3 = rehacer (como Procreate)
  if (g && performance.now() - g.t0 < 320 && g.moved < 12) { if (g.maxN === 2) undo(); else if (g.maxN >= 3) redo(); }
}

/* ================= herramientas ================= */
const pressureOf = (e) => (e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5);
function guardLayer() {
  const L = A();
  if (!L.visible) { toast('La capa activa está oculta'); return null; }
  return L;
}
function startTool(e) {
  const p = toDoc(e.clientX, e.clientY);
  if (armOrigin || ((tool === 'clone' || tool === 'heal') && e.altKey)) { cloneSrc = p; cloneOff = null; armOrigin = false; renderOpts(); toast('Origen fijado'); req(); return; }
  switch (tool) {
    case 'brush': case 'eraser': return startPaint(e, p);
    case 'clone': case 'heal': case 'blur': case 'smudge': return startDab(e, p);
    case 'picker': stroke = { tool, pid: e.pointerId, ptype: e.pointerType }; return pick(p);
    case 'move': return startMove(e, p);
    case 'crop': return startCrop(e, p);
    case 'fill': case 'magic': stroke = { tool, pid: e.pointerId, ptype: e.pointerType, p0: p }; return;
    case 'text': stroke = { tool, pid: e.pointerId, ptype: e.pointerType, p0: p }; return;
  }
}
function moveTool(e) {
  const s = stroke, p = toDoc(e.clientX, e.clientY);
  switch (s.tool) {
    case 'brush': case 'eraser': s.pts.push([p.x, p.y, pressureOf(e)]); paintScratch(false); req(); break;
    case 'clone': case 'heal': case 'blur': case 'smudge': dabTo(p); req(); break;
    case 'picker': pick(p); break;
    case 'move': moveMove(p); break;
    case 'crop': moveCrop(p); break;
  }
}
function endTool(e) {
  const s = stroke, p = toDoc(e.clientX, e.clientY);
  switch (s.tool) {
    case 'brush': case 'eraser': paintScratch(true); commitPaint(); break;
    case 'clone': case 'heal': case 'blur': case 'smudge': if (s.clearScratch) sctx.clearRect(0, 0, doc.w, doc.h); H.commit(); touched(A()); break;
    case 'picker': pushRecent(O.color); renderRail(); break;
    case 'fill': case 'magic': if (Math.hypot(p.x - s.p0.x, p.y - s.p0.y) * V.s < 12) fillAt(s.p0, s.tool === 'magic'); break;
    case 'text': if (Math.hypot(p.x - s.p0.x, p.y - s.p0.y) * V.s < 12) { stroke = null; addText(s.p0); return; } break;
  }
  stroke = null; cachesOn = false; req();
}
function cancelStroke() {
  const s = stroke; if (!s) return;
  if (s.scratch && s.bbox) sctx.clearRect(s.bbox.x, s.bbox.y, s.bbox.w, s.bbox.h);
  if (H.cur) H.cancel();
  if (s.clearScratch) sctx.clearRect(0, 0, doc.w, doc.h);
  if (s.tool === 'move' && A().tf) Object.assign(A().tf, s.tf0);
  stroke = null; cachesOn = false; req();
}

/* --- pincel y borrador: trazo vectorial suave en el lienzo auxiliar y se aplica al soltar --- */
function startPaint(e, p) {
  if (!guardLayer()) return;
  bake(A());
  stroke = { tool, pid: e.pointerId, ptype: e.pointerType, pen: e.pointerType === 'pen', pts: [[p.x, p.y, pressureOf(e)]], scratch: true, bbox: null, prev: null };
  buildCaches(); paintScratch(false); req();
}
function outlinePath(pts) {
  const path = new Path2D(), n = pts.length;
  if (!n) return path;
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
  path.closePath();
  return path;
}
function paintScratch(last) {
  const s = stroke, o = O[s.tool];
  const out = getStroke(s.pts, { size: o.size, thinning: s.pen ? o.pressure * 0.85 : 0, smoothing: 0.55, streamline: s.pen ? 0.35 : 0.5, simulatePressure: false, last, start: { cap: true }, end: { cap: true } });
  if (s.prev) sctx.clearRect(s.prev.x, s.prev.y, s.prev.w, s.prev.h);
  if (!out.length) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of out) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  const blur = o.size * (1 - o.hardness) * 0.5, pad = Math.ceil(blur * 2 + 3);
  x0 = clamp(Math.floor(x0 - pad), 0, doc.w); y0 = clamp(Math.floor(y0 - pad), 0, doc.h);
  x1 = clamp(Math.ceil(x1 + pad), 0, doc.w); y1 = clamp(Math.ceil(y1 + pad), 0, doc.h);
  const bb = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  s.prev = bb; s.bbox = bb.w && bb.h ? bb : null;
  const path = outlinePath(out), col = s.tool === 'eraser' ? '#000' : O.color;
  sctx.save(); sctx.fillStyle = col;
  if (blur > 0.6) { // pincel suave: sombra desplazada (Safari no soporta ctx.filter)
    const off = doc.w + pad * 4 + 50;
    sctx.shadowColor = col; sctx.shadowBlur = blur; sctx.shadowOffsetX = off; sctx.translate(-off, 0);
  }
  sctx.fill(path); sctx.restore();
}
function commitPaint() {
  const s = stroke, L = A(), b = s.bbox;
  if (b) {
    H.begin(L); H.touch(L, b.x, b.y, b.x + b.w - 1, b.y + b.h - 1);
    const x = L.ctx; x.save();
    x.globalAlpha = O[s.tool].opacity; x.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
    x.drawImage(scratch, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h); x.restore();
    sctx.clearRect(b.x, b.y, b.w, b.h);
    H.commit(); touched(L);
  }
}

/* --- herramientas de "toques" (dabs): tampón, corrector, desenfocar, dedo --- */
let tipCache = { key: '', c: null }, dab1 = null, dab2 = null, carry = null;
function tip(size, hard) {
  const S = Math.max(2, Math.ceil(size)), key = S + ':' + hard.toFixed(2);
  if (tipCache.key === key) return tipCache.c;
  freeCanvas(tipCache.c);
  const c = mkCanvas(S, S, 'tool'), x = ctx2d(c), r = S / 2;
  const g = x.createRadialGradient(r, r, Math.min(r * hard, r - 0.75), r, r, r);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  tipCache = { key, c };
  return c;
}
function dabCanvases(S) {
  if (!dab1 || dab1.width !== S) { [dab1, dab2, carry].forEach(freeCanvas); dab1 = mkCanvas(S, S, 'tool'); dab2 = mkCanvas(S, S, 'tool'); carry = mkCanvas(S, S, 'tool'); }
}
function startDab(e, p) {
  const L = guardLayer(); if (!L) return;
  bake(L);
  const o = O[tool];
  if ((tool === 'clone' || tool === 'heal') && !cloneSrc) { toast('Primero fija el origen: toca “Fijar origen” y luego el punto a copiar', 3600); return; }
  const S = Math.max(2, Math.ceil(o.size));
  dabCanvases(S);
  stroke = { tool, pid: e.pointerId, ptype: e.pointerType, lx: p.x, ly: p.y, rem: 0, S, sp: Math.max(1, o.size * (tool === 'smudge' ? 0.08 : 0.14)), src: L.canvas };
  if (tool === 'clone' || tool === 'heal') {
    if (!cloneOff) cloneOff = { x: cloneSrc.x - p.x, y: cloneSrc.y - p.y };   // sigue al lápiz (alineado entre trazos)
    stroke.fixed = o.mode === 'fixed';
    if (tool === 'clone' && o.merged) { flatten(sctx, false); stroke.src = scratch; stroke.clearScratch = true; }
  }
  if (tool === 'smudge') { const c = ctx2d(carry); c.clearRect(0, 0, S, S); c.drawImage(L.canvas, p.x - S / 2, p.y - S / 2, S, S, 0, 0, S, S); }
  H.begin(L); buildCaches();
  dab(p.x, p.y); stroke.rem = stroke.sp; req();
}
function dabTo(p) {
  const s = stroke, dx = p.x - s.lx, dy = p.y - s.ly, dist = Math.hypot(dx, dy);
  let t = s.rem;
  const x0 = s.lx, y0 = s.ly;
  while (t <= dist) { const k = t / dist; dab(x0 + dx * k, y0 + dy * k); t += s.sp; }
  s.rem = t - dist; s.lx = p.x; s.ly = p.y;
}
function dab(x, y) {
  const s = stroke, L = A(), o = O[s.tool], S = s.S, r = S / 2, X = Math.round(x - r), Y = Math.round(y - r);
  H.touch(L, X, Y, X + S, Y + S);
  const d = ctx2d(dab1), m = tip(o.size, o.hardness ?? 0.35);
  d.globalCompositeOperation = 'source-over'; d.globalAlpha = 1; d.clearRect(0, 0, S, S);
  if (s.tool === 'clone' || s.tool === 'heal') {
    const sx = Math.round((s.fixed ? cloneSrc.x : x + cloneOff.x) - r), sy = Math.round((s.fixed ? cloneSrc.y : y + cloneOff.y) - r);
    d.drawImage(s.src, sx, sy, S, S, 0, 0, S, S);
    if (s.tool === 'heal') healMatch(d, L, X, Y, S);
    d.globalCompositeOperation = 'destination-in'; d.drawImage(m, 0, 0);
    L.ctx.save(); L.ctx.globalAlpha = s.tool === 'heal' ? 0.85 : o.opacity; L.ctx.drawImage(dab1, X, Y); L.ctx.restore();
  } else if (s.tool === 'blur') {
    const sm = Math.max(2, Math.round(S / (3 + o.strength * 7))), b = ctx2d(dab2);
    b.clearRect(0, 0, S, S); b.imageSmoothingEnabled = true;
    b.drawImage(L.canvas, X, Y, S, S, 0, 0, sm, sm);
    d.imageSmoothingEnabled = true; d.drawImage(dab2, 0, 0, sm, sm, 0, 0, S, S);
    d.globalCompositeOperation = 'destination-in'; d.drawImage(m, 0, 0);
    L.ctx.save(); L.ctx.globalAlpha = 0.25 + o.strength * 0.5; L.ctx.drawImage(dab1, X, Y); L.ctx.restore();
  } else if (s.tool === 'smudge') {
    d.drawImage(carry, 0, 0);
    d.globalCompositeOperation = 'destination-in'; d.drawImage(m, 0, 0);
    L.ctx.save(); L.ctx.globalAlpha = o.strength; L.ctx.drawImage(dab1, X, Y); L.ctx.restore();
    const c = ctx2d(carry); c.globalAlpha = 1 - o.strength * 0.9; c.drawImage(L.canvas, X, Y, S, S, 0, 0, S, S); c.globalAlpha = 1;
  }
}
// Pincel corrector: copia la textura del origen y la ajusta al color medio del destino
function healMatch(d, L, X, Y, S) {
  const src = d.getImageData(0, 0, S, S), dst = L.ctx.getImageData(X, Y, S, S), r = S / 2, r2 = r * r, ri = (r * 0.7) ** 2;
  const ms = [0, 0, 0, 0], md = [0, 0, 0, 0];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const q = (x - r + 0.5) ** 2 + (y - r + 0.5) ** 2; if (q > r2 || q < ri) continue;
    const k = (y * S + x) * 4, as = src.data[k + 3] / 255, ad = dst.data[k + 3] / 255;
    ms[0] += src.data[k] * as; ms[1] += src.data[k + 1] * as; ms[2] += src.data[k + 2] * as; ms[3] += as;
    md[0] += dst.data[k] * ad; md[1] += dst.data[k + 1] * ad; md[2] += dst.data[k + 2] * ad; md[3] += ad;
  }
  if (ms[3] < 1 || md[3] < 1) return;
  const dr = md[0] / md[3] - ms[0] / ms[3], dg = md[1] / md[3] - ms[1] / ms[3], db = md[2] / md[3] - ms[2] / ms[3];
  const p = src.data;
  for (let k = 0; k < p.length; k += 4) { p[k] += dr; p[k + 1] += dg; p[k + 2] += db; }
  d.putImageData(src, 0, 0);
}

/* --- cuentagotas --- */
let px1 = null;
function pick(p) {
  if (p.x < 0 || p.y < 0 || p.x >= doc.w || p.y >= doc.h) return;
  px1 ||= mkCanvas(1, 1, 'ui');
  const x = ctx2d(px1, { willReadFrequently: true });
  x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.fillStyle = '#fff'; x.fillRect(0, 0, 1, 1);
  for (const L of doc.layers) { if (!L.visible || !L.canvas) continue; x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend; x.drawImage(L.canvas, Math.floor(p.x), Math.floor(p.y), 1, 1, 0, 0, 1, 1); }
  const d = x.getImageData(0, 0, 1, 1).data;
  O.color = rgb2hex(d[0], d[1], d[2]); saveSettings(); renderRail();
}

/* --- bote de pintura y borrador mágico --- */
function fillAt(p, magic) {
  const L = guardLayer(); if (!L) return;
  bake(L);
  const o = O[magic ? 'magic' : 'fill'];
  const done = busy(magic ? 'Borrando color…' : 'Rellenando…');
  setTimeout(() => {
    try {
      let src;
      if (!magic && o.merged) { flatten(sctx, false); src = sctx.getImageData(0, 0, doc.w, doc.h); sctx.clearRect(0, 0, doc.w, doc.h); }
      else src = L.ctx.getImageData(0, 0, doc.w, doc.h);
      let m = IP.floodMask(src.data, doc.w, doc.h, p.x, p.y, o.tol, o.contiguous);
      src = null;
      if (!m.count) return;
      let mask = m.mask;
      const ex = o.expand | 0;
      const bx = clamp(m.x0 - ex, 0, doc.w - 1), by = clamp(m.y0 - ex, 0, doc.h - 1), bw = clamp(m.x1 + ex, 0, doc.w - 1) - bx + 1, bh = clamp(m.y1 + ex, 0, doc.h - 1) - by + 1;
      // trabajar solo en la caja: recortar la máscara y expandirla (cubre el borde suavizado)
      let sub = new Uint8ClampedArray(bw * bh);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) sub[y * bw + x] = mask[(by + y) * doc.w + bx + x] ? 255 : 0;
      mask = null; m = null;
      if (ex) sub = IP.morph(sub, bw, bh, ex, true);
      H.begin(L); H.touch(L, bx, by, bx + bw - 1, by + bh - 1);
      const reg = L.ctx.getImageData(bx, by, bw, bh), d = reg.data;
      const [r, g, b] = hex2rgb(O.color), a = magic ? 0 : o.opacity;
      for (let i = 0; i < sub.length; i++) {
        if (!sub[i]) continue;
        const k = i * 4;
        if (magic) { d[k + 3] = 0; continue; }
        const da = d[k + 3] / 255, oa = a + da * (1 - a);
        d[k] = (r * a + d[k] * da * (1 - a)) / oa; d[k + 1] = (g * a + d[k + 1] * da * (1 - a)) / oa; d[k + 2] = (b * a + d[k + 2] * da * (1 - a)) / oa; d[k + 3] = oa * 255;
      }
      L.ctx.putImageData(reg, bx, by);
      H.commit(); touched(L);
    } finally { done(); }
  }, 30);
}

/* --- mover / transformar --- */
function initTf(L) {
  if (!L || L.tf || !L.canvas) return;
  const d = L.ctx.getImageData(0, 0, doc.w, doc.h), bb = IP.rgbaBBox(d.data, doc.w, doc.h) || { x: 0, y: 0, w: doc.w, h: doc.h };
  L.tf = { dx: 0, dy: 0, s: 1, r: 0, fx: 1, fy: 1, cx: bb.x + bb.w / 2, cy: bb.y + bb.h / 2, bb };
}
const tfIdentity = (t) => !t || (!t.dx && !t.dy && t.s === 1 && !t.r && t.fx === 1 && t.fy === 1);
function startMove(e, p) {
  const L = guardLayer(); if (!L) return;
  initTf(L);
  stroke = { tool: 'move', pid: e.pointerId, ptype: e.pointerType, p0: p, tf0: { ...L.tf } };
  renderOpts(); req();
}
function moveMove(p) { const s = stroke, t = A().tf; t.dx = s.tf0.dx + p.x - s.p0.x; t.dy = s.tf0.dy + p.y - s.p0.y; req(); }
export function bake(L) {
  if (!L || !L.tf) return;
  const t = L.tf; L.tf = null;
  if (tfIdentity(t)) { req(); return; }
  H.begin(L); H.touchAll(L);
  sctx.clearRect(0, 0, doc.w, doc.h); sctx.drawImage(L.canvas, 0, 0);
  L.ctx.clearRect(0, 0, doc.w, doc.h);
  L.ctx.save(); L.ctx.imageSmoothingQuality = 'high'; applyTf(L.ctx, t); L.ctx.drawImage(scratch, 0, 0); L.ctx.restore();
  sctx.clearRect(0, 0, doc.w, doc.h);
  H.commit(); touched(L);
}
function bakeAll() { if (doc) doc.layers.forEach(bake); }

/* --- recorte --- */
let cropAspect = 0;
function startCrop(e, p) {
  const hs = 26 / V.s;
  stroke = { tool: 'crop', pid: e.pointerId, ptype: e.pointerType, p0: p };
  if (crop) {
    const corners = [[crop.x, crop.y, 'tl'], [crop.x + crop.w, crop.y, 'tr'], [crop.x, crop.y + crop.h, 'bl'], [crop.x + crop.w, crop.y + crop.h, 'br']];
    const hit = corners.find(([x, y]) => Math.abs(p.x - x) < hs && Math.abs(p.y - y) < hs);
    if (hit) { stroke.mode = hit[2]; stroke.c0 = { ...crop }; return; }
    if (p.x > crop.x && p.x < crop.x + crop.w && p.y > crop.y && p.y < crop.y + crop.h) { stroke.mode = 'move'; stroke.c0 = { ...crop }; return; }
  }
  stroke.mode = 'new'; crop = { x: p.x, y: p.y, w: 0, h: 0 }; renderOpts();
}
function moveCrop(p) {
  const s = stroke, c0 = s.c0;
  let x0, y0, x1, y1;
  if (s.mode === 'move') { const dx = p.x - s.p0.x, dy = p.y - s.p0.y; crop.x = clamp(c0.x + dx, 0, doc.w - c0.w); crop.y = clamp(c0.y + dy, 0, doc.h - c0.h); req(); return; }
  if (s.mode === 'new') { x0 = s.p0.x; y0 = s.p0.y; x1 = p.x; y1 = p.y; }
  else {
    x0 = s.mode.includes('l') ? c0.x + c0.w : c0.x; y0 = s.mode.includes('t') ? c0.y + c0.h : c0.y; x1 = p.x; y1 = p.y;
  }
  x1 = clamp(x1, 0, doc.w); y1 = clamp(y1, 0, doc.h); x0 = clamp(x0, 0, doc.w); y0 = clamp(y0, 0, doc.h);
  let w = Math.abs(x1 - x0), hh = Math.abs(y1 - y0);
  if (cropAspect) { if (w / hh > cropAspect) w = hh * cropAspect; else hh = w / cropAspect; }
  crop = { x: x1 < x0 ? x0 - w : x0, y: y1 < y0 ? y0 - hh : y0, w, h: hh };
  req();
}
async function applyCrop() {
  if (!crop || crop.w < 2 || crop.h < 2) return toast('Dibuja el rectángulo de recorte');
  if (!(await confirmBox('Recortar imagen', 'El historial de deshacer se reiniciará.', 'Recortar'))) return;
  const c = { x: Math.round(crop.x), y: Math.round(crop.y), w: Math.round(crop.w), h: Math.round(crop.h) };
  rebuild(c.w, c.h, (x, L) => x.drawImage(L, -c.x, -c.y));
  crop = null; setTool('brush');
}
// recrea todas las capas a un nuevo tamaño (recorte o redimensionado) liberando las anteriores
function rebuild(nw, nh, draw) {
  bakeAll();
  for (const L of doc.layers) {
    const c = mkCanvas(nw, nh, 'layer'), x = ctx2d(c); x.imageSmoothingQuality = 'high';
    draw(x, L.canvas); freeCanvas(L.canvas); L.canvas = c; L.ctx = x; L.rev++;
  }
  doc.w = nw; doc.h = nh; allocScratch(); H.clear(); freeViewCaches(); fit(); structure();
}
async function resizeImage() {
  const pct = h('input', { class: 'inp mono', type: 'number', value: 50, min: 5, max: 400 });
  const info = h('div', { class: 'mut mono' });
  const upd = () => { const k = clamp(+pct.value || 100, 5, 400) / 100; const [w, hh] = fitDims(Math.round(doc.w * k), Math.round(doc.h * k)); info.textContent = `${doc.w}×${doc.h} → ${w}×${hh} px`; };
  pct.addEventListener('input', upd); upd();
  const ok = await modal({ title: 'Tamaño de imagen', body: h('div', {}, h('label', { class: 'fld' }, 'Porcentaje', pct), info, h('p', { class: 'mut' }, 'Reducir libera memoria y acelera el iPad. El historial se reinicia.')), actions: [{ label: 'Cancelar', value: false }, { label: 'Aplicar', kind: 'primary', value: true }] });
  if (!ok) return;
  const k = clamp(+pct.value || 100, 5, 400) / 100, [nw, nh] = fitDims(Math.round(doc.w * k), Math.round(doc.h * k));
  if (nw * nh * 4 * (doc.layers.length + 1) > MEM.layerBudget) return toast('Ese tamaño no cabe en memoria con tantas capas');
  rebuild(nw, nh, (x, L) => x.drawImage(L, 0, 0, nw, nh));
}

/* --- texto --- */
const FONTS = [['-apple-system, "Helvetica Neue", Arial, sans-serif', 'Sans'], ['Georgia, "Times New Roman", serif', 'Serif'], ['"Snell Roundhand", "Brush Script MT", cursive', 'Manuscrita'],
  ['"Bradley Hand", "Segoe Script", cursive', 'A mano'], ['"Marker Felt", "Comic Sans MS", fantasy', 'Rotulador'], ['Menlo, Consolas, monospace', 'Mono'], ['Impact, "Arial Black", sans-serif', 'Impacto']];
async function addText(p) {
  const st = settings.tools.text ||= { font: 0, size: 64, bold: false };
  const ta = h('textarea', { class: 'inp', rows: 3, placeholder: 'Escribe el texto' });
  const font = h('select', { class: 'inp' }, FONTS.map(([v, l], i) => h('option', { value: i, selected: i === st.font }, l)));
  const size = slider({ label: 'Tamaño', min: 8, max: 400, value: st.size, fmt: (v) => v + ' px', onInput: (v) => (st.size = v) });
  const bold = toggle({ label: 'Negrita', value: st.bold, onChange: (v) => (st.bold = v) });
  const txt = await modal({
    title: 'Texto', body: h('div', { class: 'col' }, ta, h('label', { class: 'fld' }, 'Fuente', font), size, bold, h('p', { class: 'mut' }, 'Se crea una capa nueva con el color actual. Muévela con la herramienta Mover.')),
    onOpen: () => setTimeout(() => ta.focus(), 80),
    actions: [{ label: 'Cancelar', value: null }, { label: 'Añadir', kind: 'primary', value: () => ta.value }],
  });
  if (!txt || !txt.trim()) return;
  st.font = +font.value; saveSettings();
  const L = addLayer('Texto: ' + txt.trim().slice(0, 18)); if (!L) return;
  const x = L.ctx; x.fillStyle = O.color; x.textBaseline = 'top';
  x.font = `${st.bold ? '700 ' : ''}${st.size}px ${FONTS[st.font][0]}`;
  txt.split('\n').forEach((line, i) => x.fillText(line, p.x, p.y + i * st.size * 1.2));
  touched(L);
}

/* --- aplanar --- */
function flatten(x, bg) {
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  x.clearRect(0, 0, doc.w, doc.h);
  if (bg) { x.fillStyle = bg; x.fillRect(0, 0, doc.w, doc.h); }
  for (const L of doc.layers) {
    if (!L.visible || !L.canvas) continue;
    x.save(); x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend;
    if (L.tf) applyTf(x, L.tf);
    x.drawImage(L.canvas, 0, 0); x.restore();
  }
  x.restore();
}

/* ================= ajustes de imagen ================= */
function beginAdjust() {
  if (!doc) return;
  const L = A(); bake(L);
  endAdjust(false);
  const k = Math.min(1, 1200 / Math.max(doc.w, doc.h)), pw = Math.max(1, Math.round(doc.w * k)), ph = Math.max(1, Math.round(doc.h * k));
  const pv = mkCanvas(pw, ph, 'view'), x = ctx2d(pv);
  x.drawImage(L.canvas, 0, 0, pw, ph);
  adjust = { L, pv, k, orig: x.getImageData(0, 0, pw, ph), p: { ...IP.DEFAULT_ADJ } };
  renderAdjust(); adjEl.classList.add('open');
}
function previewAdjust() {
  const a = adjust; if (!a) return;
  const d = new ImageData(new Uint8ClampedArray(a.orig.data), a.orig.width, a.orig.height);
  IP.applyAll(d.data, d.width, d.height, a.p, a.k);
  ctx2d(a.pv).putImageData(d, 0, 0);
  a.L._preview = IP.isNeutral(a.p) ? null : a.pv; req();
}
let adjRaf = 0;
const queueAdjust = () => { if (!adjRaf) adjRaf = requestAnimationFrame(() => { adjRaf = 0; previewAdjust(); }); };
async function endAdjust(apply) {
  const a = adjust; if (!a) return;
  adjust = null; adjEl?.classList.remove('open');
  a.L._preview = null;
  if (apply && !IP.isNeutral(a.p) && a.L.canvas) {
    const done = busy('Aplicando ajustes…'); await nextFrame();
    try {
      H.begin(a.L); H.touchAll(a.L);
      const d = a.L.ctx.getImageData(0, 0, doc.w, doc.h);
      IP.applyAll(d.data, doc.w, doc.h, a.p, 1);
      a.L.ctx.putImageData(d, 0, 0); H.commit(); touched(a.L);
    } catch (e) { console.error(e); toast('No se pudo aplicar (memoria)'); H.cancel(); } finally { done(); }
  }
  freeCanvas(a.pv); req();
}
function renderAdjust() {
  const a = adjust; if (!a) return;
  const S = (key, label, min, max, fmt = (v) => v) => slider({ label, min, max, value: a.p[key], fmt, onInput: (v) => { a.p[key] = v; queueAdjust(); } });
  const T = (key, label) => toggle({ label, value: a.p[key], onChange: (v) => { a.p[key] = v; queueAdjust(); } });
  adjEl.replaceChildren(
    h('div', { class: 'phead' }, h('b', {}, 'Ajustes · ' + a.L.name)),
    h('div', { class: 'pscroll' },
      S('brightness', 'Brillo', -100, 100), S('contrast', 'Contraste', -100, 100), S('exposure', 'Exposición', -100, 100),
      S('saturation', 'Saturación', -100, 100), S('hue', 'Tono', -180, 180, (v) => v + '°'), S('temperature', 'Temperatura', -100, 100),
      S('sharpen', 'Nitidez', 0, 100), S('blur', 'Desenfoque', 0, 40, (v) => v + ' px'), S('threshold', 'Umbral', 0, 255, (v) => (v ? v : 'no')),
      h('div', { class: 'row wrap' }, T('gray', 'Blanco y negro'), T('sepia', 'Sepia'), T('invert', 'Invertir'))),
    h('div', { class: 'pfoot' },
      h('button', { class: 'btn', onclick: () => { a.p = { ...IP.DEFAULT_ADJ }; renderAdjust(); previewAdjust(); } }, 'Restablecer'),
      h('button', { class: 'btn', onclick: () => endAdjust(false) }, 'Cancelar'),
      h('button', { class: 'btn primary', onclick: () => endAdjust(true) }, 'Aplicar')));
}

/* ================= exportar y guardar ================= */
async function exportImage(type) {
  if (!doc) return;
  bakeAll();
  const done = busy('Preparando archivo…'); await nextFrame();
  let blob;
  try {
    if (type === 'layer') blob = await toBlob(A().canvas, 'image/png');
    else { flatten(sctx, type === 'jpg' ? '#ffffff' : null); blob = await toBlob(scratch, type === 'jpg' ? 'image/jpeg' : 'image/png', 0.92); sctx.clearRect(0, 0, doc.w, doc.h); }
  } finally { done(); }
  if (!blob) return toast('No se pudo generar el archivo');
  const base = (doc.name || 'imagen').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'imagen';
  deliver(blob, `${base}${type === 'layer' ? '-capa' : ''}-${stamp()}.${type === 'jpg' ? 'jpg' : 'png'}`, `${doc.w}×${doc.h} px`);
}
let saveTimer = 0, saving = false;
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveProject(), 6000); }
export async function saveProject(force) {
  if (!doc || saving || (!doc.dirty && !force)) return;
  if (stroke || gesture || adjust) { scheduleSave(); return; }
  saving = true; setStatus('Guardando…');
  const d = doc;
  try {
    for (const L of d.layers) if (L.canvas && (L.rev !== L.savedRev || !L.blob)) { const rev = L.rev; L.blob = await toBlob(L.canvas, 'image/png'); L.savedRev = rev; }
    if (d !== doc) return;
    const k = Math.min(1, 320 / Math.max(d.w, d.h)), t = mkCanvas(Math.max(1, d.w * k), Math.max(1, d.h * k), 'tmp'), x = ctx2d(t);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, t.width, t.height); x.scale(k, k);
    for (const L of d.layers) if (L.visible && L.canvas) { x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend; x.drawImage(L.canvas, 0, 0); }
    const thumb = await toBlob(t, 'image/jpeg', 0.8); freeCanvas(t);
    await repo.put('projects', { id: d.id, kind: 'edit', name: d.name, w: d.w, h: d.h, created: d.created, updated: Date.now(), active: d.active, thumb,
      layers: d.layers.map((L) => ({ id: L.id, name: L.name, visible: L.visible, opacity: L.opacity, blend: L.blend, blob: L.blob })) });
    d.dirty = false; setStatus('Guardado');
  } catch (e) { console.error(e); setStatus('Error al guardar'); toast('No se pudo guardar el proyecto'); }
  finally { saving = false; }
}
export async function openProject(rec) {
  await saveProject();
  const bytes = rec.layers.length * rec.w * rec.h * 4;
  if (bytes > MEM.layerBudget * 1.15) toast('Proyecto pesado: el iPad podría ir lento', 3500);
  const done = busy('Abriendo proyecto…');
  try {
    closeDoc();
    doc = { id: rec.id, name: rec.name, w: rec.w, h: rec.h, layers: [], active: 0, created: rec.created, dirty: false, loading: true };
    allocScratch();
    for (const s of rec.layers) {
      const L = newLayer(s.name); Object.assign(L, { id: s.id, visible: s.visible, opacity: s.opacity, blend: s.blend, blob: s.blob, rev: 0, savedRev: 0 });
      if (s.blob) { const b = await createImageBitmap(s.blob); L.ctx.drawImage(b, 0, 0); b.close?.(); }
      doc.layers.push(L);
    }
    doc.active = clamp(rec.active ?? doc.layers.length - 1, 0, doc.layers.length - 1); doc.loading = false;
    H.clear(); fit(); renderAll();
  } catch (e) { console.error(e); toast('No se pudo abrir el proyecto'); closeDoc(); } finally { done(); }
}
function setStatus(t) { if (statusEl) statusEl.textContent = t; }

/* ================= deshacer ================= */
export function undo() {
  if (stroke) return;
  if (adjust) return endAdjust(false);
  const L = doc && A();
  if (L && L.tf && !tfIdentity(L.tf)) { L.tf = null; renderOpts(); req(); return; }
  if (L) L.tf = null;
  if (H.undo()) { renderLayers(); req(); } else toast('Nada que deshacer');
}
export function redo() { if (stroke || adjust) return; if (H.redo()) { renderLayers(); req(); } }

/* ================= interfaz ================= */
function setTool(t) {
  if (tool === 'move' && t !== 'move') bakeAll();
  if (tool === 'crop' && t !== 'crop') crop = null;
  tool = t; settings.tools.current = t; saveSettings(); armOrigin = false;
  if (t === 'move' && doc) initTf(A());
  renderRail(); renderOpts(); req();
}
function renderRail() {
  const rail = $('.ed-rail', root);
  rail.replaceChildren(
    ...TOOLS.map(([id, ic, label]) => h('button', { class: 'tb' + (tool === id ? ' on' : ''), title: label, 'aria-label': label, 'data-tool': id, onclick: () => setTool(id), html: icon(ic) })),
    h('div', { class: 'grow' }),
    h('button', { class: 'colorbtn', title: 'Color', style: { background: O.color }, onclick: async () => { const c = await pickColor(O.color, 'Color del pincel'); if (c) { O.color = c; saveSettings(); renderRail(); renderOpts(); } } }));
}
function renderOpts() {
  const o = O[tool], el = optsEl;
  const S = (key, label, min, max, step = 1, fmt = (v) => v) => slider({ label, min, max, step, value: o[key], fmt, onInput: (v) => { o[key] = v; saveSettings(); req(); } });
  const T = (key, label) => toggle({ label, value: o[key], onChange: (v) => { o[key] = v; saveSettings(); } });
  const pct = (v) => Math.round(v * 100) + '%', px = (v) => v + ' px';
  const recent = () => h('div', { class: 'swrow mini' }, settings.recent.slice(0, 8).map((c) => h('button', { class: 'sw' + (c === O.color ? ' on' : ''), style: { background: c }, onclick: () => { O.color = c; saveSettings(); renderRail(); renderOpts(); } })));
  // origen del tampón: sigue al lápiz (se desplaza con el trazo) o fijo (copia siempre del mismo punto)
  const originSeg = (o) => seg([['follow', 'Sigue al lápiz'], ['fixed', 'Origen fijo']], o.mode || 'follow', (v) => { o.mode = v; cloneOff = null; saveSettings(); req(); });
  let kids = [];
  switch (tool) {
    case 'brush': kids = [S('size', 'Tamaño', 1, 400, 1, px), S('opacity', 'Opacidad', 0.05, 1, 0.05, pct), S('hardness', 'Dureza', 0, 1, 0.05, pct), S('pressure', 'Presión', 0, 1, 0.05, pct), recent()]; break;
    case 'eraser': kids = [S('size', 'Tamaño', 1, 400, 1, px), S('opacity', 'Opacidad', 0.05, 1, 0.05, pct), S('hardness', 'Dureza', 0, 1, 0.05, pct), S('pressure', 'Presión', 0, 1, 0.05, pct)]; break;
    case 'clone': kids = [h('button', { class: 'btn' + (armOrigin ? ' primary' : ' cyan'), onclick: () => { armOrigin = !armOrigin; renderOpts(); if (armOrigin) toast('Toca el punto que quieres copiar'); } }, h('span', { html: icon('target') }), armOrigin ? 'Toca el origen…' : 'Fijar origen'),
      originSeg(o), S('size', 'Tamaño', 2, 400, 1, px), S('opacity', 'Flujo', 0.05, 1, 0.05, pct), S('hardness', 'Dureza', 0, 1, 0.05, pct), T('merged', 'Todas las capas')]; break;
    case 'heal': kids = [h('button', { class: 'btn' + (armOrigin ? ' primary' : ' cyan'), onclick: () => { armOrigin = !armOrigin; renderOpts(); if (armOrigin) toast('Toca una zona limpia para tomar la textura'); } }, h('span', { html: icon('target') }), armOrigin ? 'Toca el origen…' : 'Fijar origen'),
      originSeg(o), S('size', 'Tamaño', 2, 300, 1, px), S('hardness', 'Dureza', 0, 1, 0.05, pct), h('span', { class: 'hint' }, 'Copia textura y adapta el color del destino')]; break;
    case 'blur': kids = [S('size', 'Tamaño', 4, 400, 1, px), S('strength', 'Intensidad', 0.05, 1, 0.05, pct)]; break;
    case 'smudge': kids = [S('size', 'Tamaño', 4, 300, 1, px), S('strength', 'Intensidad', 0.05, 0.95, 0.05, pct)]; break;
    case 'fill': kids = [S('tol', 'Tolerancia', 0, 255), S('opacity', 'Opacidad', 0.05, 1, 0.05, pct), S('expand', 'Expandir', 0, 4, 1, px), T('contiguous', 'Contiguo'), T('merged', 'Todas las capas'), recent()]; break;
    case 'magic': kids = [S('tol', 'Tolerancia', 0, 255), S('expand', 'Expandir', 0, 4, 1, px), T('contiguous', 'Contiguo'), h('span', { class: 'hint' }, 'Toca un color para borrarlo (ideal para fondos lisos)')]; break;
    case 'picker': kids = [h('span', { class: 'hint' }, 'Toca o arrastra sobre la imagen para tomar un color'), h('div', { class: 'sw big', style: { background: O.color } }), h('span', { class: 'mono' }, O.color)]; break;
    case 'text': kids = [h('span', { class: 'hint' }, 'Toca en el lienzo donde quieres el texto'), recent()]; break;
    case 'crop': kids = [seg([[0, 'Libre'], [1, '1:1'], [4 / 3, '4:3'], [3 / 4, '3:4'], [16 / 9, '16:9'], [9 / 16, '9:16']], cropAspect, (v) => { cropAspect = v; if (crop && v) { crop.h = crop.w / v; req(); } }),
      h('button', { class: 'btn', onclick: () => { crop = { x: 0, y: 0, w: doc?.w || 0, h: doc?.h || 0 }; req(); } }, 'Todo'),
      h('button', { class: 'btn primary', onclick: applyCrop }, h('span', { html: icon('check') }), 'Recortar')]; break;
    case 'move': {
      const L = doc && A(), t = L?.tf;
      if (!t) { kids = [h('span', { class: 'hint' }, doc ? 'Arrastra para mover la capa activa' : 'Abre una imagen')]; break; }
      const upd = () => req();
      kids = [
        slider({ label: 'Escala', min: 5, max: 400, value: Math.round(t.s * 100), fmt: (v) => v + '%', onInput: (v) => { t.s = v / 100; upd(); } }),
        slider({ label: 'Giro', min: -180, max: 180, value: Math.round(t.r), fmt: (v) => v + '°', onInput: (v) => { t.r = v; upd(); } }),
        h('button', { class: 'ib', title: 'Voltear horizontal', html: icon('flip-h'), onclick: () => { t.fx *= -1; upd(); } }),
        h('button', { class: 'ib', title: 'Voltear vertical', html: icon('flip-v'), onclick: () => { t.fy *= -1; upd(); } }),
        h('button', { class: 'btn', onclick: () => { const k = Math.min(doc.w / t.bb.w, doc.h / t.bb.h); Object.assign(t, { s: k, dx: doc.w / 2 - t.cx, dy: doc.h / 2 - t.cy, r: 0 }); renderOpts(); upd(); } }, 'Encajar'),
        h('button', { class: 'btn', onclick: () => { Object.assign(t, { dx: 0, dy: 0, s: 1, r: 0, fx: 1, fy: 1 }); renderOpts(); upd(); } }, 'Restablecer'),
        h('button', { class: 'btn primary', onclick: () => { bake(L); initTf(L); renderOpts(); } }, h('span', { html: icon('check') }), 'Aplicar')];
    }
  }
  el.replaceChildren(h('div', { class: 'tname' }, TOOLS.find((x) => x[0] === tool)?.[2].replace(/ \(.\)$/, '') || ''), ...kids);
}

let thumbT = new Map();
function scheduleThumb(L) {
  if (!layersEl?.classList.contains('open')) return;
  clearTimeout(thumbT.get(L.id));
  thumbT.set(L.id, setTimeout(() => { const c = layersEl.querySelector(`[data-id="${L.id}"] canvas`); if (c) drawThumb(c, L); }, 500));
}
function drawThumb(c, L) {
  const x = c.getContext('2d'), k = Math.min(c.width / doc.w, c.height / doc.h);
  x.clearRect(0, 0, c.width, c.height);
  if (L.canvas) x.drawImage(L.canvas, (c.width - doc.w * k) / 2, (c.height - doc.h * k) / 2, doc.w * k, doc.h * k);
}
function renderLayers() {
  if (!layersEl) return;
  if (!doc) { layersEl.replaceChildren(h('div', { class: 'phead' }, h('b', {}, 'Capas')), h('p', { class: 'mut pad' }, 'Sin documento abierto')); return; }
  const L = A();
  const rows = doc.layers.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => {
    const th = h('canvas', { width: 64, height: 48, class: 'lthumb' }); drawThumb(th, l);
    let lastTap = 0;
    return h('div', { class: 'lrow' + (i === doc.active ? ' on' : ''), 'data-id': l.id, onclick: (e) => {
      if (e.target.closest('.eye')) return;
      const now = Date.now();
      if (i === doc.active && now - lastTap < 400) renameLayer(l);
      lastTap = now;
      if (i !== doc.active) { bakeAll(); doc.active = i; if (tool === 'move') initTf(A()); renderLayers(); renderOpts(); req(); }
    } }, th, h('div', { class: 'lname' }, h('div', {}, l.name), h('small', { class: 'mono mut' }, (BLENDS.find((b) => b[0] === l.blend)?.[1] || '') + ' · ' + Math.round(l.opacity * 100) + '%')),
    h('button', { class: 'ib eye' + (l.visible ? '' : ' off'), title: 'Mostrar/ocultar', html: icon(l.visible ? 'eye' : 'eye-off'), onclick: () => { l.visible = !l.visible; doc.dirty = true; scheduleSave(); renderLayers(); req(); } }));
  });
  let op0 = L.opacity;
  const opacity = slider({ label: 'Opacidad', min: 0, max: 100, value: Math.round(L.opacity * 100), fmt: (v) => v + '%', onInput: (v) => setProp(L, 'opacity', v / 100, false), onEnd: (v) => { setProp(L, 'opacity', v / 100, true, op0); op0 = v / 100; renderLayers(); } });
  const blend = h('select', { class: 'inp', onchange: (e) => { setProp(L, 'blend', e.target.value); renderLayers(); } }, BLENDS.map(([v, l]) => h('option', { value: v, selected: v === L.blend }, l)));
  const B = (ic, title, fn, cls = '') => h('button', { class: 'ib ' + cls, title, 'aria-label': title, html: icon(ic), onclick: fn });
  const mb = layerBytes() / MB;
  layersEl.replaceChildren(
    h('div', { class: 'phead' }, h('b', {}, 'Capas'), h('span', { class: 'mono mut' }, `${doc.layers.length} · ${mb.toFixed(1)} MB c/u`), h('button', { class: 'ib', title: 'Cerrar', html: icon('x'), onclick: () => toggleLayers(false) })),
    h('div', { class: 'lprops' }, opacity, h('label', { class: 'fld' }, 'Fusión', blend)),
    h('div', { class: 'lbar' }, B('plus', 'Nueva capa', () => addLayer()), B('image', 'Importar imagen como capa', importLayerFromFile), B('copy', 'Duplicar', duplicateLayer),
      B('up', 'Subir', () => moveLayer(1)), B('down', 'Bajar', () => moveLayer(-1)), B('merge', 'Combinar hacia abajo', mergeDown), B('clear', 'Vaciar capa', clearLayer), B('trash', 'Eliminar capa', deleteLayer, 'danger')),
    h('div', { class: 'llist' }, rows));
}
async function renameLayer(l) { const n = await promptText('Nombre de la capa', l.name); if (n) { setProp(l, 'name', n); renderLayers(); } }
export function toggleLayers(force) {
  const open = force ?? !layersEl.classList.contains('open');
  layersEl.classList.toggle('open', open);
  if (open) renderLayers();
  if (V.fitted) setTimeout(fit, 220);
  root.dispatchEvent(new Event('undo-change'));
}
export const layersOpen = () => layersEl?.classList.contains('open');
function renderAll() {
  emptyEl.classList.toggle('hidden', !!doc);
  renderRail(); renderOpts(); renderLayers(); updUndo(); req();
  root?.dispatchEvent(new Event('doc-change'));
}

export async function newDocDialog() {
  const presets = [['iPad (pantalla)', 2048, 1536], ['iPad vertical', 1536, 2048], ['Cuadrado', 1080, 1080], ['HD 16:9', 1920, 1080], ['Historia 9:16', 1080, 1920], ['A4 150 ppp', 1240, 1754], ['A4 200 ppp', 1654, 2339], ['Carta 150 ppp', 1275, 1650]];
  const st = settings.newDoc ||= { w: 2048, h: 1536, bg: '#ffffff' };
  const W = h('input', { class: 'inp mono', type: 'number', value: st.w, min: 16, max: MEM.maxSide });
  const Hh = h('input', { class: 'inp mono', type: 'number', value: st.h, min: 16, max: MEM.maxSide });
  const info = h('div', { class: 'mut mono' });
  const upd = () => {
    const [w, hh, sc] = fitDims(+W.value || 16, +Hh.value || 16), mb = w * hh * 4 / MB, max = Math.floor(MEM.layerBudget / (w * hh * 4)) - 1;
    info.textContent = `${w}×${hh} px · ${mb.toFixed(1)} MB por capa · hasta ${max} capas${sc ? ' (ajustado al máximo)' : ''}`;
  };
  W.oninput = Hh.oninput = upd; upd();
  let bg = st.bg;
  const grid = h('div', { class: 'presets' }, presets.map(([n, w, hh]) => h('button', { class: 'preset', onclick: () => { W.value = w; Hh.value = hh; upd(); } }, h('b', {}, n), h('small', { class: 'mono' }, `${w}×${hh}`))));
  const bgSeg = seg([['#ffffff', 'Blanco'], ['transparent', 'Transparente'], ['#000000', 'Negro']], bg, (v) => (bg = v));
  const r = await modal({
    title: 'Nuevo documento', wide: true,
    body: h('div', { class: 'col' }, grid, h('div', { class: 'row' }, h('label', { class: 'fld' }, 'Ancho', W), h('label', { class: 'fld' }, 'Alto', Hh)), info,
      h('label', { class: 'fld' }, 'Fondo', bgSeg),
      h('p', { class: 'mut' }, `Para el iPad mini 5 el máximo es ${(MEM.maxPixels / 1e6).toFixed(1)} MP por documento; menos píxeles = más capas y más fluidez.`)),
    actions: [{ label: 'Cancelar', value: null }, { label: 'Desde foto…', value: 'photo' }, { label: 'Crear', kind: 'primary', value: 'ok' }],
  });
  if (r === 'photo') return newFromPhoto();
  if (r !== 'ok') return;
  st.w = +W.value; st.h = +Hh.value; st.bg = bg; saveSettings();
  await saveProject();
  newDoc(st.w, st.h, bg);
}
export async function renameDoc() { if (!doc) return; const n = await promptText('Nombre del documento', doc.name); if (n) { doc.name = n; doc.dirty = true; saveProject(true); root.dispatchEvent(new Event('doc-change')); } }
export const docName = () => doc?.name || '';
export function menuItems() {
  return [
    { label: 'Nuevo documento…', icon: 'plus', run: newDocDialog },
    { label: 'Abrir foto como documento…', icon: 'image', run: newFromPhoto },
    doc && { label: 'Importar imagen como capa…', icon: 'layers', run: importLayerFromFile },
    doc && '-',
    doc && { label: 'Ajustes de imagen…', icon: 'sliders', run: beginAdjust },
    doc && { label: 'Tamaño de imagen…', icon: 'crop', run: resizeImage },
    doc && { label: 'Renombrar documento…', icon: 'text', run: renameDoc },
    doc && '-',
    doc && { label: 'Exportar PNG (transparente)', icon: 'download', run: () => exportImage('png') },
    doc && { label: 'Exportar JPG', icon: 'download', run: () => exportImage('jpg') },
    doc && { label: 'Exportar capa activa (PNG)', icon: 'download', run: () => exportImage('layer') },
    doc && '-',
    doc && { label: 'Ajustar a la pantalla', icon: 'fit', run: fit },
    doc && { label: 'Tamaño real (100 %)', icon: 'fit', run: actualSize },
    doc && { label: 'Guardar ahora', icon: 'save', run: () => saveProject(true) },
    doc && { label: 'Cerrar documento', icon: 'x', run: async () => { await saveProject(); closeDoc(); } },
  ];
}

/* ================= montaje ================= */
export function mount(el) {
  root = el;
  root.innerHTML = `
    <div class="optbar ed-opts"></div>
    <div class="ed-body">
      <nav class="rail ed-rail"></nav>
      <div class="stage ed-stage">
        <canvas class="ed-cv"></canvas>
        <div class="empty ed-empty">
          <div class="emp-card">
            <div class="emp-ic">${icon('image')}</div>
            <h2>Editor de imágenes</h2>
            <p>Capas, tampón de clonar, pincel corrector, ajustes y más.</p>
            <div class="row center wrap">
              <button class="btn primary" data-a="new">${icon('plus')}Nuevo documento</button>
              <button class="btn cyan" data-a="photo">${icon('image')}Abrir foto</button>
              <button class="btn" data-a="projects">${icon('folder')}Mis proyectos</button>
            </div>
          </div>
        </div>
        <div class="status mono ed-status"></div>
      </div>
      <aside class="drawer ed-layers"></aside>
      <aside class="drawer ed-adjust"></aside>
    </div>`;
  optsEl = $('.ed-opts', root); stage = $('.ed-stage', root); cv = $('.ed-cv', root); cx = ctx2d(cv);
  layersEl = $('.ed-layers', root); adjEl = $('.ed-adjust', root); emptyEl = $('.ed-empty', root); statusEl = $('.ed-status', root);
  emptyEl.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'new') newDocDialog(); else if (a === 'photo') newFromPhoto(); else if (a === 'projects') root.dispatchEvent(new Event('open-projects'));
  });
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') { hover = null; req(); } });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('wheel', (e) => {
    if (!doc) return; e.preventDefault(); V.fitted = false;
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    if (e.ctrlKey || e.metaKey) { const a = { x: (mx - V.ox) / V.s, y: (my - V.oy) / V.s }; V.s = clamp(V.s * Math.exp(-e.deltaY * 0.01), 0.03, 40); V.ox = mx - a.x * V.s; V.oy = my - a.y * V.s; }
    else { V.ox -= e.deltaX; V.oy -= e.deltaY; }
    req();
  }, { passive: false });
  new ResizeObserver(() => resize()).observe(stage);
  if (layersEl && innerWidth >= 1000) layersEl.classList.add('open');
  renderAll();
}
export function show() { visible = true; resize(); req(); }
export function hide() { visible = false; if (stroke) cancelStroke(); freeViewCaches(); saveProject(); }
export function onKey(e) {
  if (!doc) return false;
  const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
  if (mod && k === 'z') { e.shiftKey ? redo() : undo(); return true; }
  if (mod && k === 's') { saveProject(true); return true; }
  if (mod) return false;
  const map = { v: 'move', b: 'brush', e: 'eraser', s: 'clone', j: 'heal', r: 'blur', w: 'smudge', g: 'fill', i: 'picker', c: 'crop', t: 'text' };
  if (map[k]) { setTool(map[k]); return true; }
  if ((k === '[' || k === ']') && O[tool]?.size) { O[tool].size = clamp(Math.round(O[tool].size * (k === ']' ? 1.15 : 0.87)), 1, 400); renderOpts(); req(); return true; }
  if (k === '0') { fit(); return true; }
  return false;
}
// para pruebas automatizadas
export const _test = { get doc() { return doc; }, get V() { return V; }, H, setTool, flatten: () => { flatten(sctx, null); return scratch; }, toDoc, render, get cloneSrc() { return cloneSrc; } };
