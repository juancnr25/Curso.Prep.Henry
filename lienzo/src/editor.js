// Lienzo · editor con capas para iPad mini 5.
// Memoria: cada capa es un canvas del tamaño del documento; el historial guarda mosaicos de 256 px;
// mientras dibujas, las capas de abajo y de arriba quedan en caché a resolución de pantalla.
import {
  $, h, icon, uid, clamp, MEM, MB, mkCanvas, freeCanvas, ctx2d, memHooks, settings, saveSettings, toast, busy, modal, promptText,
  pickFiles, loadImage, toBlob, deliver, stamp, repo, pushRecent, slider, toggle, seg, popMenu, hex2rgb, rgb2hex, nextFrame, cleanName,
} from './core.js';
import * as IP from './imgproc.js';
import { View, attachGestures } from './gestures.js';
import { Stroke, BRUSHES, FAMILIES, familyBrushes, SYMMETRY, symTransforms, sample, penPoint } from './brush.js';
import { recognize } from './shapes.js';
import { findPatch, seamless, maskPath } from './retouch.js';
import { LOOKS, applyLook } from './looks.js';
import { colorWidget } from './colorpanel.js';
import { instrument } from './instruments.js';
import { quantize } from '../vendor/gifenc.esm.js';
import * as TL from './timelapse.js';

const TILE = 256, DPR = Math.min(window.devicePixelRatio || 1, MEM.maxDpr);
export const BLENDS = [['source-over', 'Normal'], ['multiply', 'Multiplicar'], ['screen', 'Trama'], ['overlay', 'Superponer'], ['darken', 'Oscurecer'], ['lighten', 'Aclarar'],
  ['color-dodge', 'Sobreexponer'], ['color-burn', 'Subexponer'], ['soft-light', 'Luz suave'], ['hard-light', 'Luz fuerte'], ['difference', 'Diferencia'], ['hue', 'Tono'], ['saturation', 'Saturación'], ['color', 'Color'], ['luminosity', 'Luminosidad']];
const FONTS = [['Archivo, sans-serif', 'Archivo'], ['-apple-system, "Helvetica Neue", Arial, sans-serif', 'Sistema'], ['Georgia, "Times New Roman", serif', 'Georgia'], ['"Didot", "Bodoni 72", Georgia, serif', 'Didot'], ['"Snell Roundhand", "Brush Script MT", cursive', 'Manuscrita'],
  ['"Bradley Hand", "Segoe Script", cursive', 'A mano'], ['"Marker Felt", "Comic Sans MS", fantasy', 'Plumón'], ['Menlo, Consolas, monospace', 'Máquina'], ['Impact, "Arial Black", sans-serif', 'Impacto']];
const DEF = {
  clone: { size: 70, opacity: 1, hardness: 0.5, mode: 'follow', merged: false }, heal: { size: 46, hardness: 0.7, mode: 'auto' }, blur: { size: 80, strength: 0.5 }, smudge: { size: 56, strength: 0.65 },
  fill: { tol: 32, merged: true, contiguous: true, erase: false, expand: 1 }, select: { mode: 'lasso', tol: 28 },
};
const O = settings.tools;
for (const k in DEF) O[k] = { ...DEF[k], ...(O[k] || {}) };
if (!O.v2) { O.v2 = 1; O.heal.mode = 'auto'; O.b = {}; O.fam = {}; O.brushId = 'pluma'; }     // ajustes de la versión 1
O.color ||= '#111111'; O.b ||= {}; O.fam ||= {}; O.sym ||= 'off'; O.stab ??= 0.15;
for (const f of Object.keys(FAMILIES)) if (!BRUSHES[O.fam[f]]) O.fam[f] = familyBrushes(f)[0];
if (!BRUSHES[O.brushId]) O.brushId = 'pluma';
const bset = (id) => (O.b[id] ||= { size: BRUSHES[id].size, op: 1 });
const TOOLSET = ['brush', 'eraser', 'smudge', 'blur', 'clone', 'heal', 'select', 'move', 'fill', 'text', 'crop'];

/* ================= estado ================= */
let root, cv, cx, stage, dock, ctxEl, trayEl, panelEl, sidesEl, peekEl, selSvg;
let doc = null, scratch = null, sctx = null;
let tool = TOOLSET.includes(O.current) ? O.current : 'brush', prevTool = 'brush', panel = null;
let need = false, visible = false, flat = false;
let cBelow = null, cAbove = null, cTemp = null, aboveOk = false, cachesOn = false;
let stroke = null, G = null, hover = null, checker = null;
let cloneSrc = null, cloneOff = null, arm = false;
let crop = null, cropAspect = 0, adjust = null, sel = null, guides = null, lastFill = null, picking = false;
const V = new View(() => req());
const layerBytes = () => (doc ? doc.w * doc.h * 4 : 0), A = () => doc.layers[doc.active];
const fire = (n) => root?.dispatchEvent(new Event(n));

/* ================= historial por mosaicos ================= */
const H = {
  u: [], r: [], bytes: 0, cur: null,
  begin(L, keepText) { this.cur = { k: 'pix', L, tiles: new Map(), bytes: 0, text: L.text, keepText }; },
  touch(L, x0, y0, x1, y1) {
    const c = this.cur, W = doc.w, Q = doc.h; if (!c || c.L !== L || x1 < 0 || y1 < 0 || x0 >= W || y0 >= Q) return;
    const a = clamp(Math.floor(x0 / TILE), 0, (W - 1) / TILE | 0), b = clamp(Math.floor(x1 / TILE), 0, (W - 1) / TILE | 0), d = clamp(Math.floor(y0 / TILE), 0, (Q - 1) / TILE | 0), e = clamp(Math.floor(y1 / TILE), 0, (Q - 1) / TILE | 0);
    for (let ty = d; ty <= e; ty++) for (let tx = a; tx <= b; tx++) { const key = ty * 4096 + tx; if (c.tiles.has(key)) continue; const x = tx * TILE, y = ty * TILE, im = L.ctx.getImageData(x, y, Math.min(TILE, W - x), Math.min(TILE, Q - y)); c.tiles.set(key, { x, y, d: im }); c.bytes += im.data.length; }
  },
  touchAll(L) { this.touch(L, 0, 0, doc.w - 1, doc.h - 1); },
  commit() { const c = this.cur; this.cur = null; if (!c || !c.tiles.size) return null; if (!c.keepText) c.L.text = null; this.push(c); return c; },
  cancel() { const c = this.cur; this.cur = null; if (c) for (const t of c.tiles.values()) c.L.ctx.putImageData(t.d, t.x, t.y); },
  push(rec) { this.r.forEach((x) => (this.bytes -= x.bytes || 0)); this.r = []; this.u.push(rec); this.bytes += rec.bytes || 0; while (this.u.length > 1 && (this.bytes > MEM.undoBudget || this.u.length > 60)) this.bytes -= this.u.shift().bytes || 0; fire('undo-change'); },
  op(undo, redo, bytes = 0) { this.push({ k: 'op', undo, redo, bytes }); },
  swap(rec) { const L = rec.L; if (!L.canvas) return; for (const t of rec.tiles.values()) { const now = L.ctx.getImageData(t.x, t.y, t.d.width, t.d.height); L.ctx.putImageData(t.d, t.x, t.y); t.d = now; } const t = L.text; L.text = rec.text; rec.text = t; touched(L); },
  async step(from, to, k) { const r = from.pop(); if (!r) return false; r.k === 'pix' ? this.swap(r) : await r[k](); to.push(r); fire('undo-change'); return true; },
  undo() { return this.step(this.u, this.r, 'undo'); }, redo() { return this.step(this.r, this.u, 'redo'); },
  clear() { this.u = []; this.r = []; this.bytes = 0; this.cur = null; fire('undo-change'); },
};
memHooks.push(() => H.bytes);
export const canUndo = () => !!doc && (H.u.length > 0 || !!adjust || !tfIdentity(A()?.tf)), canRedo = () => H.r.length > 0;

/* ================= capas ================= */
function newLayer(name, fill) {
  const c = mkCanvas(doc.w, doc.h, 'layer'), x = ctx2d(c); if (fill) { x.fillStyle = fill; x.fillRect(0, 0, doc.w, doc.h); }
  return { id: uid(), name, canvas: c, ctx: x, visible: true, opacity: 1, blend: 'source-over', lock: false, text: null, tf: null, rev: 1, savedRev: 0, blob: null, data: null };
}
const maxLayers = () => Math.max(1, Math.floor(MEM.layerBudget / layerBytes()) - 1);
function needRoom() { if (doc.layers.length < maxLayers()) return true; toast(`Llegaste al máximo de ${maxLayers()} capas para ${doc.w}×${doc.h}. Combina algunas o reduce la imagen.`, 4000); return false; }
function stash(L) { if (!L.canvas) return; L.data = L.ctx.getImageData(0, 0, doc.w, doc.h); freeCanvas(L.canvas); L.canvas = L.ctx = null; }
function unstash(L) { if (L.canvas) return; L.canvas = mkCanvas(doc.w, doc.h, 'layer'); L.ctx = ctx2d(L.canvas); if (L.data) L.ctx.putImageData(L.data, 0, 0); L.data = null; L.rev++; }
function structure() { doc.dirty = true; scheduleSave(); renderPanel('capas'); capture(); req(); }
function touched(L) { if (!L) return; L.rev++; doc.dirty = true; scheduleSave(); scheduleThumb(L); capture(); req(); }
function putAt(L, i) { doc.layers.splice(i, 0, L); doc.active = i; structure(); }
function takeOut(L) { const i = doc.layers.indexOf(L); doc.layers.splice(i, 1); doc.active = clamp(doc.active >= i ? doc.active - 1 : doc.active, 0, doc.layers.length - 1); structure(); }
function insertLayer(L, i) { putAt(L, i); H.op(() => { takeOut(L); stash(L); }, () => { unstash(L); putAt(L, i); }, layerBytes()); }
function addLayer(name = `Capa ${doc.layers.length + 1}`) { if (!needRoom()) return null; bakeAll(); const L = newLayer(name); insertLayer(L, doc.active + 1); return L; }
function duplicateLayer() { if (!needRoom()) return; bakeAll(); const S = A(), L = newLayer(S.name + ' copia'); L.ctx.drawImage(S.canvas, 0, 0); Object.assign(L, { opacity: S.opacity, blend: S.blend, text: S.text && { ...S.text } }); insertLayer(L, doc.active + 1); }
function deleteLayer(L = A()) {
  if (doc.layers.length === 1) return clearLayer();
  bakeAll(); const i = doc.layers.indexOf(L); takeOut(L); stash(L);
  H.op(() => { unstash(L); putAt(L, i); }, () => { takeOut(L); stash(L); }, layerBytes()); toast('Capa eliminada', 0, { label: 'Deshacer', run: undo });
}
function clearLayer() { const L = A(); L.tf = null; H.begin(L); H.touchAll(L); L.ctx.save(); clipSel(L.ctx); L.ctx.clearRect(0, 0, doc.w, doc.h); L.ctx.restore(); H.commit(); touched(L); }
function reorder(from, to) { if (from === to) return; const mv = (a, b) => { const [l] = doc.layers.splice(a, 1); doc.layers.splice(b, 0, l); doc.active = b; structure(); }; mv(from, to); H.op(() => mv(to, from), () => mv(from, to)); }
function mergeDown() {
  const i = doc.active; if (!i) return toast('No hay una capa debajo'); bakeAll();
  const U = doc.layers[i], D = doc.layers[i - 1]; H.begin(D); H.touchAll(D);
  if (U.visible) { const x = D.ctx; x.save(); x.globalAlpha = U.opacity; x.globalCompositeOperation = U.blend; x.drawImage(U.canvas, 0, 0); x.restore(); }
  const pix = H.cur; H.cur = null; D.text = null; takeOut(U); stash(U); touched(D);
  H.op(() => { H.swap(pix); unstash(U); putAt(U, i); }, () => { H.swap(pix); takeOut(U); stash(U); }, layerBytes() + pix.bytes);
}
function setProp(L, key, val, record = true, old = L[key]) { const put = (v) => { L[key] = v; doc.dirty = true; scheduleSave(); req(); }; put(val); if (record && old !== val) { H.op(() => { put(old); renderPanel('capas'); }, () => { put(val); renderPanel('capas'); }); capture(); } }

/* ================= documento ================= */
export const hasDoc = () => !!doc;
function allocScratch() { freeCanvas(scratch); scratch = mkCanvas(doc.w, doc.h, 'scratch'); sctx = ctx2d(scratch); flat = false; }
export function fitDims(w, q) { const k = Math.min(1, Math.sqrt(MEM.maxPixels / (w * q)), MEM.maxSide / Math.max(w, q)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(q * k)), k < 1]; }
function dropDoc() { if (!doc) return; G?.abort(); endAdjust(false); for (const L of doc.layers) freeCanvas(L.canvas); freeCanvas(scratch); scratch = sctx = null; freeViewCaches(); doc = null; H.clear(); stroke = crop = cloneSrc = cloneOff = sel = lastFill = null; arm = picking = false; setPanel(null); }
export async function closeDoc() { if (!doc) return; await saveProject(); dropDoc(); renderAll(); }
async function startDoc(w, q, name) { await closeDoc(); [w, q] = fitDims(w, q); doc = { id: uid(), name: name || 'Sin título', w, h: q, layers: [], active: 0, created: Date.now(), dirty: true }; allocScratch(); }
export async function newDoc(w, q, bg = '#ffffff', name) { await startDoc(w, q, name); doc.layers.push(newLayer('Fondo', bg === 'transparent' ? null : bg)); if (bg !== 'transparent') doc.layers.push(newLayer('Capa 1')); doc.active = doc.layers.length - 1; afterOpen(); }
export async function newFromPhoto(file) {
  const f = file || (await pickFiles('image/*'))[0]; if (!f) return false; const done = busy('Abriendo la foto…');
  try {
    const { canvas, origW, origH, scaled } = await loadImage(f); await startDoc(canvas.width, canvas.height, cleanName(f.name.replace(/\.[^.]+$/, ''), 'Foto'));
    const L = newLayer('Foto'); L.ctx.drawImage(canvas, 0, 0); freeCanvas(canvas); doc.layers.push(L); afterOpen(); if (scaled) toast(`Foto reducida de ${origW}×${origH} a ${doc.w}×${doc.h} para que el iPad responda fluido`, 4200); return true;
  } catch (e) { console.error(e); toast('No se pudo abrir esa imagen. Prueba con JPG, PNG o HEIC.', 3600); return false; } finally { done(); }
}
function afterOpen() { H.clear(); renderAll(); fit(0); TL.open(doc.id); capture(); scheduleSave(); }
export async function importLayers() { for (const f of await pickFiles('image/*', true)) { const done = busy('Importando…'); try { const { canvas } = await loadImage(f); await placeCanvas(canvas, cleanName(f.name.replace(/\.[^.]+$/, ''))); freeCanvas(canvas); } catch (e) { console.error(e); toast('No se pudo importar ' + f.name); } finally { done(); } } if (doc) setTool('move'); }
// Coloca un canvas como capa nueva, encajado y centrado (también lo usa Firmas)
export async function placeCanvas(c, name = 'Imagen') {
  if (!doc) { await startDoc(c.width, c.height, name); doc.layers.push(newLayer(name)); afterOpen(); } else if (!addLayer(name)) return false;
  const L = A(), k = Math.min(1, doc.w / c.width, doc.h / c.height), w = c.width * k, q = c.height * k; L.ctx.imageSmoothingQuality = 'high'; L.ctx.drawImage(c, (doc.w - w) / 2, (doc.h - q) / 2, w, q); touched(L); renderPanel('capas'); return true;
}

/* ================= vista y render ================= */
const req = () => { if (!need) { need = true; requestAnimationFrame(render); } };
let pendingFit = false, lastW = 0, lastH = 0;
function workArea() {
  const r = stage.getBoundingClientRect(), side = r.width > 700 ? 58 : 0, pan = panel && (r.width >= 900 || (panel === 'ajustar' && r.width >= 700)) ? 318 : 0, left = settings.hand === 'left';
  return { x: left ? pan : side, y: 0, w: r.width - side - pan, h: r.height - trayEl.offsetHeight - (tool === 'crop' ? 62 : 0) };
}
export function fit(ms = 260) { if (!doc) return; const r = stage.getBoundingClientRect(); if (r.width < 40) { pendingFit = true; return; } pendingFit = false; V.to(V.fitBox(doc.w, doc.h, workArea(), 22), ms); V.fitted = true; }
function actual() { const r = stage.getBoundingClientRect(), p = { x: r.width / 2, y: r.height / 2 }, a = V.toDoc(p.x, p.y), s = 1 / DPR, t = V.get(); const v2 = new View(() => {}); Object.assign(v2, t, { s, r: 0 }); v2.pin(a, p); V.fitted = false; V.to(v2.get()); }
function resize() {
  const r = stage.getBoundingClientRect(), w = Math.round(r.width * DPR), q = Math.round(r.height * DPR); if (r.width < 40 || r.height < 40) return;
  if (cv.width !== w || cv.height !== q) { cv.width = w; cv.height = q; freeViewCaches(); if (stroke) G.abort(); const turned = Math.abs(r.width - lastW) > 60 || Math.abs(r.height - lastH) > 60; lastW = r.width; lastH = r.height; if (doc && (V.fitted || pendingFit || turned)) fit(0); render(); }
}
function freeViewCaches() { [cBelow, cAbove, cTemp].forEach(freeCanvas); cBelow = cAbove = cTemp = null; cachesOn = false; }
function viewCanvas(c) { if (!c || c.width !== cv.width || c.height !== cv.height) { freeCanvas(c); c = mkCanvas(cv.width, cv.height, 'view'); } return c; }
function applyTf(x, t) { x.translate(t.cx + t.dx, t.cy + t.dy); x.rotate(t.r * Math.PI / 180); x.scale(t.s * t.fx, t.s * t.fy); x.translate(-t.cx, -t.cy); }
const reset = (x) => { x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; };
function clipSel(x) { if (sel) x.clip(sel.path, 'evenodd'); }
function drawBg(x) {
  reset(x); x.fillStyle = settings.surround; x.fillRect(0, 0, x.canvas.width, x.canvas.height);
  if (!checker) { const t = mkCanvas(20, 20, 'ui'), y = ctx2d(t); y.fillStyle = '#fff'; y.fillRect(0, 0, 20, 20); y.fillStyle = '#dcdcdc'; y.fillRect(0, 0, 10, 10); y.fillRect(10, 10, 10, 10); checker = x.createPattern(t, 'repeat'); }
  V.apply(x, DPR); x.beginPath(); x.rect(0, 0, doc.w, doc.h); reset(x); x.fillStyle = checker; x.fill();
}
function drawLayer(x, L) {
  if (!L.visible || !L.canvas) return; x.save(); V.apply(x, DPR); x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend; x.imageSmoothingEnabled = V.s * DPR < 4 || !!L.tf; x.imageSmoothingQuality = 'low';
  if (L.tf) { x.beginPath(); x.rect(0, 0, doc.w, doc.h); x.clip(); applyTf(x, L.tf); }
  if (L._pv && sel) { x.drawImage(L.canvas, 0, 0); clipSel(x); x.drawImage(L._pv, 0, 0, doc.w, doc.h); } else x.drawImage(L._pv || L.canvas, 0, 0, doc.w, doc.h);
  x.restore();
}
function buildCaches() {
  cBelow = viewCanvas(cBelow); const b = ctx2d(cBelow); drawBg(b); for (let i = 0; i < doc.active; i++) drawLayer(b, doc.layers[i]);
  const up = doc.layers.slice(doc.active + 1).filter((L) => L.visible); aboveOk = up.every((L) => L.blend === 'source-over');
  if (up.length && aboveOk) { cAbove = viewCanvas(cAbove); const a = ctx2d(cAbove); reset(a); a.clearRect(0, 0, cAbove.width, cAbove.height); up.forEach((L) => drawLayer(a, L)); } else { freeCanvas(cAbove); cAbove = null; }
  cachesOn = true;
}
// Al mover la hoja se compone una sola imagen: la fluidez no depende de cuántas capas tengas
function flatOn() { if (!doc || flat || stroke || adjust || doc.layers.some((L) => L.tf && !tfIdentity(L.tf))) return; flatten(sctx, null); flat = true; }
function flatOff() { if (!flat) return; flat = false; sctx?.clearRect(0, 0, doc.w, doc.h); req(); }
function render() {
  need = false; if (!visible || !cv.width) return; const x = cx; reset(x);
  if (!doc || !doc.layers.length) { x.fillStyle = settings.surround; x.fillRect(0, 0, cv.width, cv.height); return; }
  if (flat) { drawBg(x); V.apply(x, DPR); x.imageSmoothingEnabled = V.s * DPR < 4; x.drawImage(scratch, 0, 0); drawOverlay(x); return; }
  const n = doc.layers.length, ai = doc.active;
  if (cachesOn) x.drawImage(cBelow, 0, 0); else { drawBg(x); for (let i = 0; i < ai; i++) drawLayer(x, doc.layers[i]); }
  drawActive(x, A()); reset(x);
  if (cachesOn && aboveOk) { if (cAbove) x.drawImage(cAbove, 0, 0); } else for (let i = ai + 1; i < n; i++) drawLayer(x, doc.layers[i]);
  drawOverlay(x);
}
function drawActive(x, L) {
  const s = stroke, b = s?.live && s.box(); if (!b || !L.visible) return drawLayer(x, L);
  const put = (y) => { clipSel(y); y.imageSmoothingEnabled = V.s * DPR < 4; y.drawImage(scratch, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h); };
  if (s.tool === 'eraser' || L.lock) { // capa − goma (o pintura solo sobre lo ya pintado) en un temporal de pantalla
    cTemp = viewCanvas(cTemp); const t = ctx2d(cTemp); reset(t); t.clearRect(0, 0, cTemp.width, cTemp.height); t.save(); V.apply(t, DPR); t.imageSmoothingEnabled = V.s * DPR < 4; t.drawImage(L.canvas, 0, 0);
    t.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-atop'; t.globalAlpha = s.op; put(t); t.restore();
    x.save(); reset(x); x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend; x.drawImage(cTemp, 0, 0); x.restore(); return;
  }
  drawLayer(x, L); x.save(); V.apply(x, DPR); x.globalAlpha = L.opacity * s.op; x.globalCompositeOperation = L.blend !== 'source-over' ? L.blend : s.blend || 'source-over'; put(x); x.restore();
}
function drawOverlay(x) {
  const px = 1 / V.s; x.save(); reset(x); V.apply(x, DPR);
  if (O.sym !== 'off' && ['brush', 'eraser'].includes(tool)) {
    x.lineWidth = px; x.strokeStyle = '#22b8cf80'; const c = doc.w / 2, d = doc.h / 2, R = Math.hypot(c, d); x.save(); x.beginPath(); x.rect(0, 0, doc.w, doc.h); x.clip(); x.beginPath();
    if (O.sym === 'v' || O.sym === 'q') { x.moveTo(c, 0); x.lineTo(c, doc.h); } if (O.sym === 'h' || O.sym === 'q') { x.moveTo(0, d); x.lineTo(doc.w, d); }
    if (O.sym[0] === 'r') { const n = +O.sym.slice(1); for (let i = 0; i < n; i++) { const a = i * 2 * Math.PI / n - Math.PI / 2; x.moveTo(c, d); x.lineTo(c + Math.cos(a) * R, d + Math.sin(a) * R); } } x.stroke(); x.restore();
  }
  const cross = (p, col) => { const r = 11 * px; x.beginPath(); x.moveTo(p.x - r, p.y); x.lineTo(p.x + r, p.y); x.moveTo(p.x, p.y - r); x.lineTo(p.x, p.y + r); x.lineWidth = 3.5 * px; x.strokeStyle = '#000a'; x.stroke(); x.lineWidth = 1.5 * px; x.strokeStyle = col; x.stroke(); x.beginPath(); x.arc(p.x, p.y, r * 0.62, 0, 7); x.stroke(); };
  if (cloneSrc && (tool === 'clone' || (tool === 'heal' && O.heal.mode !== 'auto'))) cross(stroke?.lx != null && !stroke.fixed && cloneOff ? { x: stroke.lx + cloneOff.x, y: stroke.ly + cloneOff.y } : cloneSrc, stroke ? '#22b8cf' : '#f59e0b');
  const sz = toolSize(); if (hover && !stroke && sz && !arm) { x.lineWidth = px; x.strokeStyle = '#000a'; x.beginPath(); x.arc(hover.x, hover.y, sz / 2, 0, 7); x.stroke(); x.strokeStyle = '#fffc'; x.beginPath(); x.arc(hover.x, hover.y, sz / 2 + px, 0, 7); x.stroke(); }
  if (guides) { x.strokeStyle = '#22b8cf'; x.lineWidth = px; x.beginPath(); if (guides.x != null) { x.moveTo(guides.x, -1e4); x.lineTo(guides.x, 1e4); } if (guides.y != null) { x.moveTo(-1e4, guides.y); x.lineTo(1e4, guides.y); } x.stroke(); }
  if (tool === 'move' && A()?.tf) {
    const q = tfHandles(A().tf); x.lineWidth = 1.5 * px; x.strokeStyle = '#22b8cf'; x.beginPath(); q.c.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))); x.closePath(); x.moveTo(q.top.x, q.top.y); x.lineTo(q.rot.x, q.rot.y); x.stroke();
    x.fillStyle = '#fff'; for (const p of [...q.c, q.rot]) { x.beginPath(); x.arc(p.x, p.y, 7 * px, 0, 7); x.fill(); x.stroke(); }
  }
  if (tool === 'crop' && crop) {
    x.fillStyle = '#000000a6'; x.beginPath(); x.rect(0, 0, doc.w, doc.h); x.rect(crop.x, crop.y, crop.w, crop.h); x.fill('evenodd'); const c = crop, l = Math.min(26 * px, c.w / 3, c.h / 3);
    x.strokeStyle = '#ffffff59'; x.lineWidth = px; x.beginPath(); for (let i = 1; i < 3; i++) { x.moveTo(c.x + c.w * i / 3, c.y); x.lineTo(c.x + c.w * i / 3, c.y + c.h); x.moveTo(c.x, c.y + c.h * i / 3); x.lineTo(c.x + c.w, c.y + c.h * i / 3); } x.stroke(); x.strokeStyle = '#fff'; x.strokeRect(c.x, c.y, c.w, c.h);
    x.lineWidth = 4 * px; x.beginPath(); for (const [a, b, i, j] of [[c.x, c.y, 1, 1], [c.x + c.w, c.y, -1, 1], [c.x, c.y + c.h, 1, -1], [c.x + c.w, c.y + c.h, -1, -1]]) { x.moveTo(a + l * i, b); x.lineTo(a, b); x.lineTo(a, b + l * j); } x.stroke();
  }
  if (stroke?.tool === 'select' && stroke.pts.length > 1) { x.beginPath(); selShape(x, stroke); x.lineWidth = 2.5 * px; x.strokeStyle = '#000a'; x.stroke(); x.lineWidth = 1.2 * px; x.strokeStyle = '#fff'; x.stroke(); }
  x.restore();
  selSvg.style.display = sel ? '' : 'none'; if (sel) { const c = Math.cos(V.r) * V.s, s = Math.sin(V.r) * V.s; selSvg.firstChild.setAttribute('transform', `matrix(${c} ${s} ${-s} ${c} ${V.ox} ${V.oy})`); }
}
function flatten(x, bg, to = null) {
  x.save(); reset(x); x.clearRect(0, 0, x.canvas.width, x.canvas.height); if (to) x.scale(to, to); if (bg) { x.fillStyle = bg; x.fillRect(0, 0, doc.w, doc.h); }
  for (const L of doc.layers) { if (!L.visible || !L.canvas) continue; x.save(); x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend; if (L.tf) { x.beginPath(); x.rect(0, 0, doc.w, doc.h); x.clip(); applyTf(x, L.tf); } x.drawImage(L.canvas, 0, 0); x.restore(); } x.restore();
}

/* ================= herramientas ================= */
const brushId = () => (tool === 'eraser' ? O.fam.goma : O.brushId);
const toolSize = () => (tool === 'brush' || tool === 'eraser' ? bset(brushId()).size : O[tool]?.size);
function setToolSize(v) { if (tool === 'brush' || tool === 'eraser') bset(brushId()).size = v; else if (O[tool]?.size) O[tool].size = v; saveSettings(); }
function down(e, p) {
  flatOff(); if (stroke) return;
  if (picking) { stroke = { tool: 'picker' }; loupe(p, e.clientX, e.clientY); return; }
  if (arm) { cloneSrc = p; cloneOff = null; arm = false; renderCtx(); toast('Origen fijado'); req(); return; }
  const L = A(); if (!L.visible && !['select', 'crop'].includes(tool)) { toast('Esta capa está oculta', 0, { label: 'Mostrar', run: () => { setProp(L, 'visible', true); renderPanel('capas'); } }); return; }
  ({ brush: startPaint, eraser: startPaint, clone: startDab, heal: startDab, blur: startDab, smudge: startDab, move: startMove, crop: startCrop, select: startSelect, fill: startTap, text: startTap })[tool](e, p);
}
function move(e, p) {
  const s = stroke; if (!s) return;
  switch (s.tool) {
    case 'brush': case 'eraser': if (!s.eng.ended) { s.eng.add(penPoint(e, p)); if (s.raw) { s.raw.push({ x: p.x, y: p.y, p: e.pointerType === 'pen' ? e.pressure || 0.4 : 0.6 }); hold(s, p); } } break;
    case 'clone': case 'heal': case 'blur': case 'smudge': dabTo(p); break;
    case 'move': moveMove(p, e); break; case 'crop': moveCrop(p); break; case 'select': moveSelect(p); break; case 'picker': loupe(p, e.clientX, e.clientY); break;
  }
  req();
}
function up(e, p) {
  const s = stroke; if (!s) return; clearTimeout(s.hold);
  switch (s.tool) {
    case 'brush': case 'eraser': s.eng.end(); s.eng.settle(); commitScratch(); break;
    case 'clone': if (s.merged) { freeCanvas(s.merged); s.merged = null; } commitScratch(); break;
    case 'heal': finishHeal(); break;
    case 'blur': case 'smudge': H.commit(); touched(A()); break;
    case 'move': guides = null; renderCtx(); fire('undo-change'); break;
    case 'crop': if (crop && (crop.w * V.s < 14 || crop.h * V.s < 14)) crop = { x: 0, y: 0, w: doc.w, h: doc.h }; renderCtx(); break;
    case 'select': endSelect(p); break;
    case 'picker': endLoupe(true); break;
    case 'fill': if (Math.hypot(p.x - s.p0.x, p.y - s.p0.y) * V.s < 14) fillAt(s.p0); break;
    case 'text': if (Math.hypot(p.x - s.p0.x, p.y - s.p0.y) * V.s < 14) { stroke = null; textAt(s.p0); return; } break;
  }
  stroke = null; cachesOn = false; req();
}
function cancel() {
  const s = stroke; if (!s) return; clearTimeout(s.hold); if (s.live) wipe(s); if (s.merged) freeCanvas(s.merged); if (H.cur) H.cancel();
  if (s.tool === 'move' && A().tf) Object.assign(A().tf, s.t0); if (s.tool === 'crop') crop = s.c0; if (s.tool === 'picker') endLoupe(false);
  guides = null; stroke = null; cachesOn = false; req();
}
const wipe = (s) => { const b = s.box(); if (b) sctx.clearRect(b.x - 1, b.y - 1, b.w + 2, b.h + 2); };
function startTap(e, p) { stroke = { tool, p0: p }; }

/* --- pincel y goma --- */
function startPaint(e, p) {
  bake(A()); const id = brushId(), b = bset(id), make = () => new Stroke(sctx, id, { size: b.size, color: tool === 'eraser' ? '#000000' : O.color, W: doc.w, H: doc.h, sym: symTransforms(O.sym, doc.w, doc.h), seed: (Math.random() * 1e9) | 0, stab: O.stab });
  stroke = { tool, id, live: true, eng: make(), make, op: b.op * (BRUSHES[id].op ?? 1), blend: BRUSHES[id].blend, box() { return this.eng.bounds(); }, raw: tool === 'brush' && settings.shapes !== false ? [{ x: p.x, y: p.y, p: 0.5 }] : null };
  stroke.eng.add(penPoint(e, p)); buildCaches(); req();
}
// mantener quieto al final del trazo → forma perfecta
function hold(s, p) {
  if (s.at && Math.hypot(p.x - s.at.x, p.y - s.at.y) * V.s < 4) return; s.at = p; clearTimeout(s.hold); if (s.raw.length < 8) return;
  s.hold = setTimeout(() => { if (stroke !== s) return; const f = recognize(s.raw); if (!f) return; wipe(s); s.eng = s.make(); f.pts.forEach((q, i) => s.eng.add({ ...q, p: Math.max(0.45, q.p), pen: true, t: i * 34 })); s.eng.end(); toast(f.name, 900); req(); }, 520);
}
function commitScratch() {
  const s = stroke, L = A(), b = s.box(); if (!b) return; H.begin(L); H.touch(L, b.x, b.y, b.x + b.w - 1, b.y + b.h - 1);
  const x = L.ctx; x.save(); clipSel(x); x.globalAlpha = s.op; x.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : L.lock ? 'source-atop' : s.blend || 'source-over'; x.drawImage(scratch, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h); x.restore();
  wipe(s); H.commit(); touched(L); if (s.tool === 'brush') pushRecent(O.color);
}

/* --- tampón, corrector, desenfocar y difumino --- */
let tipC = { k: '', c: null }, d1 = null, d2 = null, d3 = null;
function tip(S, hard) { const k = S + ':' + hard.toFixed(2); if (tipC.k === k) return tipC.c; freeCanvas(tipC.c); const c = mkCanvas(S, S, 'tool'), x = ctx2d(c), r = S / 2, g = x.createRadialGradient(r, r, Math.max(0, Math.min(r * hard, r - 1)), r, r, r); g.addColorStop(0, '#000'); g.addColorStop(0.5, '#0000007a'); g.addColorStop(1, '#0000'); x.fillStyle = g; x.fillRect(0, 0, S, S); tipC = { k, c }; return c; }
function dabCanvases(S) { if (d1?.width !== S) { [d1, d2, d3].forEach(freeCanvas); d1 = mkCanvas(S, S, 'tool'); d2 = mkCanvas(S, S, 'tool'); d3 = mkCanvas(S, S, 'tool'); } }
function startDab(e, p) {
  const L = A(), o = O[tool], S = Math.max(2, Math.ceil(o.size)); bake(L); const auto = tool === 'heal' && o.mode === 'auto';
  if ((tool === 'clone' || (tool === 'heal' && !auto)) && !cloneSrc) { arm = true; renderCtx(); toast('Toca primero el punto que quieres copiar', 3000); return; }
  dabCanvases(S); const s = stroke = { tool, lx: p.x, ly: p.y, S, r: S / 2, auto, sp: Math.max(1, o.size * (tool === 'smudge' ? 0.07 : 0.13)), src: L.canvas, op: auto ? 0.45 : tool === 'clone' ? o.opacity : 1, bb: null };
  s.box = () => { if (!s.bb) return null; const x = clamp(Math.floor(s.bb[0]), 0, doc.w), y = clamp(Math.floor(s.bb[1]), 0, doc.h), a = clamp(Math.ceil(s.bb[2]), 0, doc.w), b = clamp(Math.ceil(s.bb[3]), 0, doc.h); return a > x && b > y ? { x, y, w: a - x, h: b - y } : null; };
  if (tool === 'clone' || tool === 'heal') { s.live = true; if (!auto) { cloneOff ||= { x: cloneSrc.x - p.x, y: cloneSrc.y - p.y }; s.fixed = o.mode === 'fixed'; } if (tool === 'clone' && o.merged) { s.merged = mkCanvas(doc.w, doc.h, 'tmp'); flatten(ctx2d(s.merged), null); s.src = s.merged; } }
  else H.begin(L);
  if (tool === 'smudge') { const c = ctx2d(d3); reset(c); c.clearRect(0, 0, S, S); c.drawImage(L.canvas, p.x - S / 2, p.y - S / 2, S, S, 0, 0, S, S); }
  buildCaches(); dab(p.x, p.y); s.rem = s.sp; req();
}
function dabTo(p) { const s = stroke, x0 = s.lx, y0 = s.ly, D = Math.hypot(p.x - x0, p.y - y0); let t = s.rem; while (t <= D) { const k = t / D; dab(x0 + (p.x - x0) * k, y0 + (p.y - y0) * k); t += s.sp; } s.rem = t - D; s.lx = p.x; s.ly = p.y; }
function dab(x, y) {
  const s = stroke, L = A(), o = O[s.tool], S = s.S, X = Math.round(x - s.r), Y = Math.round(y - s.r), m = tip(S, o.hardness ?? 0.3), d = ctx2d(d1);
  if (s.live) {
    s.bb = s.bb ? [Math.min(s.bb[0], X), Math.min(s.bb[1], Y), Math.max(s.bb[2], X + S), Math.max(s.bb[3], Y + S)] : [X, Y, X + S, Y + S]; reset(d); d.clearRect(0, 0, S, S);
    if (s.auto) { d.fillStyle = '#ffffff'; d.fillRect(0, 0, S, S); } else d.drawImage(s.src, Math.round((s.fixed ? cloneSrc.x : x + cloneOff.x) - s.r), Math.round((s.fixed ? cloneSrc.y : y + cloneOff.y) - s.r), S, S, 0, 0, S, S);
    d.globalCompositeOperation = 'destination-in'; d.drawImage(m, 0, 0); sctx.drawImage(d1, X, Y); return;
  }
  H.touch(L, X, Y, X + S, Y + S); reset(d); d.clearRect(0, 0, S, S); const x2 = L.ctx, put = (a) => { d.globalCompositeOperation = 'destination-in'; d.drawImage(m, 0, 0); x2.save(); clipSel(x2); x2.globalAlpha = a; if (L.lock) x2.globalCompositeOperation = 'source-atop'; x2.drawImage(d1, X, Y); x2.restore(); };
  if (s.tool === 'blur') { const q = Math.max(2, Math.round(S / (2 + o.strength * 8))), b = ctx2d(d2); reset(b); b.clearRect(0, 0, S, S); b.imageSmoothingQuality = 'high'; b.drawImage(L.canvas, X, Y, S, S, 0, 0, q, q); d.imageSmoothingQuality = 'high'; d.drawImage(d2, 0, 0, q, q, 0, 0, S, S); put(0.22 + o.strength * 0.4); }
  else { d.drawImage(d3, 0, 0); put(clamp(o.strength, 0.05, 0.96)); const c = ctx2d(d3); c.globalAlpha = 1 - o.strength * 0.92; c.drawImage(L.canvas, X, Y, S, S, 0, 0, S, S); c.globalAlpha = 1; }
}
// Corrector: al soltar busca la textura que mejor encaja (o usa tu origen) y la funde con el borde
function finishHeal() {
  const s = stroke, L = A(), b = s.box(); if (!b) return; const P = 10, x0 = Math.max(0, b.x - P), y0 = Math.max(0, b.y - P), w = Math.min(doc.w, b.x + b.w + P) - x0, q = Math.min(doc.h, b.y + b.h + P) - y0;
  const mk = sctx.getImageData(x0, y0, w, q), mask = new Uint8Array(w * q); for (let i = 0; i < mask.length; i++) mask[i] = mk.data[i * 4 + 3]; wipe(s);
  const dst = L.ctx.getImageData(x0, y0, w, q); let src = null, inner = false;
  if (s.auto) {
    const e = clamp(Math.max(w, q) * 1.5, 70, 460) | 0, a = Math.max(0, x0 - e), c = Math.max(0, y0 - e), W = Math.min(doc.w, x0 + w + e) - a, Q = Math.min(doc.h, y0 + q + e) - c, win = L.ctx.getImageData(a, c, W, Q), m2 = new Uint8Array(W * Q);
    for (let y = 0; y < q; y++) m2.set(mask.subarray(y * w, y * w + w), (y + y0 - c) * W + x0 - a); const o = findPatch(win.data, W, Q, m2); if (!o) { toast('No hay textura parecida cerca. Usa el modo Con origen.', 3200); return; }
    src = new Uint8ClampedArray(w * q * 4); for (let y = 0; y < q; y++) { const v = y + y0 - c + o.dy; if (v < 0 || v >= Q) continue; for (let x = 0; x < w; x++) { const u = x + x0 - a + o.dx; if (u < 0 || u >= W) continue; const i = (y * w + x) * 4, j = (v * W + u) * 4; src[i] = win.data[j]; src[i + 1] = win.data[j + 1]; src[i + 2] = win.data[j + 2]; src[i + 3] = win.data[j + 3]; } }
  } else if (s.fixed) { src = mk.data; inner = true; } else src = L.ctx.getImageData(x0 + Math.round(cloneOff.x), y0 + Math.round(cloneOff.y), w, q).data;
  seamless(dst.data, src, mask, w, q, inner); const t = mkCanvas(w, q, 'tmp'); ctx2d(t).putImageData(dst, 0, 0);
  H.begin(L); H.touch(L, x0, y0, x0 + w - 1, y0 + q - 1); L.ctx.save(); clipSel(L.ctx); L.ctx.drawImage(t, x0, y0); L.ctx.restore(); freeCanvas(t); H.commit(); touched(L);
}

/* --- cuentagotas con lupa (mantén un dedo quieto) --- */
let lpEl = null, lpCol = null; 
function patch(p, n) { const c = mkCanvas(n, n, 'tmp'), x = ctx2d(c); x.fillStyle = '#fff'; x.fillRect(0, 0, n, n); const a = Math.floor(p.x) - (n >> 1), b = Math.floor(p.y) - (n >> 1); for (const L of doc.layers) { if (!L.visible || !L.canvas) continue; x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend; x.drawImage(L.canvas, -a, -b); } return c; }
function loupe(p, X, Y) {
  p = { x: clamp(p.x, 0, doc.w - 1), y: clamp(p.y, 0, doc.h - 1) }; const n = 9, c = patch(p, n), d = ctx2d(c).getImageData(n >> 1, n >> 1, 1, 1).data; lpCol = rgb2hex(d[0], d[1], d[2]);
  if (!lpEl) { lpEl = h('div', { class: 'loupe' }, h('canvas', { width: n, height: n })); document.body.append(lpEl); } const y = lpEl.firstChild.getContext('2d'); y.imageSmoothingEnabled = false; y.drawImage(c, 0, 0); freeCanvas(c);
  lpEl.style.left = X + 'px'; lpEl.style.top = Math.max(176, Y) + 'px'; lpEl.style.borderColor = `${lpCol} ${lpCol} ${O.color} ${O.color}`;
}
function endLoupe(ok) { lpEl?.remove(); lpEl = null; picking = false; if (ok && lpCol) { setColor(lpCol, true); toast('Color ' + lpCol, 900); } renderCtx(); }

/* --- relleno --- */
function fillAt(p, color = O.color) {
  const L = A(); if (p.x < 0 || p.y < 0 || p.x >= doc.w || p.y >= doc.h) return; bake(L); const o = O.fill, W = doc.w, Q = doc.h; let src;
  if (o.merged && !o.erase) { flatten(sctx, null); src = sctx.getImageData(0, 0, W, Q); sctx.clearRect(0, 0, W, Q); } else src = L.ctx.getImageData(0, 0, W, Q);
  const m = IP.floodMask(src.data, W, Q, p.x, p.y, o.tol, o.contiguous); src = null; if (!m.count) return;
  const ex = o.expand | 0, x0 = clamp(m.x0 - ex, 0, W - 1), y0 = clamp(m.y0 - ex, 0, Q - 1), w = clamp(m.x1 + ex, 0, W - 1) - x0 + 1, q = clamp(m.y1 + ex, 0, Q - 1) - y0 + 1; let sub = new Uint8ClampedArray(w * q);
  for (let y = 0; y < q; y++) for (let x = 0; x < w; x++) sub[y * w + x] = m.mask[(y0 + y) * W + x0 + x] ? 255 : 0; if (ex) sub = IP.morph(sub, w, q, ex, true);
  const t = mkCanvas(w, q, 'tmp'), tx = ctx2d(t), im = tx.createImageData(w, q), [r, g, b] = hex2rgb(color); for (let i = 0; i < sub.length; i++) { if (!sub[i]) continue; const k = i * 4; im.data[k] = r; im.data[k + 1] = g; im.data[k + 2] = b; im.data[k + 3] = 255; } tx.putImageData(im, 0, 0);
  H.begin(L); H.touch(L, x0, y0, x0 + w - 1, y0 + q - 1); const x = L.ctx; x.save(); clipSel(x); x.globalCompositeOperation = o.erase ? 'destination-out' : L.lock ? 'source-atop' : 'source-over'; x.drawImage(t, x0, y0); x.restore(); freeCanvas(t);
  lastFill = { rec: H.commit(), p, color }; touched(L); pushRecent(color);
}
async function refill() { const f = lastFill; if (!f || H.u.at(-1) !== f.rec) return; await H.undo(); H.r.pop(); fillAt(f.p, f.color); }

/* --- selección --- */
function selShape(x, s) { const a = s.pts[0], b = s.pts.at(-1); if (s.mode === 'lasso') { x.moveTo(a.x, a.y); for (const p of s.pts) x.lineTo(p.x, p.y); x.closePath(); } else { const X = Math.min(a.x, b.x), Y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), q = Math.abs(a.y - b.y); if (s.mode === 'rect') x.rect(X, Y, w, q); else x.ellipse(X + w / 2, Y + q / 2, w / 2, q / 2, 0, 0, 7); } }
function setSel(d, bb) { sel = d ? { d, path: new Path2D(d), bb } : null; selSvg.innerHTML = sel ? `<g><path class="a" d="${d}"/><path class="b" d="${d}"/></g>` : ''; renderCtx(); req(); }
function startSelect(e, p) { stroke = { tool: 'select', mode: O.select.mode, pts: [p] }; }
function moveSelect(p) { const s = stroke; if (s.mode === 'wand') return; const l = s.pts.at(-1); if (Math.hypot(p.x - l.x, p.y - l.y) * V.s < 1.5) return; if (s.mode === 'lasso') s.pts.push(p); else s.pts = [s.pts[0], p]; }
function endSelect(p) {
  const s = stroke, f = (v) => Math.round(v * 10) / 10; if (s.mode === 'wand') return wand(s.pts[0]); if (s.pts.length < 2 || Math.hypot(s.pts[0].x - p.x, s.pts[0].y - p.y) * V.s < 6 && s.pts.length < 6) return setSel(null);
  const xs = s.pts.map((q) => q.x), ys = s.pts.map((q) => q.y), X = Math.min(...xs), Y = Math.min(...ys), W = Math.max(...xs) - X, Q = Math.max(...ys) - Y; let d;
  if (s.mode === 'lasso') d = 'M' + s.pts.map((q) => f(q.x) + ' ' + f(q.y)).join('L') + 'Z'; else if (s.mode === 'rect') d = `M${f(X)} ${f(Y)}h${f(W)}v${f(Q)}h${-f(W)}Z`; else d = `M${f(X)} ${f(Y + Q / 2)}a${f(W / 2)} ${f(Q / 2)} 0 1 0 ${f(W)} 0a${f(W / 2)} ${f(Q / 2)} 0 1 0 ${-f(W)} 0Z`; setSel(d, { x: X, y: Y, w: W, h: Q });
}
function wand(p) {
  const k = Math.min(1, 1100 / Math.max(doc.w, doc.h)), w = Math.max(1, Math.round(doc.w * k)), q = Math.max(1, Math.round(doc.h * k)), c = mkCanvas(w, q, 'tmp'), x = ctx2d(c); flatten(x, null, k); const im = x.getImageData(0, 0, w, q); freeCanvas(c);
  const m = IP.floodMask(im.data, w, q, p.x * k, p.y * k, O.select.tol, true); if (!m.count) return setSel(null); let a = new Uint8ClampedArray(m.mask.length); for (let i = 0; i < a.length; i++) a[i] = m.mask[i] ? 255 : 0; a = IP.morph(IP.morph(a, w, q, 2, true), w, q, 1, false);
  const d = maskPath(a, w, q).replace(/\d+/g, (n) => Math.round(n / k * 10) / 10); setSel(d, { x: m.x0 / k, y: m.y0 / k, w: (m.x1 - m.x0) / k, h: (m.y1 - m.y0) / k });
}
const invertSel = () => sel && setSel(`M0 0H${doc.w}V${doc.h}H0Z` + sel.d, { x: 0, y: 0, w: doc.w, h: doc.h });
function selToLayer(cut) {
  if (!needRoom()) return; bakeAll(); const S = A(), L = newLayer(S.name + (cut ? ' (corte)' : ' (copia)')), i = doc.active + 1; L.ctx.save(); clipSel(L.ctx); L.ctx.drawImage(S.canvas, 0, 0); L.ctx.restore(); let pix = null;
  if (cut) { H.begin(S); H.touch(S, sel.bb.x, sel.bb.y, sel.bb.x + sel.bb.w, sel.bb.y + sel.bb.h); S.ctx.save(); clipSel(S.ctx); S.ctx.clearRect(0, 0, doc.w, doc.h); S.ctx.restore(); pix = H.cur; H.cur = null; S.text = null; S.rev++; }
  putAt(L, i); H.op(() => { takeOut(L); stash(L); if (pix) H.swap(pix); }, () => { if (pix) H.swap(pix); unstash(L); putAt(L, i); }, layerBytes() + (pix?.bytes || 0)); setSel(null); setTool('move');
}
function selFill() { const L = A(); bake(L); H.begin(L); H.touch(L, sel.bb.x, sel.bb.y, sel.bb.x + sel.bb.w, sel.bb.y + sel.bb.h); const x = L.ctx; x.save(); clipSel(x); if (L.lock) x.globalCompositeOperation = 'source-atop'; x.fillStyle = O.color; x.fillRect(0, 0, doc.w, doc.h); x.restore(); H.commit(); touched(L); }

/* --- mover y transformar --- */
function bbox(L) { const k = Math.min(1, 420 / Math.max(doc.w, doc.h)), w = Math.max(1, Math.ceil(doc.w * k)), q = Math.max(1, Math.ceil(doc.h * k)), c = mkCanvas(w, q, 'tmp'), x = ctx2d(c); x.imageSmoothingQuality = 'medium'; x.drawImage(L.canvas, 0, 0, w, q); const b = IP.rgbaBBox(x.getImageData(0, 0, w, q).data, w, q); freeCanvas(c); if (!b) return null; const e = k < 1 ? 1 : 0, X = Math.max(0, (b.x - e * 0.5) / k), Y = Math.max(0, (b.y - e * 0.5) / k); return { x: X, y: Y, w: Math.min(doc.w, (b.x + b.w + e * 0.5) / k) - X, h: Math.min(doc.h, (b.y + b.h + e * 0.5) / k) - Y }; }
function initTf(L) { if (!L || L.tf || !L.canvas) return; const bb = bbox(L); if (bb) L.tf = { dx: 0, dy: 0, s: 1, r: 0, fx: 1, fy: 1, cx: bb.x + bb.w / 2, cy: bb.y + bb.h / 2, bb }; }
const tfIdentity = (t) => !t || (!t.dx && !t.dy && t.s === 1 && !t.r && t.fx === 1 && t.fy === 1);
function tfPoint(t, x, y) { const a = t.r * Math.PI / 180, u = (x - t.cx) * t.s * t.fx, v = (y - t.cy) * t.s * t.fy; return { x: t.cx + t.dx + u * Math.cos(a) - v * Math.sin(a), y: t.cy + t.dy + u * Math.sin(a) + v * Math.cos(a) }; }
function tfHandles(t) { const b = t.bb, c = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([x, y]) => tfPoint(t, x, y)), top = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 }, m = { x: t.cx + t.dx, y: t.cy + t.dy }, l = Math.hypot(top.x - m.x, top.y - m.y) || 1; return { c, top, m, rot: { x: top.x + (top.x - m.x) / l * 34 / V.s, y: top.y + (top.y - m.y) / l * 34 / V.s } }; }
function startMove(e, p) {
  const L = A(); initTf(L); if (!L.tf) { toast('Esta capa está vacía'); return; } const q = tfHandles(L.tf), near = (a) => Math.hypot(a.x - p.x, a.y - p.y) * V.s < 24;
  stroke = { tool: 'move', p0: p, t0: { ...L.tf }, m: q.m, mode: near(q.rot) ? 'rot' : q.c.some(near) ? 'scale' : 'move' }; if (!cachesOn) buildCaches();
}
function moveMove(p, e) {
  const s = stroke, t = A().tf, a = s.t0; guides = null;
  if (s.mode === 'scale') t.s = clamp(a.s * Math.hypot(p.x - s.m.x, p.y - s.m.y) / Math.max(1, Math.hypot(s.p0.x - s.m.x, s.p0.y - s.m.y)), 0.02, 30);
  else if (s.mode === 'rot') { let r = a.r + (Math.atan2(p.y - s.m.y, p.x - s.m.x) - Math.atan2(s.p0.y - s.m.y, s.p0.x - s.m.x)) * 180 / Math.PI; r = ((r + 540) % 360) - 180; const q = Math.round(r / 45) * 45; t.r = Math.abs(r - q) < 3 ? q : r; }
  else {
    t.dx = a.dx + p.x - s.p0.x; t.dy = a.dy + p.y - s.p0.y; const c = tfHandles(t).c, X = [Math.min(...c.map((q) => q.x)), Math.max(...c.map((q) => q.x))], Y = [Math.min(...c.map((q) => q.y)), Math.max(...c.map((q) => q.y))], T = 7 / V.s; guides = {};
    for (const [v, g] of [[(X[0] + X[1]) / 2, doc.w / 2], [X[0], 0], [X[1], doc.w]]) if (Math.abs(v - g) < T) { t.dx += g - v; guides.x = g; break; } for (const [v, g] of [[(Y[0] + Y[1]) / 2, doc.h / 2], [Y[0], 0], [Y[1], doc.h]]) if (Math.abs(v - g) < T) { t.dy += g - v; guides.y = g; break; }
  }
}
export function bake(L) {
  if (!L || !L.tf) return; const t = L.tf; L.tf = null; if (tfIdentity(t)) return req();
  if (L.text && t.fx === 1 && t.fy === 1) { const a = tfPoint(t, L.text.x, L.text.y); H.begin(L, true); H.touchAll(L); L.text = { ...L.text, x: a.x, y: a.y, size: L.text.size * t.s, r: (L.text.r || 0) + t.r }; paintText(L); H.commit(); return touched(L); } // el texto se vuelve a dibujar nítido
  H.begin(L); H.touchAll(L); flat = false; sctx.clearRect(0, 0, doc.w, doc.h); sctx.drawImage(L.canvas, 0, 0); const x = L.ctx; x.clearRect(0, 0, doc.w, doc.h); x.save(); x.imageSmoothingQuality = 'high'; applyTf(x, t); x.drawImage(scratch, 0, 0); x.restore(); sctx.clearRect(0, 0, doc.w, doc.h); H.commit(); touched(L);
}
function bakeAll() { doc?.layers.forEach(bake); }

/* --- texto editable --- */
const fontOf = (t) => `${t.bold ? '700 ' : '400 '}${t.size}px ${FONTS[t.font]?.[0] || FONTS[0][0]}`;
function textBox(t) { const x = sctx; x.save(); x.font = fontOf(t); const ls = t.txt.split('\n'), w = Math.max(1, ...ls.map((l) => x.measureText(l).width)); x.restore(); return { w, h: ls.length * t.size * 1.18 }; }
function paintText(L) { const t = L.text, x = L.ctx; x.save(); reset(x); x.clearRect(0, 0, doc.w, doc.h); x.translate(t.x, t.y); x.rotate((t.r || 0) * Math.PI / 180); x.fillStyle = t.color; x.textBaseline = 'middle'; x.textAlign = t.align || 'left'; x.font = fontOf(t); const w = textBox(t).w, ox = t.align === 'center' ? w / 2 : t.align === 'right' ? w : 0; t.txt.split('\n').forEach((l, i) => x.fillText(l, ox, (i + 0.5) * t.size * 1.18)); x.restore(); }
function textAt(p) {
  bakeAll(); for (let i = doc.layers.length - 1; i >= 0; i--) { const L = doc.layers[i]; if (!L.text || !L.visible) continue; const t = L.text, b = textBox(t), a = -(t.r || 0) * Math.PI / 180, dx = p.x - t.x, dy = p.y - t.y, u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a), m = 14 / V.s; if (u > -m && v > -m && u < b.w + m && v < b.h + m) { doc.active = i; renderPanel('capas'); return textDialog(L); } } textDialog(null, p);
}
async function textDialog(L, p) {
  const d = O.text ||= {}, t = L ? { ...L.text } : { txt: '', font: d.font ?? 0, size: d.size || Math.round(doc.h / 11), bold: d.bold ?? true, align: d.align || 'left', color: O.color }; const pv = h('textarea', { class: 'inp', rows: 3, placeholder: 'Escribe aquí', style: { fontSize: '26px', lineHeight: 1.18 } }); pv.value = t.txt;
  const look = () => { pv.style.fontFamily = FONTS[t.font][0]; pv.style.fontWeight = t.bold ? 700 : 400; pv.style.textAlign = t.align; }, fonts = h('div', { class: 'chips', style: { margin: 0, padding: 0 } }), draw = () => fonts.replaceChildren(...FONTS.map(([f, n], i) => h('button', { class: i === t.font ? 'on' : '', style: { fontFamily: f, fontSize: '16px' }, onclick: () => { t.font = i; draw(); look(); } }, n))); draw(); look();
  const ok = await modal({ title: L ? 'Editar texto' : 'Texto', body: h('div', { class: 'col' }, pv, fonts, h('div', { class: 'row wrap' }, seg([['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']], t.align, (v) => { t.align = v; look(); }), seg([[true, 'Negrita'], [false, 'Fina']], t.bold, (v) => { t.bold = v; look(); })), slider({ label: 'Tamaño', min: 8, max: Math.round(doc.h / 2), value: Math.round(t.size), curve: 2, fmt: (v) => v + ' px', onInput: (v) => (t.size = v) })), onOpen: () => setTimeout(() => pv.focus(), 60), actions: [{ label: 'Cancelar', value: false }, { label: L ? 'Guardar' : 'Añadir', kind: 'primary', value: true }] });
  t.txt = pv.value.replace(/\s+$/, ''); if (!ok || !t.txt.trim()) return; Object.assign(d, { font: t.font, size: t.size, bold: t.bold, align: t.align }); saveSettings(); await document.fonts?.load?.(fontOf(t)).catch(() => {});
  if (!L) { let b = textBox(t); const M = doc.w * 0.94; if (b.w > M) { t.size *= M / b.w; b = textBox(t); } t.x = clamp(p.x - b.w / 2, doc.w * 0.02, Math.max(doc.w * 0.02, doc.w * 0.98 - b.w)); t.y = clamp(p.y - b.h / 2, 0, Math.max(0, doc.h - b.h)); L = addLayer(t.txt.trim().replace(/\n/g, ' ').slice(0, 22)); if (!L) return; }
  H.begin(L, true); H.touchAll(L); L.text = t; paintText(L); H.commit(); touched(L); renderPanel('capas'); setTool('move');
}

/* --- recorte --- */
function startCrop(e, p) {
  const T = 26 / V.s, c = crop, s = (stroke = { tool: 'crop', p0: p, c0: { ...c }, mode: '' }), nx = (v) => Math.abs(p.x - v) < T, ny = (v) => Math.abs(p.y - v) < T, inX = p.x > c.x - T && p.x < c.x + c.w + T, inY = p.y > c.y - T && p.y < c.y + c.h + T;
  if (inX && inY) { if (nx(c.x)) s.mode += 'l'; else if (nx(c.x + c.w)) s.mode += 'r'; if (ny(c.y)) s.mode += 't'; else if (ny(c.y + c.h)) s.mode += 'b'; if (!s.mode) s.mode = 'move'; } else s.mode = 'new';
}
function moveCrop(p) {
  const s = stroke, c = s.c0, dx = p.x - s.p0.x, dy = p.y - s.p0.y; if (s.mode === 'move') { crop = { ...c, x: clamp(c.x + dx, 0, doc.w - c.w), y: clamp(c.y + dy, 0, doc.h - c.h) }; return; }
  let x0 = c.x, y0 = c.y, x1 = c.x + c.w, y1 = c.y + c.h; if (s.mode === 'new') { x0 = s.p0.x; y0 = s.p0.y; x1 = p.x; y1 = p.y; } else { if (s.mode.includes('l')) x0 = Math.min(p.x, x1 - 8); if (s.mode.includes('r')) x1 = Math.max(p.x, x0 + 8); if (s.mode.includes('t')) y0 = Math.min(p.y, y1 - 8); if (s.mode.includes('b')) y1 = Math.max(p.y, y0 + 8); }
  [x0, x1] = [clamp(x0, 0, doc.w), clamp(x1, 0, doc.w)]; [y0, y1] = [clamp(y0, 0, doc.h), clamp(y1, 0, doc.h)]; let X = Math.min(x0, x1), Y = Math.min(y0, y1), w = Math.abs(x1 - x0), q = Math.abs(y1 - y0);
  if (cropAspect) { if (s.mode === 't' || s.mode === 'b') w = q * cropAspect; else if (s.mode === 'l' || s.mode === 'r') q = w / cropAspect; else if (w / q > cropAspect) w = q * cropAspect; else q = w / cropAspect; const f = Math.min(1, doc.w / w, doc.h / q); w *= f; q *= f; if (s.mode.includes('l') || x1 < x0) X = Math.max(x0, x1) - w; if (s.mode.includes('t') || y1 < y0) Y = Math.max(y0, y1) - q; X = clamp(X, 0, doc.w - w); Y = clamp(Y, 0, doc.h - q); }
  crop = { x: X, y: Y, w, h: q };
}
// Cambia el tamaño de todas las capas. Se puede deshacer: antes guarda cada capa comprimida en PNG
async function rebuild(nw, nh, draw, tx) {
  bakeAll(); const done = busy('Aplicando…'); await nextFrame(); const d = doc, ow = d.w, oh = d.h;
  try {
    const snap = async () => Promise.all(d.layers.map(async (L) => ({ L, b: L.rev === L.savedRev && L.blob ? L.blob : await toBlob(L.canvas), t: L.text })));
    const resizeTo = (w, q) => { d.w = w; d.h = q; setSel(null); crop = tool === 'crop' ? { x: 0, y: 0, w, h: q } : null; cloneSrc = cloneOff = null; allocScratch(); freeViewCaches(); d.dirty = true; scheduleSave(); fit(0); renderPanel('capas'); fire('doc-change'); };
    const load = async (S, w, q) => { for (const { L, b, t } of S) { const im = await createImageBitmap(b); freeCanvas(L.canvas); L.canvas = mkCanvas(w, q, 'layer'); L.ctx = ctx2d(L.canvas); L.ctx.drawImage(im, 0, 0); im.close?.(); L.text = t; L.rev++; } resizeTo(w, q); };
    const before = await snap(); for (const L of d.layers) { const c = mkCanvas(nw, nh, 'layer'), x = ctx2d(c); x.imageSmoothingQuality = 'high'; draw(x, L.canvas); freeCanvas(L.canvas); L.canvas = c; L.ctx = x; L.rev++; if (L.text) L.text = tx(L.text); } resizeTo(nw, nh); let after = null;
    H.op(async () => { after ||= await snap(); await load(before, ow, oh); }, async () => { await load(after, nw, nh); }, before.reduce((s, x) => s + x.b.size, 0)); capture();
  } catch (e) { console.error(e); toast('No alcanzó la memoria para esta operación. Combina capas e inténtalo de nuevo.', 4000); } finally { done(); }
}
async function applyCrop() { const c = { x: Math.round(crop.x), y: Math.round(crop.y), w: Math.max(1, Math.round(crop.w)), h: Math.max(1, Math.round(crop.h)) }; if (c.w === doc.w && c.h === doc.h) return setTool(prevTool); await rebuild(c.w, c.h, (x, L) => x.drawImage(L, -c.x, -c.y), (t) => ({ ...t, x: t.x - c.x, y: t.y - c.y })); setTool(prevTool); toast('Imagen recortada', 0, { label: 'Deshacer', run: undo }); }
async function resizeDialog() {
  let pct = 50; const info = h('p', {}), upd = () => { const [w, q] = fitDims(Math.round(doc.w * pct / 100), Math.round(doc.h * pct / 100)); info.textContent = `${doc.w}×${doc.h} pasará a ${w}×${q} píxeles.`; }; upd();
  const ok = await modal({ title: 'Tamaño de imagen', body: h('div', { class: 'col' }, slider({ label: 'Escala', min: 10, max: 200, value: 50, fmt: (v) => v + '%', onInput: (v) => { pct = v; upd(); } }), info), actions: [{ label: 'Cancelar', value: false }, { label: 'Cambiar tamaño', kind: 'primary', value: true }] }); if (!ok) return;
  const [w, q] = fitDims(Math.round(doc.w * pct / 100), Math.round(doc.h * pct / 100)); if (w * q * 4 * (doc.layers.length + 1) > MEM.layerBudget) return toast('Ese tamaño no cabe en memoria con tantas capas'); const kx = w / doc.w; await rebuild(w, q, (x, L) => x.drawImage(L, 0, 0, w, q), (t) => ({ ...t, x: t.x * kx, y: t.y * kx, size: t.size * kx }));
}
async function rotateDoc(dir) { const W = doc.w, Q = doc.h; await rebuild(Q, W, (x, L) => { x.translate(dir > 0 ? Q : 0, dir > 0 ? 0 : W); x.rotate(dir * Math.PI / 2); x.drawImage(L, 0, 0); x.setTransform(1, 0, 0, 1, 0, 0); }, () => null); }

/* ================= filtros y ajustes ================= */
function beginAdjust() {
  const L = A(); if (!L.visible) return toast('Esta capa está oculta'); if (!bbox(L)) return toast('Esta capa está vacía. Elige en Capas la que quieres ajustar.', 3200); bake(L); endAdjust(false); G?.abort();
  const k = Math.min(1, 900 / Math.max(doc.w, doc.h)), w = Math.max(1, Math.round(doc.w * k)), q = Math.max(1, Math.round(doc.h * k)), pv = mkCanvas(w, q, 'view'), x = ctx2d(pv); x.imageSmoothingQuality = 'high'; x.drawImage(L.canvas, 0, 0, w, q);
  adjust = { L, pv, k, orig: x.getImageData(0, 0, w, q), p: { ...IP.DEFAULT_ADJ }, look: 'natural', amt: 1, tab: O.adjTab || 'looks' }; setPanel('ajustar'); fire('undo-change');
}
const adjNeutral = (a) => IP.isNeutral(a.p) && (a.look === 'natural' || !a.amt);
function previewAdjust() { const a = adjust; if (!a) return; const d = new ImageData(new Uint8ClampedArray(a.orig.data), a.orig.width, a.orig.height); IP.applyAll(d.data, d.width, d.height, a.p, a.k); applyLook(d.data, d.width, d.height, a.look, a.amt); ctx2d(a.pv).putImageData(d, 0, 0); a.L._pv = adjNeutral(a) ? null : a.pv; req(); }
let adjRaf = 0; const queueAdjust = () => { adjRaf ||= requestAnimationFrame(() => { adjRaf = 0; previewAdjust(); }); };
async function endAdjust(apply) {
  const a = adjust; if (!a) return; adjust = null; a.L._pv = apply ? a.L._pv : null;
  if (apply && !adjNeutral(a) && a.L.canvas) {
    const done = busy('Aplicando…'), L = a.L, W = doc.w, Q = doc.h; await nextFrame();
    try { const d = L.ctx.getImageData(0, 0, W, Q); IP.applyAll(d.data, W, Q, a.p, 1); applyLook(d.data, W, Q, a.look, a.amt); H.begin(L); H.touchAll(L); if (sel) { sctx.putImageData(d, 0, 0); L.ctx.save(); clipSel(L.ctx); L.ctx.clearRect(0, 0, W, Q); L.ctx.drawImage(scratch, 0, 0); L.ctx.restore(); sctx.clearRect(0, 0, W, Q); } else L.ctx.putImageData(d, 0, 0); H.commit(); touched(L); } catch (e) { console.error(e); H.cancel(); toast('No alcanzó la memoria para aplicar el ajuste'); } finally { done(); }
  }
  a.L._pv = null; freeCanvas(a.pv); if (panel === 'ajustar') setPanel(null); fire('undo-change'); req();
}
function adjustPanel() {
  const a = adjust; if (!a) return []; const S = (key, label, min, max, fmt = (v) => (v > 0 && min < 0 ? '+' : '') + v) => slider({ label, min, max, value: a.p[key], def: 0, fmt, onInput: (v) => { a.p[key] = v; queueAdjust(); } }), T = (key, label) => toggle({ label, value: a.p[key], onChange: (v) => { a.p[key] = v; queueAdjust(); } }); let body;
  if (a.tab === 'looks') {
    const bb = bbox(a.L) || { x: 0, y: 0, w: doc.w, h: doc.h }, z = Math.min(bb.w, bb.h), N = 120, t = mkCanvas(N, N, 'tmp'), tx = ctx2d(t, { willReadFrequently: true }); tx.fillStyle = '#fff'; tx.fillRect(0, 0, N, N); const s0 = mkCanvas(a.orig.width, a.orig.height, 'tmp'); ctx2d(s0).putImageData(a.orig, 0, 0); tx.imageSmoothingQuality = 'high'; tx.drawImage(s0, (bb.x + (bb.w - z) / 2) * a.k, (bb.y + (bb.h - z) / 2) * a.k, z * a.k, z * a.k, 0, 0, N, N); freeCanvas(s0); const base = tx.getImageData(0, 0, N, N); freeCanvas(t);
    const grid = h('div', { class: 'looks' }, LOOKS.map((l) => { const c = h('canvas', { width: N, height: N }), d = new ImageData(new Uint8ClampedArray(base.data), N, N); applyLook(d.data, N, N, l); c.getContext('2d').putImageData(d, 0, 0); return h('button', { class: 'look' + (a.look === l.id ? ' on' : ''), 'data-look': l.id, onclick: (e) => { grid.querySelector('.on')?.classList.remove('on'); e.currentTarget.classList.add('on'); a.look = l.id; amt.classList.toggle('hidden', l.id === 'natural'); queueAdjust(); } }, c, h('span', {}, l.name)); }));
    const amt = slider({ label: 'Intensidad', min: 0, max: 100, value: Math.round(a.amt * 100), def: 100, fmt: (v) => v + '%', onInput: (v) => { a.amt = v / 100; queueAdjust(); } }); amt.classList.toggle('hidden', a.look === 'natural'); body = [amt, grid];
  } else body = [h('button', { class: 'btn sm', style: { width: '100%', margin: '2px 0 8px' }, html: icon('spark') + 'Mejorar automáticamente', onclick: () => { a.p = { ...IP.DEFAULT_ADJ, ...IP.autoAdjust(a.orig.data) }; renderPanel(); previewAdjust(); } }),
    S('exposure', 'Exposición', -100, 100), S('brightness', 'Brillo', -100, 100), S('contrast', 'Contraste', -100, 100), S('highlights', 'Luces', -100, 100), S('shadows', 'Sombras', -100, 100), S('saturation', 'Saturación', -100, 100), S('temperature', 'Temperatura', -100, 100), S('hue', 'Tono', -180, 180, (v) => v + '°'),
    S('sharpen', 'Nitidez', 0, 100), S('blur', 'Desenfoque', 0, 40, (v) => v + ' px'), S('vignette', 'Viñeta', -100, 100), S('threshold', 'Umbral', 0, 255, (v) => v || 'no'), T('gray', 'Blanco y negro'), T('invert', 'Invertir colores')];
  const cmp = h('button', { class: 'ib', title: 'Mantén pulsado para ver el original', 'aria-label': 'Comparar con el original', html: icon('compare') }), on = (v) => { a.L._pv = v ? null : adjNeutral(a) ? null : a.pv; req(); }; cmp.addEventListener('pointerdown', () => on(true)); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) cmp.addEventListener(n, () => on(false));
  return [h('div', { class: 'phead' }, h('h3', {}, 'Ajustar'), cmp), h('div', { style: { padding: '0 16px 10px' } }, seg([['looks', 'Filtros'], ['luz', 'Luz y color']], a.tab, (v) => { a.tab = O.adjTab = v; saveSettings(); renderPanel(); }, 'fill')), h('div', { class: 'pscroll' }, body), h('div', { class: 'pfoot' }, h('button', { class: 'btn', onclick: () => endAdjust(false) }, 'Cancelar'), h('button', { class: 'btn primary', onclick: () => endAdjust(true) }, 'Aplicar'))];
}

/* ================= guardar, abrir, exportar ================= */
let saveTimer = 0, saving = null; const status = (t) => root.dispatchEvent(new CustomEvent('status', { detail: t }));
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => (stroke ? scheduleSave() : saveProject()), 3500); }
// Un guardado a la vez; si algo cambió mientras se guardaba, repite antes de terminar
export function saveProject(force) { if (!doc) return Promise.resolve(); if (force) doc.dirty = true; if (saving) return saving; if (!doc.dirty) return Promise.resolve(); clearTimeout(saveTimer); return (saving = writeDoc(doc).finally(() => { saving = null; })); }
async function writeDoc(d) {
  status('Guardando…');
  try {
    for (let n = 0; d.dirty && n < 3; n++) {
      d.dirty = false; for (const L of d.layers.slice()) if (L.canvas && (L.rev !== L.savedRev || !L.blob)) { const rev = L.rev, b = await toBlob(L.canvas); if (b) { L.blob = b; L.savedRev = rev; } }
      const k = Math.min(1, 560 / Math.max(d.w, d.h)), t = mkCanvas(Math.max(1, d.w * k), Math.max(1, d.h * k), 'tmp'), was = doc; doc = d; flatten(ctx2d(t), '#ffffff', k); doc = was; const thumb = await toBlob(t, 'image/jpeg', 0.84); freeCanvas(t);
      await repo.put('projects', { id: d.id, kind: 'edit', name: d.name, w: d.w, h: d.h, created: d.created, updated: Date.now(), active: d.active, thumb, count: d.layers.length, layers: d.layers.filter((L) => L.blob).map(({ id, name, visible, opacity, blend, lock, text, tf, blob }) => ({ id, name, visible, opacity, blend, lock, text, tf: tfIdentity(tf) ? null : tf, blob })) });
    } status('Guardado');
  } catch (e) { d.dirty = true; console.error(e); status('Sin guardar'); toast(/quota|full|lleno/i.test(String(e)) ? 'El iPad no tiene espacio libre para guardar. Exporta la imagen o borra obras antiguas.' : 'No se pudo guardar. Exporta una copia por seguridad.', 5000); }
}
export async function openProject(rec) {
  if (doc?.id === rec.id) { doc.name = rec.name; renderAll(); return true; }      // sigue abierta: conserva el historial
  await closeDoc(); const done = busy('Abriendo…');
  try {
    doc = { id: rec.id, name: rec.name, w: rec.w, h: rec.h, layers: [], active: 0, created: rec.created, dirty: false }; allocScratch(); const d = doc, ls = [];
    for (const s of rec.layers) { const L = newLayer(s.name); Object.assign(L, { id: s.id, visible: s.visible, opacity: s.opacity, blend: s.blend, lock: !!s.lock, text: s.text || null, tf: s.tf || null, blob: s.blob, rev: 0, savedRev: 0 }); if (s.blob) { const b = await createImageBitmap(s.blob); L.ctx.drawImage(b, 0, 0); b.close?.(); } ls.push(L); }
    d.layers = ls; d.active = clamp(rec.active ?? ls.length - 1, 0, ls.length - 1); H.clear(); TL.open(d.id); renderAll(); fit(0); if (tool === 'move') initTf(A()); return true;
  } catch (e) { console.error(e); toast('No se pudo abrir esta obra'); dropDoc(); renderAll(); return false; } finally { done(); }
}
async function exportImage(type) {
  bakeAll(); flatOff(); const done = busy('Preparando el archivo…'); await nextFrame(); let blob;
  try { if (type === 'layer') blob = await toBlob(A().canvas); else { const c = mkCanvas(doc.w, doc.h, 'tmp'); flatten(ctx2d(c), type === 'jpg' ? '#ffffff' : null); blob = await toBlob(c, type === 'jpg' ? 'image/jpeg' : 'image/png', 0.93); freeCanvas(c); } } finally { done(); }
  if (!blob) return toast('No alcanzó la memoria para exportar'); deliver(blob, `${cleanName(doc.name)}${type === 'layer' ? ' capa' : ''}-${stamp()}.${type === 'jpg' ? 'jpg' : 'png'}`, `${doc.w}×${doc.h} px`);
}
export const exportItems = () => [{ label: 'PNG', hint: 'Máxima calidad, con transparencia', icon: 'image', run: () => exportImage('png') }, { label: 'JPG', hint: 'Más liviano, para enviar', icon: 'image', run: () => exportImage('jpg') }, { label: 'Solo la capa activa', icon: 'layers', run: () => exportImage('layer') }, '-', { label: 'Video del proceso', hint: 'Tu obra dibujándose de principio a fin', icon: 'film', run: () => TL.play(doc) }];
let capT = 0; function capture() { if (!settings.timelapse || !doc) return; clearTimeout(capT); capT = setTimeout(() => { if (doc && !stroke && !adjust) TL.capture(doc, (x, k) => flatten(x, '#ffffff', k)); }, 260); }

/* ================= deshacer ================= */
export async function undo() { if (stroke || !doc) return; flatOff(); if (adjust) return endAdjust(false); const L = A(); if (L.tf && !tfIdentity(L.tf)) { L.tf = null; initTf(L); renderCtx(); fire('undo-change'); return req(); } doc.layers.forEach((l) => { if (tfIdentity(l.tf)) l.tf = null; }); if (await H.undo()) after(); }
export async function redo() { if (stroke || adjust || !doc) return; flatOff(); if (await H.redo()) after(); }
function after() { renderPanel('capas'); if (tool === 'move') { A().tf = null; initTf(A()); } renderCtx(); req(); }

/* ================= interfaz ================= */
export function setColor(c, commit) { O.color = c; root.style.setProperty('--ink', c); saveSettings(); vOp.refresh(); if (commit) { pushRecent(c); if (panel === 'color') renderPanel(); } }
export function setTool(t, brush) {
  if (!doc) return; if (adjust) endAdjust(false); const was = tool;
  if (was === 'move' && t !== 'move') bakeAll(); if (t !== 'crop') crop = null; if (!['crop', 'text'].includes(was)) prevTool = was; tool = t; O.current = ['crop', 'text'].includes(t) ? prevTool : t; arm = picking = false; guides = null;
  if (brush) { O.brushId = brush; O.fam[BRUSHES[brush].fam] = brush; } if (t === 'move') { flatOff(); initTf(A()); } if (t === 'crop') { bakeAll(); setSel(null); crop = { x: 0, y: 0, w: doc.w, h: doc.h }; } saveSettings(); if (panel === 'pincel' && !['brush', 'eraser'].includes(t)) setPanel(null); else renderPanel('pincel'); renderTray(); renderCtx(); renderSides(); if ((t === 'crop' || was === 'crop') && V.fitted) fit(); req();
}
const trayIns = [['lapiz', 'brush'], ['tinta', 'brush'], ['pincel', 'brush'], ['marcador', 'brush'], ['aero', 'brush'], ['goma', 'eraser'], ['difumino', 'smudge'], ['tampon', 'clone'], ['curita', 'heal']];
const insName = { difumino: 'Difumino', tampon: 'Tampón de clonar', curita: 'Corrector' };
function renderTray() {
  const isOn = (id, t) => (t === 'brush' ? tool === 'brush' && BRUSHES[O.brushId].fam === id : t === 'smudge' ? tool === 'smudge' || tool === 'blur' : tool === t);
  if (!trayEl.childElementCount) {
    const T = (t, ic, l) => h('button', { class: 'tb', 'data-tool': t, 'aria-label': l, html: icon(ic) + `<span>${l}</span>`, onclick: () => (tool === t && t !== 'move' ? setTool(prevTool === t ? 'brush' : prevTool) : setTool(t)) });
    const puck = h('button', { class: 'puck', title: 'Color. Arrástralo al lienzo para rellenar', 'aria-label': 'Color', onclick: () => { if (!puck.dragged) setPanel(panel === 'color' ? null : 'color'); } }); dragPuck(puck);
    trayEl.append(h('div', { class: 'bin' }, trayIns.map(([id, t]) => h('button', { class: 'tl', 'data-ins': id, 'aria-label': FAMILIES[id] || insName[id], title: FAMILIES[id] || insName[id], html: instrument(id), onclick: () => { const on = isOn(id, t); if (on) { if (t === 'brush' || t === 'eraser') setPanel(panel === 'pincel' ? null : 'pincel'); return; } setTool(t, t === 'brush' ? O.fam[id] : null); } }))), h('div', { class: 'tbtns' }, T('select', 'lasso', 'Elegir'), T('move', 'move', 'Mover'), T('fill', 'bucket', 'Rellenar'), T('text', 'text', 'Texto'), T('crop', 'crop', 'Recortar')), puck);
  }
  trayEl.querySelectorAll('.tl').forEach((b, i) => { const on = isOn(...trayIns[i]); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); trayEl.querySelectorAll('.tb').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
}
// Arrastrar el color hasta una zona la rellena
function dragPuck(el) {
  let g = null, st = null; el.addEventListener('pointerdown', (e) => { st = { x: e.clientX, y: e.clientY }; el.dragged = false; try { el.setPointerCapture(e.pointerId); } catch {} });
  el.addEventListener('pointermove', (e) => { if (!st) return; if (!g && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 12) { g = h('div', { class: 'puckghost', style: { background: O.color } }); document.body.append(g); el.dragged = true; } if (g) { g.style.left = e.clientX + 'px'; g.style.top = e.clientY + 'px'; } });
  const end = (e) => { st = null; if (!g) return; g.remove(); g = null; if (e.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY) === cv && doc) { const r = cv.getBoundingClientRect(), er = O.fill.erase; O.fill.erase = false; if (tool === 'move') bakeAll(); fillAt(V.toDoc(e.clientX - r.left, e.clientY - r.top)); O.fill.erase = er; if (tool !== 'fill') toast('Zona rellenada', 0, { label: 'Ajustar', run: () => setTool('fill') }); } setTimeout(() => (el.dragged = false), 0); }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
function renderCtx() {
  if (!ctxEl) return; const o = O[tool], pct = (v) => Math.round(v * 100) + '%', S = (key, label, min, max, step, fmt, onEnd) => slider({ label, min, max, step, value: o[key], fmt, onInput: (v) => { o[key] = v; saveSettings(); }, onEnd }), T = (key, label) => toggle({ label, value: o[key], onChange: (v) => { o[key] = v; saveSettings(); refill(); } }), B = (ic, label, run, cls = '') => h('button', { class: 'tb ' + cls, html: icon(ic) + `<span>${label}</span>`, 'aria-label': label, onclick: run }), hint = (t) => h('span', { class: 'hint' }, t); let k = [];
  const origin = () => h('button', { class: 'btn sm ' + (arm ? 'primary' : 'guide'), 'data-a': 'origin', html: icon('target') + (arm ? 'Toca el punto a copiar' : cloneSrc ? 'Cambiar origen' : 'Fijar origen'), onclick: () => { arm = !arm; renderCtx(); } });
  if (adjust) k = [];
  else if (doc && picking) k = [hint('Toca la imagen para tomar un color'), h('button', { class: 'btn sm', onclick: () => { picking = false; renderCtx(); } }, 'Cancelar')];
  else if (doc) switch (tool) {
    case 'clone': k = [origin(), seg([['follow', 'Sigue al lápiz'], ['fixed', 'Origen fijo']], o.mode, (v) => { o.mode = v; cloneOff = null; saveSettings(); req(); }), S('hardness', 'Dureza', 0, 1, 0.05, pct), T('merged', 'Todas las capas')]; break;
    case 'heal': k = [seg([['auto', 'Automático'], ['follow', 'Con origen'], ['fixed', 'Origen fijo']], o.mode === 'auto' ? 'auto' : o.mode, (v) => { o.mode = v; cloneOff = null; arm = false; saveSettings(); renderCtx(); req(); }), o.mode === 'auto' ? hint('Pinta encima de la mancha y suelta') : origin()]; break;
    case 'smudge': case 'blur': k = [seg([['smudge', 'Difuminar'], ['blur', 'Desenfocar']], tool, (v) => setTool(v))]; break;
    case 'fill': k = [seg([[false, 'Pintar'], [true, 'Borrar color']], o.erase, (v) => { o.erase = v; saveSettings(); }), S('tol', 'Tolerancia', 0, 200, 1, (v) => v, refill), T('contiguous', 'Solo zona unida')]; break;
    case 'select': k = [seg([['lasso', 'Lazo', 'lasso'], ['rect', 'Marco', 'rect'], ['oval', 'Óvalo', 'oval'], ['wand', 'Varita', 'magic']], o.mode, (v) => { o.mode = v; saveSettings(); renderCtx(); }), o.mode === 'wand' ? S('tol', 'Tolerancia', 0, 160, 1, (v) => v) : null, ...(sel ? [h('div', { class: 'row' }, B('copy', 'Copiar', () => selToLayer(false)), B('cut', 'Cortar', () => selToLayer(true)), B('bucket', 'Rellenar', selFill), B('invert', 'Invertir', invertSel), B('trash', 'Borrar', clearLayer), B('x', 'Soltar', () => setSel(null)))] : [])]; break;
    case 'move': { const t = A()?.tf; if (!t) { k = [hint('Esta capa está vacía. Elige otra en Capas.')]; break; } const f = (fn) => () => { fn(); req(); fire('undo-change'); }; k = [B('flip-h', 'Espejo', f(() => (t.fx *= -1))), B('flip-v', 'Voltear', f(() => (t.fy *= -1))), B('rot-r', 'Girar 90°', f(() => (t.r = ((t.r + 270) % 360) - 180))), B('fit', 'Encajar', f(() => { const q = Math.abs(t.r) % 180 === 90 ? [t.bb.h, t.bb.w] : [t.bb.w, t.bb.h]; Object.assign(t, { s: Math.min(doc.w / q[0], doc.h / q[1]), dx: doc.w / 2 - t.cx, dy: doc.h / 2 - t.cy }); })), h('button', { class: 'btn sm primary', onclick: () => setTool(prevTool === 'move' ? 'brush' : prevTool) }, 'Listo')]; break; }
    case 'text': k = [hint('Toca donde quieras escribir, o toca un texto para editarlo')]; break;
    case 'crop': k = [seg([[0, 'Libre'], [1, '1:1'], [4 / 3, '4:3'], [3 / 4, '3:4'], [16 / 9, '16:9'], [9 / 16, '9:16']], cropAspect, (v) => { cropAspect = v; if (v) { let w = doc.w, q = w / v; if (q > doc.h) { q = doc.h; w = q * v; } crop = { x: (doc.w - w) / 2, y: (doc.h - q) / 2, w, h: q }; req(); } }), h('button', { class: 'btn sm', onclick: () => setTool(prevTool) }, 'Cancelar'), h('button', { class: 'btn sm primary', onclick: applyCrop }, 'Recortar')]; break;
  }
  ctxEl.replaceChildren(...k.filter(Boolean));
}
/* --- deslizadores laterales: tamaño y opacidad --- */
function vslider(paint, get, set, label, text) {
  const c = h('canvas', { width: 76, height: 348 }), b = h('b'), el = h('div', { class: 'vs', role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, c, b); const P = 14;
  const draw = () => { const H0 = el.clientHeight || 174; b.style.top = P + (1 - get()) * (H0 - P * 2) + 'px'; el.setAttribute('aria-valuenow', Math.round(get() * 100)); }; el.refresh = () => { const x = c.getContext('2d'); x.clearRect(0, 0, 76, 348); paint(x); draw(); }; let d = null;
  const peek = (on) => { peekEl.classList.toggle('on', on); if (!on) return; const x = peekEl.firstChild.getContext('2d'), W = 340, Q = 316; x.clearRect(0, 0, W, Q); const r = clamp(toolSize() * V.s, 1, Q - 10) / 2 * 2, op = opGet(); x.save(); x.beginPath(); x.arc(W / 2, Q / 2, r, 0, 7); x.fillStyle = tool === 'brush' ? O.color : '#f4f2ed'; x.globalAlpha = tool === 'heal' ? 1 : Math.max(0.06, op); x.fill(); x.globalAlpha = 1; x.lineWidth = 1.5; x.strokeStyle = '#ffffff70'; x.stroke(); x.restore(); peekEl.lastChild.textContent = text(); const s = sidesEl.getBoundingClientRect(), st = stage.getBoundingClientRect(); peekEl.style.top = clamp(s.top - st.top + s.height / 2 - 103, 8, 9999) + 'px'; peekEl.style.left = settings.hand === 'left' ? s.left - st.left - 204 + 'px' : s.right - st.left + 14 + 'px'; };
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch {} d = { y: e.clientY, v: get() }; el.classList.add('drag'); peek(true); });
  el.addEventListener('pointermove', (e) => { if (!d) return; const H0 = el.clientHeight - P * 2, far = Math.abs(e.clientX - el.getBoundingClientRect().left) > 120 ? 0.3 : 1; d.v = clamp(d.v - (e.clientY - d.y) / H0 * far, 0, 1); d.y = e.clientY; set(d.v); draw(); peek(true); });
  const end = () => { if (!d) return; d = null; el.classList.remove('drag'); peek(false); req(); }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('keydown', (e) => { const k = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (k) { e.preventDefault(); e.stopPropagation(); set(clamp(get() + k * 0.03, 0, 1)); draw(); req(); } }); return el;
}
const maxSize = () => (tool === 'heal' ? 260 : 500), szGet = () => Math.pow(clamp((toolSize() - 1) / (maxSize() - 1), 0, 1), 1 / 2.4), szSet = (t) => setToolSize(Math.max(1, Math.round((1 + Math.pow(t, 2.4) * (maxSize() - 1)) * 2) / 2));
const opKey = () => (tool === 'clone' ? 'opacity' : 'strength'), opGet = () => (tool === 'brush' || tool === 'eraser' ? bset(brushId()).op : O[tool]?.[opKey()] ?? 1), opSet = (t) => { const v = Math.max(0.02, Math.round(t * 100) / 100); if (tool === 'brush' || tool === 'eraser') bset(brushId()).op = v; else if (O[tool]) O[tool][opKey()] = v; saveSettings(); };
let vSize, vOp;
function renderSides() { const has = doc && !adjust && !!toolSize(); sidesEl.classList.toggle('hidden', !has); sidesEl.classList.toggle('right', settings.hand === 'left'); if (!has) return; vOp.classList.toggle('hidden', tool === 'heal'); vSize.refresh(); vOp.refresh(); }

/* --- paneles --- */
export function setPanel(p) { if (p === panel) { renderPanel(); return; } if (panel === 'ajustar' && adjust) { const q = p; endAdjust(false); panel = null; p = q; } panel = p; panelEl.classList.toggle('open', !!p); root.classList.toggle('haspanel', !!p); renderPanel(); renderCtx(); renderSides(); if (V.fitted && doc) fit(); fire('undo-change'); }
export const currentPanel = () => panel;
function renderPanel(only) { if (!panelEl || (only && panel !== only)) return; if (!panel || !doc) { panelEl.replaceChildren(); return; } const sc = panelEl.querySelector('.pscroll,.llist')?.scrollTop || 0; panelEl.replaceChildren(...({ capas: layersPanel, color: colorPanel, pincel: brushPanel, ajustar: adjustPanel })[panel]()); const n = panelEl.querySelector('.pscroll,.llist'); if (n && only) n.scrollTop = sc; }
const closeBtn = () => h('button', { class: 'ib', title: 'Cerrar', 'aria-label': 'Cerrar', html: icon('x'), onclick: () => setPanel(null) });
function imageColors() { const c = mkCanvas(96, 96, 'tmp'), x = ctx2d(c), k = Math.min(96 / doc.w, 96 / doc.h); flatten(x, '#ffffff', k); const d = x.getImageData(0, 0, Math.max(1, doc.w * k | 0), Math.max(1, doc.h * k | 0)).data; freeCanvas(c); const seen = []; for (const [r, g, b] of quantize(d, 24, { format: 'rgb565' })) if (!seen.some((s) => Math.abs(s[0] - r) + Math.abs(s[1] - g) + Math.abs(s[2] - b) < 36)) seen.push([r, g, b]); return seen.slice(0, 14).map((s) => rgb2hex(...s)); }
function colorPanel() { return [h('div', { class: 'phead' }, h('h3', {}, 'Color'), closeBtn()), h('div', { class: 'pscroll' }, colorWidget({ value: O.color, onInput: (c) => { O.color = c; root.style.setProperty('--ink', c); }, onCommit: (c) => { setColor(c); vOp.refresh(); if (tool !== 'brush' && tool !== 'fill' && tool !== 'text' && tool !== 'select') setTool('brush'); }, onPicker: () => { picking = true; renderCtx(); }, imageColors }))]; }
function brushPanel() {
  const fam = tool === 'eraser' ? 'goma' : BRUSHES[O.brushId].fam, id = brushId(), b = bset(id), col = tool === 'eraser' ? '#e9e6df' : lum(O.color) < 0.16 ? '#e9e6df' : O.color;
  return [h('div', { class: 'phead' }, h('h3', {}, FAMILIES[fam]), closeBtn()), h('div', { class: 'pscroll', style: { padding: '0 8px 14px' } }, familyBrushes(fam).map((k) => { const c = h('canvas', { width: 540, height: 104 }); sample(c, k, col); return h('button', { class: 'brow' + (k === id ? ' on' : ''), 'data-brush': k, onclick: () => { if (fam === 'goma') { O.fam.goma = k; saveSettings(); renderPanel('pincel'); renderSides(); } else setTool('brush', k); } }, h('span', {}, BRUSHES[k].name), c); }),
    h('div', { style: { padding: '8px 8px 0' } }, slider({ label: 'Tamaño', min: 1, max: 500, value: b.size, def: BRUSHES[id].size, curve: 2.4, fmt: (v) => v + ' px', onInput: (v) => { b.size = v; saveSettings(); vSize.refresh(); } }), slider({ label: 'Opacidad', min: 2, max: 100, value: Math.round(b.op * 100), def: 100, fmt: (v) => v + '%', onInput: (v) => { b.op = v / 100; saveSettings(); vOp.refresh(); } }), slider({ label: 'Estabilizar', min: 0, max: 100, value: Math.round(O.stab * 100), def: 15, fmt: (v) => v + '%', onInput: (v) => { O.stab = v / 100; saveSettings(); } })))];
}
const lum = (c) => { const [r, g, b] = hex2rgb(c); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const thumbT = new Map(); function scheduleThumb(L) { if (panel !== 'capas') return; clearTimeout(thumbT.get(L.id)); thumbT.set(L.id, setTimeout(() => { const c = panelEl.querySelector(`[data-id="${L.id}"] canvas`); if (c && doc) drawThumb(c, L); }, 300)); }
function drawThumb(c, L) { const x = c.getContext('2d'), k = Math.min(c.width / doc.w, c.height / doc.h), X = (c.width - doc.w * k) / 2, Y = (c.height - doc.h * k) / 2; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); if (!L.canvas) return; x.save(); x.translate(X, Y); x.scale(k, k); x.imageSmoothingQuality = 'high'; if (L.tf) applyTf(x, L.tf); x.drawImage(L.canvas, 0, 0); x.restore(); }
function layersPanel() {
  const L = A(), used = doc.layers.length + 1, tot = maxLayers() + 1, pc = Math.min(100, used / tot * 100), act = (ic, t, run, cls = '') => h('button', { class: 'ib ' + cls, title: t, 'aria-label': t, html: icon(ic), onclick: run });
  const rows = doc.layers.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => {
    const c = h('canvas', { width: 124, height: 94, class: 'lthumb' }), on = i === doc.active, info = [l.text ? 'Texto' : '', l.blend !== 'source-over' ? BLENDS.find((b) => b[0] === l.blend)?.[1] : '', l.opacity < 1 ? Math.round(l.opacity * 100) + '%' : ''].filter(Boolean).join(', '); drawThumb(c, l);
    const grip = act('grip', 'Arrastra para ordenar', () => {}, 'lgrip'), row = h('div', { class: 'lrow' + (on ? ' on' : ''), 'data-id': l.id }, h('div', { class: 'lmain' }, h('button', { style: { display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0, textAlign: 'left' }, onclick: () => { if (on) return; bakeAll(); doc.active = i; if (tool === 'move') initTf(l); renderPanel('capas'); renderCtx(); req(); } }, c, h('div', { class: 'lname' }, h('div', {}, l.name), info ? h('small', {}, info) : null)), act(l.visible ? 'eye' : 'eye-off', l.visible ? 'Ocultar' : 'Mostrar', () => { setProp(l, 'visible', !l.visible); renderPanel('capas'); }, l.visible ? '' : 'off'), grip)); dragRow(grip, row, i);
    if (on) { let o0 = l.opacity; row.append(h('div', { class: 'lprops' }, slider({ label: 'Opacidad', min: 0, max: 100, value: Math.round(l.opacity * 100), def: 100, fmt: (v) => v + '%', onInput: (v) => setProp(l, 'opacity', v / 100, false), onEnd: (v) => { setProp(l, 'opacity', v / 100, true, o0); o0 = v / 100; } }), h('div', { class: 'row' }, h('select', { class: 'inp', 'aria-label': 'Modo de fusión', onchange: (e) => { setProp(l, 'blend', e.target.value); renderPanel('capas'); } }, BLENDS.map(([v, n]) => h('option', { value: v, selected: v === l.blend }, n)))),
      h('div', { class: 'lacts' }, act('lock', 'Pintar solo sobre lo ya pintado', () => { setProp(l, 'lock', !l.lock); renderPanel('capas'); toast(l.lock ? 'Transparencia bloqueada: solo pintas sobre lo que ya existe' : 'Transparencia libre'); }, l.lock ? 'on' : ''), act('copy', 'Duplicar', duplicateLayer), act('merge', 'Combinar con la de abajo', mergeDown), act('text', 'Renombrar', async () => { const n = await promptText('Nombre de la capa', l.name); if (n) { setProp(l, 'name', n); renderPanel('capas'); } }), act('trash', 'Eliminar', () => deleteLayer(l), 'danger')))); } return row;
  });
  return [h('div', { class: 'phead' }, h('h3', {}, 'Capas'), act('image', 'Importar imagen como capa', importLayers), act('plus', 'Nueva capa', () => addLayer()), closeBtn()), h('div', { class: 'llist' }, rows), h('div', { class: 'memo' + (pc > 80 ? ' warn' : '') }, `${doc.layers.length} de ${maxLayers()} capas posibles`, h('i', { style: { '--m': pc + '%' } }))];
}
function dragRow(grip, row, i) {
  let d = null; grip.addEventListener('pointerdown', (e) => { e.preventDefault(); try { grip.setPointerCapture(e.pointerId); } catch {} const rows = [...panelEl.querySelectorAll('.lrow')]; row.classList.add('drag'); d = { y: e.clientY, rows, at: rows.indexOf(row), h: rows.map((r) => r.offsetHeight + 3), to: rows.indexOf(row) }; });
  grip.addEventListener('pointermove', (e) => { if (!d) return; const dy = e.clientY - d.y; row.style.transform = `translateY(${dy}px)`; const mid = row.offsetTop + dy + d.h[d.at] / 2; let to = 0; d.rows.forEach((r, k) => { if (k !== d.at && r.offsetTop + d.h[k] / 2 < mid) to++; }); d.to = to; d.rows.forEach((r, k) => { if (k === d.at) return; const s = k > d.at && k <= to ? -d.h[d.at] : k < d.at && k >= to ? d.h[d.at] : 0; r.style.transform = s ? `translateY(${s}px)` : ''; }); });
  const end = () => { if (!d) return; const n = doc.layers.length, to = n - 1 - d.to; d = null; bakeAll(); if (to === i) renderPanel('capas'); else reorder(i, to); }; grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', () => { if (d) { d = null; renderPanel('capas'); } });
}
export function topActions() {
  if (!doc) return []; return [{ icon: 'filters', label: 'Ajustar', on: panel === 'ajustar', run: () => (adjust ? endAdjust(false) : beginAdjust()) }, { icon: 'sym', label: 'Simetría', on: O.sym !== 'off', run: (b) => popMenu(b, SYMMETRY.map(([k, n]) => ({ label: n, on: O.sym === k, run: () => { O.sym = k; saveSettings(); fire('undo-change'); if (k !== 'off' && !['brush', 'eraser'].includes(tool)) setTool('brush'); req(); } }))) }, { icon: 'layers', label: 'Capas', on: panel === 'capas', run: () => setPanel(panel === 'capas' ? null : 'capas') }, { icon: 'more', label: 'Más', run: (b) => popMenu(b, menuItems()) }];
}
function menuItems() { return [{ label: 'Importar imagen como capa', icon: 'image', run: importLayers }, { label: 'Cambiar tamaño', icon: 'fit', run: resizeDialog }, { label: 'Girar a la derecha', icon: 'rot-r', run: () => rotateDoc(1) }, { label: 'Girar a la izquierda', icon: 'rot-l', run: () => rotateDoc(-1) }, '-', { label: 'Ver completo', hint: 'O dos toques con un dedo', icon: 'fit', run: () => fit() }, { label: 'Ver a tamaño real', icon: 'zoom-in', run: actual }, '-', { label: 'Ver el proceso', icon: 'clock', run: () => TL.play(doc) }]; }
function renderAll() { if (!root) return; root.style.setProperty('--ink', O.color); renderTray(); renderCtx(); renderSides(); renderPanel(); fire('undo-change'); fire('doc-change'); req(); }

export async function newDocDialog() {
  const P = [['Pantalla', 2048, 1536], ['Vertical', 1536, 2048], ['Cuadrado', 1600, 1600], ['Historia', 1080, 1920], ['Video', 1920, 1080], ['Hoja A4', 1654, 2339]], st = (settings.newDoc ||= { w: 2048, h: 1536, bg: '#ffffff' }), W = h('input', { class: 'inp mono', type: 'number', inputmode: 'numeric', value: st.w }), Q = h('input', { class: 'inp mono', type: 'number', inputmode: 'numeric', value: st.h }), info = h('p', {}), grid = h('div', { class: 'presets' }); let bg = st.bg;
  const upd = () => { const [w, q, sc] = fitDims(clamp(+W.value || 16, 16, 8192), clamp(+Q.value || 16, 16, 8192)); info.textContent = `Hasta ${Math.max(1, Math.floor(MEM.layerBudget / (w * q * 4)) - 1)} capas a ${w}×${q}${sc ? ', el máximo que tu iPad maneja con fluidez' : ''}.`; grid.replaceChildren(...P.map(([n, a, b]) => { const k = 50 / Math.max(a, b); return h('button', { class: 'preset' + (+W.value === a && +Q.value === b ? ' on' : ''), onclick: () => { W.value = a; Q.value = b; upd(); } }, h('div', { class: 'sheet' }, h('i', { style: { width: a * k + 'px', height: b * k + 'px' } })), h('b', {}, n), h('small', { class: 'mono' }, `${a}×${b}`)); })); }; W.oninput = Q.oninput = upd; upd();
  const ok = await modal({ title: 'Lienzo nuevo', wide: true, body: h('div', { class: 'col' }, grid, h('div', { class: 'row' }, h('label', { class: 'fld' }, 'Ancho', W), h('label', { class: 'fld' }, 'Alto', Q), h('div', { class: 'fld', style: { flex: 2 } }, 'Fondo', seg([['#ffffff', 'Blanco'], ['#111111', 'Negro'], ['transparent', 'Sin fondo']], bg, (v) => (bg = v), 'fill'))), info), actions: [{ label: 'Cancelar', value: false }, { label: 'Crear', kind: 'primary', value: true }] });
  if (!ok) return false; st.w = clamp(+W.value || 2048, 16, 8192); st.h = clamp(+Q.value || 1536, 16, 8192); st.bg = bg; saveSettings(); await newDoc(st.w, st.h, bg); return true;
}
export async function rename() { const n = await promptText('Nombre de la obra', doc.name); if (n) { doc.name = n; saveProject(true); fire('doc-change'); } }
export const docName = () => doc?.name || '';

/* ================= montaje ================= */
export function mount(el) {
  root = el; stage = h('div', { class: 'stage' }, cv = h('canvas', { class: 'ed-cv', 'aria-label': 'Lienzo de dibujo' })); cx = ctx2d(cv); stage.insertAdjacentHTML('beforeend', '<svg class="sel" style="display:none"></svg>'); selSvg = $('.sel', stage);
  const wedge = (x) => { x.beginPath(); x.moveTo(33, 320); x.lineTo(43, 320); x.lineTo(58, 34); x.arc(38, 34, 20, 0, Math.PI, true); x.closePath(); x.fillStyle = '#5a5a60'; x.fill(); }, fade = (x) => { x.save(); x.beginPath(); x.roundRect ? x.roundRect(22, 22, 32, 304, 16) : x.rect(22, 22, 32, 304); x.clip(); x.fillStyle = '#6a6a70'; x.fillRect(0, 0, 76, 348); x.fillStyle = '#4a4a50'; for (let y = 0; y < 44; y++) for (let i = 0; i < 4; i++) if ((y + i) % 2) x.fillRect(22 + i * 8, 22 + y * 8, 8, 8); const c = tool === 'brush' ? O.color : '#f4f2ed', g = x.createLinearGradient(0, 22, 0, 326); g.addColorStop(0, c); g.addColorStop(1, c + '00'); x.fillStyle = g; x.fillRect(0, 0, 76, 348); x.restore(); };
  vSize = vslider(wedge, szGet, szSet, 'Tamaño', () => toolSize() + ' px'); vOp = vslider(fade, opGet, opSet, 'Opacidad', () => Math.round(opGet() * 100) + '%'); sidesEl = h('div', { class: 'sides' }, vSize, vOp); peekEl = h('div', { class: 'peek' }, h('canvas', { width: 340, height: 316 }), h('span'));
  ctxEl = h('div', { class: 'ctx' }); trayEl = h('div', { class: 'tray', role: 'toolbar', 'aria-label': 'Herramientas' }); dock = h('div', { class: 'dock' }, ctxEl, trayEl); panelEl = h('aside', { class: 'panel' }); root.append(stage, sidesEl, peekEl, panelEl, dock);
  G = attachGestures(cv, { view: V, rotate: true, ready: () => !!doc?.layers.length, down, move, up, cancel, tap2: undo, tap3: redo, dbl: () => (V.fitted ? actual() : fit()), gestureStart: flatOn, gestureEnd: flatOff, hover: (p) => { hover = p; if (!stroke && toolSize()) req(); }, longPress: { start: (p, q) => { const r = cv.getBoundingClientRect(); flatOff(); loupe(p, q.x + r.left, q.y + r.top); }, move: (p, q) => { const r = cv.getBoundingClientRect(); loupe(p, q.x + r.left, q.y + r.top); }, end: (ok) => endLoupe(ok) } });
  new ResizeObserver(resize).observe(stage); renderAll();
}
export function show() { visible = true; resize(); renderSides(); if (doc && pendingFit) fit(0); req(); }
export async function hide() { visible = false; G?.abort(); if (stroke) cancel(); if (adjust) endAdjust(false); flatOff(); freeViewCaches(); await saveProject(); }
export function refresh() { renderSides(); if (doc && V.fitted) fit(); req(); }
export function onKey(e) {
  if (!doc) return false; const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey; if (mod && k === 'z') { e.shiftKey ? redo() : undo(); return true; } if (mod && k === 's') { saveProject(true); return true; } if (mod && k === 'd') { setSel(null); return true; } if (mod) return false;
  const m = { b: 'brush', e: 'eraser', s: 'clone', j: 'heal', r: 'blur', w: 'smudge', l: 'select', v: 'move', g: 'fill', t: 'text', c: 'crop' }; if (m[k]) { setTool(m[k]); return true; } if ((k === '[' || k === ']') && toolSize()) { szSet(clamp(szGet() + (k === ']' ? 0.03 : -0.03), 0, 1)); renderSides(); req(); return true; } if (k === '0') { fit(); return true; } if (k === '1') { actual(); return true; } if (k === 'i') { picking = true; renderCtx(); return true; } if (k === 'escape' && (sel || panel)) { sel ? setSel(null) : setPanel(null); return true; } if (k === 'enter' && tool === 'crop') { applyCrop(); return true; } if ((k === 'delete' || k === 'backspace') && sel) { clearLayer(); return true; } return false;
}
export const _test = { get doc() { return doc; }, V, H, O, setTool, setSel, get sel() { return sel; }, get cloneSrc() { return cloneSrc; }, get stroke() { return stroke; }, get flat() { return flat; }, get crop() { return crop; }, set crop(c) { crop = c; }, get adjust() { return adjust; }, bset, render, addLayer, fillAt, saveProject, beginAdjust, applyCrop, mergeDown, reorder, deleteLayer };
