// Trazo · notas a mano con Apple Pencil (PWA, sin conexión)
import * as G from './geom.js?v=7';
import * as TP from './templates.js?v=4';
import * as AI from './ai.js?v=2';

const VERSION = '8.1.0';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = n => Math.round(n * 100) / 100;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => performance.now();
const DPR = () => Math.min(window.devicePixelRatio || 1, PERF.dpr);
// Perfiles de rendimiento. «Equilibrado» está pensado para el iPad mini 5 (A12, 3 GB): lienzos más
// pequeños, menos páginas montadas a la vez y contornos con menos vértices.
const PERF_PROFILES = {
  quality: { label: 'Calidad', cap: 6e6, det: 5e6, above: 0.5, below: 1.5, step: 0.45, dpr: 2 },
  balanced: { label: 'Equilibrado', cap: 4e6, det: 3.5e6, above: 0.3, below: 1.0, step: 0.6, dpr: 2 },
  light: { label: 'Ligero', cap: 2.6e6, det: 2.2e6, above: 0.15, below: 0.6, step: 0.8, dpr: 1.6 },
};
let PERF = PERF_PROFILES.balanced;
// Tema de la interfaz: oscuro, claro o según el iPad
const mqDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = S.theme === 'auto' ? (mqDark.matches ? 'dark' : 'light') : S.theme;
  document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]')?.setAttribute('content', '#17181b');
}
const isDark = hex => { const [r, g, b] = G.hexToRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.45; };

// ---------- Ajustes ----------
const S = Object.assign({
  fingerDraw: false, penSeen: false, haptics: true, gestures: true, pressureGamma: 0.8,
  autoShape: true, holdMs: 450, paperType: 'ruled', paperColor: '#ffffff', pageSize: 'letter',
  sort: 'updated', exportPaper: true, fullWidth: true, lastBackup: 0, bkSnooze: 0, hideTools: false, railCol: false, paperTex: false, paperSp: 0, paperSrc: null, pageLand: false, favTpl: [], myTpl: [], stab: 0.18, shapeMode: 'auto', railSide: 'left', recent: [], perf: 'balanced', aiLang: 'es',
  theme: 'dark', predict: true, scribble: true, eraserBack: false, palm: true, hand: 'right', pinch: true, lock: false, zwMag: 2.4,
}, JSON.parse(localStorage.getItem('trazo.s') || '{}'));
if (S.autoShape === false && !localStorage.getItem('trazo.s2')) S.shapeMode = 'off';
localStorage.setItem('trazo.s2', '1');
PERF = PERF_PROFILES[S.perf] || PERF_PROFILES.balanced;
// v8: el grosor pasó a la barra superior; la barra lateral queda como opción en Ajustes
if (!S.ui8) { S.ui8 = true; S.railSide = 'off'; if (S.holdMs === 450) S.holdMs = 500; }
// v8.1: los toques de 2, 3 y 4 dedos se confundían con la palma; quedan apagados salvo que los enciendas
if (!S.ui81) { S.ui81 = true; S.gestures = false; }
const saveS = () => localStorage.setItem('trazo.s', JSON.stringify(S));

function buzz(ms = 8) { if (S.haptics && navigator.vibrate) try { navigator.vibrate(ms); } catch (_) {} }

// ---------- Base de datos (IndexedDB) ----------
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('trazo', 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of ['meta', 'docs', 'pdfs', 'blobs', 'audio', 'folders', 'ai'])
          if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  _req(store, mode, fn) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction(store, mode);
      const q = fn(tx.objectStore(store));
      tx.oncomplete = () => res(q && q.result);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  },
  get(s, id) { return this._req(s, 'readonly', o => o.get(id)); },
  put(s, v) { return this._req(s, 'readwrite', o => o.put(v)); },
  del(s, id) { return this._req(s, 'readwrite', o => o.delete(id)); },
  all(s) { return this._req(s, 'readonly', o => o.getAll()); },
};

// ---------- Herramientas ----------
// Influencia de la presión en el grosor (0 = uniforme). Se guarda con cada trazo.
const DEF_PI = { pen: 0.35, ball: 0, pencil: 0.4, hl: 0 };
// 8 niveles de grosor por herramienta, del más fino al más grueso (unidades = puntos PDF)
const TOOL_DEF = {
  pen: { palette: ['#111827', '#1d4ed8', '#dc2626', '#047857', '#7c3aed', '#ea580c', '#0891b2', '#db2777'], sizes: [0.5, 0.8, 1.2, 1.7, 2.4, 3.4, 4.8, 7], def: 3, opacity: 1 },
  ball: { palette: ['#0f172a', '#1e40af', '#b91c1c', '#15803d', '#6d28d9', '#0e7490', '#a16207', '#be185d'], sizes: [0.4, 0.6, 0.9, 1.2, 1.6, 2.2, 3, 4.2], def: 3, opacity: 1 },
  pencil: { palette: ['#374151', '#6b7280', '#1e3a8a', '#7f1d1d', '#14532d', '#78350f', '#9d174d', '#4c1d95'], sizes: [0.5, 0.8, 1.2, 1.7, 2.4, 3.3, 4.6, 6.5], def: 3, opacity: 0.92 },
  hl: { palette: ['#fde047', '#86efac', '#f9a8d4', '#93c5fd', '#fdba74', '#c4b5fd', '#67e8f9', '#fca5a5'], sizes: [4, 6, 9, 12, 16, 21, 28, 36], def: 4, opacity: 0.4 },
  eraser: { sizes: [3, 5, 8, 12, 18, 26, 38, 56], def: 3, mode: 'stroke', hlOnly: false },
  lasso: {},
  text: { palette: ['#111827', '#1d4ed8', '#dc2626', '#047857', '#7c3aed', '#ea580c', '#0891b2', '#db2777'], sizes: [9, 11, 13, 16, 20, 24, 32, 44], def: 3 },
  laser: { palette: ['#ef4444', '#22c55e', '#06b6d4', '#f59e0b'] },
};
const TOOL_NAME = { pen: 'Pluma', ball: 'Bolígrafo', pencil: 'Lápiz', hl: 'Resaltador', eraser: 'Borrador', lasso: 'Lazo', text: 'Texto', laser: 'Puntero láser' };
applyTheme();
// los controles flotantes van del lado contrario a la mano que escribe
function applyHand() { $('#editor').classList.toggle('lefty', S.hand === 'left'); }
applyHand();
mqDark.addEventListener?.('change', () => { applyTheme(); if (ED.note) renderToolOpts(); });

const INK = ['pen', 'ball', 'pencil', 'hl'];
const T = (() => {
  const saved = JSON.parse(localStorage.getItem('trazo.t') || '{}');
  const o = {};
  for (const k in TOOL_DEF) {
    const d = TOOL_DEF[k];
    const sv = Object.assign({}, saved[k] || {});
    if (d.sizes && sv.sizes && sv.sizes.length !== d.sizes.length) {
      // migración de 3 a 8 niveles: conserva el grosor más parecido
      const old = sv.size; delete sv.sizes;
      sv.size = d.sizes.reduce((a, b) => (Math.abs(b - old) < Math.abs(a - old) ? b : a));
    }
    if (sv.opacity == null) delete sv.opacity;
    if (d.palette && sv.palette && sv.palette.length < d.palette.length) sv.palette = sv.palette.concat(d.palette.slice(sv.palette.length));
    o[k] = Object.assign({ palette: d.palette ? d.palette.slice() : null, sizes: d.sizes ? d.sizes.slice() : null,
      color: d.palette ? d.palette[0] : null, size: d.sizes ? d.sizes[d.def] : null, opacity: d.opacity, mode: d.mode, hlOnly: d.hlOnly, pi: DEF_PI[k] }, sv);
  }
  return o;
})();
let curTool = localStorage.getItem('trazo.cur') || 'pen';
let FAVS = JSON.parse(localStorage.getItem('trazo.fav') || 'null') || [
  { tool: 'pen', color: '#111827', size: 1.7 }, { tool: 'pen', color: '#1d4ed8', size: 1.7 },
  { tool: 'ball', color: '#dc2626', size: 1.2 }, { tool: 'hl', color: '#fde047', size: 16 },
];
const saveT = () => { localStorage.setItem('trazo.t', JSON.stringify(T)); localStorage.setItem('trazo.cur', curTool); };
const saveFav = () => localStorage.setItem('trazo.fav', JSON.stringify(FAVS));

// ---------- Librerías externas (perezosas) ----------
let _pdfjs = null;
async function getPdfjs() {
  if (!_pdfjs) {
    _pdfjs = await import('./vendor/pdf.min.mjs');
    _pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', location.href).href;
  }
  return _pdfjs;
}
let _pdflib = null;
function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  if (!_pdflib) _pdflib = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js';
    s.onload = () => res(window.PDFLib); s.onerror = () => rej(new Error('No se pudo cargar pdf-lib'));
    document.head.append(s);
  });
  return _pdflib;
}
const pdfDocs = new Map(); // pdfId -> Promise<PDFDocumentProxy>
function getPdfDoc(id) {
  if (!pdfDocs.has(id)) pdfDocs.set(id, (async () => {
    const rec = await DB.get('pdfs', id);
    if (!rec) throw new Error('PDF no encontrado');
    const lib = await getPdfjs();
    return lib.getDocument({ data: new Uint8Array(rec.buf.slice(0)), isEvalSupported: false, maxImageSize: 4096 * 4096, canvasMaxAreaInBytes: 64 * 1048576 }).promise;
  })());
  return pdfDocs.get(id);
}
// Libera la memoria de los PDF abiertos (el iPad mini 5 tiene poca RAM)
function releasePdfs() {
  for (const p of pdfDocs.values()) p.then(d => d.destroy()).catch(() => {});
  pdfDocs.clear();
}
function cleanupPdfPage(page) {
  if (!page.pdf || !pdfDocs.has(page.pdf.id)) return;
  pdfDocs.get(page.pdf.id).then(d => d.getPage(page.pdf.index + 1)).then(pg => pg.cleanup()).catch(() => {});
}

// ---------- UI genérica ----------
function toast(msg, ms = 2200, action) {
  const t = $('#toast'); t.textContent = msg;
  t.classList.toggle('top', !!(ED.note && !$('#modalWrap,#tplWrap')));
  t.style.pointerEvents = action ? 'auto' : 'none';
  if (action) {
    const b = document.createElement('button'); b.className = 'tbtn'; b.textContent = action.label;
    b.onclick = () => { t.classList.remove('show'); action.fn(); };
    t.append(b);
  }
  t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}
function busy(msg) {
  let b = $('#busy');
  if (msg === false) { b && b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'busy'; b.innerHTML = '<div class="spin"></div><div class="m"></div>'; document.body.append(b); }
  $('.m', b).textContent = msg || 'Procesando…';
}
function closePop() { $('#pop')?.remove(); $('#popShade')?.remove(); }
function popover(anchor, html, onMount) {
  closePop(); $('#toast').classList.remove('show');
  const shade = document.createElement('div'); shade.id = 'popShade';
  const pop = document.createElement('div'); pop.id = 'pop'; pop.innerHTML = html;
  shade.addEventListener('pointerdown', e => {
    e.preventDefault(); closePop();
    // con el lápiz, el mismo toque que cierra el panel ya empieza a escribir
    if (e.pointerType === 'pen' && ED.note && !$('#modalWrap,#tplWrap')) { const t = document.elementFromPoint(e.clientX, e.clientY); if (t && t.closest('#zwBody')) zwDown(e); else if (t && t.closest('.page')) onDown(e, t); }
  });
  shade.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  document.body.append(shade, pop);
  let r = anchor.getBoundingClientRect();
  if (!r.width && ED.note) r = $('#btnMore').getBoundingClientRect(); // botón guardado en el menú ⋯
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  const x = r.left + r.width / 2 - pw / 2; let y = r.bottom + 8;
  if (y + ph > innerHeight - 10) y = Math.max(10, r.top - ph - 8);
  pop.style.left = clamp(x, 8, innerWidth - pw - 8) + 'px'; pop.style.top = y + 'px';
  onMount && onMount(pop);
  return pop;
}
function modal(title, body, { footer = '', onMount, wide = false } = {}) {
  closeModal(); $('#toast').classList.remove('show');
  const w = document.createElement('div'); w.id = 'modalWrap';
  w.innerHTML = `<div class="modal" style="${wide ? 'width:min(760px,100%)' : ''}"><header><span>${title}</span><button class="ib x" data-close aria-label="Cerrar"><svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header><div class="mb">${body}</div>${footer ? `<footer>${footer}</footer>` : ''}</div>`;
  w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-close]')) closeModal(); });
  document.body.append(w);
  onMount && onMount(w);
  return w;
}
function closeModal() { const m = $('#modalWrap'); if (m) { m._onClose && m._onClose(); m.remove(); } }
function confirmDlg(msg, okLabel = 'Eliminar') {
  return new Promise(res => {
    const w = modal('Confirmar', `<p style="margin:0">${esc(msg)}</p>`, { footer: `<button class="btn" data-no>Cancelar</button><button class="btn danger" data-ok>${esc(okLabel)}</button>` });
    w._onClose = () => res(false);
    $('[data-no]', w).onclick = () => closeModal();
    $('[data-ok]', w).onclick = () => { w._onClose = null; closeModal(); res(true); };
  });
}
function promptDlg(title, value = '', okLabel = 'Guardar') {
  return new Promise(res => {
    const w = modal(title, `<input class="field" id="pdIn" value="${esc(value)}" autocomplete="off">`, { footer: `<button class="btn" data-no>Cancelar</button><button class="btn primary" data-ok>${esc(okLabel)}</button>` });
    const inp = $('#pdIn', w); setTimeout(() => { inp.focus(); inp.select(); }, 50);
    w._onClose = () => res(null);
    const ok = () => { w._onClose = null; const v = inp.value.trim(); closeModal(); res(v || null); };
    $('[data-no]', w).onclick = () => closeModal();
    $('[data-ok]', w).onclick = ok;
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
  });
}
function pickFile(input) {
  return new Promise(res => {
    input.value = '';
    input.onchange = () => res(input.files && input.files[0] ? input.files[0] : null);
    input.click();
  });
}
// Entrega un archivo: menú Compartir (Guardar en Archivos) o descarga.
// Si Safari bloquea el menú porque la preparación tardó, ofrece un botón para abrirlo con un toque.
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function deliver(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  const canShare = navigator.canShare && navigator.share && navigator.canShare({ files: [file] });
  if (!canShare) { download(blob, name); return true; }
  try { await navigator.share({ files: [file], title: name }); return true; }
  catch (e) {
    if (e.name === 'AbortError') return false;
    return new Promise(res => {
      const w = modal('Archivo listo', `<p style="margin-top:0"><b>${esc(name)}</b> (${blob.size < 1048576 ? Math.max(1, Math.round(blob.size / 1024)) + ' KB' : (blob.size / 1048576).toFixed(1) + ' MB'})</p><p style="font-size:13px;color:var(--mut)">Toca <b>Guardar en Archivos</b> y elige <b>En mi iPad</b>.</p>`,
        { footer: '<button class="btn" id="dlD">Descargar</button><button class="btn primary" id="dlS">Guardar en Archivos</button>' });
      w._onClose = () => res(false);
      $('#dlS', w).onclick = async () => { try { await navigator.share({ files: [file], title: name }); w._onClose = null; closeModal(); res(true); } catch (er) { if (er.name !== 'AbortError') { download(blob, name); w._onClose = null; closeModal(); res(true); } } };
      $('#dlD', w).onclick = () => { download(blob, name); w._onClose = null; closeModal(); res(true); };
    });
  }
}
const safeName = s => (s || 'nota').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 80) || 'nota';
const fmtDate = t => new Date(t).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' });
const fmtTime = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ================================================================
//  Papel
// ================================================================
const PAPER_COLORS = [['#ffffff', 'Blanco'], ['#faf6ee', 'Marfil'], ['#fff8c5', 'Amarillo'], ['#2b2b2e', 'Grafito'], ['#e3ebf0', 'Celeste'], ['#e8d9ae', 'Kraft'], ['#0b0b0c', 'Negro'], ['#1f2a24', 'Pizarra verde']];
// Temas rápidos: color + plantilla + textura
const PAPER_THEMES = [
  ['Blanco rayado', { t: 'ruled', c: '#ffffff', x: 0 }], ['Blanco cuadriculado', { t: 'grid', c: '#ffffff', x: 0 }],
  ['Negro rayado', { t: 'ruled', c: '#0b0b0c', x: 0 }], ['Negro cuadriculado', { t: 'grid', c: '#0b0b0c', x: 0 }],
  ['Texturizado rayado', { t: 'ruled', c: '#f3ecdc', x: 1 }], ['Texturizado cuadriculado', { t: 'grid', c: '#f3ecdc', x: 1 }],
  ['Pizarra texturizada', { t: 'ruled', c: '#1f2328', x: 1 }], ['Kraft punteado', { t: 'dots', c: '#d9c4a0', x: 1 }],
];
// Textura de papel: mosaico de 512 px con grano, fibras y manchas suaves (semilla fija)
const TEX_UNITS = 220;
const TEX = {};
function texTile(dark) {
  const key = dark ? 'd' : 'l';
  if (TEX[key]) return TEX[key];
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d');
  let seed = 1234567;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  x.fillStyle = '#fff'; x.fillRect(0, 0, N, N);
  // manchas grandes (se repiten en las 4 esquinas para que el mosaico no tenga cortes)
  for (let i = 0; i < 70; i++) {
    const cx = rnd() * N, cy = rnd() * N, r = 30 + rnd() * 110, a = 0.025 + rnd() * 0.035;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const g = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
      g.addColorStop(0, `rgba(120,100,70,${a})`); g.addColorStop(1, 'rgba(120,100,70,0)');
      x.fillStyle = g; x.fillRect(cx + ox - r, cy + oy - r, 2 * r, 2 * r);
    }
  }
  // fibras
  x.lineCap = 'round';
  for (let i = 0; i < 420; i++) {
    const cx = rnd() * N, cy = rnd() * N, L = 4 + rnd() * 22, a = rnd() * Math.PI;
    x.strokeStyle = `rgba(90,80,60,${0.05 + rnd() * 0.09})`; x.lineWidth = 0.6 + rnd() * 0.9;
    x.beginPath(); x.moveTo(cx, cy);
    x.quadraticCurveTo(cx + Math.cos(a) * L / 2 + (rnd() - 0.5) * 6, cy + Math.sin(a) * L / 2 + (rnd() - 0.5) * 6, cx + Math.cos(a) * L, cy + Math.sin(a) * L);
    x.stroke();
  }
  // grano fino
  const id = x.getImageData(0, 0, N, N), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * 26;
    d[i] = clamp(d[i] + n, 0, 255); d[i + 1] = clamp(d[i + 1] + n, 0, 255); d[i + 2] = clamp(d[i + 2] + n * 0.9, 0, 255);
    if (dark) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; }
  }
  x.putImageData(id, 0, 0);
  return (TEX[key] = c);
}
function drawTexture(ctx, w, h, dark) {
  const pat = ctx.createPattern(texTile(dark), 'repeat');
  try { pat.setTransform(new DOMMatrix().scale(TEX_UNITS / 512)); } catch (_) {}
  ctx.save(); ctx.globalCompositeOperation = dark ? 'screen' : 'multiply'; ctx.fillStyle = pat; ctx.fillRect(0, 0, w, h); ctx.restore();
}
// En papel oscuro la tinta muy oscura se muestra clara (como el modo oscuro de Notability)
const INV = new Map();
function inkFor(c, dark) {
  if (!dark) return c;
  let v = INV.get(c);
  if (v === undefined) { const [r, g, b] = G.hexToRgb(c); v = (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.22 ? '#f1f1ee' : c; INV.set(c, v); }
  return v;
}
const pageDark = page => !page.pdf && !!page.paper && isDark(page.paper.c);
const rgba = c => `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`;
function drawPaper(ctx, w, h, paper, onImg) {
  ctx.fillStyle = paper.c || '#ffffff'; ctx.fillRect(0, 0, w, h);
  if (paper.t === 'img' && paper.src) { const im = getImg(paper.src, onImg); if (im) ctx.drawImage(im, 0, 0, w, h); }
  if (paper.x) drawTexture(ctx, w, h, isDark(paper.c || '#ffffff'));
  const g = TP.paperGeometry(w, h, paper);
  ctx.lineCap = 'butt';
  for (const [x1, y1, x2, y2, c, lw] of g.lines) {
    ctx.strokeStyle = rgba(c); ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  for (const [x, y, r, c] of g.dots) { ctx.fillStyle = rgba(c); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  for (const [x, y, rw, rh, c, lw, fill] of g.rects) {
    if (fill) { ctx.fillStyle = rgba(fill); ctx.fillRect(x, y, rw, rh); }
    ctx.strokeStyle = rgba(c); ctx.lineWidth = lw; ctx.strokeRect(x, y, rw, rh);
  }
  for (const [x, y, str, size, c, bold] of g.texts) {
    ctx.fillStyle = rgba(c); ctx.font = `${bold ? '700 ' : ''}${size}px Helvetica, Arial, sans-serif`; ctx.textBaseline = 'alphabetic';
    ctx.fillText(str, x, y);
  }
}

// ================================================================
//  Trazos: contorno, caché y dibujo
// ================================================================
const strideOf = st => (st.g ? 2 : 3);
function strokeOpts(st, extra) {
  return Object.assign({ size: st.s, infl: st.k === 'hl' ? 0 : (st.pi ?? DEF_PI[st.k] ?? 0), cap: st.k === 'hl' ? 'flat' : 'round', smooth: st.v !== 2, step: PERF.step }, extra || {});
}
function flatToPts(flat) { const a = []; for (let i = 0; i + 2 < flat.length; i += 3) a.push([flat[i], flat[i + 1], flat[i + 2]]); return a; }
// contorno vectorial del trazo: lista de polígonos (tramos con puntas redondas)
function outlineOf(st) { return G.strokeOutline(flatToPts(st.p), strokeOpts(st)); }
function polyPath(pieces) {
  const p = new Path2D();
  for (const poly of pieces) {
    if (!poly || poly.length < 3) continue;
    p.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) p.lineTo(poly[i][0], poly[i][1]);
    p.closePath();
  }
  return p;
}
function geoPath(st) {
  const p = new Path2D(), f = st.p;
  p.moveTo(f[0], f[1]);
  for (let i = 2; i + 1 < f.length; i += 2) p.lineTo(f[i], f[i + 1]);
  if (st.cl) p.closePath();
  if (f.length === 2) p.lineTo(f[0] + 0.01, f[1]);
  return p;
}
let PATHS = new WeakMap();
function pathOf(st) {
  let p = PATHS.get(st);
  if (!p) { p = st.g ? geoPath(st) : polyPath(outlineOf(st)); PATHS.set(st, p); }
  return p;
}
const BBS = new WeakMap();
function bbOf(st) {
  let b = BBS.get(st);
  if (!b) { b = G.bbox(G.toPairs(st.p, strideOf(st))); const m = st.s / 2 + 1; b = { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m }; BBS.set(st, b); }
  return b;
}
// Grano de grafito: ruido a varias escalas, sin cortes en el mosaico (imita los poros del papel)
let GRAIN = null;
function grain(N) {
  if (GRAIN) return GRAIN;
  let seed = 97531;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const oct = step => {
    const m = N / step, v = Float32Array.from({ length: m * m }, rnd), sm = t => t * t * (3 - 2 * t);
    return (x, y) => {
      const fx = x / step, fy = y / step, x0 = Math.floor(fx) % m, y0 = Math.floor(fy) % m, x1 = (x0 + 1) % m, y1 = (y0 + 1) % m, tx = sm(fx % 1), ty = sm(fy % 1);
      return (v[y0 * m + x0] * (1 - tx) + v[y0 * m + x1] * tx) * (1 - ty) + (v[y1 * m + x0] * (1 - tx) + v[y1 * m + x1] * tx) * ty;
    };
  };
  const a = oct(2), b = oct(4), c = oct(12);
  GRAIN = new Uint8ClampedArray(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const n = a(x, y) * 0.55 + b(x, y) * 0.37 + c(x, y) * 0.08; GRAIN[y * N + x] = 105 + clamp((n - 0.24) / 0.36, 0, 1) * 150; }
  return GRAIN;
}
const PATTERNS = new Map();
function pencilFill(ctx, color, k) {
  const key = color + '|' + k.toFixed(2);
  let pat = PATTERNS.get(key);
  if (!pat) {
    const N = 192, c = document.createElement('canvas'); c.width = c.height = N;
    const x = c.getContext('2d'), id = x.createImageData(N, N), [r, g, b] = G.hexToRgb(color), gr = grain(N);
    for (let i = 0; i < gr.length; i++) { id.data[i * 4] = r; id.data[i * 4 + 1] = g; id.data[i * 4 + 2] = b; id.data[i * 4 + 3] = gr[i]; }
    x.putImageData(id, 0, 0);
    pat = ctx.createPattern(c, 'repeat');
    try { pat.setTransform(new DOMMatrix().scale(1 / k)); } catch (_) {}
    if (PATTERNS.size > 40) PATTERNS.clear();
    PATTERNS.set(key, pat);
  }
  return pat;
}
function drawStroke(ctx, st, k, alpha = 1, dark = false) {
  ctx.globalAlpha = (st.o ?? 1) * alpha;
  const c = inkFor(st.c, dark);
  const fill = st.k === 'pencil' ? pencilFill(ctx, c, k) : c;
  if (st.g) {
    ctx.strokeStyle = fill; ctx.lineWidth = st.s; ctx.lineJoin = 'round'; ctx.lineCap = st.k === 'hl' ? 'butt' : 'round';
    ctx.stroke(pathOf(st));
  } else { ctx.fillStyle = fill; ctx.fill(pathOf(st)); }
  ctx.globalAlpha = 1;
}

// imágenes
const IMGS = new Map(); // src -> {img, p}
function getImg(src, onload) {
  let e = IMGS.get(src);
  if (e && e.img) return e.img;
  if (!e) {
    e = { img: null, waiters: [] }; IMGS.set(src, e);
    e.p = (async () => {
      const rec = await DB.get('blobs', src);
      if (!rec) return null;
      const url = URL.createObjectURL(new Blob([rec.buf], { type: rec.type }));
      const im = new Image(); im.src = url;
      await im.decode().catch(() => new Promise(r => { im.onload = r; im.onerror = r; }));
      e.img = im; e.waiters.forEach(f => f()); e.waiters = [];
      return im;
    })();
  }
  if (onload) e.waiters.push(onload);
  return null;
}
function releaseImgs() {
  for (const e of IMGS.values()) if (e.img) { try { URL.revokeObjectURL(e.img.src); } catch (_) {} e.img.src = ''; }
  IMGS.clear(); PATTERNS.clear();
}
async function loadImgs(items) { for (const it of items) if (it.type === 'img') { getImg(it.src); await IMGS.get(it.src).p; } }

// Dibuja el contenido (imágenes + resaltador + tinta) de una página sobre ctx con escala k
const outside = (b, c) => c && (b.x1 < c.x0 || b.x0 > c.x1 || b.y1 < c.y0 || b.y0 > c.y1);
function drawContent(ctx, page, k, { exclude = null, onImg = null, clip = null } = {}) {
  for (const it of page.items) {
    if (it.type !== 'img' || (exclude && exclude.items.has(it.id))) continue;
    if (clip && outside({ x0: it.x, y0: it.y, x1: it.x + it.w, y1: it.y + it.h }, clip)) continue;
    const im = getImg(it.src, onImg);
    if (im) { ctx.globalAlpha = it.o ?? 1; ctx.drawImage(im, it.x, it.y, it.w, it.h); ctx.globalAlpha = 1; }
    else { ctx.fillStyle = '#e5e7eb'; ctx.fillRect(it.x, it.y, it.w, it.h); }
  }
  const play = ED.play, dark = pageDark(page);
  const fade = st => (play && st.r && st.r.id === play.id && st.r.t > play.ms ? 0.16 : 1);
  const vis = clip ? page.strokes.filter(st => !outside(bbOf(st), clip)) : page.strokes;
  if (clip) ED.perf.culled = page.strokes.length - vis.length;
  for (const st of vis) if (st.k === 'hl' && !(exclude && exclude.ids.has(st.id))) drawStroke(ctx, st, k, fade(st), dark);
  for (const st of vis) if (st.k !== 'hl' && !(exclude && exclude.ids.has(st.id))) drawStroke(ctx, st, k, fade(st), dark);
}

// ================================================================
//  Estado de la biblioteca
// ================================================================
const LIB = { folder: 'all', q: '' };
let FOLDERS = [];

const DAY = 864e5, dayOf = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function whenGroup(t) {
  const d = Math.round((dayOf(Date.now()) - dayOf(t)) / DAY);
  if (d < 7) return 'Últimos 7 días'; if (d < 31) return 'Últimos 30 días';
  const s = new Date(t).toLocaleDateString('es-PE', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1);
}
function fmtWhen(t) {
  const d = Math.round((dayOf(Date.now()) - dayOf(t)) / DAY), D = new Date(t);
  if (d <= 0) return D.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
  if (d < 7) return D.toLocaleDateString('es-PE', { weekday: 'long' });
  return fmtDate(t);
}
async function renderLibrary() {
  const [metas, folders] = await Promise.all([DB.all('meta'), DB.all('folders')]);
  LIB.metas = metas;
  FOLDERS = folders.sort((a, b) => a.name.localeCompare(b.name));
  const counts = { all: metas.length, none: metas.filter(m => !m.folder).length };
  for (const f of FOLDERS) counts[f.id] = metas.filter(m => m.folder === f.id).length;
  const nav = $('#folders');
  const row = (id, name, color, menu) => `<button class="fold ${LIB.folder === id ? 'on' : ''}" data-f="${id}"><span class="dot" style="background:${color}"></span><span>${esc(name)}</span><span class="n">${counts[id] ?? 0}</span>${menu ? `<span class="ib" data-fm="${id}" style="width:28px;height:28px;margin-right:-6px"><svg class="i" viewBox="0 0 24 24" style="width:18px"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg></span>` : ''}</button>`;
  nav.innerHTML = row('all', 'Todas las notas', '#f59e0b') + row('none', 'Sin carpeta', '#64748b') +
    (FOLDERS.length ? '<div class="ph">Carpetas</div>' : '') + FOLDERS.map(f => row(f.id, f.name, f.color, true)).join('');
  const fName = LIB.folder === 'all' ? 'Todas las notas' : LIB.folder === 'none' ? 'Sin carpeta' : (FOLDERS.find(f => f.id === LIB.folder)?.name || 'Carpeta');
  $('#libTitle').textContent = fName;
  const q = LIB.q.toLowerCase();
  let list = metas.filter(m => LIB.folder === 'all' || (LIB.folder === 'none' ? !m.folder : m.folder === LIB.folder));
  if (q) list = list.filter(m => (m.title || '').toLowerCase().includes(q) || (m.txt || '').toLowerCase().includes(q));
  const sorters = { updated: (a, b) => b.updated - a.updated, created: (a, b) => b.created - a.created, title: (a, b) => (a.title || '').localeCompare(b.title || '') };
  list.sort(sorters[S.sort] || sorters.updated);
  $('#libCount').textContent = list.length === 1 ? '1 nota' : `${list.length} notas`;
  const grid = $('#grid'), fcol = Object.fromEntries(FOLDERS.map(f => [f.id, f.color]));
  const card = m => `<div class="card ${m.land ? 'land' : ''}" data-id="${m.id}" role="button" tabindex="0">
      <div class="th ${(m.count || 1) > 1 ? 'multi' : ''}" style="--fc:${fcol[m.folder] || 'transparent'}">${m.thumb ? `<img src="${m.thumb}" alt="" loading="lazy" decoding="async">` : ''}${m.hasPdf ? '<span class="pdfb">PDF</span>' : ''}${m.pin ? '<span class="pinb"><svg class="i" viewBox="0 0 24 24"><path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/></svg></span>' : ''}</div>
      <div class="inf"><div class="tt">${esc(m.title || 'Sin título')}</div><div class="md">${fmtWhen(S.sort === 'created' ? m.created : m.updated)} · ${m.count || 1} pág.</div></div>
      <button class="ib more" data-more="${m.id}" aria-label="Opciones"><svg class="i" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg></button>
    </div>`;
  // agrupa por fecha: fijadas, últimos 7 y 30 días, meses
  const groups = new Map(), put = (k, m) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); };
  for (const m of list) put(m.pin ? 'Fijadas' : q ? 'Resultados' : S.sort === 'title' ? '' : whenGroup(S.sort === 'created' ? m.created : m.updated), m);
  const order = [...groups.keys()]; if (groups.has('Fijadas')) { order.splice(order.indexOf('Fijadas'), 1); order.unshift('Fijadas'); }
  grid.innerHTML = order.map(k => (k ? `<h3 class="gh">${k}</h3>` : groups.size > 1 ? '<h3 class="gh">Notas</h3>' : '') + groups.get(k).map(card).join('')).join('');
  $('#empty').classList.toggle('hidden', list.length > 0);
  backupBanner(metas.length);
  grid.classList.toggle('hidden', list.length === 0);
}

$('#folders').addEventListener('click', async e => {
  const fm = e.target.closest('[data-fm]');
  if (fm) { e.stopPropagation(); folderMenu(fm, fm.dataset.fm); return; }
  const b = e.target.closest('[data-f]'); if (!b) return;
  LIB.folder = b.dataset.f; $('#sidebar').classList.remove('open'); renderLibrary();
});
function folderMenu(anchor, id) {
  const f = FOLDERS.find(x => x.id === id); if (!f) return;
  popover(anchor, `<button class="menu-i" data-a="ren">Renombrar</button><button class="menu-i" data-a="ipad">Guardar carpeta en el iPad</button><div class="ph">Color</div><div class="pal">${['#f59e0b', '#06b6d4', '#22c55e', '#ef4444', '#a855f7', '#ec4899', '#64748b', '#eab308', '#3b82f6', '#14b8a6', '#f97316', '#e5e7eb'].map(c => `<button class="sw" data-c="${c}" style="background:${c}"></button>`).join('')}</div><button class="menu-i danger" data-a="del">Eliminar carpeta</button>`, pop => {
    pop.addEventListener('click', async e => {
      const c = e.target.closest('[data-c]');
      if (c) { f.color = c.dataset.c; await DB.put('folders', f); closePop(); renderLibrary(); return; }
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      closePop();
      if (a === 'ren') { const n = await promptDlg('Renombrar carpeta', f.name); if (n) { f.name = n; await DB.put('folders', f); renderLibrary(); } }
      if (a === 'ipad') { const ids = (await DB.all('meta')).filter(m => m.folder === id).map(m => m.id); if (!ids.length) toast('La carpeta está vacía'); else saveNotesToIpad(ids, 'Trazo ' + f.name); }
      if (a === 'del' && await confirmDlg(`¿Eliminar la carpeta "${f.name}"? Las notas pasan a "Sin carpeta".`)) {
        for (const m of await DB.all('meta')) if (m.folder === id) { m.folder = null; await DB.put('meta', m); const d = await DB.get('docs', m.id); if (d) { d.folder = null; await DB.put('docs', d); } }
        await DB.del('folders', id); LIB.folder = 'all'; renderLibrary();
      }
    });
  });
}
$('#btnNewFolder').onclick = async () => {
  const n = await promptDlg('Nueva carpeta', '', 'Crear'); if (!n) return;
  const colors = ['#06b6d4', '#22c55e', '#a855f7', '#ec4899', '#3b82f6', '#f97316'];
  const f = { id: uid(), name: n, color: colors[FOLDERS.length % colors.length] };
  await DB.put('folders', f); LIB.folder = f.id; renderLibrary();
};
$('#btnSide').onclick = () => $('#sidebar').classList.toggle('open');
$('#search').addEventListener('input', e => { LIB.q = e.target.value; renderLibrary(); buzz(4); });
$('#btnSort').onclick = e => {
  popover(e.currentTarget, [['updated', 'Modificación reciente'], ['created', 'Creación reciente'], ['title', 'Título (A–Z)']].map(([k, l]) => `<button class="menu-i" data-s="${k}">${l}${S.sort === k ? '<small>✓</small>' : ''}</button>`).join(''), pop => {
    pop.onclick = ev => { const s = ev.target.closest('[data-s]'); if (!s) return; S.sort = s.dataset.s; saveS(); closePop(); renderLibrary(); };
  });
};
$('#grid').addEventListener('click', e => {
  const more = e.target.closest('[data-more]');
  if (more) { e.stopPropagation(); noteMenu(more, more.dataset.more); return; }
  const c = e.target.closest('.card'); if (c) openNote(c.dataset.id);
});
$('#empty').addEventListener('click', e => { const a = e.target.closest('[data-act]')?.dataset.act; if (a === 'new') newNote(); if (a === 'import') importPdfAsNote(); });
$('#btnNew').onclick = () => newNote();
$('#btnImport').onclick = () => importPdfAsNote();
$('#btnSettings').onclick = () => openSettings();
$('#btnBackup').onclick = () => openBackup();
$('#btnOpenIpad').onclick = () => openFromIpad();
$('#btnIpad').onclick = () => openBackup();

function noteMenu(anchor, id) {
  const mt = LIB.metas?.find(m => m.id === id);
  popover(anchor, `<button class="menu-i" data-a="open">Abrir</button><button class="menu-i" data-a="pin">${mt && mt.pin ? 'Quitar de Fijadas' : 'Fijar arriba'}</button><button class="menu-i" data-a="ren">Renombrar</button><button class="menu-i" data-a="move">Mover a carpeta…</button><button class="menu-i" data-a="dup">Duplicar</button><button class="menu-i" data-a="ipad">Guardar en el iPad</button><button class="menu-i" data-a="pdf">Exportar PDF</button><button class="menu-i danger" data-a="del">Eliminar</button>`, pop => {
    pop.addEventListener('click', async e => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      closePop();
      const doc = await DB.get('docs', id), meta = await DB.get('meta', id);
      if (!doc) return;
      if (a === 'open') openNote(id);
      if (a === 'ren') { const n = await promptDlg('Renombrar nota', doc.title); if (n) { doc.title = meta.title = n; await DB.put('docs', doc); await DB.put('meta', meta); renderLibrary(); } }
      if (a === 'pin') { doc.pin = meta.pin = meta.pin ? 0 : Date.now(); await DB.put('docs', doc); await DB.put('meta', meta); renderLibrary(); }
      if (a === 'move') moveMenu(anchor, doc, meta);
      if (a === 'dup') {
        const n = JSON.parse(JSON.stringify(doc)); n.id = uid(); n.title = doc.title + ' (copia)'; n.created = n.updated = Date.now();
        n.pages.forEach(p => { p.id = uid(); });
        await DB.put('docs', n); await DB.put('meta', Object.assign({}, meta, { id: n.id, title: n.title, created: n.created, updated: n.updated }));
        renderLibrary(); toast('Nota duplicada');
      }
      if (a === 'pdf') exportPdfFlow(doc);
      if (a === 'ipad') saveNotesToIpad([id], doc.title);
      if (a === 'del' && await confirmDlg(`¿Eliminar "${doc.title}"? No se puede deshacer.`)) { await deleteNote(doc); renderLibrary(); }
    });
  });
}
function moveMenu(anchor, doc, meta) {
  popover(anchor, `<button class="menu-i" data-m="">Sin carpeta${!doc.folder ? '<small>✓</small>' : ''}</button>` + FOLDERS.map(f => `<button class="menu-i" data-m="${f.id}"><span class="dot" style="width:10px;height:10px;border-radius:50%;background:${f.color}"></span>${esc(f.name)}${doc.folder === f.id ? '<small>✓</small>' : ''}</button>`).join('') + (FOLDERS.length ? '' : '<div class="ph">Crea una carpeta en la barra lateral</div>'), pop => {
    pop.onclick = async e => {
      const m = e.target.closest('[data-m]'); if (!m) return;
      doc.folder = meta.folder = m.dataset.m || null;
      await DB.put('docs', doc); await DB.put('meta', meta); closePop(); renderLibrary();
    };
  });
}
async function deleteNote(doc) {
  const refs = new Set();
  for (const p of doc.pages) { if (p.pdf) refs.add('p:' + p.pdf.id); for (const it of p.items) if (it.type === 'img') refs.add('b:' + it.src); }
  for (const r of doc.recs || []) await DB.del('audio', r.id);
  // borra PDFs e imágenes que ninguna otra nota use
  const others = (await DB.all('docs')).filter(d => d.id !== doc.id);
  const used = new Set();
  for (const d of others) for (const p of d.pages) { if (p.pdf) used.add('p:' + p.pdf.id); for (const it of p.items) if (it.type === 'img') used.add('b:' + it.src); }
  for (const r of refs) if (!used.has(r)) await DB.del(r[0] === 'p' ? 'pdfs' : 'blobs', r.slice(2));
  await DB.del('docs', doc.id); await DB.del('meta', doc.id);
}

function defaultPaper() {
  const p = { t: S.paperType, c: S.paperColor, x: S.paperTex ? 1 : 0 };
  const def = TP.TPL[S.paperType];
  if (S.paperSp) p.sp = S.paperSp; else if (def && def.sp) p.sp = def.sp[1];
  if (S.paperType === 'img' && S.paperSrc) p.src = S.paperSrc;
  return p;
}
function blankPage(paper, dims) {
  const [w, h] = dims || TP.dimsOf(S.pageSize, S.pageLand);
  return { id: uid(), w, h, paper: Object.assign({}, paper || defaultPaper()), pdf: null, strokes: [], items: [] };
}
const pageLike = cur => (cur.pdf ? blankPage() : blankPage(cur.paper, [cur.w, cur.h]));
function metaOf(n) {
  const txt = n.pages.flatMap(p => p.items.filter(i => i.type === 'text').map(i => i.text)).join(' ').slice(0, 3000);
  return { id: n.id, title: n.title, folder: n.folder || null, created: n.created, updated: n.updated, count: n.pages.length, hasPdf: n.pages.some(p => p.pdf), pin: n.pin || 0, land: n.pages[0].w > n.pages[0].h, thumb: n._thumb || null, txt };
}
function newNote() { openTemplates({ mode: 'new' }); }
async function createNote(paper, dims) {
  const d = new Date();
  const n = { id: uid(), title: `Nota ${d.toLocaleDateString('es-PE', { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}`,
    folder: LIB.folder !== 'all' && LIB.folder !== 'none' ? LIB.folder : null, created: Date.now(), updated: Date.now(), pages: [blankPage(paper, dims)], recs: [] };
  await DB.put('docs', n); await DB.put('meta', metaOf(n));
  openNote(n.id, n);
}

// ---------- PDF: importar ----------
async function readPdfPages(file) {
  const buf = await file.arrayBuffer();
  const lib = await getPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buf.slice(0)), isEvalSupported: false }).promise;
  const id = uid();
  await DB.put('pdfs', { id, buf, name: file.name });
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    if (i % 10 === 1) busy(`Leyendo PDF… ${i}/${doc.numPages}`);
    const pg = await doc.getPage(i);
    const vp = pg.getViewport({ scale: 1 });
    pages.push({ id: uid(), w: r2(vp.width), h: r2(vp.height), paper: { t: 'blank', c: '#ffffff' }, pdf: { id, index: i - 1 }, strokes: [], items: [] });
    pg.cleanup();
  }
  pdfDocs.set(id, Promise.resolve(doc));
  return pages;
}
async function importPdfAsNote() {
  const f = await pickFile($('#filePdf')); if (!f) return;
  await importPdfFile(f, true);
}
async function importPdfFile(f, open = false) {
  try {
    busy('Importando PDF…');
    const pages = await readPdfPages(f);
    const n = { id: uid(), title: f.name.replace(/\.pdf$/i, ''), folder: LIB.folder !== 'all' && LIB.folder !== 'none' ? LIB.folder : null,
      created: Date.now(), updated: Date.now(), pages, recs: [] };
    await DB.put('docs', n); await DB.put('meta', metaOf(n));
    busy(false);
    if (open) openNote(n.id, n);
  } catch (e) { busy(false); console.error(e); toast('No se pudo abrir el PDF: ' + (e.message || e)); }
}

// ================================================================
//  Editor
// ================================================================
const ED = {
  note: null, els: new Map(), fit: 1, zoom: 1, undo: [], redo: [], dirty: false, saveT: 0,
  sel: null, clip: null, text: null, rec: null, play: null, penDown: false, L: null, laser: null,
  perf: { frames: 0, ms: 0, max: 0, maxSeg: 0 }, lastAuto: null,
};
const scroller = $('#scroller'), pagesEl = $('#pages');

async function openNote(id, preloaded) {
  const n = preloaded || await DB.get('docs', id);
  if (!n) { toast('No se encontró la nota'); return; }
  n.recs = n.recs || [];
  const meta = await DB.get('meta', id); n._thumb = meta?.thumb || null;
  ED.note = n; ED.undo = []; ED.redo = []; ED.zoom = 1; ED.sel = null; ED.text = null;
  $('#library').classList.add('hidden'); $('#editor').classList.remove('hidden');
  $('#noteTitle').value = n.title;
  closeRecbar();
  setTool(curTool);
  applyToolsVisibility();
  buildPages();
  scroller.scrollTop = 0; scroller.scrollLeft = 0;
  updUndo();
  requestAnimationFrame(() => { layout(); updateVisible(); });
}
async function closeNote() {
  if (ED.text) commitText();
  clearSelection();
  if (ED.rec) await stopRecording();
  stopPlayback();
  const n = ED.note; if (!n) return;
  try { n._thumb = await makeThumb(n); ED.dirty = true; } catch (e) { console.warn(e); }
  await saveNow();
  for (const el of ED.els.values()) unmountPage(el);
  ED.els.clear(); pagesEl.innerHTML = ''; ED.note = null;
  freeEditorMemory(); closePop(); $('#toast').classList.remove('show');
  $('#editor').classList.add('hidden'); $('#library').classList.remove('hidden');
  renderLibrary();
}
function setPerf(k) {
  PERF = PERF_PROFILES[k] || PERF_PROFILES.balanced;
  PATHS = new WeakMap();
  if (ED.note) { relayoutKeep(); for (const el of ED.els.values()) { dropDetail(el); if (el._mounted) renderInk(el); } updateVisible(); scheduleDetail(60); }
}
// Al cerrar una nota se sueltan PDF, imágenes y lienzos: en el iPad mini 5 la RAM se agota rápido
function freeEditorMemory() {
  releasePdfs(); releaseImgs(); closeAiPanel(); clearAiZone(); AIS.res = null; stopTrOverlay(false);
  closeZoomWin();
  if (ED.L) { for (const c of [ED.L.bake, ED.L.tail]) { c.width = c.height = 0; } ED.L.wrap.remove(); ED.L = null; }
  PATHS = new WeakMap();
}
$('#btnBack').onclick = () => closeNote();
$('#btnAi').onclick = () => ($('#aiPanel') ? closeAiPanel() : openAiPanel());
$('#noteTitle').addEventListener('input', e => { if (ED.note) { ED.note.title = e.target.value || 'Sin título'; changed(); } buzz(4); });
$('#noteTitle').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

function buildPages() {
  const keep = new Map(ED.els);
  ED.els.clear();
  const frag = document.createDocumentFragment();
  ED.note.pages.forEach((p, i) => {
    let el = keep.get(p.id);
    if (el) { keep.delete(p.id); if (el._page !== p) { el._page = p; el._dirtyAll = true; } }
    else {
      el = document.createElement('div'); el.className = 'page'; el.dataset.id = p.id; el._page = p;
      el.innerHTML = '<div class="items"></div><span class="pno"></span>';
    }
    $('.pno', el).textContent = `${i + 1}`;
    ED.els.set(p.id, el); frag.append(el);
  });
  for (const el of keep.values()) unmountPage(el);
  const end = document.createElement('button'); end.id = 'endAdd'; end.className = 'endadd'; end.innerHTML = '<svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Añadir página';
  end.onclick = () => { const n = ED.note.pages; insertPages(n.length, [pageLike(n[n.length - 1])]); };
  frag.append(end);
  pagesEl.innerHTML = ''; pagesEl.append(frag);
  layout();
  for (const el of ED.els.values()) if (el._dirtyAll && el._mounted) { el._dirtyAll = false; unmountPage(el); }
  updateVisible(); updPageInd(); zwRelayout();
}
function railShown() { return S.railSide !== 'off' && !S.hideTools && !S.railCol && !!T[curTool].sizes && !$('#editor').classList.contains('focus'); }
function layout() {
  if (!ED.note) return;
  // Hoja a todo el ancho (como Notability): sin márgenes y con la barra de grosor flotando encima
  const full = !!S.fullWidth, pad = full ? 0 : 12;
  const rw = !full && railShown() ? 54 : 0;
  $('#editor').classList.toggle('fullw', full);
  pagesEl.style.paddingLeft = (pad + (S.railSide === 'left' ? rw : 0)) + 'px';
  pagesEl.style.paddingRight = (pad + (S.railSide === 'right' ? rw : 0)) + 'px';
  const avail = Math.max(200, scroller.clientWidth - pad * 2 - rw);
  const maxW = Math.max(...ED.note.pages.map(p => p.w));
  ED.fit = avail / maxW;
  for (const el of ED.els.values()) {
    const p = el._page;
    // a todo el ancho, cada página (vertical u horizontal) ocupa el ancho de la pantalla
    const ppu = (full ? avail / p.w : ED.fit) * ED.zoom;
    el.style.width = p.w * ppu + 'px'; el.style.height = p.h * ppu + 'px';
    el.style.setProperty('--ppu', ppu); el._ppu = ppu;
  }
}
function backingScale(el) {
  const p = el._page;
  let k = el._ppu * DPR();
  const maxArea = PERF.cap;
  if (p.w * k * p.h * k > maxArea) k = Math.sqrt(maxArea / (p.w * p.h));
  return k;
}
function mkCanvas(el, k, cls) {
  const c = document.createElement('canvas'); c.className = cls;
  c.width = Math.round(el._page.w * k); c.height = Math.round(el._page.h * k);
  return c;
}
function mountPage(el) {
  el._mounted = true;
  const k = el._k = backingScale(el);
  el._bg = mkCanvas(el, k, 'bg'); el._ink = mkCanvas(el, k, 'ink');
  el.prepend(el._bg, el._ink);
  drawBg(el); renderInk(el); renderItems(el);
  if (TRO.on) { renderTrOverlay(el); trEnqueue(el._page); }
  if (el._ppu * DPR() > k * 1.08) scheduleDetail(60);
}
function unmountPage(el) {
  if (!el._mounted) return;
  el._mounted = false; el._bgTok = (el._bgTok || 0) + 1;
  dropDetail(el);
  try { el._task && el._task.cancel(); } catch (_) {}
  for (const c of [el._bg, el._ink]) if (c) { c.width = c.height = 0; c.remove(); }
  el._bg = el._ink = null; el.classList.remove('loading');
  cleanupPdfPage(el._page);
  if (el._trov) { el._trov.remove(); el._trov = null; }
}
// Reescala los lienzos sin desmontar la página y empieza por la que está a la vista
let rescaleTok = 0;
function rescaleMounted() {
  const tok = ++rescaleTok, mid = scroller.scrollTop + scroller.clientHeight / 2;
  const list = [...ED.els.values()].filter(el => el._mounted && Math.abs(backingScale(el) - el._k) / el._k >= 0.02)
    .sort((a, b) => Math.abs(a.offsetTop + a.offsetHeight / 2 - mid) - Math.abs(b.offsetTop + b.offsetHeight / 2 - mid));
  const step = i => {
    if (tok !== rescaleTok || i >= list.length) return;
    const el = list[i];
    if (el._mounted) {
      const k = el._k = backingScale(el), W = Math.round(el._page.w * k), H = Math.round(el._page.h * k);
      for (const c of [el._bg, el._ink]) { c.width = W; c.height = H; }
      drawBg(el); renderInk(el);
    }
    setTimeout(() => step(i + 1), 16);
  };
  step(0);
}
async function drawBg(el) {
  const c = el._bg, page = el._page, k = el._k;
  const ctx = c.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (!page.pdf) { drawPaper(ctx, page.w, page.h, page.paper || { t: 'blank', c: '#fff' }, () => { if (el._mounted && el._bg === c) drawBg(el); }); return; }
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, page.w, page.h);
  const tok = el._bgTok = (el._bgTok || 0) + 1;
  el.classList.add('loading');
  try {
    const doc = await getPdfDoc(page.pdf.id);
    const pg = await doc.getPage(page.pdf.index + 1);
    if (tok !== el._bgTok || !el._mounted) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const vp = pg.getViewport({ scale: c.width / page.w });
    el._task = pg.render({ canvasContext: ctx, viewport: vp });
    await el._task.promise;
  } catch (e) { if (e && e.name !== 'RenderingCancelledException') console.warn(e); }
  finally { if (tok === el._bgTok) el.classList.remove('loading'); }
}
function renderInk(el) {
  if (!el._mounted) return;
  const c = el._ink, ctx = c.getContext('2d'), k = el._k;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  const ex = ED.sel && ED.sel.el === el && ED.sel.floating ? ED.sel : null;
  drawContent(ctx, el._page, k, { exclude: ex, onImg: () => renderInk(el) });
  if (el._det) renderDetailInk(el);
  zwSync(el);
}
// ---------- Capa de detalle: nitidez vectorial con zoom ----------
// Cuando el zoom pide más resolución de la que cabe en un lienzo de página entera,
// se redibuja solo la zona visible a la resolución real de la pantalla.
let detailT = 0;
function scheduleDetail(ms = 140) { clearTimeout(detailT); detailT = setTimeout(updateDetail, ms); }
function dropDetail(el) {
  for (const key of ['_detBg', '_detInk']) { const c = el[key]; if (c) { c.width = c.height = 0; c.remove(); el[key] = null; } }
  el._det = null; el._detTok = (el._detTok || 0) + 1;
}
function updateDetail() {
  if (!ED.note) return;
  const sr = scroller.getBoundingClientRect();
  for (const el of ED.els.values()) {
    if (!el._mounted) { dropDetail(el); continue; }
    const kw = el._ppu * DPR();
    if (kw <= el._k * 1.08) { dropDetail(el); continue; }
    const r = el.getBoundingClientRect(), page = el._page, pad = 30;
    const x0 = Math.max(r.left, sr.left - pad), y0 = Math.max(r.top, sr.top - pad), x1 = Math.min(r.right, sr.right + pad), y1 = Math.min(r.bottom, sr.bottom + pad);
    if (x1 <= x0 || y1 <= y0) { dropDetail(el); continue; }
    const nx0 = (x0 - r.left) / el._ppu, ny0 = (y0 - r.top) / el._ppu, nx1 = (x1 - r.left) / el._ppu, ny1 = (y1 - r.top) / el._ppu;
    const D = el._det;
    if (D && Math.abs(D.kw - kw) / kw < 0.02 && D.ux0 <= nx0 + 0.5 && D.uy0 <= ny0 + 0.5 && D.ux0 + D.uw >= nx1 - 0.5 && D.uy0 + D.uh >= ny1 - 0.5) continue;
    // margen extra alrededor de lo visible para no redibujar con cada pequeño desplazamiento
    const mxu = (nx1 - nx0) * 0.35, myu = (ny1 - ny0) * 0.35, budget = PERF.det;
    let ux0 = Math.max(0, nx0 - mxu), uy0 = Math.max(0, ny0 - myu), ux1 = Math.min(page.w, nx1 + mxu), uy1 = Math.min(page.h, ny1 + myu);
    if ((ux1 - ux0) * (uy1 - uy0) * kw * kw > budget) { ux0 = nx0; uy0 = ny0; ux1 = nx1; uy1 = ny1; }
    const uw = ux1 - ux0, uh = uy1 - uy0;
    let k = kw;
    if (uw * k * uh * k > budget) k = Math.sqrt(budget / (uw * uh));
    el._det = { ux0, uy0, uw, uh, k, kw };
    for (const key of ['_detBg', '_detInk']) {
      let c = el[key];
      if (!c) { c = el[key] = document.createElement('canvas'); c.className = key === '_detBg' ? 'det dbg' : 'det dink'; el.insertBefore(c, $('.items', el)); }
      const W = Math.max(1, Math.round(uw * k)), H = Math.max(1, Math.round(uh * k));
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      Object.assign(c.style, { left: ux0 * el._ppu + 'px', top: uy0 * el._ppu + 'px', width: uw * el._ppu + 'px', height: uh * el._ppu + 'px' });
    }
    renderDetailBg(el); renderDetailInk(el);
  }
}
async function renderDetailBg(el) {
  const d = el._det, c = el._detBg; if (!d || !c) return;
  const tok = el._detTok = (el._detTok || 0) + 1, page = el._page, ctx = c.getContext('2d');
  ctx.setTransform(d.k, 0, 0, d.k, -d.ux0 * d.k, -d.uy0 * d.k);
  if (!page.pdf) { drawPaper(ctx, page.w, page.h, page.paper || { t: 'blank', c: '#fff' }, () => { if (el._det) renderDetailBg(el); }); return; }
  try {
    const pg = await (await getPdfDoc(page.pdf.id)).getPage(page.pdf.index + 1);
    if (tok !== el._detTok || el._det !== d) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: ctx, viewport: pg.getViewport({ scale: d.k, offsetX: -d.ux0 * d.k, offsetY: -d.uy0 * d.k }) }).promise;
  } catch (e) { if (e && e.name !== 'RenderingCancelledException') console.warn(e); }
}
function renderDetailInk(el) {
  const d = el._det, c = el._detInk; if (!d || !c) return;
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
  ctx.setTransform(d.k, 0, 0, d.k, -d.ux0 * d.k, -d.uy0 * d.k);
  const ex = ED.sel && ED.sel.el === el && ED.sel.floating ? ED.sel : null;
  drawContent(ctx, el._page, d.k, { exclude: ex, onImg: () => renderDetailInk(el), clip: { x0: d.ux0, y0: d.uy0, x1: d.ux0 + d.uw, y1: d.uy0 + d.uh } });
}
// Redibuja solo un rectángulo de la tinta (borrador, resaltador): en páginas llenas evita repintar todo
function paintInkRect(c, k, ox, oy, el, bb) {
  const ctx = c.getContext('2d');
  const x0 = Math.max(0, Math.floor((bb.x0 - ox) * k) - 2), y0 = Math.max(0, Math.floor((bb.y0 - oy) * k) - 2);
  const x1 = Math.min(c.width, Math.ceil((bb.x1 - ox) * k) + 2), y1 = Math.min(c.height, Math.ceil((bb.y1 - oy) * k) + 2);
  if (x1 <= x0 || y1 <= y0) return;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
  ctx.setTransform(k, 0, 0, k, -ox * k, -oy * k);
  const ex = ED.sel && ED.sel.el === el && ED.sel.floating ? ED.sel : null;
  drawContent(ctx, el._page, k, { exclude: ex, onImg: () => renderInk(el), clip: { x0: x0 / k + ox, y0: y0 / k + oy, x1: x1 / k + ox, y1: y1 / k + oy } });
  ctx.restore();
}
function renderInkRect(el, bb) {
  if (!el._mounted) return;
  const p = el._page;
  if ((bb.x1 - bb.x0) * (bb.y1 - bb.y0) > p.w * p.h * 0.6) { renderInk(el); return; }
  paintInkRect(el._ink, el._k, 0, 0, el, bb);
  const d = el._det; if (d && el._detInk) paintInkRect(el._detInk, d.k, d.ux0, d.uy0, el, bb);
  ED.perf.rects = (ED.perf.rects || 0) + 1;
  zwSync(el);
}
const inkRaf = new Map(); // el -> rectángulo sucio o 'all'
const bbUnion = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
function rafInk(el, bb) {
  const cur = inkRaf.get(el);
  if (cur === 'all') return;
  inkRaf.set(el, !bb ? 'all' : cur ? bbUnion(cur, bb) : bb);
  if (cur !== undefined) return;
  requestAnimationFrame(() => { const b = inkRaf.get(el); inkRaf.delete(el); if (b === 'all') renderInk(el); else renderInkRect(el, b); });
}
function renderItems(el) {
  const box = $('.items', el), page = el._page;
  const editing = ED.text && ED.text.el === el ? ED.text.id : null, dark = pageDark(page);
  const tx = i => 
    `<div class="tx${ED.sel && ED.sel.items.has(i.id) ? ' sel' : ''}" data-id="${i.id}" style="--x:${i.x};--y:${i.y};--w:${i.w};--fs:${i.fs};color:${i.bg ? i.c : inkFor(i.c, dark)}${i.bg ? `;background:${i.bg};min-height:calc(${i.bh || 0} * var(--ppu) * 1px)` : ''}">${esc(i.text)}</div>`;
  const list = page.items.filter(i => i.type === 'text' && i.id !== editing);
  box.innerHTML = list.filter(i => !i.bg).map(tx).join('');
  // cuadros con fondo (traducción fijada) debajo de la tinta, para que tus anotaciones se vean
  let ub = el._under;
  const under = list.filter(i => i.bg);
  if (under.length && !ub) { ub = el._under = document.createElement('div'); ub.className = 'txunder'; el.insertBefore(ub, box); }
  if (ub) ub.innerHTML = under.map(tx).join('');
}
function refreshPage(page) {
  const el = ED.els.get(page.id); if (!el) return;
  renderInk(el); renderItems(el);
}
function redrawVisibleInk() { for (const el of ED.els.values()) if (el._mounted) renderInk(el); }

function updateVisible() {
  if (!ED.note) return;
  const top = scroller.scrollTop, h = scroller.clientHeight;
  for (const el of ED.els.values()) {
    const y = el.offsetTop, eh = el.offsetHeight;
    const vis = y + eh > top - h * PERF.above && y < top + h * (1 + PERF.below);
    if (vis && !el._mounted) mountPage(el);
    else if (!vis && el._mounted && !(ED.sel && ED.sel.el === el) && !(ED.text && ED.text.el === el) && !(P.el === el) && !(ZW.on && ZW.el === el)) unmountPage(el);
  }
}
function currentPageIndex() {
  if (!ED.note) return 0;
  const mid = scroller.scrollTop + scroller.clientHeight * 0.35;
  let i = 0;
  for (const p of ED.note.pages) {
    const el = ED.els.get(p.id);
    if (el.offsetTop + el.offsetHeight + 8 > mid) return i;
    i++;
  }
  return ED.note.pages.length - 1;
}
function updPageInd() {
  if (!ED.note) return;
  const el = $('#pageInd'), t = `${currentPageIndex() + 1}/${ED.note.pages.length}`;
  if (el.textContent !== t) el.textContent = t;
  if (!el._on) { el._on = true; el.classList.add('hot'); }
  clearTimeout(el._h); el._h = setTimeout(() => { el._on = false; el.classList.remove('hot'); }, 1400);
}
$('#pageInd').onclick = () => openPageManager();
let scrollRaf = 0;
scroller.addEventListener('scroll', () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; updateVisible(); updPageInd(); if (TRO.on) trStatus(); if (ED.zoom > 1.05) scheduleDetail(); });
});
function scrollToPage(i) {
  const p = ED.note && ED.note.pages[i]; if (!p) return;
  scroller.scrollTop = ED.els.get(p.id).offsetTop - 12;
}
function relayoutKeep() {
  if (!ED.note || $('#editor').classList.contains('hidden') || !ED.els.size) return;
  const i = currentPageIndex(), el = ED.els.get(ED.note.pages[i].id);
  if (!el || !el._ppu) return;
  const off = (scroller.scrollTop - el.offsetTop) / el._ppu;
  layout(); rescaleMounted(); scroller.scrollTop = el.offsetTop + off * el._ppu; updateVisible(); repositionSel(); positionZone(); zwRelayout();
}
let resizeT = 0;
addEventListener('resize', () => {
  if (!ED.note) return;
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (!ED.note) return; // la nota pudo cerrarse mientras girabas el iPad
    const i = currentPageIndex(); layout(); rescaleMounted(); scrollToPage(i); updateVisible(); repositionSel(); positionZone(); zwRelayout();
  }, 150);
});

// ---------- Guardado y deshacer ----------
function changed() {
  if (!ED.note) return;
  ED.note.updated = Date.now(); ED.dirty = true;
  clearTimeout(ED.saveT); ED.saveT = setTimeout(saveSoon, 1200);
}
// No guarda mientras escribes: serializar la nota entera en mitad de un trazo produce tirones
function saveSoon() {
  if (ED.penDown || P.type) { clearTimeout(ED.saveT); ED.saveT = setTimeout(saveSoon, 600); return; }
  saveNow();
}
async function saveNow() {
  clearTimeout(ED.saveT);
  const n = ED.note; if (!n || !ED.dirty) return;
  ED.dirty = false;
  const { _thumb, ...doc } = n;
  try { await DB.put('docs', doc); await DB.put('meta', metaOf(n)); }
  catch (e) { console.error(e); toast('Error al guardar: ' + e.message); ED.dirty = true; }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
addEventListener('pagehide', () => saveNow());

function pushUndo(en) {
  ED.undo.push(en); if (ED.undo.length > 300) ED.undo.shift();
  ED.redo.length = 0; updUndo(); changed();
}
function pageEntry(page, before) { return { t: 'page', pid: page.id, before, after: { s: page.strokes, i: page.items } }; }
function snap(page) { return { s: page.strokes, i: page.items }; }
function setContent(page, strokes, items) {
  const before = snap(page);
  if (strokes) page.strokes = strokes;
  if (items) page.items = items;
  pushUndo(pageEntry(page, before));
}
function docEntry(before) { return { t: 'doc', before, after: ED.note.pages.slice() }; }
function applyEntry(en, side) {
  const st = en[side];
  if (en.t === 'page') {
    const pg = ED.note.pages.find(p => p.id === en.pid); if (!pg) return;
    pg.strokes = st.s; pg.items = st.i; refreshPage(pg);
  } else if (en.t === 'doc') { ED.note.pages = st.slice(); buildPages(); }
}
function undo() {
  if (ED.text) commitText();
  const en = ED.undo.pop(); if (!en) return;
  clearSelection(); applyEntry(en, 'before'); ED.redo.push(en); updUndo(); changed(); buzz(10);
}
function redo() {
  const en = ED.redo.pop(); if (!en) return;
  clearSelection(); applyEntry(en, 'after'); ED.undo.push(en); updUndo(); changed(); buzz(10);
}
function updUndo() { $('#btnUndo').style.opacity = ED.undo.length ? 1 : 0.35; $('#btnRedo').style.opacity = ED.redo.length ? 1 : 0.35; }
$('#btnUndo').onclick = undo;
$('#btnRedo').onclick = redo;

// ================================================================
//  Barra de herramientas
// ================================================================
let LASTINK = INK.includes(curTool) ? curTool : 'pen';
function setTool(t) {
  if (ED.text && t !== 'text') commitText();
  if (t !== 'lasso') clearSelection();
  curTool = t; if (INK.includes(t)) LASTINK = t;
  saveT();
  setTimeout(updatePill, 0);
  $$('#toolbar .tool[data-tool]').forEach(b => {
    b.classList.toggle('on', b.dataset.tool === t);
    const c = T[b.dataset.tool].color;
    if (c) b.style.setProperty('--ink', c);
  });
  renderToolOpts();
}
const sizeIdx = t => t.sizes.reduce((a, b, i) => (Math.abs(b - t.size) < Math.abs(t.sizes[a] - t.size) ? i : a), 0);
// muestra del trazo real: mismo color, grosor relativo y opacidad
function strokeSample(tool, size, color, w = 30, h = 22, op = 1) {
  const m = tool === 'hl' ? 0.42 : tool === 'eraser' ? 0.32 : 1.25, sw = clamp(size * m, 0.7, h * 0.72);
  const pad = sw / 2 + 1.5, d = `M${pad} ${h * 0.62}C${w * 0.3} ${h * 0.12} ${w * 0.42} ${h * 0.12} ${w * 0.5} ${h * 0.5}S${w * 0.72} ${h * 0.9} ${w - pad} ${h * 0.36}`;
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="${d}" fill="none" stroke="${color}" stroke-width="${sw.toFixed(2)}" stroke-linecap="${tool === 'hl' ? 'butt' : 'round'}" opacity="${op}"/></svg>`;
}
const barInk = c => (!c ? 'var(--txt)' : isDark(c) && G.hexToRgb(c).reduce((x, y) => x + y, 0) < 200 && document.documentElement.dataset.theme !== 'light' ? 'var(--txt)' : c);
function renderToolOpts() {
  const box = $('#tbOpts'), t = T[curTool];
  let h = '';
  if (t.sizes) {
    const inner = curTool === 'text' ? `<b>${t.size}</b>` : curTool === 'eraser' ? `<i style="width:${Math.round(6 + Math.sqrt(t.size / 56) * 18)}px"></i>` : strokeSample(curTool, t.size, barInk(t.color), 30, 22, t.opacity ?? 1);
    h += `<button class="szb" data-size aria-label="Grosor y opacidad">${inner}</button>`;
  }
  if (t.palette) {
    // en vertical caben 5 colores: el activo está siempre entre ellos
    const on = t.palette.indexOf(t.color);
    h += t.palette.map((c, i) => `<button class="sw ${i === on ? 'on' : ''}${(on >= 5 ? i >= 4 && i !== on : i >= 5) ? ' xtra' : ''}" data-ci="${i}" style="--c:${c};background:${c}" aria-label="Color ${i + 1}"></button>`).join('');
    if (curTool !== 'laser') h += `<button class="sw wheel" data-wheel aria-label="Más colores"></button><button class="tb-eye" data-eye aria-label="Cuentagotas: clonar un color"><svg class="i" viewBox="0 0 24 24"><path d="m14.5 4.5 5 5M17 2a2.1 2.1 0 0 1 3 3l-2.5 2.5-3-3z"/><path d="M14.5 7.5 5 17l-1 3 3-1 9.5-9.5"/></svg></button>`;
  }
  if (curTool === 'eraser') h += `<button class="chip ${t.mode === 'stroke' ? 'on' : ''}" data-em="stroke">Trazo</button><button class="chip ${t.mode === 'precise' ? 'on' : ''}" data-em="precise">Preciso</button><button class="chip hlc ${t.hlOnly ? 'on' : ''}" data-hlonly aria-label="Borrar solo resaltador"><i></i></button>`;
  if (curTool === 'lasso') h = ED.clip ? '<button class="chip on" data-paste>Pegar</button>' : '<span class="hintt">Encierra para seleccionar</span>';
  box.innerHTML = h;
  renderRail();
}
// ---------- Barra lateral (Procreate): 8 grosores + opacidad ----------
function renderRail() {
  const rail = $('#rail'), t = T[curTool];
  rail.classList.toggle('right', S.railSide === 'right');
  const key = railShown();
  if (ED.railKey !== undefined && ED.railKey !== key) setTimeout(relayoutKeep, 0);
  ED.railKey = key;
  if (!t.sizes || S.railSide === 'off' || S.hideTools) { rail.classList.add('hidden'); return; }
  rail.classList.remove('hidden');
  const max = t.sizes[t.sizes.length - 1], min = t.sizes[0];
  const cur = t.sizes.reduce((a, b, i) => (Math.abs(b - t.size) < Math.abs(t.sizes[a] - t.size) ? i : a), 0);
  const arrow = (open) => `<svg class="i" viewBox="0 0 24 24"><path d="${(open ? S.railSide !== 'right' : S.railSide === 'right') ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'}"/></svg>`;
  rail.classList.toggle('col', !!S.railCol);
  if (S.railCol) {
    // plegada: una pestaña delgada con el grosor actual
    const d = Math.round(3 + Math.sqrt((t.size - min) / (max - min || 1)) * 13);
    rail.innerHTML = `<button class="rcol" data-rcol aria-label="Mostrar barra de grosor">${arrow(false)}</button><i class="rdot" style="width:${d}px;height:${d}px"></i><span class="rv" style="font-size:9px">${cur + 1}</span>`;
    return;
  }
  let h = `<button class="rcol" data-rcol aria-label="Plegar barra de grosor">${arrow(true)}</button><div class="rl">${curTool === 'text' ? 'Letra' : 'Grosor'}</div>`;
  h += t.sizes.map((sz, i) => {
    const d = Math.round(3 + Math.sqrt((sz - min) / (max - min)) * 19);
    return `<button class="rs ${i === cur ? 'on' : ''}" data-si="${i}" aria-label="Grosor ${i + 1} de 8"><i style="width:${d}px;height:${d}px"></i></button>`;
  }).reverse().join('');
  h += `<div class="rv">${curTool === 'text' ? t.size + 'pt' : (cur + 1) + '/8'}</div>`;
  if (INK.includes(curTool)) {
    const op = t.opacity ?? 1;
    h += `<div class="rl" style="margin-top:8px">Opac.</div><div class="op" id="opTrack" aria-label="Opacidad"><div class="opf" style="height:${op * 100}%;background:${t.color}"></div><div class="opk" style="bottom:calc(${op * 100}% - 9px)"></div></div><div class="rv" id="opVal">${Math.round(op * 100)}%</div>`;
  }
  rail.innerHTML = h;
}
// ---------- Ocultar lápices: más espacio para la hoja ----------
function applyToolsVisibility() {
  const ed = $('#editor');
  ed.classList.toggle('notools', !!S.hideTools);
  $('#btnToolsArrow')?.setAttribute('d', S.hideTools ? 'm9 12.5 3 3 3-3' : 'm9 14.5 3-3 3 3');
  $('#btnTools').classList.toggle('on', !!S.hideTools);
  updatePill();
  renderRail();
}
function updatePill() {
  const pill = $('#toolPill'); if (!pill) return;
  const src = $(`#toolbar .tool[data-tool="${curTool}"] svg`);
  $('.pi', pill).innerHTML = src ? src.outerHTML : '';
  pill.style.setProperty('--ink', T[curTool].color || '#9aa3ae');
  $('.pc', pill).style.background = T[curTool].color || 'transparent';
  $('.pc', pill).style.display = T[curTool].color ? '' : 'none';
  pill.style.top = ($('#topbar').offsetHeight + ($('#recbar').classList.contains('hidden') ? 0 : $('#recbar').offsetHeight) + 10) + 'px';
}
function toggleTools(v) {
  S.hideTools = v ?? !S.hideTools; saveS(); closePop();
  applyToolsVisibility();
  setTimeout(relayoutKeep, 0);
  buzz(8);
}
$('#btnTools').onclick = () => toggleTools();
$('#toolPill').onclick = () => toggleTools(false);
$('#rail').addEventListener('click', e => {
  if (e.target.closest('[data-rcol]') || (S.railCol && e.currentTarget.classList.contains('col'))) { S.railCol = !S.railCol; saveS(); renderRail(); return; }
  const b = e.target.closest('[data-si]'); if (!b) return;
  const t = T[curTool], s = t.sizes[+b.dataset.si];
  if (Math.abs(s - t.size) < 1e-6) sizeEditPopover(b, +b.dataset.si);
  else { t.size = s; saveT(); renderToolOpts(); }
});
$('#rail').addEventListener('pointerdown', e => {
  const tr = e.target.closest('#opTrack'); if (!tr) return;
  e.preventDefault();
  try { tr.setPointerCapture(e.pointerId); } catch (_) {}
  const set = ev => {
    const r = tr.getBoundingClientRect();
    const v = clamp(Math.round((1 - (ev.clientY - r.top) / r.height) * 20) / 20, 0.05, 1);
    T[curTool].opacity = v;
    $('.opf', tr).style.height = v * 100 + '%'; $('.opk', tr).style.bottom = `calc(${v * 100}% - 9px)`; $('#opVal').textContent = Math.round(v * 100) + '%';
  };
  set(e);
  const mv = ev => set(ev), up = () => { tr.removeEventListener('pointermove', mv); tr.removeEventListener('pointerup', up); saveT(); renderToolOpts(); };
  tr.addEventListener('pointermove', mv); tr.addEventListener('pointerup', up);
});
$('#toolbar').addEventListener('click', e => {
  const tb = e.target.closest('.tool[data-tool]');
  if (tb) {
    if (SPRING.used) { SPRING.used = false; return; }
    const t = tb.dataset.tool;
    if (t === curTool && ((T[t].palette && t !== 'laser') || t === 'eraser')) toolPopover(tb, t);
    else setTool(t);
    return;
  }
  const t = T[curTool];
  const sb = e.target.closest('[data-size]'); if (sb) { sizePopover(sb); return; }
  const wh = e.target.closest('[data-wheel]'); if (wh) { colorEditPopover(wh, Math.max(0, t.palette.indexOf(t.color))); return; }
  const ci = e.target.closest('[data-ci]');
  if (ci) {
    const c = t.palette[+ci.dataset.ci];
    if (c === t.color && curTool !== 'laser') colorEditPopover(ci, +ci.dataset.ci);
    else { t.color = c; saveT(); setTool(curTool); }
    return;
  }
  const em = e.target.closest('[data-em]'); if (em) { t.mode = em.dataset.em; saveT(); renderToolOpts(); return; }
  if (e.target.closest('[data-hlonly]')) { t.hlOnly = !t.hlOnly; saveT(); renderToolOpts(); return; }
  if (e.target.closest('[data-paste]')) { pasteClip(); return; }
  if (e.target.closest('[data-eye]')) { startPickMode(); return; }
  if (e.target.closest('#btnFav')) favPopover(e.target.closest('#btnFav'));
});
function hsl2hex(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return '#' + [f(0), f(8), f(4)].map(v => v.toString(16).padStart(2, '0')).join('');
}
function hsv2hex(h, s, v) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return '#' + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}
function hex2hsv(hex) {
  const [r, g, b] = G.hexToRgb(hex).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
let _bigPal = null;
// ---------- Herramienta momentánea ----------
// Mantén pulsada una herramienta con la otra mano mientras usas el lápiz: al soltarla vuelves a la anterior.
// Suple el doble toque que el Apple Pencil de 1.ª generación no tiene.
const SPRING = { on: false, used: false, prev: null, t0: 0, id: null };
$('#toolbar').addEventListener('pointerdown', e => {
  const tb = e.target.closest('.tool[data-tool]');
  SPRING.used = false;
  if (!tb || tb.dataset.tool === curTool || SPRING.on || e.pointerType === 'pen') return;
  Object.assign(SPRING, { prev: curTool, t0: now(), id: e.pointerId, tool: tb.dataset.tool });
  SPRING.h = setTimeout(() => { SPRING.on = true; setTool(SPRING.tool); buzz(12); tb.classList.add('held'); }, 260);
});
function springEnd(e) {
  if (e.pointerId !== SPRING.id) return;
  clearTimeout(SPRING.h); SPRING.id = null;
  if (!SPRING.on) return;
  SPRING.on = false; SPRING.used = true; setTimeout(() => { SPRING.used = false; }, 60);
  $$('#toolbar .held').forEach(b => b.classList.remove('held'));
  const back = () => { if (P.id !== null) { setTimeout(back, 60); return; } if (curTool === SPRING.tool) setTool(SPRING.prev); };
  back();
}
addEventListener('pointerup', springEnd, true); addEventListener('pointercancel', springEnd, true);

function bigPalette() {
  if (_bigPal) return _bigPal;
  const rows = [['#000000', '#1f2937', '#374151', '#4b5563', '#6b7280', '#9ca3af', '#d1d5db', '#ffffff']];
  for (const h of [0, 14, 28, 40, 52, 75, 100, 140, 168, 188, 205, 222, 245, 268, 290, 315, 335]) {
    const s = h >= 40 && h <= 75 ? 90 : 78;
    rows.push([18, 28, 38, 48, 58, 68, 79, 89].map(l => hsl2hex(h, s, l)));
  }
  rows.push(['#3b2412', '#5c3a1e', '#7c4f2a', '#9c6b3e', '#b98a5a', '#d2ab80', '#e6cba8', '#f4e6d2']);
  return (_bigPal = rows.flat());
}
function colorEditPopover(anchor, idx) {
  const t = T[curTool];
  const rec = (S.recent || []).slice(0, 8);
  const cur = t.palette[idx];
  let [hh, ss, vv] = hex2hsv(cur);
  popover(anchor, `<div class="seg" style="margin-bottom:8px"><button data-ct="pal" class="on">Paleta</button><button data-ct="spec">Espectro</button></div>
    <div class="row" style="padding:0 0 8px;gap:8px"><button class="btn" data-pick="page" style="flex:1;justify-content:center"><svg class="i" viewBox="0 0 24 24"><path d="m14.5 4.5 5 5M17 2a2.1 2.1 0 0 1 3 3l-2.5 2.5-3-3z"/><path d="M14.5 7.5 5 17l-1 3 3-1 9.5-9.5"/></svg>De la hoja</button><button class="btn" data-pick="photo" style="flex:1;justify-content:center"><svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/></svg>De una foto</button></div>
    <div id="cpal">${rec.length ? `<div class="ph">Recientes</div><div class="pal8">${rec.map(c => `<button class="sw" data-c="${c}" style="background:${c}"></button>`).join('')}</div>` : ''}
      <div class="ph">120 colores</div><div class="pal8">${bigPalette().map(c => `<button class="sw ${c === cur ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div></div>
    <div id="cspec" class="hidden"><canvas id="sv" width="300" height="180" style="width:100%;border-radius:10px;touch-action:none;display:block"></canvas>
      <input type="range" id="hue" min="0" max="359" value="${Math.round(hh)}" class="huebar">
      <div class="row"><span class="sw" id="cprev" style="width:38px;height:38px;background:${cur}"></span><input class="field" id="hex" value="${cur}" maxlength="7" style="font-family:var(--mono);width:110px"><span style="flex:1"></span><button class="btn primary" id="cuse">Usar</button></div></div>`, pop => {
    pop.style.width = '330px';
    const set = c => { t.palette[idx] = c; t.color = c; saveT(); setTool(curTool); };
    const sv = $('#sv', pop), ctx = sv.getContext('2d');
    const drawSV = () => {
      const g1 = ctx.createLinearGradient(0, 0, sv.width, 0); g1.addColorStop(0, '#fff'); g1.addColorStop(1, hsv2hex(hh, 1, 1));
      ctx.fillStyle = g1; ctx.fillRect(0, 0, sv.width, sv.height);
      const g2 = ctx.createLinearGradient(0, 0, 0, sv.height); g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(1, '#000');
      ctx.fillStyle = g2; ctx.fillRect(0, 0, sv.width, sv.height);
      const x = ss * sv.width, y = (1 - vv) * sv.height;
      ctx.strokeStyle = vv > 0.5 ? '#000' : '#fff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
    };
    const upd = () => { const c = hsv2hex(hh, ss, vv); $('#cprev', pop).style.background = c; $('#hex', pop).value = c; drawSV(); return c; };
    drawSV();
    pop.addEventListener('click', e => {
      const tb = e.target.closest('[data-ct]');
      if (tb) { $$('[data-ct]', pop).forEach(b => b.classList.toggle('on', b === tb)); $('#cpal', pop).classList.toggle('hidden', tb.dataset.ct !== 'pal'); $('#cspec', pop).classList.toggle('hidden', tb.dataset.ct !== 'spec'); drawSV(); return; }
      const pk = e.target.closest('[data-pick]'); if (pk) { if (pk.dataset.pick === 'page') startPickMode(); else pickFromPhoto(); return; }
      const s = e.target.closest('[data-c]'); if (s) { set(s.dataset.c); addRecent(s.dataset.c); closePop(); return; }
      if (e.target.closest('#cuse')) { const c = $('#hex', pop).value; if (/^#[0-9a-f]{6}$/i.test(c)) { set(c.toLowerCase()); addRecent(c.toLowerCase()); closePop(); } }
    });
    const pick = ev => { const r = sv.getBoundingClientRect(); ss = clamp((ev.clientX - r.left) / r.width, 0, 1); vv = clamp(1 - (ev.clientY - r.top) / r.height, 0, 1); set(upd()); };
    sv.addEventListener('pointerdown', ev => { ev.preventDefault(); try { sv.setPointerCapture(ev.pointerId); } catch (_) {} pick(ev); sv.onpointermove = pick; });
    sv.addEventListener('pointerup', () => { sv.onpointermove = null; });
    $('#hue', pop).addEventListener('input', ev => { hh = +ev.target.value; set(upd()); });
    $('#hex', pop).addEventListener('input', ev => { const c = ev.target.value; if (/^#[0-9a-f]{6}$/i.test(c)) { [hh, ss, vv] = hex2hsv(c); $('#hue', pop).value = Math.round(hh); $('#cprev', pop).style.background = c; drawSV(); } });
  });
}
const sizeLimits = tool => (tool === 'text' ? [8, 72, 1] : tool === 'hl' ? [4, 48, 0.5] : tool === 'eraser' ? [2, 80, 1] : [0.3, 12, 0.1]);
function sizeEditPopover(anchor, idx) {
  const t = T[curTool], [min, max, step] = sizeLimits(curTool);
  popover(anchor, `<div class="ph">Grosor</div><div class="row"><input type="range" id="sr" min="${min}" max="${max}" step="${step}" value="${t.sizes[idx]}"><span class="val" id="sv">${t.sizes[idx]}</span></div>`, pop => {
    $('#sr', pop).addEventListener('input', e => {
      const v = +e.target.value; t.sizes[idx] = v; t.size = v; $('#sv', pop).textContent = v; saveT(); renderToolOpts();
    });
  });
}
// 8 grosores con muestra real + ajuste fino + opacidad
function sizeGrid(tool) {
  const t = T[tool], cur = sizeIdx(t);
  return `<div class="szgrid">${t.sizes.map((z, i) => `<button class="szc ${i === cur ? 'on' : ''}" data-zi="${i}" aria-label="Grosor ${i + 1} de 8">${tool === 'text' ? `<b style="font-size:${clamp(z, 11, 26)}px">A</b>` : tool === 'eraser' ? `<i style="width:${Math.round(6 + Math.sqrt(z / 56) * 24)}px"></i>` : strokeSample(tool, z, barInk(t.color), 58, 30, t.opacity ?? 1)}<small>${String(z).replace('.', ',')}</small></button>`).join('')}</div>`;
}
function sizeCtl(tool) {
  const t = T[tool], [min, max, step] = sizeLimits(tool);
  return `<div data-szg>${sizeGrid(tool)}</div>
    <div class="row"><label>Ajuste fino</label><input type="range" data-zfine min="${min}" max="${max}" step="${step}" value="${t.size}"><span class="val" data-zval>${String(t.size).replace('.', ',')}</span></div>
    ${INK.includes(tool) ? `<div class="row"><label>Opacidad</label><input type="range" data-zop min="0.05" max="1" step="0.05" value="${t.opacity ?? 1}"><span class="val" data-zopv>${Math.round((t.opacity ?? 1) * 100)}%</span></div>` : ''}`;
}
function bindSizeCtl(pop, tool, onChange = () => {}) {
  const t = T[tool], sync = grid => {
    if (grid) $('[data-szg]', pop).innerHTML = sizeGrid(tool);
    $('[data-zfine]', pop).value = t.size; $('[data-zval]', pop).textContent = String(t.size).replace('.', ',');
    saveT(); if (tool === curTool) renderToolOpts(); onChange();
  };
  pop.addEventListener('click', e => { const b = e.target.closest('[data-zi]'); if (b) { t.size = t.sizes[+b.dataset.zi]; sync(true); } });
  $('[data-zfine]', pop).addEventListener('input', e => { const i = sizeIdx(t); t.size = t.sizes[i] = +e.target.value; sync(true); });
  $('[data-zop]', pop)?.addEventListener('input', e => { t.opacity = +e.target.value; $('[data-zopv]', pop).textContent = Math.round(t.opacity * 100) + '%'; sync(true); });
}
function sizePopover(anchor) {
  popover(anchor, `<div class="ph">${curTool === 'text' ? 'Tamaño de letra' : 'Grosor'}</div>${sizeCtl(curTool)}`, pop => { pop.classList.add('wide'); bindSizeCtl(pop, curTool); });
}
// Panel de la herramienta: vista previa con el motor de tinta real, grosor, color y ajuste fino
function drawPreview(cv, tool) {
  const t = T[tool], d = DPR(), w = cv.clientWidth || 300, h = cv.clientHeight || 64; cv.width = w * d; cv.height = h * d;
  const x = cv.getContext('2d'), k = d * 1.3, W = w / 1.3, H = h / 1.3, flat = [];
  for (let i = 0; i <= 90; i++) { const u = i / 90; flat.push(14 + u * (W - 28), H / 2 + Math.sin(u * Math.PI * 3.2) * H * 0.26 * (1 - u * 0.35), clamp(0.12 + Math.sin(u * Math.PI) * 0.85, 0.08, 1)); }
  x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.setTransform(k, 0, 0, k, 0, 0);
  x.strokeStyle = 'rgba(80,120,170,.22)'; x.lineWidth = 0.6; x.beginPath(); x.moveTo(0, H * 0.76); x.lineTo(W, H * 0.76); x.stroke();
  drawStroke(x, { k: tool, c: t.color, s: t.size, p: flat, v: 2, pi: tool === 'hl' ? undefined : (t.pi ?? DEF_PI[tool]), o: t.opacity ?? 1 }, k);
}
function toolPopover(anchor, tool) {
  const t = T[tool];
  if (tool === 'eraser') {
    popover(anchor, `<div class="ph">Borrador</div>${sizeCtl('eraser')}
      <div class="tog"><div class="tl">Borrado preciso<small>Borra solo la parte que tocas, no el trazo entero</small></div><input type="checkbox" class="sw-t" id="ep" ${t.mode === 'precise' ? 'checked' : ''}></div>
      <div class="tog"><div class="tl">Solo resaltador<small>Deja intacta la tinta</small></div><input type="checkbox" class="sw-t" id="eh" ${t.hlOnly ? 'checked' : ''}></div>
      <div class="tog"><div class="tl">Volver al lápiz al borrar<small>Regresa a tu último lapicero cuando levantas el Pencil</small></div><input type="checkbox" class="sw-t" id="eb" ${S.eraserBack ? 'checked' : ''}></div>
      <div class="tog"><div class="tl">Tachar para borrar<small>Un rayón de ida y vuelta sobre lo escrito lo borra, sin cambiar de herramienta</small></div><input type="checkbox" class="sw-t" id="es" ${S.scribble ? 'checked' : ''}></div>`, pop => {
      pop.classList.add('wide'); bindSizeCtl(pop, 'eraser');
      $('#ep', pop).addEventListener('change', e => { t.mode = e.target.checked ? 'precise' : 'stroke'; saveT(); renderToolOpts(); });
      $('#eh', pop).addEventListener('change', e => { t.hlOnly = e.target.checked; saveT(); renderToolOpts(); });
      $('#eb', pop).addEventListener('change', e => { S.eraserBack = e.target.checked; saveS(); });
      $('#es', pop).addEventListener('change', e => { S.scribble = e.target.checked; saveS(); });
    });
    return;
  }
  const ink = INK.includes(tool), press = ink && tool !== 'hl';
  const h = `<div class="iph"><b>${TOOL_NAME[tool]}</b>${ink ? '<button class="btn sm" id="toFav">★ Guardar</button>' : ''}</div>
    ${ink ? '<canvas class="inkprev"></canvas>' : ''}
    ${t.palette ? `<div class="pal" data-ppal></div>` : ''}
    <div class="ph">${tool === 'text' ? 'Tamaño de letra' : 'Grosor'}</div>${sizeCtl(tool)}
    ${ink && FAVS.length ? `<div class="ph">Tus favoritos</div><div class="favrow">${FAVS.map((f, i) => `<button data-fav="${i}" aria-label="${TOOL_NAME[f.tool]}">${strokeSample(f.tool, f.size, barInk(f.color), 46, 26, f.opacity ?? 1)}</button>`).join('')}</div>` : ''}
    ${ink ? `<details class="adv"><summary>Ajustes de escritura</summary>
      ${press ? `<div class="row"><label>Grosor según presión</label><input type="range" id="pi" min="0" max="1" step="0.05" value="${t.pi ?? DEF_PI[tool]}"><span class="val" id="piv">${Math.round((t.pi ?? DEF_PI[tool]) * 100)}%</span></div>
      <div class="row"><label>Sensibilidad</label><input type="range" id="pg" min="0.4" max="1.6" step="0.05" value="${S.pressureGamma}"><span class="val"></span></div>` : ''}
      <div class="row"><label>Suavizado del trazo</label><input type="range" id="stb" min="0" max="0.8" step="0.02" value="${S.stab}"><span class="val" id="stbv">${Math.round(S.stab * 100)}</span></div>
      <div class="ph">Figuras geométricas</div><div class="seg" data-shp>${[['auto', 'Automático'], ['hold', 'Al mantener'], ['off', 'Apagado']].map(([k, l]) => `<button data-shm="${k}" class="${S.shapeMode === k ? 'on' : ''}">${l}</button>`).join('')}</div></details>` : ''}`;
  popover(anchor, h, pop => {
    pop.classList.add('wide');
    const cv = $('.inkprev', pop), prev = () => { if (cv) drawPreview(cv, tool); };
    const pal = () => { const b = $('[data-ppal]', pop); if (b) b.innerHTML = t.palette.map((c, i) => `<button class="sw ${c === t.color ? 'on' : ''}" data-pi="${i}" style="--c:${c};background:${c}"></button>`).join('') + '<button class="sw wheel" data-pwheel aria-label="Más colores"></button>'; };
    pal(); prev(); bindSizeCtl(pop, tool, prev); bindShapeCtl(pop);
    $('#pg', pop)?.addEventListener('input', e => { S.pressureGamma = +e.target.value; saveS(); });
    $('#pi', pop)?.addEventListener('input', e => { t.pi = +e.target.value; $('#piv', pop).textContent = Math.round(t.pi * 100) + '%'; saveT(); prev(); });
    pop.addEventListener('click', e => {
      const p = e.target.closest('[data-pi]'); if (p) { t.color = t.palette[+p.dataset.pi]; saveT(); setTool(tool); pal(); prev(); $('[data-szg]', pop).innerHTML = sizeGrid(tool); return; }
      if (e.target.closest('[data-pwheel]')) { colorEditPopover(anchor, Math.max(0, t.palette.indexOf(t.color))); return; }
      const f = e.target.closest('[data-fav]'); if (f) { applyFav(FAVS[+f.dataset.fav]); closePop(); return; }
      if (e.target.closest('#toFav')) { addFav(); closePop(); }
    });
  });
}
function applyFav(f) {
  const t = T[f.tool]; t.color = f.color; t.size = f.size; if (f.opacity) t.opacity = f.opacity;
  if (!t.palette.includes(f.color)) t.palette[t.palette.length - 1] = f.color;
  if (!t.sizes.some(s => Math.abs(s - f.size) < 1e-6)) t.sizes[sizeIdx(t)] = f.size;
  saveT(); setTool(f.tool);
}
function bindShapeCtl(root) {
  root.querySelectorAll('[data-shm]').forEach(b => b.addEventListener('click', () => {
    S.shapeMode = b.dataset.shm; saveS();
    root.querySelectorAll('[data-shm]').forEach(x => x.classList.toggle('on', x === b));
  }));
  const st = root.querySelector('#stb');
  st && st.addEventListener('input', e => { S.stab = +e.target.value; root.querySelector('#stbv').textContent = Math.round(S.stab * 100); saveS(); });
}
function addFav() {
  if (!INK.includes(curTool)) { toast('Elige un lapicero para guardarlo'); return; }
  const t = T[curTool];
  FAVS.push({ tool: curTool, color: t.color, size: t.size, opacity: t.opacity });
  if (FAVS.length > 12) FAVS.shift();
  saveFav(); toast('Lapicero guardado en favoritos ★');
}
function favPopover(anchor) {
  popover(anchor, `<div class="ph">Lapiceros favoritos</div>${FAVS.map((f, i) => `<div class="row" style="padding:0"><button class="menu-i" data-fi="${i}" style="flex:1">${strokeSample(f.tool, f.size, barInk(f.color), 52, 24, f.opacity ?? 1)}${TOOL_NAME[f.tool]}<small>${String(f.size).replace('.', ',')}</small></button><button class="ib" data-fd="${i}" aria-label="Quitar"><svg class="i" viewBox="0 0 24 24" style="width:18px"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`).join('') || '<div style="color:var(--mut);padding:6px">Sin favoritos aún</div>'}<button class="menu-i accent" data-add>+ Guardar lapicero actual</button>`, pop => {
    pop.addEventListener('click', e => {
      const fi = e.target.closest('[data-fi]'); if (fi) { applyFav(FAVS[+fi.dataset.fi]); closePop(); return; }
      const fd = e.target.closest('[data-fd]'); if (fd) { FAVS.splice(+fd.dataset.fd, 1); saveFav(); closePop(); favPopover(anchor); return; }
      if (e.target.closest('[data-add]')) { addFav(); closePop(); }
    });
  });
}

// ================================================================
//  Entrada: lápiz / ratón / dedo
// ================================================================
let P = { id: null };
function toPage(e) { return [(e.clientX - P.rect.left) / P.ppu, (e.clientY - P.rect.top) / P.ppu]; }
function pressureOf(e) {
  if (e.pointerType !== 'pen') return 0.5;
  let p = e.pressure > 0 ? e.pressure : 0.35;
  p = Math.pow(p, S.pressureGamma) * 1.1;
  // Lápiz inclinado = trazo más ancho, como sombrear con grafito (Procreate)
  if (P.tool === 'pencil' && typeof e.altitudeAngle === 'number') p += (1 - e.altitudeAngle / (Math.PI / 2)) * 0.7;
  return clamp(p, 0.05, 1);
}
// Capa en vivo: dos lienzos del tamaño de la zona visible, con la opacidad del lapicero.
//  · "bake": tramos ya terminados del trazo (se dibujan una sola vez; se crea solo si el trazo es largo)
//  · "tail": solo la cola reciente; cada cuadro borra únicamente su rectángulo sucio
// Así el costo por cuadro no crece con la longitud del trazo ni con el zoom, y la tinta sale nítida
// a la resolución real de la pantalla mientras escribes, también con la hoja ampliada.
function mkLive(host) {
  const wrap = document.createElement('div'); wrap.className = 'livewrap';
  const bake = document.createElement('canvas'), tail = document.createElement('canvas');
  bake.width = bake.height = 0;
  wrap.append(bake, tail); host.append(wrap);
  return { wrap, bake, tail };
}
function attachLive(el, opacity = 1) {
  const zw = P.zw;
  let L = zw ? ZW.L : ED.L;
  if (!L) { L = mkLive(zw ? $('#zwBody') : $('#editor')); if (zw) ZW.L = L; else ED.L = L; }
  const d = DPR(), box = zw ? ZW.r : scroller.getBoundingClientRect();
  const W = Math.max(1, Math.round(box.width * d)), H = Math.max(1, Math.round(box.height * d));
  if (L.tail.width !== W || L.tail.height !== H) { L.tail.width = W; L.tail.height = H; L.bake.width = L.bake.height = 0; }
  // desfase entre la zona visible y la página, ajustado al píxel
  const ox = Math.round((box.left - P.rect.left) * d) / d, oy = Math.round((box.top - P.rect.top) * d) / d;
  L.k = P.ppu * d; L.ox = ox / P.ppu; L.oy = oy / P.ppu;
  if (!zw) {
    const ed = $('#editor').getBoundingClientRect(), r = P.rect;
    Object.assign(L.wrap.style, { left: box.left - ed.left + 'px', top: box.top - ed.top + 'px', width: box.width + 'px', height: box.height + 'px',
      clipPath: r.left <= box.left && r.top <= box.top && r.right >= box.right && r.bottom >= box.bottom ? '' :
        `inset(${Math.max(0, r.top - box.top)}px ${Math.max(0, box.right - r.right)}px ${Math.max(0, box.bottom - r.bottom)}px ${Math.max(0, r.left - box.left)}px)` });
  }
  L.tctx = L.tail.getContext('2d', { desynchronized: true });
  L.wrap.style.opacity = opacity;
  if (ED.laser && ED.laser.V === L && P.type !== 'laser') { L.tctx.setTransform(1, 0, 0, 1, 0, 0); L.tctx.clearRect(0, 0, W, H); ED.laser = null; }
  L.dirty = null; L.bakedAny = false;
  P.L = L;
  return L;
}
function bakeCtx(L) {
  if (L.bake.width !== L.tail.width || L.bake.height !== L.tail.height) { L.bake.width = L.tail.width; L.bake.height = L.tail.height; }
  return (L.bctx = L.bake.getContext('2d', { desynchronized: true }));
}
const liveT = (L, ctx) => ctx.setTransform(L.k, 0, 0, L.k, -L.ox * L.k, -L.oy * L.k);
function clearLive() {
  const L = P.L || ED.L; if (!L || !L.tctx) return;
  if (L.bakedAny) { L.bctx.setTransform(1, 0, 0, 1, 0, 0); L.bctx.clearRect(0, 0, L.bake.width, L.bake.height); }
  L.tctx.setTransform(1, 0, 0, 1, 0, 0);
  if (L.dirty) L.tctx.clearRect(L.dirty[0], L.dirty[1], L.dirty[2], L.dirty[3]);
  else L.tctx.clearRect(0, 0, L.tail.width, L.tail.height);
  L.dirty = null; L.bakedAny = false;
}
function clearTailFull() { const L = P.L; L.tctx.setTransform(1, 0, 0, 1, 0, 0); L.tctx.clearRect(0, 0, L.tail.width, L.tail.height); L.dirty = null; }

pagesEl.addEventListener('pointerdown', e => onDown(e));
pagesEl.addEventListener('pointermove', onMove);
pagesEl.addEventListener('pointerup', onUp);
pagesEl.addEventListener('pointercancel', onUp);

// Mientras escribes, los controles flotantes se apartan y no reciben toques
function inking() {
  const ed = $('#editor'); clearTimeout(ED.inkT);
  if (!ED.inkOn) { ED.inkOn = true; ed.classList.add('inking'); }
  ED.inkT = setTimeout(function off() { if (P.id !== null) { ED.inkT = setTimeout(off, 400); return; } ED.inkOn = false; ed.classList.remove('inking'); }, 900);
}
function hideTransient() { const t = $('#toast'); if (t.classList.contains('show')) t.classList.remove('show'); inking(); }
function onDown(e, target = e.target) {
  if (target.closest('.selmenu,.txed,button')) return;
  const el = target.closest('.page');
  if (e.pointerType === 'pen') {
    if (P.id !== null && P.ptype !== 'pen') cancelPointerOp();
    ED.penDown = true; cancelGesture();
    if (!S.penSeen) { S.penSeen = true; if (S.fingerDraw) { S.fingerDraw = false; toast('Apple Pencil detectado: ahora el dedo desplaza y el lápiz escribe'); } saveS(); }
  }
  // con el dedo también se puede mover y escalar lo seleccionado (imágenes, trazos, texto)
  let hit = null;
  if (el && el._mounted && ED.sel && ED.sel.el === el && P.id === null) {
    const r = el.getBoundingClientRect();
    hit = selHit(el, (e.clientX - r.left) / el._ppu, (e.clientY - r.top) / el._ppu, el._ppu);
  }
  if (e.pointerType === 'touch' && !hit && (!S.fingerDraw || penActive() || GS.fingers > 1)) return;
  if (e.pointerType === 'touch' && (penActive() || S.lock || palmScore({ clientX: e.clientX, clientY: e.clientY, radiusX: e.width / 2, radiusY: e.height / 2 }) === 2)) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (P.id !== null) return;
  if (ED.text) { commitText(); if (curTool !== 'text') return; }
  if (!el || !el._mounted) { clearSelection(); return; }
  e.preventDefault();
  try { el.setPointerCapture(e.pointerId); } catch (_) {}
  P = { id: e.pointerId, el, page: el._page, rect: el.getBoundingClientRect(), ppu: el._ppu, ptype: e.pointerType, t0: now(), cx: e.clientX, cy: e.clientY, moved: false };
  const [x, y] = toPage(e);
  P.x0 = x; P.y0 = y;
  if (hit) { startSelOp(x, y, hit); return; }
  if (P.ptype !== 'touch' || S.fingerDraw) hideTransient();
  switch (curTool) {
    case 'pen': case 'ball': case 'pencil': case 'hl': startStroke(x, y, e); break;
    case 'eraser': startErase(x, y); break;
    case 'lasso': startLasso(x, y); break;
    case 'text': P.type = 'texttap'; break;
    case 'laser': startLaser(x, y); break;
  }
}
function onMove(e) {
  if (e.pointerId !== P.id) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  const list = evs.length ? evs : [e];
  if (!P.moved && Math.hypot(e.clientX - P.cx, e.clientY - P.cy) > 5) P.moved = true;
  for (const ev of list) {
    const [x, y] = toPage(ev);
    switch (P.type) {
      case 'stroke': moveStroke(x, y, ev); break;
      case 'erase': moveErase(x, y); break;
      case 'lasso': moveLasso(x, y); break;
      case 'move': case 'scale':
        // con el dedo, 10 px de margen: apoyar la mano no arrastra lo seleccionado
        if (P.ptype === 'touch' && !P.go) { if (Math.hypot(ev.clientX - P.cx, ev.clientY - P.cy) < 10) break; P.go = true; }
        moveSel(x, y); break;
      case 'laser': ED.laser.pts.push([x, y, now()]); break;
    }
  }
  // Puntos predichos: dibujan la punta un poco por delante del lápiz (no se guardan)
  if (P.type === 'stroke' && !P.shape) {
    const pr = e.getPredictedEvents ? e.getPredictedEvents() : [];
    P.pred = S.predict && pr.length ? pr.slice(0, 2).map(ev => { const [x, y] = toPage(ev); return [x, y, P.pts[P.pts.length - 1]]; }) : null;
  }
}
function onUp(e) {
  if (e.pointerId !== P.id) return;
  if (e.pointerType === 'pen') { ED.penDown = false; ED.lastPen = { x: e.clientX, y: e.clientY, t: now() }; }
  const [x, y] = toPage(e);
  switch (P.type) {
    case 'stroke': endStroke(e.type === 'pointercancel'); break;
    case 'erase': endErase(); break;
    case 'lasso': endLasso(); break;
    case 'move': case 'scale': endSel(); break;
    case 'texttap': if (!P.moved) textTap(P.el, x, y); break;
    case 'laser': endLaser(); break;
  }
  clearTimeout(P.holdT);
  P = { id: null };
}
addEventListener('pointerup', e => { if (e.pointerType === 'pen') ED.penDown = false; }, true);
addEventListener('pointercancel', e => { if (e.pointerType === 'pen') ED.penDown = false; }, true);
// El lápiz cuenta como apoyado solo mientras dibuja algo: así un pointercancel perdido no bloquea los gestos
function penActive() { return ED.penDown && P.id !== null && P.ptype === 'pen'; }
function cancelPointerOp() {
  if (P.id === null) return;
  clearTimeout(P.holdT);
  if (P.type === 'erase' && P.changed) { P.page.strokes = P.before; renderInk(P.el); }
  if (P.type === 'move' || P.type === 'scale') endSel(true);
  clearLive();
  P = { id: null };
}

// ---------- Trazo con lápiz ----------
function strokeOpacity(tool) { return INK.includes(tool) ? (T[tool].opacity ?? 1) : 1; }
function startStroke(x, y, e) {
  P.type = 'stroke'; P.tool = curTool; P.sim = e.pointerType !== 'pen';
  P.sl = P.tool === 'hl' ? Math.max(S.stab, 0.35) : S.stab;
  // se guardan las muestras tal como llegan; el temblor se quita al trazar la curva (en vivo y al soltar)
  P.pr = pressureOf(e); P.raw = [x, y]; P.stepped = true;
  P.pts = [r2(x), r2(y), r2(P.pr)];
  P.rs = []; P.rst = { i: 0, rest: 0 }; // muestras a distancia constante: 1 px de pantalla
  P.hx = x; P.hy = y; P.bk = 0; P.pred = null; P.cur = [x, y]; P.hist = [[x, y, e.timeStamp]];
  P.dark = pageDark(P.page);
  attachLive(P.el, strokeOpacity(P.tool));
  armHold();
  liveFrame();
}
function armHold() {
  clearTimeout(P.holdT);
  if (S.shapeMode === 'off' || P.shape) return;
  P.holdT = setTimeout(trySnap, S.holdMs);
}
function moveStroke(x, y, ev) {
  P.cur = [x, y];
  if (P.shape) { liveFrame(); return; }
  P.raw = [x, y];
  P.hist.push([x, y, ev.timeStamp || performance.now()]); if (P.hist.length > 12) P.hist.shift();
  if (ev.clientX % 1 || ev.clientY % 1) P.stepped = false;
  P.pr += (pressureOf(ev) - P.pr) * 0.3;
  const n = P.pts.length;
  if (Math.hypot(x - P.pts[n - 3], y - P.pts[n - 2]) * P.ppu < 0.3) return;
  P.pts.push(r2(x), r2(y), r2(P.pr));
  if (Math.hypot(x - P.hx, y - P.hy) * P.ppu > 3) { P.hx = x; P.hy = y; armHold(); }
  liveFrame();
}
// curva limpia a partir de lo capturado; keep = con todos sus puntos (para reconocer figuras)
const cleanPts = keep => G.vectorize(P.pts, { px: 1 / P.ppu, stab: P.sl, keep, stepped: P.stepped });
function trySnap() {
  if (P.type !== 'stroke' || P.shape || P.pts.length < 18) return;
  const pairs = G.toPairs(cleanPts(true), 3);
  if (G.pathLength(pairs) * P.ppu < 70) return; // una pausa al terminar una letra no debe convertirla en figura
  const r = G.recognizeShape(pairs);
  if (r) setShape(r, false);
}
function setShape(r, auto) {
  P.shape = r; P.shapeAuto = auto;
  P.shapeBase = r.pts.map(p => p.slice());
  P.snapAt = P.cur.slice(); P.constrain = false;
  if (!auto) { buzz(18); clearLive(); liveFrame(); }
}
// Forma actual: base reconocida → (forma perfecta si hay un dedo apoyado) → escala/giro según el arrastre
function shapeNow() {
  const s = P.shape;
  if (!s) return null;
  if (P.shapeAuto) return s.pts;
  if (s.type === 'line') {
    const a = P.shapeBase[0];
    let b = P.cur;
    if (P.constrain) b = G.snapAngle(a, b, 15);
    return [a.slice(), b.slice()];
  }
  let pts = P.shapeBase;
  if (P.constrain) pts = G.regularize(s, pts);
  return G.transformShape(pts, P.snapAt, P.cur);
}
function tempStroke() {
  const t = T[P.tool];
  const st = { k: P.tool, c: t.color, s: t.size, p: P.pts, v: 2 };
  if (P.tool !== 'hl') st.pi = r2(t.pi ?? DEF_PI[P.tool] ?? 0);
  const op = strokeOpacity(P.tool);
  if (op < 1) st.o = op;
  if (P.shape) { st.g = 1; st.p = shapeNow().flat().map(r2); if (P.shape.closed) st.cl = 1; delete st.v; delete st.pi; }
  return st;
}
function ptsRange(flat, from, to) { // índices de punto, inclusive
  const a = [];
  for (let i = from; i <= to; i++) a.push([flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]]);
  return a;
}
const ptAt = (flat, i) => (i >= 0 && i * 3 + 2 < flat.length ? [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]] : undefined);
function fillOutline(ctx, st, pts, L, ctxPts) {
  const pieces = G.strokeOutline(pts, strokeOpts(st, ctxPts));
  if (!pieces.length) return null;
  const c = inkFor(st.c, P.dark);
  liveT(L, ctx); ctx.globalAlpha = 1;
  ctx.fillStyle = st.k === 'pencil' ? pencilFill(ctx, c, L.k) : c;
  ctx.fill(polyPath(pieces));
  return pieces;
}
const CHUNK = 160; // px de trazo por tramo horneado
let liveRaf = 0;
function liveFrame() {
  if (liveRaf) return;
  liveRaf = requestAnimationFrame(() => {
    liveRaf = 0;
    if (P.id === null || !P.L) return;
    const t0 = now(), L = P.L, k = L.k;
    if (P.type === 'stroke') {
      const st = tempStroke();
      if (st.g) {
        clearTailFull(); liveT(L, L.tctx);
        drawStroke(L.tctx, Object.assign({}, st, { o: 1 }), k, 1, P.dark);
      } else {
        // ventana reciente de la curva, ya sin temblor; lo anterior quedó horneado y no cambia
        G.resampleInto(P.rs, P.pts, 1 / P.ppu, P.rst);
        const n = P.rs.length / 3, hl = st.k === 'hl', w0 = Math.max(0, P.bk - 40);
        const win = P.rs.slice(w0 * 3), lp = P.pts.length;
        if (!hl && Math.hypot(P.pts[lp - 3] - win[win.length - 3], P.pts[lp - 2] - win[win.length - 2]) * P.ppu > 0.2) win.push(P.pts[lp - 3], P.pts[lp - 2], P.pts[lp - 1]);
        const sm = G.smoothWindow(win, G.liveLambda(P.sl), !w0), last = sm.length / 3 - 1;
        // hornear tramos terminados (con los puntos vecinos para que la curva continúe sin costura)
        while (n - 1 - P.bk > CHUNK * 2) {
          const end = P.bk + CHUNK;
          fillOutline(L.bakedAny ? L.bctx : bakeCtx(L), st, ptsRange(sm, P.bk - w0, end - w0), L, { prev: ptAt(sm, P.bk - 1 - w0), next: ptAt(sm, end + 1 - w0) });
          L.bakedAny = true; P.bk = end;
        }
        const tc = L.tctx;
        tc.setTransform(1, 0, 0, 1, 0, 0);
        if (L.dirty) tc.clearRect(L.dirty[0], L.dirty[1], L.dirty[2], L.dirty[3]);
        let seg = ptsRange(sm, P.bk - w0, last);
        if (!hl) seg = seg.concat(liveTip());
        const pieces = fillOutline(tc, st, seg, L, { prev: ptAt(sm, P.bk - 1 - w0) });
        if (pieces) {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const poly of pieces) for (const [x, y] of poly) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
          const px = Math.floor((x0 - L.ox) * k) - 3, py = Math.floor((y0 - L.oy) * k) - 3;
          L.dirty = [px, py, Math.ceil((x1 - L.ox) * k) + 3 - px, Math.ceil((y1 - L.oy) * k) + 3 - py];
        }
        ED.perf.maxSeg = Math.max(ED.perf.maxSeg, seg.length);
      }
    } else {
      const ctx = L.tctx;
      clearTailFull(); liveT(L, ctx);
      if (P.type === 'lasso') {
        ctx.setLineDash([4 / P.ppu * 1.5, 4 / P.ppu * 1.5]);
        ctx.lineWidth = 1.5 / P.ppu; ctx.strokeStyle = '#06b6d4'; ctx.fillStyle = 'rgba(6,182,212,.07)';
        ctx.beginPath(); P.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      } else if (P.type === 'erase') {
        ctx.strokeStyle = 'rgba(100,100,100,.8)'; ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1 / P.ppu;
        ctx.beginPath(); ctx.arc(P.ex, P.ey, T.eraser.size / 2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    ED.perf.frames++; ED.perf.ms += now() - t0; ED.perf.max = Math.max(ED.perf.max, now() - t0);
  });
}
// Punta en vivo: el filtro va un poco detrás del lápiz, así que se añade la posición real y un punto
// adelantado unos milisegundos. Solo se dibuja; nunca se guarda en el trazo.
function liveTip() {
  if (!P.raw) return P.pred || [];
  const n = P.pts.length, pr = P.pts[n - 1], out = [];
  if (Math.hypot(P.raw[0] - P.pts[n - 3], P.raw[1] - P.pts[n - 2]) > 0.3) out.push([P.raw[0], P.raw[1], pr]);
  if (!S.predict || P.ptype !== 'pen') return out;
  if (P.pred) return out.concat(P.pred);
  const q = G.predictPoint(P.hist, 14, 16 / P.ppu);
  if (q) out.push([q[0], q[1], pr]);
  return out;
}
function endStroke(cancelled) {
  clearTimeout(P.holdT);
  const el = P.el, page = P.page;
  const isTap = !P.moved && !P.shape && P.pts.length <= 9;
  if (isTap && ED.play && seekByTap(page, P.x0, P.y0)) { clearLive(); return; }
  if (cancelled && P.pts.length < 6) { clearLive(); return; }
  // el trazo termina exactamente donde se levantó el lápiz
  if (!P.shape && P.raw) { const n = P.pts.length; if (Math.hypot(P.raw[0] - P.pts[n - 3], P.raw[1] - P.pts[n - 2]) > 0.05) P.pts.push(r2(P.raw[0]), r2(P.raw[1]), P.pts[n - 1]); }
  if (S.scribble && !P.shape && !cancelled && P.tool !== 'hl' && P.moved && scribbleErase(el, page)) { clearLive(); return; }
  // Trazo predictivo (Sketchbook): al soltar, una figura grande y clara se ajusta sola
  let free = null;
  if (!P.shape && !cancelled && S.shapeMode === 'auto' && P.moved && P.pts.length >= 18) {
    const r = G.recognizeShape(G.toPairs(cleanPts(true), 3), { strict: true });
    if (r) { free = tempStroke(); free.p = cleanPts(); setShape(r, true); }
  }
  const st = tempStroke();
  st.id = uid();
  st.p = st.g ? st.p.slice() : cleanPts();
  if (ED.rec) st.r = { id: ED.rec.id, t: Math.round(now() - ED.rec.t0) };
  if (free) {
    // figura automática: el primer «deshacer» recupera tu trazo a mano, el segundo lo quita
    Object.assign(free, { id: st.id, p: free.p.slice() }); if (st.r) free.r = st.r;
    const base = page.strokes;
    setContent(page, base.concat([free])); setContent(page, base.concat([st]));
  } else setContent(page, page.strokes.concat([st]));
  if (st.k === 'hl' || page.items.some(i => i.type === 'img')) renderInkRect(el, bbOf(st));
  else {
    const ctx = el._ink.getContext('2d'); ctx.setTransform(el._k, 0, 0, el._k, 0, 0); drawStroke(ctx, st, el._k, 1, P.dark);
    if (el._det && el._detInk) { const d = el._det, dc = el._detInk.getContext('2d'); dc.setTransform(d.k, 0, 0, d.k, -d.ux0 * d.k, -d.uy0 * d.k); drawStroke(dc, st, d.k, 1, P.dark); }
    zwStroke(el, st);
  }
  if (P.zw) zwAfterStroke(bbOf(st));
  clearLive();
  addRecent(st.c);
  if (free) {
    ED.lastAuto = { page, id: st.id, free };
    toast('Forma ajustada', 3200, { label: 'Dejar a mano', fn: revertAuto });
  }
}
// Tachar para borrar: un rayón de ida y vuelta encima de algo escrito lo borra
function scribbleErase(el, page) {
  const hull = G.scribbleHull(G.toPairs(P.pts, 3)); if (!hull) return false;
  const hb = G.bbox(hull), m = 3;
  const gone = page.strokes.filter(st => {
    if (st.k === 'hl') return false;
    const b = bbOf(st);
    if (b.x1 < hb.x0 || b.x0 > hb.x1 || b.y1 < hb.y0 || b.y0 > hb.y1) return false;
    let pts = G.toPairs(st.p, strideOf(st));
    if (st.g) pts = G.densify(pts, 4, !!st.cl);
    return G.coverage(pts, hull, m) >= 0.6;
  });
  if (!gone.length) return false;
  const kill = new Set(gone);
  setContent(page, page.strokes.filter(st => !kill.has(st)));
  renderInkRect(el, gone.map(bbOf).reduce(bbUnion)); buzz(14);
  toast(gone.length === 1 ? 'Trazo borrado' : `${gone.length} trazos borrados`, 2600, { label: 'Deshacer', fn: undo });
  return true;
}
function revertAuto() {
  const a = ED.lastAuto; if (!a) return;
  ED.lastAuto = null;
  const pg = ED.note.pages.find(p => p === a.page);
  if (!pg || !pg.strokes.some(s => s.id === a.id)) return;
  setContent(pg, pg.strokes.map(s => (s.id === a.id ? a.free : s)));
  refreshPage(pg);
}
function addRecent(c) {
  if (S.recent && S.recent[0] === c) return; // evita escribir en disco al final de cada trazo
  S.recent = [c].concat((S.recent || []).filter(x => x !== c)).slice(0, 10); saveS();
}

// Alisa trazos que ya estaban escritos (la selección o toda la página)
function smoothStrokes(page, ids) {
  const el = ED.els.get(page.id), px = el ? ED.zoom / el._ppu : 0.8;
  let n = 0;
  const out = page.strokes.map(st => {
    if (st.g || (ids && !ids.has(st.id)) || st.p.length < 15) return st;
    n++; return Object.assign({}, st, { p: G.vectorize(st.p, { px, tol: 0.9 }), v: 2 });
  });
  if (!n) { toast('No hay letra que alisar'); return 0; }
  setContent(page, out); refreshPage(page);
  toast(n === 1 ? 'Trazo alisado' : `${n} trazos alisados`, 3000, { label: 'Deshacer', fn: undo });
  return n;
}
// ---------- Borrador ----------
function startErase(x, y) {
  clearTimeout(ED.ebT); P.type = 'erase'; P.before = P.page.strokes; P.changed = false; P.lx = x; P.ly = y; P.ex = x; P.ey = y;
  attachLive(P.el); eraseSeg(x, y, x, y); liveFrame();
}
function moveErase(x, y) { eraseSeg(P.lx, P.ly, x, y); P.lx = x; P.ly = y; P.ex = x; P.ey = y; liveFrame(); }
function densify3(flat, step) {
  const out = [flat[0], flat[1], flat[2]];
  for (let i = 3; i + 2 < flat.length; i += 3) {
    const ax = flat[i - 3], ay = flat[i - 2], ap = flat[i - 1], bx = flat[i], by = flat[i + 1], bp = flat[i + 2];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push(ax + (bx - ax) * k / n, ay + (by - ay) * k / n, ap + (bp - ap) * k / n);
  }
  return out;
}
function hitStroke(st, ax, ay, bx, by, r) {
  const f = st.p, sd = strideOf(st), rr = r + st.s / 2;
  const n = f.length / sd;
  if (n === 1) return G.distToSeg(f[0], f[1], ax, ay, bx, by) <= rr;
  for (let i = sd; i + 1 < f.length; i += sd)
    if (G.segSegDist(f[i - sd], f[i - sd + 1], f[i], f[i + 1], ax, ay, bx, by) <= rr) return true;
  if (st.cl && G.segSegDist(f[f.length - 2], f[f.length - 1], f[0], f[1], ax, ay, bx, by) <= rr) return true;
  return false;
}
function eraseSeg(ax, ay, bx, by) {
  const t = T.eraser, r = t.size / 2, page = P.page;
  const minx = Math.min(ax, bx) - r, maxx = Math.max(ax, bx) + r, miny = Math.min(ay, by) - r, maxy = Math.max(ay, by) + r;
  let changed = false, dirty = null;
  const out = [];
  for (const st of page.strokes) {
    if (t.hlOnly && st.k !== 'hl') { out.push(st); continue; }
    const b = bbOf(st);
    if (b.x1 < minx || b.x0 > maxx || b.y1 < miny || b.y0 > maxy || !hitStroke(st, ax, ay, bx, by, r)) { out.push(st); continue; }
    changed = true; dirty = dirty ? bbUnion(dirty, b) : b;
    if (t.mode === 'stroke') continue;
    // preciso: dividir
    let flat, sd;
    if (st.g) { flat = G.densify(G.toPairs(st.p, 2), 1.5, !!st.cl).flat(); sd = 2; }
    else { flat = densify3(st.p, 1.5); sd = 3; }
    const rr = r + st.s * 0.4;
    const parts = G.splitFlat(flat, sd, (x, y) => G.distToSeg(x, y, ax, ay, bx, by) <= rr);
    for (const part of parts) {
      const ns = Object.assign({}, st, { id: uid(), p: part.map(r2) });
      delete ns.cl;
      out.push(ns);
    }
  }
  if (changed) { page.strokes = out; P.changed = true; rafInk(P.el, dirty); }
}
function endErase() {
  clearLive();
  if (P.changed) pushUndo(pageEntry(P.page, { s: P.before, i: P.page.items }));
  if (P.changed && S.eraserBack && !SPRING.on) { clearTimeout(ED.ebT); ED.ebT = setTimeout(() => { if (curTool === 'eraser' && P.id === null) setTool(LASTINK); }, 700); }
}

// ---------- Lazo y selección ----------
function startLasso(x, y) {
  const hit = selHit(P.el, x, y, P.ppu);
  if (hit) { startSelOp(x, y, hit); return; }
  clearSelection(); clearAiZone();
  P.type = 'lasso'; P.poly = [[x, y]];
  attachLive(P.el); liveFrame();
}
function moveLasso(x, y) {
  const l = P.poly[P.poly.length - 1];
  if (Math.hypot(x - l[0], y - l[1]) * P.ppu < 2) return;
  P.poly.push([x, y]); liveFrame();
}
function textHeight(el, it) {
  const d = el.querySelector(`.tx[data-id="${it.id}"]`);
  return d ? d.offsetHeight / el._ppu : it.fs * 1.3 + 4;
}
function endLasso() {
  clearLive();
  const el = P.el, page = P.page, poly = P.poly;
  const bb = G.bbox(poly);
  const ids = new Set(), items = new Set();
  if (bb.w * P.ppu < 8 && bb.h * P.ppu < 8) {
    // toque: selecciona el objeto bajo el lápiz
    const [x, y] = poly[0];
    for (let i = page.items.length - 1; i >= 0; i--) {
      const it = page.items[i], h = it.type === 'text' ? textHeight(el, it) : it.h;
      if (x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + h) { items.add(it.id); break; }
    }
    if (!items.size) for (let i = page.strokes.length - 1; i >= 0; i--) if (hitStroke(page.strokes[i], x, y, x, y, 5)) { ids.add(page.strokes[i].id); break; }
  } else {
    for (const st of page.strokes) {
      const b = bbOf(st);
      if (b.x1 < bb.x0 || b.x0 > bb.x1 || b.y1 < bb.y0 || b.y0 > bb.y1) continue;
      const pairs = G.toPairs(st.p, strideOf(st));
      const step = Math.max(1, Math.floor(pairs.length / 40));
      let inside = 0, total = 0;
      for (let i = 0; i < pairs.length; i += step) { total++; if (G.pointInPoly(pairs[i][0], pairs[i][1], poly)) inside++; }
      if (inside / total >= 0.5) ids.add(st.id);
    }
    for (const it of page.items) {
      const h = it.type === 'text' ? textHeight(el, it) : it.h;
      if (G.pointInPoly(it.x + it.w / 2, it.y + h / 2, poly)) items.add(it.id);
    }
  }
  if (ids.size || items.size) select(el, ids, items);
  // en un PDF, encerrar texto sin tinta marca una zona para traducir o explicar con IA
  else if (page.pdf && bb.w * P.ppu >= 24 && bb.h * P.ppu >= 14) setAiZone(el, poly.map(q => q.slice()), { x0: bb.x0, y0: bb.y0, x1: bb.x0 + bb.w, y1: bb.y0 + bb.h });
}
function selBBox(el, ids, items) {
  const page = el._page;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const st of page.strokes) if (ids.has(st.id)) { const b = bbOf(st); x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
  for (const it of page.items) if (items.has(it.id)) { const h = it.type === 'text' ? textHeight(el, it) : it.h; x0 = Math.min(x0, it.x); y0 = Math.min(y0, it.y); x1 = Math.max(x1, it.x + it.w); y1 = Math.max(y1, it.y + h); }
  return { x0, y0, x1, y1 };
}
function selCorners(b) { return [['nw', b.x0, b.y0, b.x1, b.y1], ['ne', b.x1, b.y0, b.x0, b.y1], ['se', b.x1, b.y1, b.x0, b.y0], ['sw', b.x0, b.y1, b.x1, b.y0]]; }
// Toca dentro de la selección (o en una esquina): mover o escalar. Funciona con lápiz o dedo.
function selHit(el, x, y, ppu) {
  const s = ED.sel; if (!s || s.el !== el) return null;
  const b = s.bb, hr = 26 / ppu;
  for (const [, cx, cy, ax, ay] of selCorners(b)) if (Math.hypot(x - cx, y - cy) < hr) return { kind: 'scale', anchor: [ax, ay], corner: [cx, cy] };
  if (x > b.x0 - 8 && x < b.x1 + 8 && y > b.y0 - 8 && y < b.y1 + 8) return { kind: 'move' };
  return null;
}
function startSelOp(x, y, hit) {
  if (hit.kind === 'scale') beginTransform('scale', x, y, hit.anchor, hit.corner);
  else beginTransform('move', x, y);
}
function select(el, ids, items) {
  clearSelection();
  ED.sel = { el, page: el._page, ids, items, bb: null };
  renderItems(el);
  ED.sel.bb = selBBox(el, ids, items);
  const box = document.createElement('div'); box.className = 'selbox';
  box.innerHTML = '<div class="h nw"></div><div class="h ne"></div><div class="h se"></div><div class="h sw"></div>';
  const menu = document.createElement('div'); menu.className = 'selmenu';
  const page = el._page;
  const onlyImg = !ids.size && items.size === 1 && page.items.find(i => items.has(i.id))?.type === 'img';
  ED.sel.img = onlyImg ? [...items][0] : null;
  if (onlyImg) {
    menu.innerHTML = '<button data-sa="ai">✦ IA</button><button data-sa="crop">✂︎ Recortar</button><button data-sa="rot">↻ Girar</button><button data-sa="op">Opacidad</button><button data-sa="front">Al frente</button><button data-sa="back">Atrás</button><button data-sa="dup">Duplicar</button><button data-sa="copy">Copiar</button><button data-sa="del" style="color:#fca5a5">Borrar</button>';
  } else {
    const pal = T.pen.palette.slice(0, 6);
    menu.innerHTML = pal.map(c => `<button class="sw" data-sc="${c}" style="background:${c}"></button>`).join('') +
      '<button data-sa="ai">✦ IA</button><button data-sa="smooth">Alisar</button><button data-sa="dup">Duplicar</button><button data-sa="copy">Copiar</button><button data-sa="cut">Cortar</button><button data-sa="del" style="color:#fca5a5">Borrar</button>';
  }
  menu.addEventListener('click', e => {
    const c = e.target.closest('[data-sc]'); if (c) { recolorSel(c.dataset.sc); return; }
    const b = e.target.closest('[data-sa]'), a = b?.dataset.sa;
    if (a === 'smooth') { const q = ED.sel; clearSelection(); smoothStrokes(q.page, q.ids); }
    if (a === 'dup') dupSel(); if (a === 'copy') { copySel(); toast('Copiado'); } if (a === 'cut') { copySel(); deleteSel(); } if (a === 'del') deleteSel();
    if (a === 'crop') openCrop(); if (a === 'rot') rotateImage(); if (a === 'op') imgOpacity(b);
    if (a === 'front' || a === 'back') reorderImg(a === 'front');
    if (a === 'ai') { const s = ED.sel, bb = Object.assign({}, s.bb), sel = s.el; clearSelection(); setAiZone(sel, null, bb); openAiPanel('zone'); }
  });
  el.append(box, menu);
  ED.sel.box = box; ED.sel.menu = menu;
  repositionSel();
}
function repositionSel(dx = 0, dy = 0, f = 1, anchor) {
  const s = ED.sel; if (!s) return;
  const ppu = s.el._ppu, b = s.bb, [ax, ay] = anchor || [b.x0, b.y0];
  const xa = ax + (b.x0 - ax) * f + dx, xb = ax + (b.x1 - ax) * f + dx, ya = ay + (b.y0 - ay) * f + dy, yb = ay + (b.y1 - ay) * f + dy;
  const x0 = Math.min(xa, xb), y0 = Math.min(ya, yb), w = Math.abs(xb - xa), h = Math.abs(yb - ya);
  Object.assign(s.box.style, { left: x0 * ppu - 4 + 'px', top: y0 * ppu - 4 + 'px', width: w * ppu + 8 + 'px', height: h * ppu + 8 + 'px' });
  const my = y0 * ppu - 56, half = Math.min(s.menu.offsetWidth / 2 || 160, s.el.clientWidth / 2);
  Object.assign(s.menu.style, { left: clamp((x0 + w / 2) * ppu, half + 4, s.el.clientWidth - half - 4) + 'px', top: (my < 4 ? (y0 + h) * ppu + 18 : my) + 'px' });
}
function clearSelection() {
  const s = ED.sel; if (!s) return;
  ED.sel = null;
  s.box.remove(); s.menu.remove(); s.float && s.float.remove();
  if (s.el._mounted) { renderItems(s.el); if (s.floating) renderInk(s.el); }
}
function beginTransform(kind, x, y, anchor, corner) {
  const s = ED.sel, el = s.el, k = el._k, ppu = el._ppu, m = 4;
  const b = s.bb, [ax, ay] = anchor || [b.x0, b.y0];
  P.type = kind; P.sx = x; P.sy = y; P.dx = 0; P.dy = 0; P.f = 1; P.ax = ax; P.ay = ay; P.corner = corner || [b.x1, b.y1];
  const w = b.x1 - b.x0 + 2 * m, h = b.y1 - b.y0 + 2 * m;
  const c = document.createElement('canvas'); c.className = 'float';
  const kk = Math.min(k, Math.sqrt(8e6 / (w * h)));
  c.width = Math.max(1, Math.round(w * kk)); c.height = Math.max(1, Math.round(h * kk));
  Object.assign(c.style, { left: (b.x0 - m) * ppu + 'px', top: (b.y0 - m) * ppu + 'px', width: w * ppu + 'px', height: h * ppu + 'px', transformOrigin: `${(ax - b.x0 + m) * ppu}px ${(ay - b.y0 + m) * ppu}px` });
  const ctx = c.getContext('2d');
  ctx.setTransform(kk, 0, 0, kk, -(b.x0 - m) * kk, -(b.y0 - m) * kk);
  const page = s.page;
  const sub = { items: page.items.filter(i => s.items.has(i.id)), strokes: page.strokes.filter(st => s.ids.has(st.id)), paper: page.paper, pdf: page.pdf };
  drawContent(ctx, sub, kk);
  el.append(c);
  s.float = c; s.floating = true;
  renderInk(el);
  s.txEls = [...el.querySelectorAll('.tx')].filter(d => s.items.has(d.dataset.id));
  s.txEls.forEach(d => { const it = page.items.find(i => i.id === d.dataset.id); d.style.transformOrigin = `${(ax - it.x) * ppu}px ${(ay - it.y) * ppu}px`; });
  s.menu.style.display = 'none';
}
function applyXf() {
  const s = ED.sel; if (!s || !s.float) return;
  const ppu = s.el._ppu;
  const t = `translate(${P.dx * ppu}px,${P.dy * ppu}px) scale(${P.f})`;
  s.float.style.transform = t; s.txEls.forEach(d => (d.style.transform = t));
  repositionSel(P.dx, P.dy, P.f, [P.ax, P.ay]);
}
function moveSel(x, y) {
  if (P.type === 'move') { P.dx = x - P.sx; P.dy = y - P.sy; }
  else {
    const vx = P.corner[0] - P.ax, vy = P.corner[1] - P.ay;
    P.f = clamp(((x - P.ax) * vx + (y - P.ay) * vy) / (vx * vx + vy * vy || 1), 0.08, 12);
  }
  applyXf();
}
function endSel(cancel) {
  const s = ED.sel; if (!s) return;
  const page = s.page, dx = P.dx || 0, dy = P.dy || 0, f = P.f || 1, ax = P.ax ?? s.bb.x0, ay = P.ay ?? s.bb.y0;
  s.float && s.float.remove(); s.float = null; s.floating = false;
  s.txEls && s.txEls.forEach(d => { d.style.transform = ''; });
  s.menu.style.display = '';
  const moved = Math.abs(dx) + Math.abs(dy) > 0.5 || Math.abs(f - 1) > 0.01;
  if (cancel || !moved) { renderInk(s.el); repositionSel(); return; }
  const fx = x => ax + (x - ax) * f + dx, fy = y => ay + (y - ay) * f + dy;
  const strokes = page.strokes.map(st => {
    if (!s.ids.has(st.id)) return st;
    const sd = strideOf(st), p = st.p.slice();
    for (let i = 0; i + 1 < p.length; i += sd) { p[i] = r2(fx(p[i])); p[i + 1] = r2(fy(p[i + 1])); }
    return Object.assign({}, st, { p, s: r2(st.s * f) });
  });
  const items = page.items.map(it => {
    if (!s.items.has(it.id)) return it;
    const n = Object.assign({}, it, { x: r2(fx(it.x)), y: r2(fy(it.y)), w: r2(it.w * f) });
    if (it.type === 'text') n.fs = r2(it.fs * f); else n.h = r2(it.h * f);
    return n;
  });
  setContent(page, strokes, items);
  renderInk(s.el); renderItems(s.el);
  s.bb = selBBox(s.el, s.ids, s.items);
  repositionSel();
}
// Pellizco con dos dedos sobre la selección: escala y mueve (sin hacer zoom a la hoja)
function startSelPinch(f) {
  const s = ED.sel; if (!s || !s.el._mounted) return false;
  const [a, b2] = f, el = s.el, r = el.getBoundingClientRect(), ppu = el._ppu;
  const mx = (a.clientX + b2.clientX) / 2, my = (a.clientY + b2.clientY) / 2;
  const ux = (mx - r.left) / ppu, uy = (my - r.top) / ppu, b = s.bb, pad = 30 / ppu;
  if (ux < b.x0 - pad || ux > b.x1 + pad || uy < b.y0 - pad || uy > b.y1 + pad) return false;
  P = { id: 'pinch', el, page: el._page, rect: r, ppu, ptype: 'touch', t0: now() };
  beginTransform('scale', ux, uy, [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
  GS.mode = 'selpinch'; GS.d0 = Math.hypot(a.clientX - b2.clientX, a.clientY - b2.clientY) || 1; GS.m0 = [mx, my];
  return true;
}
function moveSelPinch(f) {
  const [a, b2] = f;
  const d = Math.hypot(a.clientX - b2.clientX, a.clientY - b2.clientY);
  const mx = (a.clientX + b2.clientX) / 2, my = (a.clientY + b2.clientY) / 2;
  P.f = clamp(d / GS.d0, 0.08, 12); P.dx = (mx - GS.m0[0]) / P.ppu; P.dy = (my - GS.m0[1]) / P.ppu;
  applyXf();
}
// Toque con un dedo: selecciona la imagen tocada; fuera de la selección, la quita
function fingerTap(cx, cy) {
  for (const el of ED.els.values()) {
    if (!el._mounted) continue;
    const r = el.getBoundingClientRect();
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
    const x = (cx - r.left) / el._ppu, y = (cy - r.top) / el._ppu, page = el._page;
    for (let i = page.items.length - 1; i >= 0; i--) {
      const it = page.items[i];
      if (it.type === 'img' && x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h) {
        if (curTool !== 'lasso') setTool('lasso');
        select(el, new Set(), new Set([it.id])); buzz(12); return true;
      }
    }
  }
  if (ED.sel) { clearSelection(); return false; }
  // con la lupa abierta, un toque en la hoja la lleva a ese punto
  if (ZW.on) {
    for (const el of ED.els.values()) {
      const r = el.getBoundingClientRect(); if (!el._mounted || cy < r.top || cy > r.bottom) continue;
      const v0 = (cy - r.top) / el._ppu; ZW.el = el; zwMeasure();
      ZW.x = (cx - r.left) / el._ppu - zwView().w * 0.15; zwSnapY(v0); zwClamp(); zwDraw(); return true;
    }
  }
  return false;
}
function recolorSel(c) {
  const s = ED.sel, page = s.page;
  setContent(page, page.strokes.map(st => (s.ids.has(st.id) ? Object.assign({}, st, { c }) : st)), page.items.map(it => (s.items.has(it.id) && it.type === 'text' ? Object.assign({}, it, { c }) : it)));
  renderInk(s.el); renderItems(s.el);
}
function deleteSel() {
  const s = ED.sel; if (!s) return;
  const page = s.page;
  setContent(page, page.strokes.filter(st => !s.ids.has(st.id)), page.items.filter(it => !s.items.has(it.id)));
  const el = s.el; clearSelection(); renderInk(el); renderItems(el);
}
function copySel() {
  const s = ED.sel; if (!s) return;
  ED.clip = { strokes: s.page.strokes.filter(st => s.ids.has(st.id)), items: s.page.items.filter(it => s.items.has(it.id)), bb: { ...s.bb } };
  if (curTool === 'lasso') renderToolOpts();
}
function cloneShift(list, d) {
  return list.map(o => {
    const n = Object.assign({}, o, { id: uid() });
    if (o.p) { const sd = o.g ? 2 : 3; n.p = o.p.slice(); for (let i = 0; i + 1 < n.p.length; i += sd) { n.p[i] = r2(n.p[i] + d); n.p[i + 1] = r2(n.p[i + 1] + d); } delete n.r; }
    else { n.x = r2(o.x + d); n.y = r2(o.y + d); }
    return n;
  });
}
function dupSel() {
  const s = ED.sel; if (!s) return;
  const el = s.el, page = s.page;
  const ns = cloneShift(page.strokes.filter(st => s.ids.has(st.id)), 14), ni = cloneShift(page.items.filter(it => s.items.has(it.id)), 14);
  setContent(page, page.strokes.concat(ns), page.items.concat(ni));
  clearSelection(); renderInk(el); renderItems(el);
  select(el, new Set(ns.map(x => x.id)), new Set(ni.map(x => x.id)));
}
function pasteClip() {
  if (!ED.clip || !ED.note) return;
  const page = ED.note.pages[currentPageIndex()], el = ED.els.get(page.id);
  if (!el._mounted) mountPage(el);
  const same = ED.sel === null;
  const ns = cloneShift(ED.clip.strokes, same ? 14 : 0), ni = cloneShift(ED.clip.items, same ? 14 : 0);
  setContent(page, page.strokes.concat(ns), page.items.concat(ni));
  clearSelection(); renderInk(el); renderItems(el);
  setTool('lasso');
  select(el, new Set(ns.map(x => x.id)), new Set(ni.map(x => x.id)));
}

// ---------- Edición de imágenes ----------
function selImgItem() { const s = ED.sel; return s && s.img ? s.page.items.find(i => i.id === s.img) : null; }
async function loadImgEl(src) { getImg(src); return IMGS.get(src).p; }
async function saveCanvasAsImg(canvas, png) {
  const blob = await new Promise(r => canvas.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.9));
  const id = uid();
  await DB.put('blobs', { id, type: blob.type, buf: await blob.arrayBuffer() });
  return id;
}
async function replaceImg(it, patch) {
  const s = ED.sel, el = s.el, page = s.page;
  const n = Object.assign({}, it, patch);
  setContent(page, null, page.items.map(i => (i.id === it.id ? n : i)));
  renderInk(el);
  select(el, new Set(), new Set([n.id]));
}
// gira la imagen 90° (horario) alrededor de su centro
async function rotateImage(deg = 90) {
  const it = selImgItem(); if (!it) return;
  const im = await loadImgEl(it.src); if (!im) return;
  const rec = await DB.get('blobs', it.src), png = rec && rec.type === 'image/png';
  const c = document.createElement('canvas'); c.width = im.naturalHeight; c.height = im.naturalWidth;
  const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(im, -im.naturalWidth / 2, -im.naturalHeight / 2);
  const src = await saveCanvasAsImg(c, png);
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
  await replaceImg(it, { src, w: it.h, h: it.w, x: r2(cx - it.h / 2), y: r2(cy - it.w / 2) });
}
function reorderImg(front) {
  const s = ED.sel, it = selImgItem(); if (!it) return;
  const page = s.page, rest = page.items.filter(i => i.id !== it.id);
  setContent(page, null, front ? rest.concat([it]) : [it].concat(rest));
  renderInk(s.el); toast(front ? 'Imagen al frente' : 'Imagen atrás (debajo de las otras)');
}
function imgOpacity(anchor) {
  const it = selImgItem(); if (!it) return;
  const v0 = it.o ?? 1;
  popover(anchor, `<div class="ph">Opacidad de la imagen</div><div class="row"><input type="range" id="io" min="0.1" max="1" step="0.05" value="${v0}"><span class="val" id="iov">${Math.round(v0 * 100)}%</span></div><div style="font-size:12px;color:var(--mut);padding:0 4px">Baja la opacidad para calcar encima de una foto.</div>`, pop => {
    const inp = $('#io', pop);
    inp.addEventListener('input', () => { $('#iov', pop).textContent = Math.round(inp.value * 100) + '%'; });
    inp.addEventListener('change', () => { const cur = selImgItem(); if (cur) replaceImg(cur, { o: +inp.value }); });
  });
}
async function openCrop() {
  const it = selImgItem(); if (!it) return;
  const im0 = await loadImgEl(it.src); if (!im0) return;
  const rec = await DB.get('blobs', it.src), png = rec && rec.type === 'image/png';
  let src = document.createElement('canvas'); src.width = im0.naturalWidth; src.height = im0.naturalHeight; src.getContext('2d').drawImage(im0, 0, 0);
  let rot = 0, crop = { x: 0, y: 0, w: 1, h: 1 }, ratio = 0;
  const w = document.createElement('div'); w.id = 'cropWrap';
  w.innerHTML = `<header class="thead"><button class="tlink" data-x>Cancelar</button><h2>Recortar imagen</h2><button class="tlink strong" id="cOk">Listo</button></header>
    <div class="cstage"><div class="cimg"><canvas></canvas><div class="cbox"><i class="ch nw"></i><i class="ch ne"></i><i class="ch se"></i><i class="ch sw"></i><i class="ce n"></i><i class="ce s"></i><i class="ce e"></i><i class="ce w"></i></div></div></div>
    <div class="cbar"><button class="chip on" data-r="0">Libre</button><button class="chip" data-r="1">1:1</button><button class="chip" data-r="1.3333">4:3</button><button class="chip" data-r="0.75">3:4</button><button class="chip" data-r="1.7778">16:9</button>
      <span style="flex:1"></span><button class="btn" id="cRot">↻ Girar</button><button class="btn" id="cReset">Restablecer</button></div>`;
  document.body.append(w);
  const cv = $('canvas', w), box = $('.cbox', w), wrapImg = $('.cimg', w), stage = $('.cstage', w);
  function layoutC() {
    const sw = stage.clientWidth - 40, sh = stage.clientHeight - 40, sc = Math.min(sw / src.width, sh / src.height, 1.5);
    cv.width = src.width; cv.height = src.height; cv.getContext('2d').drawImage(src, 0, 0);
    wrapImg.style.width = src.width * sc + 'px'; wrapImg.style.height = src.height * sc + 'px';
    drawBox();
  }
  function drawBox() { Object.assign(box.style, { left: crop.x * 100 + '%', top: crop.y * 100 + '%', width: crop.w * 100 + '%', height: crop.h * 100 + '%' }); }
  function applyRatio() {
    if (!ratio) return;
    const W = src.width, H = src.height;
    let cw = crop.w * W, ch = crop.h * H;
    if (cw / ch > ratio) cw = ch * ratio; else ch = cw / ratio;
    const cx = (crop.x + crop.w / 2) * W, cy = (crop.y + crop.h / 2) * H;
    crop = { x: clamp((cx - cw / 2) / W, 0, 1 - cw / W), y: clamp((cy - ch / 2) / H, 0, 1 - ch / H), w: cw / W, h: ch / H };
  }
  layoutC();
  let drag = null;
  wrapImg.addEventListener('pointerdown', e => {
    e.preventDefault();
    const r = wrapImg.getBoundingClientRect(), h = e.target.classList;
    const mode = h.contains('ch') || h.contains('ce') ? [...h].find(c => ['nw', 'ne', 'se', 'sw', 'n', 's', 'e', 'w'].includes(c)) : (e.target === box ? 'move' : null);
    if (!mode) return;
    drag = { mode, sx: e.clientX, sy: e.clientY, c0: { ...crop }, r };
    try { wrapImg.setPointerCapture(e.pointerId); } catch (_) {}
  });
  wrapImg.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = (e.clientX - drag.sx) / drag.r.width, dy = (e.clientY - drag.sy) / drag.r.height, c0 = drag.c0, MIN = 0.04;
    let { x, y, w: cw, h: ch } = c0;
    const md = drag.mode;
    if (md === 'move') { x = clamp(c0.x + dx, 0, 1 - c0.w); y = clamp(c0.y + dy, 0, 1 - c0.h); }
    else {
      if (md.includes('w')) { x = clamp(c0.x + dx, 0, c0.x + c0.w - MIN); cw = c0.x + c0.w - x; }
      if (md.includes('e')) { cw = clamp(c0.w + dx, MIN, 1 - c0.x); }
      if (md.includes('n')) { y = clamp(c0.y + dy, 0, c0.y + c0.h - MIN); ch = c0.y + c0.h - y; }
      if (md.includes('s')) { ch = clamp(c0.h + dy, MIN, 1 - c0.y); }
      if (ratio) {
        const W = src.width, H = src.height;
        if (md === 'n' || md === 's') cw = ch * H * ratio / W; else ch = cw * W / ratio / H;
        if (x + cw > 1) cw = 1 - x; if (y + ch > 1) ch = 1 - y;
        if (md.includes('n')) y = c0.y + c0.h - ch;
        if (md.includes('w')) x = c0.x + c0.w - cw;
      }
    }
    crop = { x, y, w: cw, h: ch }; drawBox();
  });
  wrapImg.addEventListener('pointerup', () => { drag = null; });
  w.addEventListener('click', async e => {
    if (e.target.closest('[data-x]')) { w.remove(); return; }
    const rb = e.target.closest('[data-r]');
    if (rb) { ratio = +rb.dataset.r; $$('[data-r]', w).forEach(b => b.classList.toggle('on', b === rb)); applyRatio(); drawBox(); return; }
    if (e.target.closest('#cRot')) {
      const n = document.createElement('canvas'); n.width = src.height; n.height = src.width;
      const x = n.getContext('2d'); x.translate(n.width / 2, n.height / 2); x.rotate(Math.PI / 2); x.drawImage(src, -src.width / 2, -src.height / 2);
      src = n; rot = (rot + 90) % 360; crop = { x: 0, y: 0, w: 1, h: 1 }; applyRatio(); layoutC(); return;
    }
    if (e.target.closest('#cReset')) {
      src = document.createElement('canvas'); src.width = im0.naturalWidth; src.height = im0.naturalHeight; src.getContext('2d').drawImage(im0, 0, 0);
      rot = 0; crop = { x: 0, y: 0, w: 1, h: 1 }; ratio = 0; $$('[data-r]', w).forEach(b => b.classList.toggle('on', b.dataset.r === '0')); layoutC(); return;
    }
    if (e.target.closest('#cOk')) {
      const full = crop.x < 0.001 && crop.y < 0.001 && crop.w > 0.999 && crop.h > 0.999;
      if (full && !rot) { w.remove(); return; }
      busy('Recortando…');
      const px = Math.round(crop.x * src.width), py = Math.round(crop.y * src.height);
      const pw = Math.max(1, Math.round(crop.w * src.width)), ph = Math.max(1, Math.round(crop.h * src.height));
      const out = document.createElement('canvas'); out.width = pw; out.height = ph;
      out.getContext('2d').drawImage(src, px, py, pw, ph, 0, 0, pw, ph);
      const id = await saveCanvasAsImg(out, png);
      // misma escala en la hoja: unidades por píxel de la imagen original
      const upp = it.w / im0.naturalWidth;
      const nw = r2(pw * upp), nh = r2(ph * upp);
      let nx, ny;
      if (rot) { nx = r2(it.x + it.w / 2 - nw / 2); ny = r2(it.y + it.h / 2 - nh / 2); }
      else { nx = r2(it.x + px * upp); ny = r2(it.y + py * upp); }
      busy(false); w.remove();
      await replaceImg(it, { src: id, x: nx, y: ny, w: nw, h: nh });
      toast('Imagen recortada');
    }
  });
  addEventListener('resize', layoutC, { once: true });
}

// ---------- Texto ----------
function textTap(el, x, y) {
  const page = el._page;
  const hit = [...page.items].reverse().find(it => it.type === 'text' && x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + textHeight(el, it));
  if (hit) editText(el, hit);
  else {
    const t = T.text, w = Math.min(320, page.w - 24);
    const nx = clamp(x, 12, page.w - w - 12);
    editText(el, { id: uid(), type: 'text', x: r2(nx), y: r2(clamp(y - t.size * 0.65, 4, page.h - 30)), w: r2(w), fs: t.size, c: t.color, text: '' }, true);
  }
}
function editText(el, it, isNew = false) {
  if (ED.text) commitText();
  clearSelection();
  ED.text = { el, id: it.id, item: it, isNew };
  renderItems(el);
  const ta = document.createElement('textarea'); ta.className = 'txed';
  const dk = pageDark(el._page);
  ta.style.cssText = `--x:${it.x};--y:${it.y};--w:${it.w};--fs:${it.fs};color:${inkFor(it.c, dk)};${dk ? 'background:rgba(20,20,22,.92)' : ''}`;
  ta.value = it.text; ta.rows = 1; ta.spellcheck = true;
  ta.setAttribute('autocapitalize', 'sentences');
  el.append(ta);
  const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  ta.addEventListener('input', () => { fit(); buzz(3); });
  ta.addEventListener('blur', () => setTimeout(() => { if (ED.text && ED.text.ta === ta) commitText(); }, 60));
  ta.addEventListener('keydown', e => { if (e.key === 'Escape') ta.blur(); });
  ED.text.ta = ta;
  fit(); ta.focus();
  const once = () => { ta.focus(); el.removeEventListener('click', once); };
  el.addEventListener('click', once);
}
function commitText() {
  const t = ED.text; if (!t) return;
  ED.text = null;
  const val = t.ta.value.replace(/\s+$/, '');
  t.ta.remove();
  const page = t.el._page;
  const exists = page.items.some(i => i.id === t.id);
  if (!val) { if (exists) setContent(page, null, page.items.filter(i => i.id !== t.id)); }
  else if (!exists) setContent(page, null, page.items.concat([Object.assign({}, t.item, { text: val })]));
  else if (val !== t.item.text) setContent(page, null, page.items.map(i => (i.id === t.id ? Object.assign({}, i, { text: val }) : i)));
  if (t.el._mounted) renderItems(t.el);
}

// ---------- Puntero láser ----------
function startLaser(x, y) {
  P.type = 'laser';
  attachLive(P.el);
  ED.laser = { el: P.el, V: P.L, pts: [[x, y, now()]], active: true };
  laserLoop();
}
function endLaser() { if (ED.laser) ED.laser.active = false; }
function laserLoop() {
  const L = ED.laser; if (!L) return;
  const V = L.V, c = V.tail;
  if (!c.isConnected || (P.id !== null && P.type !== 'laser')) { ED.laser = null; return; }
  const ctx = V.tctx, k = V.k, t = now(), life = 750;
  L.pts = L.pts.filter(p => t - p[2] < life);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); liveT(V, ctx);
  const col = T.laser.color;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let i = 1; i < L.pts.length; i++) {
    const a = L.pts[i - 1], b = L.pts[i], al = 1 - (t - b[2]) / life;
    ctx.globalAlpha = al; ctx.strokeStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 10 * k;
    ctx.lineWidth = 3.2 * (0.4 + 0.6 * al);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  const last = L.pts[L.pts.length - 1];
  if (last && L.active) { ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(last[0], last[1], 2.4, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  if (L.active || L.pts.length) requestAnimationFrame(laserLoop);
  else { clearLive(); ED.laser = null; }
}

// ================================================================
//  Gestos con los dedos: desplazar, pellizcar, 2 dedos = deshacer, 3 = rehacer
// ================================================================
const GS = { mode: null, fingers: 0, max: 0, moved: false, t0: 0, vx: 0, vy: 0, mom: 0 };
// solo los dedos sobre la hoja: el que sostiene un botón de la barra no cuenta para los gestos
const fingers = e => [...e.touches].filter(t => t.touchType !== 'stylus' && scroller.contains(t.target));
function stopMomentum() { if (GS.mom) cancelAnimationFrame(GS.mom); GS.mom = 0; }
// ---------- Rechazo de palma ----------
// En una web app el iPad entrega la palma como 1 a 5 toques normales, y al reconocerla los cancela.
// Reglas: (1) un toque cancelado nunca es un gesto; (2) mover o ampliar exige un movimiento deliberado;
// (3) si algo del grupo parece palma se ignora el grupo entero hasta que levantes la mano;
// (4) cuando baja el lápiz, la hoja vuelve a donde estaba antes de apoyar la mano.
const TC = new Map();      // id del toque → dónde y cuándo empezó
const NEAR = 380;          // radio (px) alrededor del lápiz donde descansa la mano
const palmOn = () => S.palm && S.penSeen;
function sincePen() { return penActive() ? 0 : ED.lastPen ? now() - ED.lastPen.t : Infinity; }
// 2 = palma segura · 1 = sospechoso (hay que confirmar con un arrastre largo) · 0 = dedo
function palmScore(t) {
  if (!palmOn()) return 0;
  if (Math.max(t.radiusX || 0, t.radiusY || 0) > 32) return 2;
  const l = ED.lastPen, dt = sincePen();
  if (dt < 350) return 2;
  if (!l || dt > 4000) return 0;
  const dx = (t.clientX - l.x) * (S.hand === 'left' ? -1 : 1), dy = t.clientY - l.y;
  return Math.hypot(dx, dy) < NEAR && dx > -110 && dy > -70 ? 1 : 0;
}
function undoPan() { if (Math.abs(scroller.scrollTop - GS.oy) < 220 && Math.abs(scroller.scrollLeft - GS.ox) < 220) { scroller.scrollTop = GS.oy; scroller.scrollLeft = GS.ox; } }
function dropPinch() {
  if (!pagesEl.style.transform) return;
  pagesEl.style.transform = ''; pagesEl.style.willChange = ''; $('#zoomHud').classList.remove('show');
}
// deshace lo que el gesto en curso haya movido y lo descarta
function abortGesture() {
  stopMomentum(); clearTimeout(GS.lp); clearTimeout(GS.tapT);
  if (GS.mode === 'pick') hideLoupe();
  if (GS.mode === 'selpinch') { endSel(true); P = { id: null }; }
  dropPinch();
  if (GS.mode === 'pan' && GS.moved) undoPan();
  endPull(false); GS.mode = null; GS.moved = true;
}
function rejectGroup() { abortGesture(); GS.palm = true; }
// El lápiz manda: corta cualquier gesto y devuelve la hoja a su sitio
function cancelGesture() {
  const z = GS.zc, still = GS.fingers > 0;
  abortGesture();
  if (still) GS.palm = true; // lo que siga apoyado es la mano que escribe
  // un zoom que terminó justo antes de bajar el lápiz también fue la palma
  if (palmOn() && z && now() - z.t < 450) { ED.zoom = z.z; layout(); scroller.scrollTop = z.top; scroller.scrollLeft = z.left; repositionSel(); positionZone(); clearTimeout(GS.rt); updateVisible(); rescaleMounted(); scheduleDetail(60); }
  GS.zc = null;
}
const span = f => Math.hypot(f[0].clientX - f[1].clientX, f[0].clientY - f[1].clientY);
scroller.addEventListener('touchstart', e => {
  if ([...e.changedTouches].some(t => t.touchType === 'stylus')) {
    if (!e.target.closest('textarea,.selmenu,button,input')) e.preventDefault();
    return;
  }
  if (e.target.closest('.selmenu,textarea')) return;
  const f = fingers(e), t = now();
  clearTimeout(GS.tapT);
  if (f.length === e.changedTouches.length) { TC.clear(); GS.max = 0; GS.moved = false; GS.palm = false; GS.t0 = t; GS.mode = null; }
  for (const c of e.changedTouches) TC.set(c.identifier, { x: c.clientX, y: c.clientY, t });
  GS.fingers = f.length; GS.max = Math.max(GS.max, f.length);
  if (penActive()) {
    // QuickShape: un dedo apoyado mientras el lápiz sostiene la forma = forma perfecta
    if (P.type === 'stroke' && P.shape && !P.shapeAuto && !P.constrain) { P.constrain = true; buzz(10); liveFrame(); }
    GS.palm = true; GS.mode = null; return;
  }
  if (GS.palm) return;
  if (S.lock) { GS.palm = true; lockHint(); return; }
  const scores = f.map(palmScore), sure = scores.includes(2), first = Math.min(...f.map(q => (TC.get(q.identifier) || { t }).t));
  if (palmOn() && (sure || f.length > (S.gestures ? 4 : 2) || (f.length === 2 && (scores[0] || scores[1]) && sincePen() < 900) || (f.length > 1 && !GS.moved && t - first > 450))) { rejectGroup(); return; }
  GS.sus = scores.some(Boolean);
  const selOp = P.id !== null && P.ptype === 'touch' && (P.type === 'move' || P.type === 'scale');
  if (selOp && f.length === 1) { GS.mode = null; return; }
  if (f.length === 2 && ED.sel && GS.mode !== 'selpinch' && !GS.sus) {
    if (selOp) { endSel(true); P = { id: null }; }
    if (startSelPinch(f)) return;
  }
  if (GS.mode === 'selpinch') return;
  stopMomentum();
  clearTimeout(GS.lp);
  if (f.length === 1) {
    if (S.fingerDraw) { GS.mode = 'draw'; return; }
    GS.x = f[0].clientX; GS.y = f[0].clientY; GS.sx = GS.ox = scroller.scrollLeft; GS.sy = GS.oy = scroller.scrollTop;
    GS.hist = [[GS.x, GS.y, now()]];
    if (e.target.closest && e.target.closest('.zwbox')) { GS.mode = 'zw'; GS.zx = ZW.x; GS.zy = ZW.y; return; }
    if (GS.sus) { GS.mode = 'palm'; return; }
    GS.mode = 'pan';
    // cuentagotas: mantener un dedo quieto sobre la hoja (solo con los gestos de dedos encendidos)
    const lx = GS.x, ly = GS.y;
    if (S.gestures) GS.lp = setTimeout(() => { if (GS.mode === 'pan' && !GS.moved && GS.fingers === 1) { GS.mode = 'pick'; GS.pick = pickMove(lx, ly); buzz(15); } }, S.penSeen ? 700 : 550);
  } else if (f.length === 2) {
    if (P.id !== null && P.ptype === 'touch') cancelPointerOp();
    if (GS.mode === 'pan' && GS.moved) { GS.ox = scroller.scrollLeft; GS.oy = scroller.scrollTop; }
    GS.d1 = span(f); GS.okz = false; GS.mode = S.pinch === false ? 'multi' : 'pinch';
  } else GS.mode = 'multi';
}, { passive: false });
// ¿Dos dedos que se abren o se cierran a propósito? Los apoyos de la palma se deslizan juntos, en el mismo sentido
function pinchMeant(f) {
  const need = GS.sus ? 70 : palmOn() ? 26 : 12;
  if (Math.abs(span(f) - GS.d1) < need) return false;
  if (!palmOn()) return true;
  const v = f.map(q => { const o = TC.get(q.identifier) || { x: q.clientX, y: q.clientY }; return [q.clientX - o.x, q.clientY - o.y]; });
  return v[0][0] * v[1][0] + v[0][1] * v[1][1] <= Math.hypot(...v[0]) * Math.hypot(...v[1]) * 0.35;
}
function startPinch(f) {
  const [a, b] = f;
  GS.mode = 'pinch';
  GS.d0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
  GS.m0 = [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2];
  GS.z0 = ED.zoom;
  const r = scroller.getBoundingClientRect();
  // ancla: página y punto (en unidades) bajo el centro del pellizco
  let best = null, bd = Infinity;
  for (const el of ED.els.values()) {
    const er = el.getBoundingClientRect();
    const d = GS.m0[1] < er.top ? er.top - GS.m0[1] : GS.m0[1] > er.bottom ? GS.m0[1] - er.bottom : 0;
    if (d < bd) { bd = d; best = el; if (d === 0) break; }
  }
  if (best) { const er = best.getBoundingClientRect(); GS.anchor = { el: best, ux: (GS.m0[0] - er.left) / best._ppu, uy: (GS.m0[1] - er.top) / best._ppu }; }
  GS.r = r;
  GS.pr0 = pagesEl.getBoundingClientRect(); GS.zp = ED.zoom; GS.mp = GS.m0;
}
// durante el gesto solo se escala por GPU; al soltar se confirma el zoom y se redibuja nítido
function pinchPreview(z, m) {
  GS.zp = clamp(z, 0.5, 4); GS.mp = m;
  const s = GS.zp / GS.z0, pr = GS.pr0;
  const cx = GS.m0[0] - pr.left, cy = GS.m0[1] - pr.top;
  const tx = m[0] - pr.left - cx * s, ty = m[1] - pr.top - cy * s;
  pagesEl.style.willChange = 'transform';
  pagesEl.style.transform = `translate(${tx}px,${ty}px) scale(${s})`;
  const hud = $('#zoomHud'); hud.textContent = Math.round(GS.zp * 100) + '%'; hud.classList.add('show');
}
function commitPinch() {
  if (!pagesEl.style.transform) return;
  pagesEl.style.transform = ''; pagesEl.style.willChange = '';
  zoomAt(GS.zp, GS.mp, GS.anchor, 40);
}
scroller.addEventListener('touchmove', e => {
  if ([...e.changedTouches].some(t => t.touchType === 'stylus')) { if (!e.target.closest('textarea')) e.preventDefault(); return; }
  const f = fingers(e);
  if (GS.mode === 'selpinch') { e.preventDefault(); if (f.length >= 2) moveSelPinch(f); return; }
  if (GS.mode === 'pick') { e.preventDefault(); if (f.length) GS.pick = pickMove(f[0].clientX, f[0].clientY) || GS.pick; return; }
  if (penActive() || !GS.mode || GS.palm) { if (GS.palm) e.preventDefault(); return; }
  if (palmOn() && f.some(q => Math.max(q.radiusX || 0, q.radiusY || 0) > 32)) { e.preventDefault(); rejectGroup(); return; }
  if (GS.mode === 'zw' && f.length) {
    e.preventDefault(); GS.moved = true;
    const ppu = ZW.el._ppu; ZW.x = GS.zx + (f[0].clientX - GS.x) / ppu; ZW.y = GS.zy + (f[0].clientY - GS.y) / ppu; zwClamp(); zwDraw(); return;
  }
  if (GS.mode === 'palm' && f.length === 1) {
    // la palma apenas se desliza; un arrastre largo sí es intención de desplazar
    e.preventDefault();
    if (Math.hypot(f[0].clientX - GS.x, f[0].clientY - GS.y) > 70) { GS.mode = 'pan'; GS.moved = true; GS.x = f[0].clientX; GS.y = f[0].clientY; GS.hist = [[GS.x, GS.y, now()]]; }
    return;
  }
  if (GS.mode === 'pan' && f.length === 1) {
    e.preventDefault();
    const x = f[0].clientX, y = f[0].clientY;
    if (!GS.moved) {
      // margen de 8 px: la hoja no tiembla al apoyar la mano
      if (Math.hypot(x - GS.x, y - GS.y) <= 8) return;
      GS.moved = true; clearTimeout(GS.lp); GS.x = x; GS.y = y;
    }
    scroller.scrollLeft = GS.sx - (x - GS.x); scroller.scrollTop = GS.sy - (y - GS.y);
    pullMove(GS.sy - (y - GS.y));
    GS.hist.push([x, y, now()]); if (GS.hist.length > 6) GS.hist.shift();
  } else if (GS.mode === 'pinch' && f.length >= 2) {
    e.preventDefault();
    const [a, b] = f;
    if (!GS.okz) {
      if (f.some(q => { const o = TC.get(q.identifier); return o && Math.hypot(q.clientX - o.x, q.clientY - o.y) > 10; })) GS.moved = true;
      if (!pinchMeant(f)) return;
      GS.okz = GS.moved = true; startPinch(f); // empieza desde aquí, sin salto
    }
    const d = span(f), m = [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2];
    pinchPreview(GS.z0 * d / GS.d0, m);
  } else if (GS.mode === 'multi') { if (f.some(q => { const o = TC.get(q.identifier); return o && Math.hypot(q.clientX - o.x, q.clientY - o.y) > 10; })) GS.moved = true; }
}, { passive: false });
// ================================================================
//  Lupa de escritura: escribes grande abajo y queda pequeño y prolijo en la hoja.
//  Avanza sola al llegar a la zona de la derecha y baja de renglón al terminar la línea.
// ================================================================
const ZW = { on: false, el: null, x: 0, y: 0, z: 3, r: null, L: null, adv: 0, tok: 0 };
const zwBody = $('#zwBody');
const zwPage = () => ZW.el && ZW.el._page;
const zwView = () => ({ w: ZW.r.width / ZW.z, h: ZW.r.height / ZW.z });
function zwLine(page) { // separación entre renglones de la hoja y margen izquierdo
  const pp = page.paper || {}, ruled = !page.pdf && pp.sp && /^(ruled|margin)$/.test(pp.t);
  return { sp: ruled ? pp.sp : pp.sp && !page.pdf && pp.t === 'grid' ? Math.max(pp.sp, 20) : 26, ruled, mx: page.pdf ? 24 : page.w * (pp.t === 'margin' ? 0.13 : 0.06) };
}
function zwMeasure() {
  ZW.r = zwBody.getBoundingClientRect();
  const page = zwPage(), avail = scroller.clientWidth;
  ZW.z = avail / page.w * S.zwMag;
  const d = DPR(), W = Math.round(ZW.r.width * d), H = Math.round(ZW.r.height * d);
  for (const c of [$('#zwBg'), $('#zwInk')]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
}
function zwClamp() {
  const p = zwPage(), v = zwView();
  ZW.x = clamp(ZW.x, 0, Math.max(0, p.w - v.w)); ZW.y = clamp(ZW.y, 0, Math.max(0, p.h - v.h));
}
// coloca la lupa para que el renglón que contiene `y` quede a 2/3 de la altura del panel
function zwSnapY(y) {
  const p = zwPage(), v = zwView(), ln = zwLine(p);
  const base = ln.ruled ? Math.max(1, Math.ceil((y - 1) / ln.sp)) * ln.sp : y + ln.sp * 0.5;
  ZW.y = base - v.h * 0.68;
}
function openZoomWin() {
  if (!ED.note) return;
  if (ED.text) commitText();
  clearSelection(); closePop();
  if (!INK.includes(curTool) && curTool !== 'eraser') setTool('pen');
  const i = currentPageIndex(), el = ED.els.get(ED.note.pages[i].id), sr0 = scroller.getBoundingClientRect(), r = el.getBoundingClientRect();
  ZW.on = true; ZW.el = el;
  $('#zw').classList.remove('hidden'); $('#editor').classList.add('zwon'); $('#btnZw').classList.add('on');
  zwMeasure();
  // empieza debajo de lo último escrito a la vista, o arriba de lo visible
  const top = Math.max(0, (sr0.top - r.top) / el._ppu), bot = (sr0.bottom - r.top) / el._ppu;
  const ys = el._page.strokes.map(bbOf).filter(b => b.y1 > top && b.y1 < bot).map(b => b.y1);
  const ln = zwLine(el._page);
  ZW.x = Math.max(0, ln.mx - 6);
  zwSnapY(ys.length ? Math.min(Math.max(...ys) + ln.sp * 0.6, el._page.h - ln.sp) : top + ln.sp * 1.2);
  zwClamp(); zwDraw(); zwReveal(); updateZwUi();
}
function closeZoomWin() {
  if (!ZW.on) return;
  ZW.on = false; clearTimeout(ZW.adv); ZW.tok++;
  $('#zw').classList.add('hidden'); $('#editor').classList.remove('zwon'); $('#btnZw').classList.remove('on');
  $('.zwbox')?.remove();
  for (const c of [$('#zwBg'), $('#zwInk')]) c.width = c.height = 0;
  if (ZW.L) { ZW.L.tail.width = ZW.L.bake.width = 0; ZW.L.wrap.remove(); ZW.L = null; }
  ZW.el = null;
}
function zwBox() {
  const el = ZW.el, v = zwView();
  let b = $('.zwbox');
  if (!b) { b = document.createElement('div'); b.className = 'zwbox'; b.innerHTML = '<i></i>'; }
  if (b.parentNode !== el) el.append(b);
  for (const [k, n] of [['--x', ZW.x], ['--y', ZW.y], ['--w', v.w], ['--h', v.h]]) b.style.setProperty(k, r2(n));
}
function zwDraw(inkOnly = false) {
  if (!ZW.on) return;
  const page = zwPage(), k = ZW.z * DPR();
  if (!inkOnly) { zwBox(); zwDrawBg(page, k); }
  const c = $('#zwInk'), x = c.getContext('2d'), v = zwView();
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height);
  x.setTransform(k, 0, 0, k, -ZW.x * k, -ZW.y * k);
  drawTextItems(x, page, true);
  drawContent(x, page, k, { onImg: () => zwDraw(true), clip: { x0: ZW.x, y0: ZW.y, x1: ZW.x + v.w, y1: ZW.y + v.h } });
  drawTextItems(x, page);
}
async function zwDrawBg(page, k) {
  const c = $('#zwBg'), x = c.getContext('2d'), tok = ++ZW.tok, ox = ZW.x, oy = ZW.y;
  x.setTransform(k, 0, 0, k, -ox * k, -oy * k);
  if (!page.pdf) { drawPaper(x, page.w, page.h, page.paper || { t: 'blank', c: '#fff' }, () => zwDraw()); return; }
  try {
    const pg = await (await getPdfDoc(page.pdf.id)).getPage(page.pdf.index + 1);
    if (tok !== ZW.tok) return;
    // se pinta aparte para que el panel no parpadee al avanzar
    const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
    const ox2 = o.getContext('2d'); ox2.fillStyle = '#fff'; ox2.fillRect(0, 0, o.width, o.height);
    await pg.render({ canvasContext: ox2, viewport: pg.getViewport({ scale: k * page.w / pg.getViewport({ scale: 1 }).width, offsetX: -ox * k, offsetY: -oy * k }) }).promise;
    if (tok === ZW.tok) { x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(o, 0, 0); }
    o.width = o.height = 0;
  } catch (e) { if (e && e.name !== 'RenderingCancelledException') console.warn(e); }
}
let zwRaf = 0;
function zwSync(el) { if (!ZW.on || el !== ZW.el || zwRaf) return; zwRaf = requestAnimationFrame(() => { zwRaf = 0; zwDraw(true); }); }
// un trazo recién terminado se añade al panel sin redibujar lo demás
function zwStroke(el, st) {
  if (!ZW.on || el !== ZW.el) return;
  const k = ZW.z * DPR(), x = $('#zwInk').getContext('2d');
  x.setTransform(k, 0, 0, k, -ZW.x * k, -ZW.y * k); drawStroke(x, st, k, 1, P.dark);
}
function zwMove(x, y, slide = 0) {
  ZW.x = x; ZW.y = y; zwClamp(); zwDraw(); zwReveal(); updateZwUi();
  if (slide) for (const c of [$('#zwBg'), $('#zwInk')]) c.animate([{ transform: `translateX(${slide}px)` }, { transform: 'none' }], { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
function zwAdvance() {
  const p = zwPage(), v = zwView(), x0 = ZW.x;
  if (x0 + v.w >= p.w - 2) { zwNewLine(); return; }
  const x = Math.min(x0 + v.w * 0.62, p.w - v.w);
  zwMove(x, ZW.y, (x - x0) * ZW.z);
}
function zwBack() {
  const v = zwView(), x0 = ZW.x;
  if (x0 <= 1) return;
  const x = Math.max(0, x0 - v.w * 0.62); zwMove(x, ZW.y, (x - x0) * ZW.z);
}
function zwNewLine() {
  const p = zwPage(), v = zwView(), ln = zwLine(p);
  let y = ZW.y + ln.sp;
  if (y + v.h * 0.68 > p.h - 4) { // fin de la página: sigue en la próxima (y la crea si no existe)
    let i = ED.note.pages.indexOf(p);
    if (i === ED.note.pages.length - 1) insertPages(i + 1, [pageLike(p)], true);
    ZW.el = ED.els.get(ED.note.pages[i + 1].id);
    if (!ZW.el._mounted) mountPage(ZW.el);
    zwMeasure(); ZW.x = Math.max(0, ln.mx - 6); zwSnapY(ln.sp * 1.2); zwClamp(); zwDraw(); zwReveal(true); updateZwUi(); return;
  }
  zwMove(Math.max(0, ln.mx - 6), y);
}
// mantiene a la vista la parte de la hoja que se está ampliando
function zwReveal(force) {
  const el = ZW.el, v = zwView(), h = scroller.clientHeight, y0 = el.offsetTop + ZW.y * el._ppu, y1 = y0 + v.h * el._ppu;
  if (force || y0 < scroller.scrollTop + 8 || y1 > scroller.scrollTop + h - 8) scroller.scrollTop = y0 - h * 0.45;
  const x0 = el.offsetLeft + ZW.x * el._ppu, x1 = x0 + v.w * el._ppu;
  if (x0 < scroller.scrollLeft || x1 > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = x0 - 20;
}
function zwAfterStroke(b) {
  const v = zwView();
  clearTimeout(ZW.adv);
  if (S.zwAuto === false || curTool === 'eraser') return;
  if (b.x1 - 1 > ZW.x + v.w * 0.74) ZW.adv = setTimeout(() => { if (ZW.on && P.id === null) zwAdvance(); }, 650);
}
function zwZoom(f) {
  const v = zwView(), cy = ZW.y + v.h * 0.68;
  S.zwMag = clamp(Math.round(S.zwMag * f * 10) / 10, 1.4, 5); saveS();
  zwMeasure(); ZW.y = cy - zwView().h * 0.68; zwClamp(); zwDraw(); updateZwUi();
}
function updateZwUi() { $('#zwMag').textContent = S.zwMag.toFixed(1).replace('.', ',') + '×'; }
function zwRelayout() {
  if (!ZW.on) return;
  const el = ED.els.get(ZW.el.dataset.id);
  if (!el) { closeZoomWin(); return; }
  ZW.el = el; zwMeasure(); zwClamp(); zwDraw(); zwReveal();
}
function zwDown(e) {
  if (e.pointerType === 'touch' && !S.fingerDraw) return; // la palma puede descansar sobre el panel
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (P.id !== null) return;
  if (!INK.includes(curTool) && curTool !== 'eraser') { toast('En la lupa se escribe y se borra. Para lo demás usa la hoja'); return; }
  e.preventDefault(); clearTimeout(ZW.adv); hideTransient();
  if (e.pointerType === 'pen') { ED.penDown = true; cancelGesture(); }
  try { zwBody.setPointerCapture(e.pointerId); } catch (_) {}
  if (!ZW.el._mounted) mountPage(ZW.el);
  ZW.r = zwBody.getBoundingClientRect();
  P = { id: e.pointerId, el: ZW.el, page: zwPage(), ppu: ZW.z, zw: true, ptype: e.pointerType, t0: now(), cx: e.clientX, cy: e.clientY, moved: false,
    rect: { left: ZW.r.left - ZW.x * ZW.z, top: ZW.r.top - ZW.y * ZW.z } };
  const [x, y] = toPage(e); P.x0 = x; P.y0 = y;
  if (curTool === 'eraser') startErase(x, y); else startStroke(x, y, e);
}
zwBody.addEventListener('pointerdown', zwDown);
zwBody.addEventListener('pointermove', onMove);
zwBody.addEventListener('pointerup', onUp);
zwBody.addEventListener('pointercancel', onUp);
for (const t of ['touchstart', 'touchmove']) $('#zw').addEventListener(t, e => { if (!e.target.closest('button')) e.preventDefault(); }, { passive: false });
$('#zw').addEventListener('click', e => {
  const a = e.target.closest('[data-zw]')?.dataset.zw; if (!a) return;
  clearTimeout(ZW.adv);
  if (a === 'x') closeZoomWin();
  if (a === 'next') zwAdvance();
  if (a === 'prev') zwBack();
  if (a === 'nl') zwNewLine();
  if (a === '-') zwZoom(1 / 1.2);
  if (a === '+') zwZoom(1.2);
});
$('#btnZw').onclick = () => (ZW.on ? closeZoomWin() : openZoomWin());

// ================================================================
//  Cuentagotas con lupa (como Procreate): clona cualquier color de la hoja,
//  de una foto insertada, de un PDF o de una imagen del iPad
// ================================================================
const hexOf = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
function pageElAt(cx, cy) {
  for (const el of ED.els.values()) {
    if (!el._mounted) continue;
    const r = el.getBoundingClientRect();
    if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return { el, r };
  }
  return null;
}
// color visible en un punto: tinta encima del fondo (papel, PDF o imagen)
function pageColorAt(cx, cy) {
  const hit = pageElAt(cx, cy); if (!hit) return null;
  const { el, r } = hit, k = el._k;
  const px = clamp(Math.floor((cx - r.left) / el._ppu * k), 0, el._ink.width - 1), py = clamp(Math.floor((cy - r.top) / el._ppu * k), 0, el._ink.height - 1);
  const i = el._ink.getContext('2d').getImageData(px, py, 1, 1).data, b = el._bg.getContext('2d').getImageData(px, py, 1, 1).data;
  const a = i[3] / 255;
  return { hex: hexOf(i[0] * a + b[0] * (1 - a), i[1] * a + b[1] * (1 - a), i[2] * a + b[2] * (1 - a)), el, px, py };
}
const LOUPE = { el: null };
function showLoupe(cx, cy, hex, draw) {
  let L = LOUPE.el;
  if (!L) {
    L = LOUPE.el = document.createElement('div'); L.id = 'loupe';
    L.innerHTML = '<canvas width="240" height="240"></canvas><span></span>';
    document.body.append(L);
  }
  L.classList.remove('hidden');
  const c = $('canvas', L), x = c.getContext('2d');
  x.save(); x.clearRect(0, 0, 240, 240);
  x.beginPath(); x.arc(120, 120, 96, 0, Math.PI * 2); x.clip();
  x.imageSmoothingEnabled = false; x.fillStyle = '#fff'; x.fillRect(0, 0, 240, 240);
  draw && draw(x);
  x.restore();
  // anillo: arriba el color nuevo, abajo el actual
  const cur = T[INK.includes(curTool) || curTool === 'text' ? curTool : 'pen'].color;
  x.lineWidth = 22;
  x.strokeStyle = hex || '#888'; x.beginPath(); x.arc(120, 120, 107, Math.PI, 0); x.stroke();
  x.strokeStyle = cur; x.beginPath(); x.arc(120, 120, 107, 0, Math.PI); x.stroke();
  x.lineWidth = 2; x.strokeStyle = 'rgba(255,255,255,.9)'; x.beginPath(); x.arc(120, 120, 118, 0, Math.PI * 2); x.stroke();
  x.strokeStyle = 'rgba(0,0,0,.35)'; x.beginPath(); x.arc(120, 120, 96, 0, Math.PI * 2); x.stroke();
  // mira central
  x.lineWidth = 2; x.strokeStyle = '#fff'; x.strokeRect(111, 111, 18, 18); x.strokeStyle = '#000'; x.strokeRect(109, 109, 22, 22);
  $('span', L).textContent = (hex || '').toUpperCase();
  const top = cy - 150 < 8 ? cy + 40 : cy - 150;
  L.style.left = clamp(cx - 60, 6, innerWidth - 126) + 'px'; L.style.top = top + 'px';
}
function hideLoupe() { LOUPE.el && LOUPE.el.classList.add('hidden'); }
// dibuja en la lupa la zona ampliada de la hoja alrededor del punto
function loupeFromPage(info) {
  return x => {
    const { el, px, py } = info, n = 13, s = 192 / n;
    x.drawImage(el._bg, px - (n >> 1), py - (n >> 1), n, n, 24, 24, n * s, n * s);
    x.drawImage(el._ink, px - (n >> 1), py - (n >> 1), n, n, 24, 24, n * s, n * s);
  };
}
function applyPicked(hex) {
  if (!hex) return;
  if (!INK.includes(curTool) && curTool !== 'text') setTool('pen');
  const t = T[curTool];
  if (!t.palette.includes(hex)) { const i = Math.max(0, t.palette.indexOf(t.color)); t.palette[i] = hex; }
  t.color = hex; saveT(); setTool(curTool); addRecent(hex); buzz(20);
  toast('Color clonado ' + hex.toUpperCase());
}
// actualiza la lupa en un punto de la hoja; devuelve el color
function pickMove(cx, cy) {
  const info = pageColorAt(cx, cy);
  if (!info) { hideLoupe(); return null; }
  showLoupe(cx, cy, info.hex, loupeFromPage(info));
  return info.hex;
}
// mantener un dedo (gesto) o tocar el botón: modo cuentagotas
function eyedrop(cx, cy) { const hex = pickMove(cx, cy); hideLoupe(); applyPicked(hex); return hex; }
function startPickMode() {
  closePop();
  if (ED.text) commitText();
  clearSelection();
  let layer = $('#pickLayer');
  if (!layer) {
    layer = document.createElement('div'); layer.id = 'pickLayer';
    layer.innerHTML = '<div class="pickhint"><svg class="i" viewBox="0 0 24 24"><path d="m14.5 4.5 5 5M17 2a2.1 2.1 0 0 1 3 3l-2.5 2.5-3-3z"/><path d="M14.5 7.5 5 17l-1 3 3-1 9.5-9.5"/></svg><span>Toca o arrastra sobre la hoja para clonar un color</span><button class="btn" data-pk="x">Cancelar</button></div>';
    $('#editor').append(layer);
    let last = null, active = false;
    layer.addEventListener('pointerdown', e => {
      if (e.target.closest('.pickhint')) return;
      e.preventDefault(); active = true;
      try { layer.setPointerCapture(e.pointerId); } catch (_) {}
      last = pickMove(e.clientX, e.clientY);
    });
    layer.addEventListener('pointermove', e => { if (active) last = pickMove(e.clientX, e.clientY); });
    layer.addEventListener('pointerup', () => { if (!active) return; active = false; hideLoupe(); if (last) { applyPicked(last); stopPickMode(); } });
    layer.addEventListener('pointercancel', () => { active = false; hideLoupe(); });
    layer.addEventListener('click', e => { if (e.target.closest('[data-pk="x"]')) stopPickMode(); });
  }
  layer.classList.remove('hidden');
  $('.pickhint', layer).style.top = ($('#topbar').offsetHeight + 8) + 'px';
}
function stopPickMode() { $('#pickLayer')?.classList.add('hidden'); hideLoupe(); }
// tomar el color de una foto del iPad sin insertarla en la nota
async function pickFromPhoto() {
  closePop();
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  const f = await pickFile(inp); if (!f) return;
  const url = URL.createObjectURL(f), im = new Image(); im.src = url;
  try { await im.decode(); } catch (_) { toast('No se pudo abrir la imagen'); return; }
  const sc = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight));
  const src = document.createElement('canvas'); src.width = Math.round(im.naturalWidth * sc); src.height = Math.round(im.naturalHeight * sc);
  const sx = src.getContext('2d', { willReadFrequently: true }); sx.drawImage(im, 0, 0, src.width, src.height); URL.revokeObjectURL(url);
  const w = document.createElement('div'); w.id = 'photoPick';
  w.innerHTML = `<header class="thead"><button class="tlink" data-x>Cancelar</button><h2>Clonar color de una foto</h2><button class="tlink strong" id="ppOk">Usar color</button></header>
    <div class="cstage"><canvas id="ppCv" style="touch-action:none;max-width:100%;max-height:100%"></canvas></div>
    <div class="cbar"><span>Toca o arrastra sobre la foto</span><span style="flex:1"></span><span class="sw" id="ppSw" style="width:40px;height:40px;background:${T[INK.includes(curTool) || curTool === 'text' ? curTool : 'pen'].color}"></span><b id="ppHex" style="font-family:var(--mono);min-width:80px"></b></div>`;
  document.body.append(w);
  const cv = $('#ppCv', w), stage = $('.cstage', w);
  const fit = () => { const s = Math.min((stage.clientWidth - 30) / src.width, (stage.clientHeight - 30) / src.height, 2); cv.width = src.width; cv.height = src.height; cv.getContext('2d').drawImage(src, 0, 0); cv.style.width = src.width * s + 'px'; cv.style.height = src.height * s + 'px'; };
  fit();
  let picked = null, active = false;
  const at = e => {
    const r = cv.getBoundingClientRect();
    const px = clamp(Math.floor((e.clientX - r.left) / r.width * src.width), 0, src.width - 1), py = clamp(Math.floor((e.clientY - r.top) / r.height * src.height), 0, src.height - 1);
    const d = sx.getImageData(px, py, 1, 1).data;
    picked = hexOf(d[0], d[1], d[2]);
    $('#ppSw', w).style.background = picked; $('#ppHex', w).textContent = picked.toUpperCase();
    showLoupe(e.clientX, e.clientY, picked, x => { const n = 13, s = 192 / n; x.drawImage(src, px - (n >> 1), py - (n >> 1), n, n, 24, 24, n * s, n * s); });
  };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); active = true; try { cv.setPointerCapture(e.pointerId); } catch (_) {} at(e); });
  cv.addEventListener('pointermove', e => { if (active) at(e); });
  cv.addEventListener('pointerup', () => { active = false; hideLoupe(); });
  w.addEventListener('click', e => {
    if (e.target.closest('[data-x]')) { hideLoupe(); w.remove(); }
    if (e.target.closest('#ppOk')) { if (!picked) { toast('Primero toca un color en la foto'); return; } applyPicked(picked); hideLoupe(); w.remove(); }
  });
}
function toggleFocus(on) {
  const ed = $('#editor');
  const v = on ?? !ed.classList.contains('focus');
  ed.classList.toggle('focus', v);
  closePop();
  setTimeout(relayoutKeep, 0);
  if (v) toast('Pantalla limpia · sal con el botón de la esquina');
}
$('#exitFocus').onclick = () => toggleFocus(false);
function zoomAt(z, m, anchor, delay = 160) {
  ED.zoom = clamp(z, 0.5, 4);
  layout();
  if (anchor) {
    const el = anchor.el, r = scroller.getBoundingClientRect();
    scroller.scrollLeft = el.offsetLeft + anchor.ux * el._ppu - (m[0] - r.left);
    scroller.scrollTop = el.offsetTop + anchor.uy * el._ppu - (m[1] - r.top);
  }
  repositionSel(); positionZone();
  const hud = $('#zoomHud'); hud.textContent = Math.round(ED.zoom * 100) + '%'; hud.classList.add('show');
  clearTimeout(hud._t); hud._t = setTimeout(() => hud.classList.remove('show'), 700);
  clearTimeout(GS.rt); GS.rt = setTimeout(() => { updateVisible(); rescaleMounted(); scheduleDetail(60); }, delay);
}
function touchEnd(e, cancelled = false) {
  if ([...e.changedTouches].every(t => t.touchType === 'stylus')) return;
  const f = fingers(e);
  GS.fingers = f.length;
  clearTimeout(GS.lp);
  // el iPad cancela los toques que reconoce como palma: no son un gesto y se revierte lo que movieron
  if (cancelled && !GS.palm) { if (f.length) rejectGroup(); else { abortGesture(); GS.palm = true; } }
  if (GS.palm) { if (!f.length) { GS.palm = false; GS.mode = null; TC.clear(); } return; }
  if (GS.mode === 'pick') { hideLoupe(); if (!f.length) { applyPicked(GS.pick); GS.mode = null; GS.moved = true; } return; }
  if (GS.mode === 'selpinch') {
    // el pellizco ya se usó: que no cuente como toque de 2 dedos (deshacer)
    if (f.length < 2) { endSel(); P = { id: null }; GS.moved = true; GS.mode = null; }
    return;
  }
  if (GS.mode === 'pinch' && pagesEl.style.transform) { GS.zc = { z: ED.zoom, top: scroller.scrollTop, left: scroller.scrollLeft, t: now() }; commitPinch(); }
  if (f.length > 0) {
    if (GS.mode === 'pinch' && GS.okz && f.length === 1 && !S.fingerDraw) { GS.mode = 'pan'; GS.x = f[0].clientX; GS.y = f[0].clientY; GS.sx = GS.ox = scroller.scrollLeft; GS.sy = GS.oy = scroller.scrollTop; GS.hist = [[GS.x, GS.y, now()]]; }
    return;
  }
  const dur = now() - GS.t0;
  if (!GS.moved && GS.max > 1 && S.gestures && !penActive()) fingersTap(GS.max, dur);
  if (!GS.moved && GS.max === 1 && dur < 350 && GS.mode === 'pan' && !penActive()) fingerTap(GS.x, GS.y);
  if (GS.mode === 'zw' && !GS.moved) GS.moved = true;
  if (endPull(true)) { GS.mode = null; return; }
  if (GS.mode === 'pan' && GS.hist && GS.hist.length > 1) {
    const a = GS.hist[0], b = GS.hist[GS.hist.length - 1], dt = b[2] - a[2];
    if (dt > 0 && now() - b[2] < 80) {
      let vx = (b[0] - a[0]) / dt, vy = (b[1] - a[1]) / dt, last = now();
      const step = () => {
        const t = now(), d = t - last; last = t;
        scroller.scrollLeft -= vx * d; scroller.scrollTop -= vy * d;
        const decay = Math.pow(0.995, d); vx *= decay; vy *= decay;
        if (Math.hypot(vx, vy) > 0.02) GS.mom = requestAnimationFrame(step); else GS.mom = 0;
      };
      if (Math.hypot(vx, vy) > 0.25) GS.mom = requestAnimationFrame(step);
    }
  }
  GS.mode = null;
}
// Toques de 2, 3 y 4 dedos (opcionales): solo si los dedos bajan a la vez, duran poco, están separados como
// yemas y el lápiz lleva un rato lejos. Se espera un instante por si era la mano llegando antes que el lápiz.
function fingersTap(n, dur) {
  const o = [...TC.values()], ts = o.map(q => q.t);
  if (o.length !== n || dur > 260 || Math.max(...ts) - Math.min(...ts) > 140) return;
  if (palmOn()) {
    if (sincePen() < 1500) return;
    let far = 0; for (const a of o) for (const b of o) far = Math.max(far, Math.hypot(a.x - b.x, a.y - b.y));
    if (far < 45 || far > 420) return;
  }
  clearTimeout(GS.tapT);
  GS.tapT = setTimeout(() => { if (P.id !== null || GS.fingers || !ED.note) return; if (n === 2) undo(); else if (n === 3) redo(); else if (n === 4) toggleFocus(); }, palmOn() ? 180 : 0);
}
// ---------- Candado: la hoja no responde a los dedos, solo al lápiz ----------
function setLock(v) {
  S.lock = v; saveS();
  const b = $('#btnLock'); b.classList.toggle('on', v); b.setAttribute('aria-pressed', v);
  b.setAttribute('aria-label', v ? 'Desbloquear la hoja' : 'Bloquear la hoja: solo escribe el lápiz');
  if (ED.note) toast(v ? 'Hoja bloqueada: solo responde el lápiz' : 'Hoja libre: los dedos desplazan y amplían');
}
function lockHint() { if (sincePen() > 2500 && now() - (GS.lh || 0) > 6000) { GS.lh = now(); const b = $('#btnLock'); b.classList.remove('nudge'); void b.offsetWidth; b.classList.add('nudge'); } }
$('#btnLock').onclick = () => setLock(!S.lock);
if (S.lock) setLock(true);
// un botón flotante tocado por la mano que acaba de escribir no cuenta
let lastPt = '';
addEventListener('pointerdown', e => { lastPt = e.pointerType; }, true);
addEventListener('click', e => {
  if (!palmOn() || !ED.note || lastPt !== 'touch' || sincePen() > 600) return;
  if (e.target.closest?.('#corner,#endAdd,#exitFocus,#rail,#toolPill')) { e.stopPropagation(); e.preventDefault(); }
}, true);
// Tirar hacia arriba al final de la nota añade una página
function pullMove(want) {
  const over = want - (scroller.scrollHeight - scroller.clientHeight), el = $('#pullAdd');
  GS.pull = over > 8 ? over : 0;
  if (!GS.pull) { el.classList.remove('show'); pagesEl.style.translate = ''; return; }
  const d = 110 * (1 - Math.exp(-over / 160));
  pagesEl.style.translate = `0 ${-d}px`;
  el.classList.add('show'); el.classList.toggle('ready', over > 110);
  $('span', el).textContent = over > 110 ? 'Suelta para añadir una página' : 'Sigue tirando para añadir una página';
}
function endPull(done) {
  if (!GS.pull) return false;
  const ok = done && GS.pull > 110; GS.pull = 0;
  pagesEl.style.translate = ''; $('#pullAdd').classList.remove('show', 'ready');
  if (ok) { buzz(15); const n = ED.note.pages; insertPages(n.length, [pageLike(n[n.length - 1])]); }
  return ok;
}
scroller.addEventListener('touchend', e => touchEnd(e));
scroller.addEventListener('touchcancel', e => touchEnd(e, true));
scroller.addEventListener('wheel', e => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  let best = null;
  for (const el of ED.els.values()) { const er = el.getBoundingClientRect(); if (e.clientY >= er.top && e.clientY <= er.bottom) { best = el; break; } }
  const anchor = best ? { el: best, ux: (e.clientX - best.getBoundingClientRect().left) / best._ppu, uy: (e.clientY - best.getBoundingClientRect().top) / best._ppu } : null;
  zoomAt(ED.zoom * Math.exp(-e.deltaY * 0.01), [e.clientX, e.clientY], anchor);
}, { passive: false });

document.addEventListener('keydown', e => {
  if (!ED.note || e.target.matches('input,textarea')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (mod && e.key.toLowerCase() === 'c' && ED.sel) copySel();
  else if (mod && e.key.toLowerCase() === 'v') pasteClip();
  else if ((e.key === 'Delete' || e.key === 'Backspace') && ED.sel) deleteSel();
  else if (e.key === 'Escape') { clearSelection(); if ($('#editor').classList.contains('focus')) toggleFocus(false); }
  else if (!mod && (e.key === 'f' || e.key === 'F')) toggleFocus();
  else if (!mod && ED.note) { const map = { p: 'pen', b: 'ball', l: 'pencil', h: 'hl', e: 'eraser', s: 'lasso', t: 'text', x: 'laser' }; if (map[e.key]) setTool(map[e.key]); }
});
document.addEventListener('pointerdown', e => { if (e.target.closest('button,.card')) buzz(); }, true);

// ================================================================
//  Menús del editor: insertar, páginas, papel, exportar
// ================================================================
$('#btnAdd').onclick = e => {
  popover(e.currentTarget, `<button class="menu-i" data-a="page"><svg class="i" viewBox="0 0 24 24"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 11v6m-3-3h6"/></svg>Página nueva</button>
    <button class="menu-i" data-a="dupPage"><svg class="i" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="13" rx="1"/><path d="M16 8V4H4v13h4"/></svg>Duplicar página</button>
    <button class="menu-i" data-a="img"><svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/></svg>Imagen o foto</button>
    <button class="menu-i" data-a="pdf"><svg class="i" viewBox="0 0 24 24"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M9 14h6M9 17h4"/></svg>Insertar páginas de PDF</button>
    <button class="menu-i" data-a="sysPaste"><svg class="i" viewBox="0 0 24 24"><rect x="6" y="4" width="12" height="17" rx="1"/><path d="M9 4V2h6v2M12 9v7m-3-3h6"/></svg>Pegar desde otra app</button>
    ${ED.clip ? '<button class="menu-i" data-a="paste"><svg class="i" viewBox="0 0 24 24"><rect x="6" y="4" width="12" height="17" rx="1"/><path d="M9 4V2h6v2"/></svg>Pegar</button>' : ''}`, pop => {
    pop.addEventListener('click', async ev => {
      const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
      closePop();
      const i = currentPageIndex();
      if (a === 'page') insertPages(i + 1, [pageLike(ED.note.pages[i])]);
      if (a === 'dupPage') { const cur = ED.note.pages[i]; insertPages(i + 1, [Object.assign({}, cur, { id: uid(), strokes: cur.strokes.map(s => Object.assign({}, s, { id: uid() })), items: cur.items.map(s => Object.assign({}, s, { id: uid() })) })]); }
      if (a === 'img') insertImage();
      if (a === 'pdf') insertPdfPages();
      if (a === 'paste') pasteClip();
      if (a === 'sysPaste') pasteFromSystem();
    });
  });
};
function insertPages(at, pages, quiet = false) {
  const before = ED.note.pages.slice();
  ED.note.pages.splice(at, 0, ...pages);
  pushUndo(docEntry(before));
  buildPages();
  if (quiet) return;
  setTimeout(() => scrollToPage(at), 30);
  toast(pages.length === 1 ? 'Página añadida' : `${pages.length} páginas añadidas`);
}
async function insertPdfPages() {
  const f = await pickFile($('#filePdf')); if (!f) return;
  try { busy('Importando PDF…'); const pages = await readPdfPages(f); busy(false); insertPages(currentPageIndex() + 1, pages); }
  catch (e) { busy(false); toast('No se pudo abrir el PDF'); console.error(e); }
}
// ---------- Imágenes: guardar y colocar ----------
async function storeImageFile(f) {
  const url = URL.createObjectURL(f);
  const im = new Image(); im.src = url; await im.decode();
  const max = 2000, sc = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
  const w = Math.round(im.naturalWidth * sc), h = Math.round(im.naturalHeight * sc);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const png = f.type === 'image/png';
  if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(im, 0, 0, w, h);
  URL.revokeObjectURL(url);
  const blob = await new Promise(r => c.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.88));
  const id = uid();
  await DB.put('blobs', { id, type: blob.type, buf: await blob.arrayBuffer() });
  return { src: id, w, h };
}
// coloca una imagen en la página; (ux, uy) = centro deseado en unidades de página
async function placeImageFile(f, page, ux, uy, select_ = true) {
  const { src, w, h } = await storeImageFile(f);
  const el = ED.els.get(page.id);
  const iw = Math.min(page.w * 0.6, w / 2), ih = iw * h / w;
  const it = { id: uid(), type: 'img', src, x: r2(clamp(ux - iw / 2, 4, page.w - iw - 4)), y: r2(clamp(uy - ih / 2, 4, Math.max(4, page.h - ih - 4))), w: r2(iw), h: r2(ih) };
  setContent(page, null, page.items.concat([it]));
  if (el) {
    if (!el._mounted) mountPage(el);
    renderInk(el);
    if (select_) { setTool('lasso'); select(el, new Set(), new Set([it.id])); }
  }
  return it;
}
async function insertImage() {
  const f = await pickFile($('#fileImg')); if (!f) return;
  try {
    busy('Insertando imagen…');
    const page = ED.note.pages[currentPageIndex()], el = ED.els.get(page.id);
    const vis = (scroller.scrollTop + scroller.clientHeight / 2 - el.offsetTop) / el._ppu;
    await placeImageFile(f, page, page.w / 2, vis);
    busy(false);
    toast('Arrastra para mover · esquinas o pellizco para el tamaño · menú para recortar', 3500);
  } catch (e) { busy(false); console.error(e); toast('No se pudo insertar la imagen'); }
}
// nota nueva con una foto (desde la biblioteca)
async function imageAsNote(f) {
  const { src, w, h } = await storeImageFile(f);
  const page = blankPage();
  const iw = Math.min(page.w - 60, w), ih = iw * h / w;
  const fitH = Math.min(ih, page.h - 60), fw = fitH * w / h;
  page.items.push({ id: uid(), type: 'img', src, x: r2((page.w - fw) / 2), y: 30, w: r2(fw), h: r2(fitH) });
  const n = { id: uid(), title: (f.name || 'Foto').replace(/\.[^.]+$/, '').slice(0, 60) || 'Foto', folder: LIB.folder !== 'all' && LIB.folder !== 'none' ? LIB.folder : null,
    created: Date.now(), updated: Date.now(), pages: [page], recs: [] };
  await DB.put('docs', n); await DB.put('meta', metaOf(n));
  return n;
}
// ================================================================
//  Archivos que llegan desde otras apps: arrastrar y soltar, pegar
// ================================================================
const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
const isImg = f => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|gif|webp)$/i.test(f.name || '');
const isTrazo = f => /\.(trazo|json)$/i.test(f.name || '') || f.type === 'application/json';
async function handleIncoming(files, at) {
  files = [...files].filter(f => f && f.size !== 0);
  if (!files.length) return;
  const inEditor = !!ED.note && !$('#editor').classList.contains('hidden');
  let done = 0, last = null;
  try {
    for (const f of files) {
      if (isTrazo(f)) { busy('Abriendo cuaderno…'); await importPack(JSON.parse(await f.text())); done++; continue; }
      if (isPdf(f)) {
        busy('Abriendo PDF…');
        if (inEditor) { const pages = await readPdfPages(f); busy(false); insertPages(currentPageIndex() + 1, pages); }
        else { await importPdfFile(f, false); }
        done++; continue;
      }
      if (isImg(f)) {
        busy('Insertando imagen…');
        if (inEditor) {
          let page = ED.note.pages[currentPageIndex()], ux = page.w / 2, uy = page.h / 3;
          const hit = at && pageElAt(at[0], at[1]);
          if (hit) { page = hit.el._page; ux = (at[0] - hit.r.left) / hit.el._ppu; uy = (at[1] - hit.r.top) / hit.el._ppu; }
          else { const el = ED.els.get(page.id); uy = (scroller.scrollTop + scroller.clientHeight / 2 - el.offsetTop) / el._ppu; }
          await placeImageFile(f, page, ux, uy, files.length === 1);
        } else last = await imageAsNote(f);
        done++; continue;
      }
    }
  } catch (e) { console.error(e); toast('No se pudo abrir: ' + (e.message || e)); }
  busy(false);
  if (!done) { toast('Ese tipo de archivo no se puede abrir en Trazo'); return; }
  if (!inEditor) { renderLibrary(); if (files.length === 1 && last) openNote(last.id); else toast(`${done} archivo${done > 1 ? 's' : ''} abierto${done > 1 ? 's' : ''} en Trazo`); }
  else toast(done > 1 ? `${done} archivos agregados` : 'Agregado a la nota');
}
// arrastrar y soltar (Split View / Slide Over en el iPad, o el escritorio)
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('#dropHint').classList.remove('hidden'); });
document.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
document.addEventListener('dragleave', e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropHint').classList.add('hidden'); });
document.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; $('#dropHint').classList.add('hidden');
  handleIncoming(e.dataTransfer.files, [e.clientX, e.clientY]);
});
// pegar con teclado (⌘V) o desde el menú de edición
document.addEventListener('paste', e => {
  if (e.target.matches && e.target.matches('input,textarea')) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); handleIncoming(files); }
});
// botón "Pegar desde otra app": lee el portapapeles (Safari pide confirmar con "Pegar")
async function pasteFromSystem() {
  closePop();
  if (!navigator.clipboard || !navigator.clipboard.read) { toast('Usa ⌘V o mantén pulsado y elige Pegar'); return; }
  try {
    const items = await navigator.clipboard.read(), files = [];
    for (const it of items) {
      const type = it.types.find(t => t.startsWith('image/') || t === 'application/pdf');
      if (type) { const b = await it.getType(type); files.push(new File([b], type === 'application/pdf' ? 'pegado.pdf' : 'Imagen pegada.' + type.split('/')[1], { type })); }
    }
    if (!files.length) { toast('El portapapeles no tiene una imagen o un PDF'); return; }
    handleIncoming(files);
  } catch (e) { console.warn(e); toast('No se pudo leer el portapapeles'); }
}

$('#btnPages').onclick = () => openPageManager();
$('#pageInd').onclick = () => openPageManager();
function openPageManager() {
  const n = ED.note, cur = currentPageIndex();
  const w = modal(`Páginas · ${n.pages.length}`, `<div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap"><button class="btn primary" data-pa="add">+ Página al final</button><button class="btn cyan" data-pa="pdf">Insertar PDF</button></div><div class="pgrid">${n.pages.map((p, i) => `<div class="pcell ${i === cur ? 'cur' : ''}" data-i="${i}"><div class="pt" data-go="${i}"></div><span>${i + 1}${p.pdf ? ' · PDF' : ''}</span><div class="pa"><button data-up="${i}" aria-label="Subir"><svg class="i" viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button><button data-dn="${i}" aria-label="Bajar"><svg class="i" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><button data-dp="${i}" aria-label="Duplicar"><svg class="i" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="13" rx="1"/><path d="M16 8V4H4v13h4"/></svg></button><button data-rm="${i}" aria-label="Eliminar"><svg class="i" viewBox="0 0 24 24" style="color:#fca5a5"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/></svg></button></div></div>`).join('')}</div>`, { wide: true });
  let alive = true; w._onClose = () => { alive = false; };
  (async () => {
    for (let i = 0; i < n.pages.length && alive; i++) {
      const cell = w.querySelector(`[data-go="${i}"]`); if (!cell) break;
      try { const c = await renderPageToCanvas(n.pages[i], 180); if (!alive) break; const im = new Image(); im.src = c.toDataURL('image/jpeg', 0.7); cell.append(im); } catch (_) {}
    }
  })();
  w.addEventListener('click', async e => {
    const t = e.target.closest('button,[data-go]'); if (!t) return;
    const d = t.dataset;
    const before = n.pages.slice();
    if (d.go !== undefined) { closeModal(); scrollToPage(+d.go); return; }
    if (d.pa === 'add') { closeModal(); insertPages(n.pages.length, [pageLike(n.pages[n.pages.length - 1])]); return; }
    if (d.pa === 'pdf') { closeModal(); insertPdfPages(); return; }
    let i;
    if (d.up !== undefined && (i = +d.up) > 0) { [n.pages[i - 1], n.pages[i]] = [n.pages[i], n.pages[i - 1]]; }
    else if (d.dn !== undefined && (i = +d.dn) < n.pages.length - 1) { [n.pages[i + 1], n.pages[i]] = [n.pages[i], n.pages[i + 1]]; }
    else if (d.dp !== undefined) { i = +d.dp; const p = n.pages[i]; n.pages.splice(i + 1, 0, Object.assign({}, p, { id: uid(), strokes: p.strokes.map(s => Object.assign({}, s, { id: uid() })), items: p.items.map(s => Object.assign({}, s, { id: uid() })) })); }
    else if (d.rm !== undefined) {
      i = +d.rm;
      if (n.pages.length === 1) { toast('La nota necesita al menos una página'); return; }
      n.pages.splice(i, 1);
    } else return;
    pushUndo(docEntry(before)); buildPages(); closeModal(); openPageManager();
  });
}

function liveSpacing(t, sp) {
  if (ED.sel) clearSelection();
  ED.note.pages = ED.note.pages.map(p => {
    if (p.pdf || !p.paper || p.paper.t !== t) return p;
    const np = Object.assign({}, p, { paper: Object.assign({}, p.paper, { sp }) });
    const el = ED.els.get(p.id); if (el) { el._page = np; if (el._mounted) { drawBg(el); if (el._det) renderDetailBg(el); if (ZW.on && el === ZW.el) zwDraw(); } }
    return np;
  });
}
$('#btnMore').onclick = e => {
  const cp = ED.note.pages[currentPageIndex()], cdef = !cp.pdf && cp.paper && TP.TPL[cp.paper.t];
  const spRow = cdef && cdef.sp ? (() => { const v = cp.paper.sp || cdef.sp[1], [mn, mx] = spRange(cdef);
    return `<div class="ph">${spLabel(cp.paper.t)}</div><div class="row" style="padding:2px 6px"><input type="range" id="msp" min="${mn}" max="${mx}" step="0.5" value="${v}"><span class="val" id="mspv" style="min-width:58px">${fmtMM(v)}</span></div><div style="font-size:11px;color:var(--mut);padding:0 6px 6px">Se aplica a las páginas con la plantilla «${esc(cdef.name)}».</div>`; })() : '';
  const tile = (id, l, ic) => `<button data-px="${id}">${$(id + ' svg').outerHTML}<span>${l}</span></button>`;
  popover(e.currentTarget, `<input class="field mtitle" id="mTitle" value="${esc(ED.note.title)}" aria-label="Título de la nota" autocomplete="off" spellcheck="false">
    <div class="tiles">${tile('#btnAdd', 'Insertar')}${tile('#btnPages', 'Páginas')}${tile('#btnShare', 'Compartir')}${tile('#btnRec', ED.rec ? 'Detener' : 'Audio')}</div>
    ${spRow}<button class="menu-i" data-a="paper"><svg class="i" viewBox="0 0 24 24"><path d="M5 3h14v18H5z"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>Papel y plantilla</button>
    <div class="row" style="padding:4px 6px"><button class="btn" data-z="-">−</button><button class="btn" data-z="fit" style="flex:1;justify-content:center">Ajustar al ancho · ${Math.round(ED.zoom * 100)}%</button><button class="btn" data-z="+">+</button></div>
    <div class="tog" style="padding:10px 6px"><div class="tl">Dibujar con el dedo<small>Apagado: solo el Apple Pencil escribe y el dedo desplaza</small></div><input type="checkbox" class="sw-t" id="fd" ${S.fingerDraw ? 'checked' : ''}></div>
    <button class="menu-i" data-a="smooth"><svg class="i" viewBox="0 0 24 24"><path d="M3 8l2-2 2 3 2-3 2 2"/><path d="M3 17c5-7 9 5 18-3"/></svg>Alisar la letra de esta página</button>
    <button class="menu-i" data-a="laser"><svg class="i" viewBox="0 0 24 24"><path d="M4 20l9-9"/><circle cx="17" cy="7" r="2.2"/><path d="M17 1.8v1.6M17 10.6v1.6M22.2 7h-1.6M13.4 7h-1.6"/></svg>Puntero láser</button>
    <button class="menu-i" data-a="tools"><svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>${S.hideTools ? 'Mostrar lápices' : 'Ocultar lápices'}</button>
    <button class="menu-i" data-a="focus"><svg class="i" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>Pantalla limpia${S.gestures ? '<small>4 dedos</small>' : ''}</button>
    <button class="menu-i" data-a="settings"><svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></svg>Ajustes</button>`, pop => {
    $('#fd', pop).addEventListener('change', ev => { S.fingerDraw = ev.target.checked; saveS(); });
    $('#mTitle', pop).addEventListener('input', ev => { ED.note.title = ev.target.value || 'Sin título'; $('#noteTitle').value = ev.target.value; changed(); });
    $('#mTitle', pop).addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.target.blur(); closePop(); } });
    const msp = $('#msp', pop);
    if (msp) {
      let before = null;
      msp.addEventListener('input', () => { if (!before) before = ED.note.pages.slice(); $('#mspv', pop).textContent = fmtMM(+msp.value); liveSpacing(cp.paper.t, +msp.value); });
      msp.addEventListener('change', () => { if (before) { pushUndo(docEntry(before)); before = null; } });
    }
    pop.addEventListener('click', ev => {
      const px = ev.target.closest('[data-px]'); if (px) { closePop(); $(px.dataset.px).click(); return; }
      const z = ev.target.closest('[data-z]')?.dataset.z;
      if (z) {
        const m = [scroller.getBoundingClientRect().left + scroller.clientWidth / 2, scroller.getBoundingClientRect().top + scroller.clientHeight / 2];
        let anchor = null;
        for (const el of ED.els.values()) { const er = el.getBoundingClientRect(); if (m[1] >= er.top && m[1] <= er.bottom) { anchor = { el, ux: (m[0] - er.left) / el._ppu, uy: (m[1] - er.top) / el._ppu }; break; } }
        zoomAt(z === 'fit' ? 1 : ED.zoom * (z === '+' ? 1.25 : 0.8), m, anchor);
        $('[data-z="fit"]', pop).textContent = `Ajustar al ancho · ${Math.round(ED.zoom * 100)}%`;
        return;
      }
      const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
      closePop();
      if (a === 'paper') openTemplates({ mode: 'apply' });
      if (a === 'settings') openSettings();
      if (a === 'focus') toggleFocus(true);
      if (a === 'tools') toggleTools();
      if (a === 'smooth') smoothStrokes(ED.note.pages[currentPageIndex()]);
      if (a === 'laser') setTool('laser');
    });
  });
};
// ---------- Espaciado de renglones / cuadros ----------
const fmtMM = pt => (pt / 2.8346).toFixed(1).replace('.', ',') + ' mm';
const spRange = def => [Math.max(8, Math.round(def.sp[0] * 0.6)), Math.round(def.sp[2] * 1.6)];
const spLabel = t => (['grid', 'dots', 'iso'].includes(t) ? 'Tamaño del cuadro' : 'Separación de renglones');
// ---------- Pantalla de plantillas (como GoodNotes/Notability) ----------
function openTemplates({ mode = 'new' } = {}) {
  closePop(); closeModal(); $('#toast').classList.remove('show');
  const inEditor = mode === 'apply' && ED.note;
  const pi = inEditor ? currentPageIndex() : 0, page = inEditor ? ED.note.pages[pi] : null;
  const base = page && !page.pdf ? page.paper : defaultPaper();
  const sel = Object.assign({ t: 'ruled', c: '#ffffff', x: 0 }, base);
  let { key: sizeKey, land } = page && !page.pdf ? TP.sizeOf(page.w, page.h) : { key: S.pageSize in TP.PAGE_SIZES ? S.pageSize : 'letter', land: !!S.pageLand };
  let tab = 'tpl', cat = (TP.TPL[sel.t] || {}).cat || 'basic', scope = 'all', makeDef = false;
  const w = document.createElement('div'); w.id = 'tplWrap';
  document.body.append(w);
  const dims = () => {
    let [W, H] = TP.dimsOf(sizeKey, land);
    if (sel.t === 'img') { const m = (S.myTpl || []).find(t => t.src === sel.src); if (m) H = Math.round(W * m.h / m.w); }
    return [W, H];
  };
  const close = () => w.remove();
  const preview = (cv, paper) => {
    const [W, H] = paper.t === 'img' ? (() => { const m = (S.myTpl || []).find(t => t.src === paper.src); return m ? [612, 612 * m.h / m.w] : [612, 792]; })() : TP.dimsOf(sizeKey, land);
    cv.width = 150; cv.height = Math.round(150 * H / W);
    const x = cv.getContext('2d'); x.setTransform(150 / W, 0, 0, 150 / W, 0, 0);
    drawPaper(x, W, H, paper, () => preview(cv, paper));
  };
  const card = (id, name, paper, opts = {}) => {
    const on = sel.t === paper.t && (paper.t !== 'img' || sel.src === paper.src);
    const fav = (S.favTpl || []).includes(id);
    return `<div class="tcard ${on ? 'on' : ''}" data-tid="${id}" ${paper.src ? `data-src="${paper.src}"` : ''}>
      <div class="tthumb"><canvas></canvas>
        ${opts.star !== false ? `<button class="tstar ${fav ? 'on' : ''}" data-star="${id}" aria-label="Favorita"><svg class="i" viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg></button>` : ''}
        ${opts.more ? `<button class="tmore" data-more="${id}" aria-label="Opciones"><svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg></button>` : ''}
      </div><div class="tname">${esc(name)}</div></div>`;
  };
  const paperFor = id => Object.assign({}, sel, { t: id, sp: (sel.t === id && sel.sp) || (TP.TPL[id] && TP.TPL[id].sp ? TP.TPL[id].sp[1] : undefined) });
  function render() {
    const sizes = Object.entries(TP.PAGE_SIZES).map(([k, v]) => `<option value="${k}" ${k === sizeKey ? 'selected' : ''}>${v.name}</option>`).join('');
    let body = '';
    if (tab === 'tpl') {
      body += `<div class="tcats">${TP.CATS.concat([['themes', 'Temas']]).map(([k, l]) => `<button data-cat="${k}" class="${cat === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
      if (cat === 'themes') {
        body += `<h3>Temas de papel</h3><div class="tgrid">${PAPER_THEMES.map(([l, p], j) => card('theme' + j, l, Object.assign({}, p), { star: false })).join('')}</div>`;
      } else {
        const list = TP.TEMPLATES.filter(t => t.cat === cat);
        body += `<h3>${TP.CATS.find(c => c[0] === cat)[1]}</h3><div class="tgrid">${list.map(t => card(t.id, t.name, paperFor(t.id), { more: !!t.sp })).join('')}</div>`;
      }
    } else {
      const favs = TP.TEMPLATES.filter(t => (S.favTpl || []).includes(t.id));
      body += `<h3>Favoritas</h3>${favs.length ? `<div class="tgrid">${favs.map(t => card(t.id, t.name, paperFor(t.id), { more: !!t.sp })).join('')}</div>` : '<p class="tempty">Toca la ★ de una plantilla para tenerla aquí.</p>'}`;
      body += `<h3>Mis plantillas <button class="btn cyan" id="tImp" style="margin-left:10px;font-size:13px;padding:6px 10px">+ Imagen o PDF</button></h3>`;
      body += (S.myTpl || []).length ? `<div class="tgrid">${S.myTpl.map(m => card('my:' + m.id, m.name, { t: 'img', src: m.src, c: '#ffffff', x: 0 }, { star: false, more: true })).join('')}</div>` : '<p class="tempty">Importa una foto o un PDF (por ejemplo, un formato de tu empresa) y úsalo como fondo de página.</p>';
    }
    w.innerHTML = `<div class="tsheet">
      <header class="thead"><button class="tlink" data-x>Cancelar</button><h2>Plantillas</h2><button class="tlink strong" id="tOk">${mode === 'new' ? 'Crear' : 'Aplicar'}</button></header>
      <div class="tbar"><label>Tamaño:</label><select id="tSize" class="field" style="width:auto">${sizes}</select>
        <div class="tori"><button data-or="p" class="${land ? '' : 'on'}" aria-label="Vertical"><svg class="i" viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="1.5"/></svg></button><button data-or="l" class="${land ? 'on' : ''}" aria-label="Horizontal"><svg class="i" viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="10" rx="1.5"/></svg></button></div>
        ${inEditor ? `<div class="seg" style="margin-left:auto"><button data-sc="page" class="${scope === 'page' ? 'on' : ''}">Esta página</button><button data-sc="all" class="${scope === 'all' ? 'on' : ''}">Todas</button></div>` : ''}
      </div>
      <div class="tbody">${body}
        ${(() => {
          const def = TP.TPL[sel.t]; if (!def || !def.sp) return '';
          const v = sel.sp || def.sp[1], [mn, mx] = spRange(def);
          return `<h3>${spLabel(sel.t)} <span class="val" id="tSpV" style="margin-left:10px;font-size:15px">${fmtMM(v)}</span></h3>
            <div class="spc">${def.sp.map((x, i) => `<button class="chip ${Math.abs(v - x) < 0.01 ? 'on' : ''}" data-spp="${x}">${['Estrecho', 'Medio', 'Ancho'][i]} · ${fmtMM(x)}</button>`).join('')}
            <input type="range" id="tSp" min="${mn}" max="${mx}" step="0.5" value="${v}" aria-label="${spLabel(sel.t)}"></div>`;
        })()}
        <h3>Color de la hoja</h3>
        <div class="tcolors">${PAPER_COLORS.map(([c, l]) => `<button class="sw ${sel.c === c ? 'on' : ''}" data-pc="${c}" title="${l}" style="background:${c}"></button>`).join('')}
          <label class="tcustom" title="Otro color"><svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg><input type="color" id="tCc" value="${/^#[0-9a-f]{6}$/i.test(sel.c) ? sel.c : '#ffffff'}"></label>
          <button class="chip ${sel.x ? 'on' : ''}" id="tTex" style="margin-left:8px">Textura</button></div>
        ${inEditor ? `<div class="tog"><div class="tl">Usar también para notas nuevas</div><input type="checkbox" class="sw-t" id="tDef" ${makeDef ? 'checked' : ''}></div>` : ''}
        ${inEditor && page && page.pdf && scope === 'page' ? '<p class="tempty">Esta página es de un PDF y conserva su fondo.</p>' : ''}
      </div>
      <nav class="tfoot"><button data-tab="tpl" class="${tab === 'tpl' ? 'on' : ''}"><svg class="i" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>Plantillas</button><button data-tab="mine" class="${tab === 'mine' ? 'on' : ''}"><svg class="i" viewBox="0 0 24 24"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>Mis plantillas</button></nav>
    </div>`;
    $$('.tcard', w).forEach(cdiv => {
      const id = cdiv.dataset.tid;
      let paper;
      if (id.startsWith('theme')) paper = Object.assign({}, PAPER_THEMES[+id.slice(5)][1]);
      else if (id.startsWith('my:')) paper = { t: 'img', src: cdiv.dataset.src, c: '#ffffff', x: 0 };
      else paper = paperFor(id);
      if (id.startsWith('theme')) cdiv.classList.toggle('on', paper.t === sel.t && paper.c === sel.c && !!paper.x === !!sel.x);
      preview($('canvas', cdiv), paper);
    });
  }
  render();
  w.addEventListener('click', async e => {
    const q = s => e.target.closest(s);
    if (q('[data-x]')) { close(); return; }
    if (q('#tImp')) { await importTemplate(); render(); return; }
    const st = q('[data-star]');
    if (st) { const id = st.dataset.star; S.favTpl = (S.favTpl || []).includes(id) ? S.favTpl.filter(x => x !== id) : (S.favTpl || []).concat([id]); saveS(); render(); return; }
    const mo = q('[data-more]');
    if (mo) { tplMore(mo, mo.dataset.more); return; }
    const c = q('.tcard');
    if (c) {
      const id = c.dataset.tid;
      if (id.startsWith('theme')) Object.assign(sel, PAPER_THEMES[+id.slice(5)][1], { sp: undefined, src: undefined });
      else if (id.startsWith('my:')) Object.assign(sel, { t: 'img', src: c.dataset.src, x: 0, sp: undefined });
      else { if (sel.t !== id) sel.sp = undefined; sel.t = id; delete sel.src; }
      render(); return;
    }
    const ct = q('[data-cat]'); if (ct) { cat = ct.dataset.cat; render(); return; }
    const tb = q('[data-tab]'); if (tb) { tab = tb.dataset.tab; render(); return; }
    const pc = q('[data-pc]'); if (pc) { sel.c = pc.dataset.pc; render(); return; }
    const spp = q('[data-spp]'); if (spp) { sel.sp = +spp.dataset.spp; render(); return; }
    if (q('#tTex')) { sel.x = sel.x ? 0 : 1; render(); return; }
    const or = q('[data-or]'); if (or) { land = or.dataset.or === 'l'; render(); return; }
    const sc = q('[data-sc]'); if (sc) { scope = sc.dataset.sc; render(); return; }
    if (q('#tOk')) {
      const paper = { t: sel.t, c: sel.c, x: sel.x ? 1 : 0 };
      if (sel.sp) paper.sp = sel.sp; else if (TP.TPL[sel.t] && TP.TPL[sel.t].sp) paper.sp = TP.TPL[sel.t].sp[1];
      if (sel.t === 'img') paper.src = sel.src;
      const [W, H] = dims();
      const saveDef = () => { S.paperType = paper.t; S.paperColor = paper.c; S.paperTex = !!paper.x; S.paperSp = paper.sp || 0; S.paperSrc = paper.src || null; S.pageSize = sizeKey; S.pageLand = land; saveS(); };
      if (mode === 'new') { saveDef(); close(); createNote(paper, [W, H]); return; }
      if (makeDef) saveDef();
      const before = ED.note.pages.slice();
      ED.note.pages = ED.note.pages.map((p, j) => (p.pdf || (scope === 'page' && j !== pi)) ? p : Object.assign({}, p, { paper: Object.assign({}, paper), w: W, h: H }));
      pushUndo(docEntry(before)); close(); buildPages(); toast('Plantilla aplicada');
    }
  });
  w.addEventListener('change', e => {
    if (e.target.id === 'tSize') { sizeKey = e.target.value; render(); }
    if (e.target.id === 'tSp') render();
    if (e.target.id === 'tDef') makeDef = e.target.checked;
  });
  w.addEventListener('input', e => {
    if (e.target.id === 'tCc') { sel.c = e.target.value; clearTimeout(w._t); w._t = setTimeout(render, 120); }
    if (e.target.id === 'tSp') {
      sel.sp = +e.target.value; $('#tSpV', w).textContent = fmtMM(sel.sp);
      const cv = w.querySelector('.tcard.on canvas'); if (cv) preview(cv, paperFor(sel.t));
      $$('[data-spp]', w).forEach(b => b.classList.toggle('on', Math.abs(+b.dataset.spp - sel.sp) < 0.01));
    }
  });
  function tplMore(anchor, id) {
    if (id.startsWith('my:')) {
      const m = S.myTpl.find(t => 'my:' + t.id === id);
      popover(anchor, '<button class="menu-i" data-a="ren">Renombrar</button><button class="menu-i danger" data-a="del">Quitar de mis plantillas</button>', pop => {
        pop.onclick = async ev => {
          const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return; closePop();
          if (a === 'ren') { const n = await promptDlg('Nombre de la plantilla', m.name); if (n) { m.name = n; saveS(); } }
          if (a === 'del') { S.myTpl = S.myTpl.filter(t => t !== m); saveS(); }
          document.body.append(w); render();
        };
      });
      return;
    }
    const t = TP.TPL[id];
    const labels = ['Estrecho', 'Medio', 'Ancho'];
    const cur = sel.t === id ? (sel.sp || t.sp[1]) : t.sp[1];
    popover(anchor, `<div class="ph">Espaciado de ${esc(t.name)}</div>${t.sp.map((v, i) => `<button class="menu-i" data-sp="${v}">${labels[i]}<small>${cur === v ? '✓' : v + ' pt'}</small></button>`).join('')}`, pop => {
      pop.onclick = ev => { const b = ev.target.closest('[data-sp]'); if (!b) return; sel.t = id; delete sel.src; sel.sp = +b.dataset.sp; closePop(); render(); };
    });
  }
}
async function importTemplate() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*,application/pdf,.pdf';
  const f = await pickFile(inp); if (!f) return;
  try {
    busy('Creando plantilla…');
    let canvas;
    if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
      const lib = await getPdfjs();
      const doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
      const pg = await doc.getPage(1), vp0 = pg.getViewport({ scale: 1 }), sc = 1400 / vp0.width;
      canvas = document.createElement('canvas'); canvas.width = 1400; canvas.height = Math.round(vp0.height * sc);
      const x = canvas.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, canvas.width, canvas.height);
      await pg.render({ canvasContext: x, viewport: pg.getViewport({ scale: sc }) }).promise; doc.destroy();
    } else {
      const url = URL.createObjectURL(f), im = new Image(); im.src = url; await im.decode();
      const sc = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight));
      canvas = document.createElement('canvas'); canvas.width = Math.round(im.naturalWidth * sc); canvas.height = Math.round(im.naturalHeight * sc);
      const x = canvas.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, canvas.width, canvas.height); x.drawImage(im, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
    }
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
    const src = uid();
    await DB.put('blobs', { id: src, type: 'image/jpeg', buf: await blob.arrayBuffer() });
    S.myTpl = (S.myTpl || []).concat([{ id: uid(), name: f.name.replace(/\.[^.]+$/, '').slice(0, 40), src, w: canvas.width, h: canvas.height }]); saveS();
    busy(false); toast('Plantilla guardada en "Mis plantillas"');
  } catch (err) { busy(false); console.error(err); toast('No se pudo crear la plantilla'); }
}

$('#btnShare').onclick = e => {
  popover(e.currentTarget, `<button class="menu-i" data-a="ipad"><svg class="i" viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M12 7v7m0 0-3-3m3 3 3-3"/><path d="M10 18.5h4"/></svg>Guardar en el iPad<small>.trazo</small></button>
    <button class="menu-i" data-a="pdf"><svg class="i" viewBox="0 0 24 24"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/></svg>Exportar PDF<small>${ED.note.pages.length} pág.</small></button>
    <button class="menu-i" data-a="png"><svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/></svg>Página actual como imagen</button>
    <div class="tog" style="padding:10px 6px"><div class="tl">Incluir fondo de papel<small>Líneas, cuadrícula y color</small></div><input type="checkbox" class="sw-t" id="ep" ${S.exportPaper ? 'checked' : ''}></div>`, pop => {
    $('#ep', pop).addEventListener('change', ev => { S.exportPaper = ev.target.checked; saveS(); });
    pop.addEventListener('click', async ev => {
      const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
      closePop();
      if (ED.text) commitText();
      if (a === 'pdf') { await saveNow(); exportPdfFlow(ED.note); }
      if (a === 'ipad') saveNotesToIpad([ED.note.id], ED.note.title);
      if (a === 'png') {
        busy('Generando imagen…');
        try {
          const page = ED.note.pages[currentPageIndex()];
          const c = await renderPageToCanvas(page, Math.round(page.w * 3), { paper: S.exportPaper });
          const blob = await new Promise(r => c.toBlob(r, 'image/png'));
          busy(false);
          await deliver(blob, `${safeName(ED.note.title)} p${currentPageIndex() + 1}.png`);
        } catch (er) { busy(false); toast('Error al generar la imagen'); console.error(er); }
      }
    });
  });
};

// ---------- Render de página fuera de pantalla (miniaturas, PNG) ----------
function drawTextItems(ctx, page, under = false) {
  for (const it of page.items) {
    if (it.type !== 'text' || !!it.bg !== under) continue;
    ctx.fillStyle = inkFor(it.c, pageDark(page)); ctx.textBaseline = 'alphabetic';
    ctx.font = `${it.fs}px -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif`;
    const lines = G.wrapText(it.text, it.w - 4, s => ctx.measureText(s).width);
    if (it.bg) { ctx.fillStyle = it.bg; ctx.fillRect(it.x, it.y, it.w, Math.max(it.bh || 0, lines.length * it.fs * 1.3 + 4)); ctx.fillStyle = it.c; }
    lines.forEach((ln, i) => ctx.fillText(ln, it.x + 2, it.y + 2 + it.fs * 0.95 + i * it.fs * 1.3));
  }
}
async function renderPageToCanvas(page, widthPx, { paper = true } = {}) {
  const k = widthPx / page.w;
  const c = document.createElement('canvas'); c.width = Math.round(page.w * k); c.height = Math.round(page.h * k);
  const ctx = c.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (page.pdf) {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, page.w, page.h);
    try {
      const doc = await getPdfDoc(page.pdf.id), pg = await doc.getPage(page.pdf.index + 1);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      await pg.render({ canvasContext: ctx, viewport: pg.getViewport({ scale: c.width / page.w }) }).promise;
      ctx.setTransform(k, 0, 0, k, 0, 0);
    } catch (e) { console.warn(e); }
  } else if (paper) {
    if (page.paper && page.paper.src) { getImg(page.paper.src); await IMGS.get(page.paper.src).p; }
    drawPaper(ctx, page.w, page.h, page.paper);
  }
  else { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, page.w, page.h); }
  await loadImgs(page.items);
  drawTextItems(ctx, page, true);
  drawContent(ctx, page, k);
  drawTextItems(ctx, page);
  return c;
}
async function makeThumb(n) {
  const c = await renderPageToCanvas(n.pages[0], 400);
  const u = c.toDataURL('image/jpeg', 0.8); c.width = c.height = 0; return u;
}

// ---------- Exportar PDF (anotaciones vectoriales sobre el PDF original) ----------
async function exportPdfFlow(note) {
  try {
    busy('Preparando PDF…');
    const bytes = await buildPdf(note, { paper: S.exportPaper, progress: (i, n) => busy(`Exportando PDF… ${i}/${n}`) });
    busy(false);
    await deliver(new Blob([bytes], { type: 'application/pdf' }), safeName(note.title) + '.pdf');
  } catch (e) { busy(false); console.error(e); toast('Error al exportar: ' + (e.message || e)); }
}
async function buildPdf(note, { paper = true, progress } = {}) {
  const PL = await loadPdfLib();
  const { PDFDocument, rgb, StandardFonts, degrees, BlendMode, LineCapStyle } = PL;
  const out = await PDFDocument.create();
  out.setTitle(note.title || 'Nota'); out.setCreator('Trazo'); out.setProducer('Trazo PWA ' + VERSION);
  const font = await out.embedFont(StandardFonts.Helvetica), fontB = await out.embedFont(StandardFonts.HelveticaBold);
  const okChar = new Map();
  const clean = s => [...String(s).replace(/\t/g, '    ')].map(ch => {
    if (!okChar.has(ch)) { let ok = true; try { font.widthOfTextAtSize(ch, 10); font.encodeText(ch); } catch (_) { ok = false; } okChar.set(ch, ok); }
    return okChar.get(ch) ? ch : '?';
  }).join('');
  // fuentes PDF: copiar páginas en lote para no duplicar recursos
  const srcs = new Map();
  const getSrc = async id => {
    if (!srcs.has(id)) {
      const rec = await DB.get('pdfs', id);
      const lib = await PDFDocument.load(rec.buf, { ignoreEncryption: true });
      const js = await (await getPdfjs()).getDocument({ data: new Uint8Array(rec.buf.slice(0)), isEvalSupported: false }).promise;
      srcs.set(id, { lib, js, copied: new Map() });
    }
    return srcs.get(id);
  };
  const need = new Map();
  for (const p of note.pages) if (p.pdf) { if (!need.has(p.pdf.id)) need.set(p.pdf.id, new Set()); need.get(p.pdf.id).add(p.pdf.index); }
  for (const [id, set] of need) {
    const s = await getSrc(id), idx = [...set];
    const copied = await out.copyPages(s.lib, idx);
    idx.forEach((ix, j) => s.copied.set(ix, copied[j]));
  }
  const embImgs = new Map(), texEmb = {};
  const col = hex => { const [r, g, b] = G.hexToRgb(hex); return rgb(r / 255, g / 255, b / 255); };
  for (let i = 0; i < note.pages.length; i++) {
    progress && progress(i + 1, note.pages.length);
    const page = note.pages[i];
    let pg, map, rot = 0;
    if (page.pdf) {
      const s = await getSrc(page.pdf.id);
      let cp = s.copied.get(page.pdf.index);
      if (cp) s.copied.delete(page.pdf.index); else [cp] = await out.copyPages(s.lib, [page.pdf.index]);
      pg = out.addPage(cp);
      const vp = (await s.js.getPage(page.pdf.index + 1)).getViewport({ scale: 1 });
      map = (x, y) => vp.convertToPdfPoint(x, y); rot = vp.rotation;
    } else {
      pg = out.addPage([page.w, page.h]);
      map = (x, y) => [x, page.h - y];
      const pp = page.paper || { t: 'blank', c: '#ffffff' };
      if (paper) {
        if (pp.c.toLowerCase() !== '#ffffff') pg.drawRectangle({ x: 0, y: 0, width: page.w, height: page.h, color: col(pp.c) });
        if (pp.t === 'img' && pp.src) {
          let emb = embImgs.get(pp.src);
          if (!emb) { const rec = await DB.get('blobs', pp.src); if (rec) { emb = rec.type === 'image/png' ? await out.embedPng(rec.buf) : await out.embedJpg(rec.buf); embImgs.set(pp.src, emb); } }
          if (emb) pg.drawImage(emb, { x: 0, y: 0, width: page.w, height: page.h });
        }
        if (pp.x) {
          const dk = isDark(pp.c), key = dk ? 'd' : 'l';
          if (!texEmb[key]) {
            const blob = await new Promise(r => texTile(dk).toBlob(r, 'image/jpeg', 0.85));
            texEmb[key] = await out.embedJpg(await blob.arrayBuffer());
          }
          for (let ty = 0; ty < page.h; ty += TEX_UNITS) for (let tx = 0; tx < page.w; tx += TEX_UNITS)
            pg.drawImage(texEmb[key], { x: tx, y: page.h - ty - TEX_UNITS, width: TEX_UNITS, height: TEX_UNITS, blendMode: dk ? BlendMode.Screen : BlendMode.Multiply });
        }
        const g = TP.paperGeometry(page.w, page.h, pp);
        const cc = c => rgb(c[0] / 255, c[1] / 255, c[2] / 255);
        for (const [x1, y1, x2, y2, c, lw] of g.lines) pg.drawLine({ start: { x: x1, y: page.h - y1 }, end: { x: x2, y: page.h - y2 }, thickness: lw, color: cc(c), opacity: c[3] });
        for (const [x, y, r, c] of g.dots) pg.drawCircle({ x, y: page.h - y, size: r, color: cc(c), opacity: c[3] });
        for (const [x, y, rw, rh, c, lw, fill] of g.rects) {
          if (fill) pg.drawRectangle({ x, y: page.h - y - rh, width: rw, height: rh, color: cc(fill), opacity: fill[3] });
          pg.drawRectangle({ x, y: page.h - y - rh, width: rw, height: rh, borderColor: cc(c), borderWidth: lw, borderOpacity: c[3] });
        }
        for (const [x, y, str, size, c, bold] of g.texts) pg.drawText(clean(str), { x, y: page.h - y, size, font: bold ? fontB : font, color: cc(c), opacity: c[3] });
      }
    }
    // imágenes
    for (const it of page.items) {
      if (it.type !== 'img') continue;
      let emb = embImgs.get(it.src);
      if (!emb) {
        const rec = await DB.get('blobs', it.src); if (!rec) continue;
        emb = rec.type === 'image/png' ? await out.embedPng(rec.buf) : await out.embedJpg(rec.buf);
        embImgs.set(it.src, emb);
      }
      const [X, Y] = map(it.x, it.y + it.h);
      pg.drawImage(emb, { x: X, y: Y, width: it.w, height: it.h, rotate: degrees(rot), opacity: it.o ?? 1 });
    }
    // cuadros de texto con fondo (traducción fijada): van debajo de la tinta
    const dark0 = pageDark(page);
    const drawTx = it => {
      const lines = G.wrapText(clean(it.text), it.w - 4, s => font.widthOfTextAtSize(s, it.fs));
      if (it.bg) {
        const bh = Math.max(it.bh || 0, lines.length * it.fs * 1.3 + 4), [BX, BY] = map(it.x, it.y + bh);
        pg.drawRectangle({ x: BX, y: BY, width: it.w, height: bh, color: col(it.bg), borderWidth: 0, rotate: degrees(rot) });
      }
      lines.forEach((ln, j) => {
        if (!ln) return;
        const [X, Y] = map(it.x + 2, it.y + 2 + it.fs * 0.95 + j * it.fs * 1.3);
        pg.drawText(ln, { x: X, y: Y, size: it.fs, font, color: col(it.bg ? it.c : inkFor(it.c, dark0)), rotate: degrees(rot) });
      });
    };
    for (const it of page.items) if (it.type === 'text' && it.bg) drawTx(it);
    // trazos: resaltador primero
    const mp = ([x, y]) => { const [X, Y] = map(x, y); return [X, -Y]; };
    const ordered = page.strokes.filter(s => s.k === 'hl').concat(page.strokes.filter(s => s.k !== 'hl'));
    const lightBg = page.pdf || !isDark((page.paper || {}).c || '#ffffff');
    const dark = pageDark(page);
    for (const st of ordered) {
      const color = col(inkFor(st.c, dark)), op = st.o ?? 1;
      const blend = st.k === 'hl' && lightBg ? BlendMode.Multiply : undefined;
      if (st.g) {
        const pairs = G.toPairs(st.p, 2).map(mp);
        const d = 'M' + pairs.map(([x, y]) => `${r2(x)} ${r2(y)}`).join('L') + (st.cl ? 'Z' : '');
        pg.drawSvgPath(d, { x: 0, y: 0, borderColor: color, borderWidth: st.s, borderOpacity: op, borderLineCap: st.k === 'hl' ? LineCapStyle.Butt : LineCapStyle.Round, blendMode: blend });
      } else {
        const pieces = G.strokeOutline(flatToPts(st.p), strokeOpts(st, { step: 0.4 })).filter(p => p.length >= 3);
        if (!pieces.length) continue;
        pg.drawSvgPath(pieces.map(poly => 'M' + poly.map(q => { const [x, y] = mp(q); return `${r2(x)} ${r2(y)}`; }).join('L') + 'Z').join(''), { x: 0, y: 0, color, opacity: op, borderWidth: 0, blendMode: blend });
      }
    }
    // texto
    for (const it of page.items) if (it.type === 'text' && !it.bg) drawTx(it);
  }
  for (const s of srcs.values()) s.js.destroy();
  return out.save();
}

// ================================================================
//  Audio: grabar y reproducir sincronizado con la escritura
// ================================================================
$('#btnRec').onclick = e => {
  if (ED.rec) { stopRecording(); return; }
  const recs = ED.note.recs || [];
  popover(e.currentTarget, `<button class="menu-i" data-a="rec" style="color:#fca5a5"><svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="currentColor"/></svg>Grabar audio</button>
    ${recs.length ? '<div class="ph">Grabaciones</div>' : ''}${recs.map((r, i) => `<div class="row" style="padding:0"><button class="menu-i" data-play="${i}" style="flex:1"><svg class="i" viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>${esc(r.name)}<small>${fmtTime(r.dur)}</small></button><button class="ib" data-del="${i}" aria-label="Eliminar"><svg class="i" viewBox="0 0 24 24" style="width:18px;color:#fca5a5"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/></svg></button></div>`).join('')}
    <div style="font-size:12px;color:var(--mut);padding:6px 4px">Al reproducir, lo que escribiste se ilumina al ritmo del audio. Toca un trazo para saltar a ese momento.</div>`, pop => {
    pop.addEventListener('click', async ev => {
      if (ev.target.closest('[data-a="rec"]')) { closePop(); startRecording(); return; }
      const p = ev.target.closest('[data-play]'); if (p) { closePop(); startPlayback(recs[+p.dataset.play]); return; }
      const d = ev.target.closest('[data-del]');
      if (d) {
        const r = recs[+d.dataset.del]; closePop();
        if (await confirmDlg(`¿Eliminar "${r.name}"?`)) { stopPlayback(); ED.note.recs = recs.filter(x => x !== r); await DB.del('audio', r.id); changed(); }
      }
    });
  });
};
async function startRecording() {
  if (!navigator.mediaDevices || !window.MediaRecorder) { toast('Este navegador no permite grabar audio'); return; }
  stopPlayback();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    ED.rec = { id: uid(), mr, stream, chunks, t0: now(), type: mr.mimeType || type || 'audio/mp4' };
    mr.start(1000);
    $('#btnRec').classList.add('rec');
    const bar = $('#recbar'); bar.className = ''; bar.classList.remove('hidden');
    bar.innerHTML = '<span class="recdot"></span><span>Grabando</span><span id="rt">0:00</span><span style="flex:1"></span><button class="btn danger" id="rs">Detener</button>';
    $('#rs').onclick = () => stopRecording();
    ED.rec.timer = setInterval(() => { const el = $('#rt'); if (el && ED.rec) el.textContent = fmtTime(now() - ED.rec.t0); }, 500);
  } catch (e) { console.error(e); toast('Permite el micrófono para grabar'); }
}
function stopRecording() {
  const R = ED.rec; if (!R) return Promise.resolve();
  ED.rec = null;
  clearInterval(R.timer);
  $('#btnRec').classList.remove('rec'); closeRecbar();
  return new Promise(res => {
    R.mr.onstop = async () => {
      R.stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(R.chunks, { type: R.type });
      const dur = Math.round(now() - R.t0);
      await DB.put('audio', { id: R.id, type: blob.type, buf: await blob.arrayBuffer() });
      const target = ED.note;
      if (target) { target.recs = target.recs || []; target.recs.push({ id: R.id, dur, at: Date.now(), name: `Grabación ${target.recs.length + 1}` }); }
      changed(); await saveNow();
      toast('Grabación guardada');
      res();
    };
    try { R.mr.stop(); } catch (_) { res(); }
  });
}
async function startPlayback(r) {
  stopPlayback();
  const rec = await DB.get('audio', r.id); if (!rec) { toast('Audio no encontrado'); return; }
  const url = URL.createObjectURL(new Blob([rec.buf], { type: rec.type }));
  const audio = new Audio(url);
  ED.play = { id: r.id, audio, ms: 0, url, dur: r.dur };
  const bar = $('#recbar'); bar.className = 'play';
  bar.innerHTML = `<button class="ib" id="pp" aria-label="Reproducir"><svg class="i" viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg></button><span id="pt">0:00</span><input type="range" id="pr" min="0" max="${r.dur}" value="0" step="100"><span>${fmtTime(r.dur)}</span><button class="ib" id="px" aria-label="Cerrar"><svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
  const pp = $('#pp'), pr = $('#pr');
  const icon = () => { pp.innerHTML = audio.paused ? '<svg class="i" viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>' : '<svg class="i" viewBox="0 0 24 24"><path d="M7 4h4v16H7zM14 4h4v16h-4z"/></svg>'; };
  pp.onclick = () => { audio.paused ? audio.play() : audio.pause(); };
  audio.onplay = icon; audio.onpause = icon; audio.onended = icon;
  pr.oninput = () => { audio.currentTime = pr.value / 1000; tick(); };
  $('#px').onclick = () => stopPlayback();
  const tick = () => {
    if (!ED.play) return;
    ED.play.ms = audio.currentTime * 1000;
    pr.value = ED.play.ms; $('#pt').textContent = fmtTime(ED.play.ms);
    redrawVisibleInk();
  };
  ED.play.timer = setInterval(tick, 200);
  redrawVisibleInk();
  audio.play().catch(() => {});
}
function seekByTap(page, x, y) {
  const pl = ED.play;
  for (let i = page.strokes.length - 1; i >= 0; i--) {
    const st = page.strokes[i];
    if (st.r && st.r.id === pl.id && hitStroke(st, x, y, x, y, 6)) { pl.audio.currentTime = st.r.t / 1000; pl.audio.play().catch(() => {}); return true; }
  }
  return false;
}
function stopPlayback() {
  const pl = ED.play; if (!pl) return;
  ED.play = null;
  clearInterval(pl.timer); pl.audio.pause(); URL.revokeObjectURL(pl.url);
  closeRecbar(); redrawVisibleInk();
}
function closeRecbar() { const b = $('#recbar'); b.classList.add('hidden'); b.innerHTML = ''; }

// ================================================================
//  Ajustes y respaldo
// ================================================================
async function openSettings() {
  let est = '';
  try { const e = await navigator.storage.estimate(); est = `${(e.usage / 1048576).toFixed(1)} MB usados`; } catch (_) {}
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const tg = (id, label, sub, on) => `<div class="tog"><div class="tl">${label}${sub ? `<small>${sub}</small>` : ''}</div><input type="checkbox" class="sw-t" id="${id}" ${on ? 'checked' : ''}></div>`;
  const sg = (attr, list, cur, id = '') => `<div class="seg" ${id}>${list.map(([k, l]) => `<button data-${attr}="${k}" class="${cur === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const grp = (title, body, foot = '') => `<div class="ph">${title}</div><div class="grp">${body}</div>${foot ? `<div class="gfoot">${foot}</div>` : ''}`;
  const w = modal('Ajustes', `
    ${grp('Escritura', `
      ${tg('sPr', 'Tinta adelantada', 'Dibuja la punta unos milisegundos por delante del lápiz para que la sientas pegada', S.predict)}
      ${tg('sPa', 'Protección de palma', 'Ignora la mano apoyada mientras usas el Apple Pencil', S.palm)}
      <div class="row"><label>Mano con la que escribes</label>${sg('hand', [['left', 'Izquierda'], ['right', 'Derecha']], S.hand)}</div>
      ${tg('sSc', 'Tachar para borrar', 'Un rayón de ida y vuelta sobre lo escrito lo borra', S.scribble)}
      ${tg('sEb', 'Volver al lápiz al borrar', 'Tras usar el borrador regresa a tu último lapicero', S.eraserBack)}
      ${tg('sFd', 'Dibujar con el dedo', 'Apagado: solo el Apple Pencil escribe y el dedo desplaza', S.fingerDraw)}
      <div class="row"><label>Suavizado del trazo</label><input type="range" id="stb" min="0" max="0.8" step="0.02" value="${S.stab}"><span class="val" id="stbv">${Math.round(S.stab * 100)}</span></div>
      <div class="row"><label>Sensibilidad a la presión</label><input type="range" id="sPg" min="0.4" max="1.6" step="0.05" value="${S.pressureGamma}"><span class="val"></span></div>`)}
    ${grp('Figuras geométricas', `${sg('shm', [['auto', 'Automático'], ['hold', 'Al mantener'], ['off', 'Apagado']], S.shapeMode, 'data-shp')}
      <div class="row"><label>Tiempo de espera</label><input type="range" id="sHm" min="250" max="1000" step="50" value="${S.holdMs}"><span class="val" id="sHv">${S.holdMs} ms</span></div>`,
      'Automático ajusta figuras grandes al soltar; el primer «deshacer» recupera tu trazo a mano. Con «Al mantener», deja quieto el lápiz al final, arrástralo para escalar y apoya un dedo para una forma perfecta.')}
    ${grp('Pantalla', `
      <div class="row"><label>Tema</label>${sg('theme', [['dark', 'Oscuro'], ['light', 'Claro'], ['auto', 'Automático']], S.theme)}</div>
      ${tg('sFw', 'Hoja a todo el ancho', 'Sin márgenes alrededor de la hoja', S.fullWidth)}
      <div class="row"><label>Barra lateral de grosor</label>${sg('rside', [['off', 'Oculta'], ['left', 'Izq.'], ['right', 'Der.']], S.railSide)}</div>
      ${tg('sPz', 'Zoom con dos dedos', 'Apágalo si quieres que la hoja no cambie de tamaño', S.pinch)}
      ${tg('sGe', 'Toques con varios dedos', '2 deshacer · 3 rehacer · 4 pantalla limpia · mantener uno clona un color. La palma puede activarlos', S.gestures)}
      ${tg('sHa', 'Vibración', 'En botones, solo Android', S.haptics)}`)}
    ${grp('Rendimiento', sg('perf', Object.entries(PERF_PROFILES).map(([k, p]) => [k, p.label]), S.perf, 'id="sPerf"'), 'Equilibrado está ajustado al iPad mini 5. Ligero ahorra memoria con PDF grandes.')}
    ${grp('Inteligencia artificial y datos', `<button class="menu-i" id="sAi">${AI_ICON}Gemini y Groq<small>${AI.ready() ? 'Configurada' : 'Sin clave'}</small></button>
      <div class="tog"><div class="tl">Almacenamiento<small>${est}${persisted ? ' · protegido contra borrado' : ' · instala la app en tu pantalla de inicio para protegerlo'}</small></div>${persisted ? '' : '<button class="btn sm" id="sPe">Proteger</button>'}</div>
      <button class="menu-i" id="sNews">Novedades y gestos<small>v${VERSION}</small></button>`, 'Todo se guarda en este dispositivo y funciona sin conexión.')}`);
  const bind = (id, key) => $('#' + id, w).addEventListener('change', e => { S[key] = e.target.checked; saveS(); });
  bind('sPz', 'pinch');
  w.querySelectorAll('[data-hand]').forEach(b => b.addEventListener('click', () => { S.hand = b.dataset.hand; saveS(); applyHand(); w.querySelectorAll('[data-hand]').forEach(x => x.classList.toggle('on', x === b)); }));
  bind('sFd', 'fingerDraw'); bind('sGe', 'gestures'); bind('sHa', 'haptics'); bind('sPr', 'predict'); bind('sPa', 'palm'); bind('sSc', 'scribble'); bind('sEb', 'eraserBack');
  w.querySelectorAll('[data-theme]').forEach(b => b.addEventListener('click', () => {
    S.theme = b.dataset.theme; saveS(); applyTheme(); if (ED.note) renderToolOpts();
    w.querySelectorAll('[data-theme]').forEach(x => x.classList.toggle('on', x === b));
  }));
  $('#sNews', w).onclick = () => { closeModal(); openNews(); };
  $('#sFw', w).addEventListener('change', e => { S.fullWidth = e.target.checked; saveS(); if (ED.note) setTimeout(relayoutKeep, 0); });
  bindShapeCtl(w);
  w.querySelectorAll('[data-perf]').forEach(b => b.addEventListener('click', () => {
    S.perf = b.dataset.perf; saveS(); setPerf(S.perf);
    w.querySelectorAll('[data-perf]').forEach(x => x.classList.toggle('on', x === b));
  }));
  $('#sAi', w).onclick = () => { closeModal(); openAiSettings(); };
  w.querySelectorAll('[data-rside]').forEach(b => b.addEventListener('click', () => {
    S.railSide = b.dataset.rside; saveS();
    w.querySelectorAll('[data-rside]').forEach(x => x.classList.toggle('on', x === b));
    if (ED.note) { renderRail(); setTimeout(relayoutKeep, 0); }
  }));
  $('#sHm', w).addEventListener('input', e => { S.holdMs = +e.target.value; $('#sHv', w).textContent = S.holdMs + ' ms'; saveS(); });
  $('#sPg', w).addEventListener('input', e => { S.pressureGamma = +e.target.value; saveS(); });
  $('#sPe', w)?.addEventListener('click', async () => { const ok = await navigator.storage.persist?.(); toast(ok ? 'Almacenamiento protegido' : 'Safari lo protege al instalar la app en Inicio'); });
}
// ---------- Novedades ----------
function openNews() {
  const it = (ic, t, d) => `<li><span>${ic}</span><div><b>${t}</b>${d}</div></li>`, sv = p => `<svg class="i" viewBox="0 0 24 24">${p}</svg>`;
  modal('Trazo 8.1', `<ul class="news">
    ${it(sv('<path d="M7 12V6.5a1.5 1.5 0 0 1 3 0V11m0-5V4.5a1.5 1.5 0 0 1 3 0V11m0-5.5a1.5 1.5 0 0 1 3 0V13c0 5-2 8-6 8-3 0-4.5-1.5-6.5-5L2.8 14"/>'), 'Apoya la mano sin miedo', 'La palma ya no deshace, no amplía ni oculta las barras. Los toques de 2, 3 y 4 dedos vienen apagados; si los quieres, enciéndelos en Ajustes.')}
    ${it(sv('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'), 'Candado', 'Está junto al número de página. Puesto, la hoja queda fija y solo responde el lápiz.')}
    ${it(sv('<path d="M3 12c2-6 3 6 5 0s3 6 5 0 3 6 5 0"/><path d="M4 19h16"/>'), 'Trazo más firme', 'Cada trazo se convierte en una curva limpia que quita el temblor y respeta las puntas de tus letras.')}
    ${it(sv('<path d="M4 7c1.500-2 2.500 2 4 0s2.500 2 4 0"/><path d="M4 17c5-5 9 3 16-2"/>'), 'Alisar lo ya escrito', 'En el menú ⋯ toca «Alisar la letra de esta página», o encierra una parte con el lazo y toca «Alisar».')}
    </ul><p class="gfoot">¿Escribes con la izquierda? Indícalo en Ajustes → Mano con la que escribes.</p>`, { footer: '<button class="btn primary" data-close>Entendido</button>' });
}
// ================================================================
//  Guardar en el iPad (Archivos) y abrir desde el iPad
// ================================================================
const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
// Empaqueta cuadernos con todo lo que usan (PDF, imágenes, fondos propios, audio)
async function packNotes(ids, kind = 'notes') {
  const docs = [], metas = [], pdfIds = new Set(), blobIds = new Set(), audioIds = new Set(), folderIds = new Set();
  for (const id of ids) {
    const d = await DB.get('docs', id); if (!d) continue;
    docs.push(d);
    const m = await DB.get('meta', id); if (m) metas.push(m);
    if (d.folder) folderIds.add(d.folder);
    for (const p of d.pages) {
      if (p.pdf) pdfIds.add(p.pdf.id);
      if (p.paper && p.paper.src) blobIds.add(p.paper.src);
      for (const it of p.items) if (it.type === 'img') blobIds.add(it.src);
    }
    for (const r of d.recs || []) audioIds.add(r.id);
  }
  if (kind === 'backup') for (const t of S.myTpl || []) blobIds.add(t.src);
  const grab = async (store, set) => { const out = []; for (const id of set) { const r = await DB.get(store, id); if (r) out.push(Object.assign({}, r, { buf: b64(r.buf) })); } return out; };
  return {
    app: 'trazo', v: 2, kind, at: Date.now(), docs, meta: metas,
    folders: (await DB.all('folders')).filter(f => kind === 'backup' || folderIds.has(f.id)),
    pdfs: await grab('pdfs', pdfIds), blobs: await grab('blobs', blobIds), audio: await grab('audio', audioIds),
    myTpl: kind === 'backup' ? (S.myTpl || []) : [],
  };
}
// Importa un archivo .trazo (un cuaderno, varios o un respaldo completo) sin borrar nada de lo que ya tienes
async function importPack(data) {
  if (!data || data.app !== 'trazo') throw new Error('El archivo no es de Trazo');
  const res = { added: 0, updated: 0, copies: 0, skipped: 0 };
  for (const s of ['pdfs', 'blobs', 'audio']) for (const r of data[s] || []) if (!(await DB.get(s, r.id))) await DB.put(s, Object.assign({}, r, { buf: unb64(r.buf) }));
  const folderMap = {}, existingF = await DB.all('folders');
  for (const f of data.folders || []) {
    const same = existingF.find(x => x.id === f.id) || existingF.find(x => x.name.toLowerCase() === f.name.toLowerCase());
    if (same) folderMap[f.id] = same.id; else { await DB.put('folders', f); folderMap[f.id] = f.id; }
  }
  const metaById = Object.fromEntries((data.meta || []).map(m => [m.id, m]));
  for (const d0 of data.docs || []) {
    const d = Object.assign({}, d0, { folder: d0.folder ? (folderMap[d0.folder] || null) : null });
    const cur = await DB.get('docs', d.id);
    let meta = Object.assign({}, metaById[d.id] || metaOf(d), { folder: d.folder });
    if (!cur) res.added++;
    else if (cur.updated === d.updated) { res.skipped++; continue; }
    else if (data.kind === 'backup' && d.updated > cur.updated) res.updated++;
    else if (data.kind === 'backup') { res.skipped++; continue; }
    else { // ya existe y es distinto: se importa como copia, no se pisa tu versión
      d.id = uid(); d.title = (d.title || 'Nota') + ' (del iPad)'; d.pages = d.pages.map(p => Object.assign({}, p, { id: uid() }));
      meta = Object.assign({}, meta, { id: d.id, title: d.title }); res.copies++;
    }
    await DB.put('docs', d); await DB.put('meta', Object.assign(meta, { count: d.pages.length }));
  }
  if (data.myTpl && data.myTpl.length) {
    const have = new Set((S.myTpl || []).map(t => t.src));
    S.myTpl = (S.myTpl || []).concat(data.myTpl.filter(t => !have.has(t.src))); saveS();
  }
  return res;
}
const packName = (label) => `${safeName(label)} ${new Date().toISOString().slice(0, 10)}.trazo`;
async function saveNotesToIpad(ids, label, kind = 'notes') {
  if (ED.note && ids.includes(ED.note.id)) { if (ED.text) commitText(); await saveNow(); }
  busy(kind === 'backup' ? 'Preparando todos tus cuadernos…' : 'Preparando el cuaderno…');
  try {
    const data = await packNotes(ids, kind);
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    busy(false);
    const ok = await deliver(blob, packName(label), { hint: true });
    if (ok && kind === 'backup') { S.lastBackup = Date.now(); saveS(); if (!ED.note) renderLibrary(); }
    if (ok) toast(kind === 'backup' ? 'Respaldo listo · elige "Guardar en Archivos" → En mi iPad' : 'Elige "Guardar en Archivos" → En mi iPad', 3500);
  } catch (e) { busy(false); console.error(e); toast('Error al preparar: ' + e.message); }
}
async function openFromIpad() {
  const inp = $('#fileBackup'); inp.value = '';
  const files = await new Promise(res => { inp.onchange = () => res([...(inp.files || [])]); inp.click(); });
  if (!files.length) return;
  busy('Abriendo desde el iPad…');
  const tot = { added: 0, updated: 0, copies: 0, skipped: 0 };
  let bad = 0;
  for (const f of files) {
    try {
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') { busy(false); await importPdfFile(f); tot.added++; continue; }
      if (isImg(f)) { await imageAsNote(f); tot.added++; continue; }
      const r = await importPack(JSON.parse(await f.text()));
      for (const k in tot) tot[k] += r[k];
    } catch (e) { console.error(e); bad++; }
  }
  busy(false);
  const parts = [];
  if (tot.added) parts.push(`${tot.added} nuevo${tot.added > 1 ? 's' : ''}`);
  if (tot.updated) parts.push(`${tot.updated} actualizado${tot.updated > 1 ? 's' : ''}`);
  if (tot.copies) parts.push(`${tot.copies} como copia`);
  if (tot.skipped) parts.push(`${tot.skipped} ya estaba${tot.skipped > 1 ? 'n' : ''}`);
  toast((parts.length ? 'Cuadernos: ' + parts.join(' · ') : 'Nada que importar') + (bad ? ` · ${bad} archivo(s) no válidos` : ''), 3500);
  renderLibrary();
}
function openBackup() {
  const last = S.lastBackup ? `Último respaldo completo: ${fmtDate(S.lastBackup)}` : 'Aún no has guardado un respaldo completo.';
  const w = modal('Guardar en el iPad', `
    <p style="margin-top:0">Tus cuadernos viven dentro de Trazo. Para tenerlos también como archivos en <b>Archivos → En mi iPad</b> (o iCloud Drive), guárdalos aquí. Cada archivo <b>.trazo</b> incluye páginas, PDF, imágenes y audios.</p>
    <div style="display:grid;gap:10px">
      <button class="btn primary" id="bAll" style="justify-content:center">Guardar todos los cuadernos</button>
      ${LIB.folder !== 'all' && LIB.folder !== 'none' ? '<button class="btn" id="bFolder" style="justify-content:center">Guardar los cuadernos de esta carpeta</button>' : ''}
      <button class="btn cyan" id="bImp" style="justify-content:center">Abrir desde el iPad (cuadernos, PDF o fotos)</button>
    </div>
    <p style="font-size:12px;color:var(--mut)">${last}<br>En el menú que aparece elige <b>Guardar en Archivos</b>, luego <b>En mi iPad</b> y la carpeta que quieras (puedes crear una llamada Trazo). Al abrir un archivo no se borra nada: lo que ya tienes se conserva y lo distinto entra como copia.</p>
    <p style="font-size:12px;color:var(--mut)"><b>Desde otra app:</b> el iPad no deja que una app web aparezca en «Abrir con». Haz esto: en la otra app toca Compartir → Guardar en Archivos, y aquí usa «Abrir desde el iPad». También puedes arrastrar el archivo a Trazo en Split View, o copiar una foto y usar «Pegar desde otra app» en el menú +.</p>`);
  $('#bAll', w).onclick = async () => { closeModal(); const ids = (await DB.all('meta')).map(m => m.id); if (!ids.length) { toast('Aún no hay cuadernos'); return; } saveNotesToIpad(ids, 'Trazo todos los cuadernos', 'backup'); };
  $('#bFolder', w)?.addEventListener('click', async () => {
    closeModal();
    const f = FOLDERS.find(x => x.id === LIB.folder);
    const ids = (await DB.all('meta')).filter(m => m.folder === LIB.folder).map(m => m.id);
    if (!ids.length) { toast('La carpeta está vacía'); return; }
    saveNotesToIpad(ids, 'Trazo ' + (f ? f.name : 'carpeta'));
  });
  $('#bImp', w).onclick = () => { closeModal(); openFromIpad(); };
}
// Aviso suave en la biblioteca si hace más de 7 días que no guardas un respaldo
function backupBanner(count) {
  const el = $('#bkBanner');
  const due = count > 0 && (!S.lastBackup || Date.now() - S.lastBackup > 7 * 864e5) && (S.bkSnooze || 0) < Date.now();
  el.classList.toggle('hidden', !due);
  if (!due) return;
  const days = S.lastBackup ? Math.floor((Date.now() - S.lastBackup) / 864e5) : null;
  el.innerHTML = `<svg class="i" viewBox="0 0 24 24"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v3h16v-3"/></svg><span>${days === null ? 'Aún no guardas tus cuadernos en el iPad.' : `Tu último respaldo fue hace ${days} días.`}</span><button class="btn primary" data-bk="save">Guardar en el iPad</button><button class="ib" data-bk="later" aria-label="Más tarde"><svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
}
$('#bkBanner').addEventListener('click', e => {
  const a = e.target.closest('[data-bk]')?.dataset.bk;
  if (a === 'save') openBackup();
  if (a === 'later') { S.bkSnooze = Date.now() + 3 * 864e5; saveS(); $('#bkBanner').classList.add('hidden'); }
});

// ================================================================
//  Inicio
// ================================================================
// ================================================================
//  IA: traducir PDF, resumir, transcribir letra, preguntar (Groq / Gemini)
// ================================================================
const AIS = { scope: 'page', task: null, res: null, busy: null, zone: null };
const fnv = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + s.length.toString(36); };
// Texto del PDF con su posición en unidades de página (para filtrar por zona)
async function pdfTextItems(page) {
  if (!page.pdf) return [];
  const doc = await getPdfDoc(page.pdf.id), pg = await doc.getPage(page.pdf.index + 1);
  const vp = pg.getViewport({ scale: page.w / pg.getViewport({ scale: 1 }).width });
  const tc = await pg.getTextContent();
  const out = [];
  for (const i of tc.items) {
    if (!('str' in i) || !i.str) continue;
    const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
    const h = (Math.hypot(i.transform[2], i.transform[3]) || 10) * vp.scale;
    out.push({ s: i.str, x, y: y - h, w: (i.width || 0) * vp.scale, h });
  }
  return out;
}
// Une los fragmentos en renglones y párrafos según su posición
function itemsToText(items) {
  let out = '', prev = null;
  for (const it of items) {
    if (prev) {
      const lh = Math.max(it.h, prev.h, 4);
      if (Math.abs(it.y - prev.y) > lh * 0.5) out += it.y - prev.y > lh * 1.9 || it.y < prev.y - lh * 3 ? '\n\n' : '\n';
      else if (!/\s$/.test(out) && !/^\s/.test(it.s) && it.x - (prev.x + prev.w) > lh * 0.12) out += ' ';
    }
    out += it.s;
    if (it.s.trim()) prev = it;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const inZone = (z, x, y) => (z.poly ? G.pointInPoly(x, y, z.poly) : x >= z.bb.x0 && x <= z.bb.x1 && y >= z.bb.y0 && y <= z.bb.y1);
async function pageTextFor(page, zone) {
  let items = await pdfTextItems(page).catch(() => []);
  if (zone) items = items.filter(i => inZone(zone, i.x + i.w / 2, i.y + i.h / 2));
  let text = itemsToText(items);
  const typed = page.items.filter(i => i.type === 'text' && i.text && (!zone || inZone(zone, i.x + i.w / 2, i.y + 6))).map(i => i.text).join('\n\n');
  if (typed) text = text ? text + '\n\n' + typed : typed;
  return text;
}
// Imagen JPEG de la página o zona para los modelos que leen imágenes (texto escaneado o escrito a mano)
async function pageImageFor(page, zone) {
  const maxW = 1600;
  const bb = zone ? zone.bb : { x0: 0, y0: 0, x1: page.w, y1: page.h };
  const zw = bb.x1 - bb.x0, zh = bb.y1 - bb.y0;
  const k = Math.min(maxW / zw, 2400 / zh, 4);
  const full = await renderPageToCanvas(page, page.w * k, { paper: pageDark(page) || !!page.pdf });
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(zw * k)); c.height = Math.max(1, Math.round(zh * k));
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(full, -bb.x0 * k, -bb.y0 * k);
  full.width = full.height = 0;
  const url = c.toDataURL('image/jpeg', 0.82); c.width = c.height = 0;
  return url;
}
async function cacheGet(key) { try { return await DB.get('ai', key); } catch (_) { return null; } }
async function cachePut(key, v) { try { await DB.put('ai', Object.assign({ id: key, at: Date.now() }, v)); } catch (_) {} }

function aiTargets() {
  const n = ED.note; if (!n) return [];
  if (AIS.scope === 'doc') return n.pages.map((p, i) => ({ page: p, i, zone: null }));
  const i = AIS.scope === 'zone' && AIS.zone ? n.pages.indexOf(AIS.zone.page) : currentPageIndex();
  return [{ page: n.pages[i], i, zone: AIS.scope === 'zone' ? AIS.zone : null }];
}
function aiBusy(msg) {
  const b = $('#aiBusy'); if (!b) return;
  if (!msg) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden'); $('.m', b).textContent = msg;
}
function aiShow(text, meta) {
  AIS.res = { text, meta };
  const r = $('#aiRes'); if (!r) return;
  r.classList.remove('hidden');
  $('.meta', r).textContent = meta || '';
  $('.txt', r).textContent = text;
}
const provLabel = r => r ? `${AI.PROVIDERS[r.prov]?.name || r.prov} · ${r.model}${r.fallback ? ' (respaldo)' : ''}${r.cached ? ' · guardada' : ''}` : '';
async function runAi(kind, extra = {}) {
  const c = AI.cfg();
  if (!AI.ready(c)) { openAiSettings(); toast('Pega primero una clave de Gemini o Groq'); return; }
  if (AIS.busy) AIS.busy.abort();
  const ctl = AIS.busy = new AbortController();
  const targets = aiTargets();
  const to = S.aiLang || 'es';
  try {
    if (kind === 'translate') {
      const out = []; let last = null, usedVision = false;
      for (let t = 0; t < targets.length; t++) {
        const { page, i, zone } = targets[t];
        aiBusy(targets.length > 1 ? `Traduciendo página ${t + 1} de ${targets.length}…` : 'Traduciendo…');
        let text = await pageTextFor(page, zone);
        let r;
        if (text.trim().length >= 3) {
          const key = 'tr|' + to + '|' + fnv(text);
          const hit = await cacheGet(key);
          if (hit) r = { text: hit.text, prov: hit.prov, model: hit.model, cached: true };
          else {
            r = await AI.translate(text, { to, signal: ctl.signal, cfg: c, onProgress: (a, b) => b > 1 && aiBusy(`Traduciendo página ${t + 1}… parte ${Math.min(a + 1, b)}/${b}`) });
            await cachePut(key, { text: r.text, prov: r.prov, model: r.model });
          }
        } else if (targets.length === 1 || extra.vision) {
          // página escaneada o escrita a mano: se envía la imagen
          aiBusy('La página no tiene texto seleccionable: leyendo la imagen…');
          usedVision = true;
          r = await AI.ask({ cfg: c, signal: ctl.signal, images: [await pageImageFor(page, zone)], system: AI.SYS_OCR,
            prompt: `Lee el texto de la imagen y tradúcelo al ${AI.langName(to).toLowerCase()}. Devuelve solo la traducción.` });
        } else continue;
        last = r;
        out.push(targets.length > 1 ? `— Página ${i + 1} —\n${r.text}` : r.text);
        if (ctl.signal.aborted) break;
      }
      if (!out.length) { aiShow('No encontré texto en el documento. Si es un PDF escaneado, traduce página por página: Trazo leerá la imagen.', ''); return; }
      aiShow(out.join('\n\n'), `Traducción al ${AI.langName(to).toLowerCase()} · ${provLabel(last)}${usedVision ? ' · leída de la imagen' : ''}`);
      return;
    }
    if (kind === 'ocr') {
      const { page, zone } = targets[0];
      aiBusy('Leyendo tu letra…');
      const r = await AI.ask({ cfg: c, signal: ctl.signal, images: [await pageImageFor(page, zone)], system: AI.SYS_OCR, prompt: 'Transcribe el texto de esta imagen.' });
      aiShow(r.text, 'Transcripción · ' + provLabel(r));
      return;
    }
    // resumir, ideas clave, explicar, preguntas, o pregunta libre
    aiBusy('Leyendo el contenido…');
    let text = '';
    for (const { page, i, zone } of targets) { const t = await pageTextFor(page, zone); if (t.trim()) text += (targets.length > 1 ? `\n\n[Página ${i + 1}]\n` : '') + t; }
    const task = AI.TASKS[kind];
    const sys = kind === 'ask' ? AI.SYS_ASK : task.sys;
    const q = kind === 'ask' ? `Pregunta: ${extra.q}\n\nContenido:\n` : '';
    let r;
    aiBusy(task ? `${task.label}…` : 'Pensando…');
    if (text.trim().length >= 3) {
      if (text.length > 60000) text = text.slice(0, 60000) + '\n[…texto recortado…]';
      r = await AI.ask({ cfg: c, signal: ctl.signal, system: sys, prompt: q + text });
    } else {
      const { page, zone } = targets[0];
      r = await AI.ask({ cfg: c, signal: ctl.signal, system: sys, images: [await pageImageFor(page, zone)], prompt: kind === 'ask' ? `Pregunta: ${extra.q}\nResponde a partir de la imagen.` : 'El contenido está en la imagen.' });
    }
    aiShow(r.text, (task ? task.label : 'Respuesta') + ' · ' + provLabel(r));
  } catch (e) {
    if (e.name === 'AbortError') { aiShow('Cancelado.', ''); return; }
    console.warn(e);
    aiShow(AI.tip(e), 'No se pudo completar');
  } finally { if (AIS.busy === ctl) AIS.busy = null; aiBusy(false); }
}
function closeAiPanel() {
  if (AIS.busy) AIS.busy.abort();
  const was = $('#aiPanel'); if (!was) return;
  was.remove(); $('#editor').classList.remove('ai-open');
  if (innerWidth >= 900) setTimeout(relayoutKeep, 0);
}
function openAiPanel(scope) {
  if (scope) AIS.scope = scope;
  if (AIS.scope === 'zone' && !AIS.zone) AIS.scope = 'page';
  let w = $('#aiPanel');
  const c = AI.cfg();
  const wasOpen = !!w;
  if (!w) { w = document.createElement('aside'); w.id = 'aiPanel'; $('#editor').append(w); }
  $('#editor').classList.add('ai-open');
  if (!wasOpen && innerWidth >= 900) setTimeout(relayoutKeep, 0);
  const hasPdf = ED.note && ED.note.pages.some(p => p.pdf);
  w.innerHTML = `<header><span class="ait">${AI_ICON}IA</span><span class="aip">${AI.ready(c) ? esc(AI.PROVIDERS[c.prov].name + ' · ' + AI.modelOf(c, c.prov, false)) : 'Sin clave'}</span>
      <button class="ib" id="aiCfg" aria-label="Ajustes de IA"><svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></svg></button>
      <button class="ib" id="aiX" aria-label="Cerrar"><svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>
    <div class="aib">
      ${AI.ready(c) ? '' : `<div class="aiwarn">Para usar la IA pega una clave gratuita de Gemini o Groq. <button class="btn primary" id="aiSetup">Configurar</button></div>`}
      <div class="seg" id="aiScope">${[['page', 'Esta página'], ['zone', 'Zona'], ['doc', 'Todo']].map(([k, l]) => `<button data-sc="${k}" class="${AIS.scope === k ? 'on' : ''}" ${k === 'zone' && !AIS.zone ? 'disabled' : ''}>${l}</button>`).join('')}</div>
      <div class="aihint">${AIS.zone ? 'Zona marcada con el lazo.' : 'Para una zona: encierra el texto con el lazo.'}</div>
      <div class="row airow"><label>Traducir a</label><select id="aiLang">${AI.LANGS.map(([k, l]) => `<option value="${k}" ${S.aiLang === k ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="btn primary" data-ai="translate">Traducir</button></div>
      ${hasPdf ? `<button class="btn cyan aiover" data-ai="overlay">${TRO.on ? 'Quitar la traducción del PDF' : 'Ver la traducción encima del PDF'}</button>` : ''}
      <div class="aichips">${Object.entries(AI.TASKS).map(([k, t]) => `<button class="chip" data-ai="${k}">${t.label}</button>`).join('')}<button class="chip" data-ai="ocr">Transcribir letra</button></div>
      <div class="aiask"><textarea id="aiQ" rows="2" placeholder="${hasPdf ? 'Pregunta sobre el PDF…' : 'Pregunta sobre esta nota…'}"></textarea><button class="btn" data-ai="ask">Preguntar</button></div>
      <div id="aiBusy" class="hidden"><div class="spin"></div><span class="m"></span><button class="btn" id="aiStop">Detener</button></div>
      <div id="aiRes" class="${AIS.res ? '' : 'hidden'}"><div class="meta"></div><div class="txt" tabindex="0"></div>
        <div class="row aiact"><button class="btn" data-ra="copy">Copiar</button><button class="btn" data-ra="insert">Insertar en la página</button><button class="btn" data-ra="note">Nueva nota</button></div></div>
      <p class="aipriv">Lo que envías a la IA sale del iPad hacia ${esc(AI.PROVIDERS[c.prov].name)}. Las traducciones se guardan aquí para no volver a pagarlas.</p>
    </div>`;
  if (AIS.res) aiShow(AIS.res.text, AIS.res.meta);
  $('#aiX', w).onclick = closeAiPanel;
  $('#aiCfg', w).onclick = () => openAiSettings();
  $('#aiSetup', w)?.addEventListener('click', () => openAiSettings());
  $('#aiStop', w).onclick = () => AIS.busy && AIS.busy.abort();
  $('#aiLang', w).onchange = e => { S.aiLang = e.target.value; saveS(); };
  $('#aiScope', w).addEventListener('click', e => { const b = e.target.closest('[data-sc]'); if (!b || b.disabled) return; AIS.scope = b.dataset.sc; $$('#aiScope button', w).forEach(x => x.classList.toggle('on', x === b)); });
  w.addEventListener('click', e => {
    const a = e.target.closest('[data-ai]')?.dataset.ai;
    if (a === 'overlay') { TRO.on ? stopTrOverlay() : startTrOverlay(); return; }
    if (a) { if (a === 'ask') { const q = $('#aiQ', w).value.trim(); if (!q) { $('#aiQ', w).focus(); return; } runAi('ask', { q }); } else runAi(a); return; }
    const ra = e.target.closest('[data-ra]')?.dataset.ra; if (!ra || !AIS.res) return;
    if (ra === 'copy') navigator.clipboard?.writeText(AIS.res.text).then(() => toast('Copiado'), () => toast('No se pudo copiar'));
    if (ra === 'insert') insertAiText(AIS.res.text);
    if (ra === 'note') noteFromText(AIS.res.text);
  });
}
const AI_ICON = '<svg class="i" viewBox="0 0 24 24"><path d="M12 3l1.6 4.6L18 9.2l-4.4 1.6L12 15.4l-1.6-4.6L6 9.2l4.4-1.6z"/><path d="M18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg>';
// Inserta el resultado como cuadro de texto en la zona marcada o en lo visible de la página
function insertAiText(text) {
  const n = ED.note; if (!n) return;
  if (text.length > 2600) { toast('Es un texto largo: lo pongo en una nota nueva', 2600); noteFromText(text); return; }
  const z = AIS.scope === 'zone' && AIS.zone ? AIS.zone : null;
  const page = z ? z.page : n.pages[currentPageIndex()], el = ED.els.get(page.id);
  let x = page.w * 0.08, y = page.h * 0.08, w = page.w * 0.84;
  if (z) { x = z.bb.x0; w = Math.max(160, z.bb.x1 - z.bb.x0); y = Math.min(page.h - 40, z.bb.y1 + 8); if (x + w > page.w - 8) x = Math.max(8, page.w - 8 - w); }
  else if (el) { const sr = scroller.getBoundingClientRect(), r = el.getBoundingClientRect(); y = clamp((sr.top - r.top) / el._ppu + 24, 8, page.h - 60); }
  const it = { id: uid(), type: 'text', x: r2(x), y: r2(y), w: r2(w), fs: 11, c: '#1d4ed8', text };
  const before = page.items;
  page.items = [...page.items, it];
  pushUndo(pageEntry(page, { s: page.strokes, i: before }));
  refreshPage(page); changed();
  toast('Texto insertado (con el lazo puedes moverlo)');
}
async function noteFromText(text) {
  if (!ED.note) return;
  const src = ED.note.title, [W, H] = TP.dimsOf('letter', false);
  const per = 2600, pages = [];
  let cur = '';
  for (const para of text.split(/\n{2,}/)) {
    if ((cur + '\n\n' + para).length > per && cur) { pages.push(cur); cur = para; } else cur = cur ? cur + '\n\n' + para : para;
  }
  if (cur) pages.push(cur);
  const n = { id: uid(), title: `${src} (IA)`, folder: ED.note.folder || null, created: Date.now(), updated: Date.now(), recs: [],
    pages: pages.map(t => { const p = blankPage({ t: 'blank', c: '#ffffff' }, [W, H]); p.items.push({ id: uid(), type: 'text', x: 48, y: 48, w: W - 96, fs: 11, c: '#111827', text: t }); return p; }) };
  await DB.put('docs', n); await DB.put('meta', metaOf(n));
  toast(`Nota «${n.title}» creada en la biblioteca`, 3200, { label: 'Abrir', fn: async () => { await closeNote(); openNote(n.id); } });
}
// ---------- Traducción encima del PDF ----------
// Cada párrafo del PDF se tapa con su traducción, en el mismo lugar y con la letra ajustada al espacio.
// La tinta queda encima: tus anotaciones se siguen viendo. Se traduce solo lo que abres (ahorra cuota).
const TRO = { on: false, show: true, to: 'es', pages: new Map(), q: [], running: false, ctl: null, meta: null };
const BULLET = /^([•▪●◦‣\-–]|\(?\d{1,3}[.)]|[a-z][.)])\s/;
// Agrupa los fragmentos del PDF en renglones, columnas y párrafos con su caja en unidades de página
function blocksFromItems(raw) {
  const items = raw.filter(i => i.s.trim() && i.h > 0.5).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    const cy = it.y + it.h / 2;
    let ln = null;
    for (let j = lines.length - 1; j >= Math.max(0, lines.length - 6); j--) { const l = lines[j]; if (Math.abs(l.cy - cy) < Math.max(l.h, it.h) * 0.45) { ln = l; break; } }
    if (ln) { ln.items.push(it); ln.h = Math.max(ln.h, it.h); } else lines.push({ cy, h: it.h, items: [it] });
  }
  const segs = [];
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const it of l.items) {
      const gap = cur ? it.x - cur.x1 : 0;
      if (!cur || gap > Math.max(cur.h, it.h) * 2.2) { cur = { x0: it.x, x1: it.x + it.w, y0: it.y, y1: it.y + it.h, h: it.h, text: it.s }; segs.push(cur); continue; }
      if (gap > it.h * 0.12 && !/\s$/.test(cur.text) && !/^\s/.test(it.s)) cur.text += ' ';
      cur.text += it.s; cur.x1 = Math.max(cur.x1, it.x + it.w); cur.y0 = Math.min(cur.y0, it.y); cur.y1 = Math.max(cur.y1, it.y + it.h); cur.h = Math.max(cur.h, it.h);
    }
  }
  segs.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const blocks = [];
  for (const s of segs) {
    s.text = s.text.replace(/\s+/g, ' ').trim();
    if (!s.text) continue;
    const b = BULLET.test(s.text) ? null : blocks.find(b => !b.closed && s.y0 - b.y1 < b.h * 0.9 && s.y0 > b.y0 && s.x0 < b.x1 && s.x1 > b.x0 && Math.max(s.h, b.h) / Math.min(s.h, b.h) < 1.35);
    if (b) {
      b.text = /[a-záéíóúñ]-$/i.test(b.text) && /^[a-záéíóúñ]/.test(s.text) ? b.text.slice(0, -1) + s.text : b.text + ' ' + s.text;
      b.x0 = Math.min(b.x0, s.x0); b.x1 = Math.max(b.x1, s.x1); b.y1 = s.y1; b.n++;
    } else {
      // un párrafo nuevo cierra los que quedaron arriba en la misma columna
      for (const o of blocks) if (!o.closed && s.x0 < o.x1 && s.x1 > o.x0 && s.y0 > o.y1) o.closed = true;
      blocks.push({ x0: s.x0, x1: s.x1, y0: s.y0, y1: s.y1, h: s.h, text: s.text, n: 1 });
    }
  }
  return blocks.filter(b => /\p{L}{2}/u.test(b.text)).map((b, i) => ({ i, x0: r2(b.x0), y0: r2(b.y0), x1: r2(b.x1), y1: r2(b.y1 + b.h * 0.22), fs: r2(b.h), text: b.text }));
}
function trStatus() {
  const pill = $('#trPill'); if (!pill) return;
  if (!TRO.on) { pill.classList.add('hidden'); return; }
  pill.classList.remove('hidden');
  const page = ED.note && ED.note.pages[currentPageIndex()], st = page && TRO.pages.get(page.id);
  const busy = [...TRO.pages.values()].find(s => s.status === 'busy');
  let msg = '';
  if (busy) msg = `Traduciendo página ${ED.note.pages.findIndex(p => TRO.pages.get(p.id) === busy) + 1}…`;
  else if (page && !page.pdf) msg = 'Esta página no es del PDF';
  else if (st && st.status === 'empty') msg = 'Sin texto seleccionable (escaneada)';
  else if (st && st.status === 'error') msg = st.err;
  else if (st && st.status === 'fixed') msg = 'Traducción fijada en la nota';
  $('.trm', pill).textContent = msg;
  $('.trm', pill).classList.toggle('hidden', !msg);
  $$('[data-tv]', pill).forEach(b => b.classList.toggle('on', (b.dataset.tv === 'tr') === TRO.show));
  $('[data-tv="tr"]', pill).textContent = AI.langName(TRO.to);
  $('[data-tp="fix"]', pill).disabled = !(st && st.status === 'done');
}
function trEnqueue(page, front = false) {
  if (!TRO.on || !page || !page.pdf) return;
  const st = TRO.pages.get(page.id);
  if (st && st.status !== 'error') return;
  TRO.pages.set(page.id, { status: 'queued' });
  if (front) TRO.q.unshift(page); else TRO.q.push(page);
  trPump();
}
async function trPump() {
  if (TRO.running) return;
  TRO.running = true;
  const c = AI.cfg(), to = TRO.to, ctl = TRO.ctl;
  while (TRO.on && TRO.q.length && TRO.ctl === ctl) {
    const page = TRO.q.shift(), st = TRO.pages.get(page.id);
    if (!st || st.status !== 'queued') continue;
    st.status = 'busy'; trStatus();
    try {
      const blocks = blocksFromItems(await pdfTextItems(page));
      if (!blocks.length) { st.status = 'empty'; trStatus(); continue; }
      const need = [];
      for (const b of blocks) { const hit = await cacheGet('tb|' + to + '|' + fnv(b.text)); if (hit) b.tr = hit.text; else need.push(b); }
      if (need.length) {
        const r = await AI.translateSegments(need.map(b => b.text), { to, signal: ctl.signal, cfg: c });
        need.forEach((b, k) => { b.tr = r.texts[k]; if (b.tr) cachePut('tb|' + to + '|' + fnv(b.text), { text: b.tr, prov: r.prov, model: r.model }); });
        TRO.meta = r;
      }
      if (TRO.ctl !== ctl) break;
      st.blocks = blocks; st.status = 'done';
      const el = ED.els.get(page.id); if (el && el._mounted) renderTrOverlay(el);
    } catch (e) {
      if (e.name === 'AbortError') break;
      console.warn(e);
      st.status = 'error'; st.err = AI.tip(e);
      toast(st.err, 4000);
      TRO.q = []; // no insistir: el siguiente desplazamiento vuelve a intentarlo
    }
    trStatus();
  }
  TRO.running = false; trStatus();
}
// Ajusta la letra de cada bloque para que la traducción quepa en la caja del original
function fitBlock(d, b, ppu) {
  const H = (b.y1 - b.y0 + 4) * ppu + 0.5;
  let lo = Math.max(3, b.fs * 0.35), hi = b.fs * 1.08;
  d.style.setProperty('--fs', hi);
  if (d.scrollHeight <= H) return hi;
  for (let k = 0; k < 7; k++) { const m = (lo + hi) / 2; d.style.setProperty('--fs', m); if (d.scrollHeight <= H) lo = m; else hi = m; }
  d.style.setProperty('--fs', lo);
  return r2(lo);
}
function renderTrOverlay(el) {
  const page = el._page, st = TRO.pages.get(page.id);
  const want = TRO.on && TRO.show && el._mounted && st && st.status === 'done';
  if (!want) { if (el._trov) { el._trov.remove(); el._trov = null; } return; }
  let ov = el._trov;
  if (!ov) { ov = el._trov = document.createElement('div'); ov.className = 'trov'; el.insertBefore(ov, $('.items', el)); }
  ov.innerHTML = st.blocks.filter(b => b.tr).map(b => `<div class="trb" style="--x:${b.x0 - 2};--y:${b.y0 - 2};--w:${b.x1 - b.x0 + 4};--h:${b.y1 - b.y0 + 4};--fs:${b.fit || b.fs}">${esc(b.tr)}</div>`).join('');
  const ppu = el._ppu;
  [...ov.children].forEach((d, k) => { const b = st.blocks.filter(x => x.tr)[k]; if (!b.fit) b.fit = fitBlock(d, b, ppu); });
}
function trRefreshAll() { for (const el of ED.els.values()) if (el._mounted) renderTrOverlay(el); trStatus(); }
function startTrOverlay() {
  const c = AI.cfg();
  if (!AI.ready(c)) { openAiSettings(); toast('Pega primero una clave de Gemini o Groq'); return; }
  if (!ED.note || !ED.note.pages.some(p => p.pdf)) { toast('Esta nota no tiene páginas de PDF'); return; }
  if (TRO.to !== (S.aiLang || 'es')) TRO.pages.clear();
  TRO.ctl && TRO.ctl.abort();
  Object.assign(TRO, { on: true, show: true, to: S.aiLang || 'es', q: [], ctl: new AbortController(), running: false });
  for (const [, st] of TRO.pages) if (st.status === 'queued' || st.status === 'busy' || st.status === 'error') st.status = 'error';
  closeAiPanel();
  const cur = ED.note.pages[currentPageIndex()];
  trEnqueue(cur, true);
  for (const el of ED.els.values()) if (el._mounted) trEnqueue(el._page);
  trRefreshAll();
}
function stopTrOverlay(keep = true) {
  TRO.ctl && TRO.ctl.abort();
  TRO.on = false; TRO.q = []; TRO.running = false;
  if (!keep) TRO.pages.clear();
  else for (const st of TRO.pages.values()) if (st.status !== 'done' && st.status !== 'fixed' && st.status !== 'empty') st.status = 'error';
  trRefreshAll();
}
// Fija la traducción de la página: cada bloque pasa a ser un cuadro de texto con fondo blanco (se exporta al PDF)
function fixTrPage() {
  const page = ED.note.pages[currentPageIndex()], st = TRO.pages.get(page.id);
  if (!st || st.status !== 'done') return;
  const before = page.items;
  const add = st.blocks.filter(b => b.tr).map(b => ({ id: uid(), type: 'text', x: r2(b.x0 - 2), y: r2(b.y0 - 2), w: r2(b.x1 - b.x0 + 4), fs: b.fit || b.fs, c: '#111111', text: b.tr, bg: '#ffffff', bh: r2(b.y1 - b.y0 + 4), tr: 1 }));
  page.items = [...page.items, ...add];
  pushUndo(pageEntry(page, { s: page.strokes, i: before }));
  st.status = 'fixed';
  const el = ED.els.get(page.id); if (el) renderTrOverlay(el);
  refreshPage(page); changed(); trStatus();
  toast(`Traducción fijada: ${add.length} cuadros de texto. Al exportar el PDF sale traducido.`, 3600);
}
$('#trPill').addEventListener('click', e => {
  const tv = e.target.closest('[data-tv]')?.dataset.tv;
  if (tv) { TRO.show = tv === 'tr'; trRefreshAll(); return; }
  const tp = e.target.closest('[data-tp]')?.dataset.tp;
  if (tp === 'fix') fixTrPage();
  if (tp === 'x') stopTrOverlay();
});
// ---------- Zona con el lazo ----------
function setAiZone(el, poly, bb) {
  clearAiZone();
  const page = el._page;
  AIS.zone = { el, page, poly, bb };
  const box = document.createElement('div'); box.className = 'zonebox';
  const menu = document.createElement('div'); menu.className = 'selmenu zonemenu';
  menu.innerHTML = `<button data-za="translate">${AI_ICON} Traducir zona</button><button data-za="explain">Explicar</button><button data-za="panel">Más IA</button><button data-za="x" aria-label="Quitar zona">✕</button>`;
  menu.addEventListener('click', e => {
    const a = e.target.closest('[data-za]')?.dataset.za; if (!a) return;
    if (a === 'x') { clearAiZone(); return; }
    openAiPanel('zone');
    if (a !== 'panel') runAi(a);
  });
  el.append(box, menu);
  AIS.zone.box = box; AIS.zone.menu = menu;
  positionZone();
}
function positionZone() {
  const z = AIS.zone; if (!z || !z.box) return;
  const ppu = z.el._ppu, b = z.bb;
  Object.assign(z.box.style, { left: b.x0 * ppu + 'px', top: b.y0 * ppu + 'px', width: (b.x1 - b.x0) * ppu + 'px', height: (b.y1 - b.y0) * ppu + 'px' });
  const half = Math.min(z.menu.offsetWidth / 2 || 140, z.el.clientWidth / 2), my = b.y0 * ppu - 52;
  Object.assign(z.menu.style, { left: clamp((b.x0 + b.x1) / 2 * ppu, half + 4, z.el.clientWidth - half - 4) + 'px', top: (my < 4 ? b.y1 * ppu + 12 : my) + 'px' });
}
function clearAiZone() {
  const z = AIS.zone; if (!z) return;
  z.box && z.box.remove(); z.menu && z.menu.remove();
  AIS.zone = null;
  if (AIS.scope === 'zone') AIS.scope = 'page';
  const sc = $('#aiScope'); if (sc) { $$('button', sc).forEach(b => { b.classList.toggle('on', b.dataset.sc === AIS.scope); if (b.dataset.sc === 'zone') b.disabled = true; }); }
}
// ---------- Ajustes de IA ----------
function openAiSettings() {
  const c = AI.cfg();
  const opts = (list, cur) => { const ids = list.map(m => m[0]); return list.map(([id, l]) => `<option value="${esc(id)}" ${id === cur ? 'selected' : ''}>${esc(l)}</option>`).join('') + (cur && !ids.includes(cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '') + '<option value="__other">Otro modelo…</option>'; };
  const keyRow = (id, p, v) => `<div class="aikey"><input class="field" id="${id}" type="password" autocomplete="off" spellcheck="false" placeholder="${AI.PROVIDERS[p].keyHint}" value="${esc(v)}"><button class="btn" data-eye="${id}" aria-label="Mostrar">👁</button></div>`;
  const w = modal('Ajustes de IA', `
    <div class="ph">Proveedor principal</div>
    <div class="seg" id="apv">${['gemini', 'groq'].map(p => `<button data-p="${p}" class="${c.prov === p ? 'on' : ''}">${AI.PROVIDERS[p].name}</button>`).join('')}</div>
    <div class="ph">Gemini (Google)</div>
    ${keyRow('agk', 'gemini', c.gk)}
    <div class="row"><label>Modelo</label><select id="agm">${opts(AI.PROVIDERS.gemini.models, c.gm)}</select></div>
    <div class="row"><button class="btn" data-test="gemini">Probar</button><button class="btn" data-load="gemini">Cargar modelos</button><a class="btn" href="${AI.PROVIDERS.gemini.keyUrl}" target="_blank" rel="noopener">Clave gratis</a></div>
    <div class="ph">Groq</div>
    ${keyRow('aqk', 'groq', c.qk)}
    <div class="row"><label>Modelo de texto</label><select id="aqm">${opts(AI.PROVIDERS.groq.models, c.qm)}</select></div>
    <div class="row"><label>Para imágenes</label><select id="aqv">${opts(AI.PROVIDERS.groq.vision, c.qv)}</select></div>
    <div class="row"><button class="btn" data-test="groq">Probar</button><button class="btn" data-load="groq">Cargar modelos</button><a class="btn" href="${AI.PROVIDERS.groq.keyUrl}" target="_blank" rel="noopener">Clave gratis</a></div>
    <div class="tog"><div class="tl">Usar el otro proveedor si uno falla<small>Si llegas al límite gratuito o la red bloquea a uno, Trazo prueba con el otro</small></div><input type="checkbox" class="sw-t" id="afb" ${c.fallback ? 'checked' : ''}></div>
    <div id="aMsg" class="aimsg"></div>
    <p style="font-size:12px;color:var(--mut)">Las claves se guardan solo en este iPad. Recomendado: Gemini 3.8 Flash para traducir y leer letra (lee imágenes); Groq GPT-OSS 120B cuando quieras respuestas muy rápidas de texto.</p>`,
    { footer: '<button class="btn primary" data-close>Listo</button>' });
  const msg = (t, bad) => { const m = $('#aMsg', w); m.textContent = t; m.style.color = bad ? '#fca5a5' : '#86efac'; };
  const read = () => {
    const cc = AI.cfg();
    cc.gk = AI.cleanKey($('#agk', w).value); cc.qk = AI.cleanKey($('#aqk', w).value);
    for (const [id, key] of [['agm', 'gm'], ['aqm', 'qm'], ['aqv', 'qv']]) { const v = $('#' + id, w).value; if (v && v !== '__other') cc[key] = v; }
    cc.fallback = $('#afb', w).checked;
    const on = $('#apv .on', w); if (on) cc.prov = on.dataset.p;
    AI.saveCfg(cc); return cc;
  };
  w.addEventListener('input', read); w.addEventListener('change', async e => {
    if (e.target.tagName === 'SELECT' && e.target.value === '__other') {
      const v = await promptDlg('ID exacto del modelo', '', 'Usar');
      if (!v) { read(); return; }
      openAiSettingsWith(e.target.id, v); return;
    }
    read();
  });
  w._onClose = () => { read(); if ($('#aiPanel')) openAiPanel(); };
  w.addEventListener('click', async e => {
    const eye = e.target.closest('[data-eye]'); if (eye) { const i = $('#' + eye.dataset.eye, w); i.type = i.type === 'password' ? 'text' : 'password'; return; }
    const pv = e.target.closest('[data-p]'); if (pv) { $$('#apv button', w).forEach(b => b.classList.toggle('on', b === pv)); read(); return; }
    const tp = e.target.closest('[data-test]')?.dataset.test;
    if (tp) {
      const cc = read(); if (!AI.hasKey(cc, tp)) { msg('Pega primero la clave de ' + AI.PROVIDERS[tp].name, true); return; }
      msg('Probando…');
      try { const r = await AI.test(cc, tp); msg(`${AI.PROVIDERS[tp].name} responde bien (${r.model}).`); }
      catch (er) { msg(AI.tip(er), true); }
      return;
    }
    const lp = e.target.closest('[data-load]')?.dataset.load;
    if (lp) {
      const cc = read(); if (!AI.hasKey(cc, lp)) { msg('Pega primero la clave de ' + AI.PROVIDERS[lp].name, true); return; }
      msg('Cargando modelos…');
      try {
        const ids = await AI.listModels(cc, lp);
        const sel = lp === 'gemini' ? ['agm'] : ['aqm', 'aqv'];
        for (const sid of sel) {
          const s = $('#' + sid, w), cur = s.value, cur0 = lp === 'gemini' ? AI.PROVIDERS.gemini.models : sid === 'aqm' ? AI.PROVIDERS.groq.models : AI.PROVIDERS.groq.vision;
          const known = new Set(cur0.map(m => m[0]));
          s.innerHTML = cur0.filter(m => ids.includes(m[0])).map(([id, l]) => `<option value="${esc(id)}">${esc(l)}</option>`).join('') +
            ids.filter(id => !known.has(id)).map(id => `<option value="${esc(id)}">${esc(id)}</option>`).join('') + '<option value="__other">Otro modelo…</option>';
          s.value = ids.includes(cur) ? cur : s.options[0].value;
        }
        read(); msg(`${ids.length} modelos disponibles con tu clave.`);
      } catch (er) { msg(AI.tip(er), true); }
    }
  });
}
function openAiSettingsWith(selId, v) {
  const c = AI.cfg(); c[{ agm: 'gm', aqm: 'qm', aqv: 'qv' }[selId]] = v.trim(); AI.saveCfg(c);
  closeModal(); openAiSettings();
}

(async function init() {
  await DB.open();
  try { if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) navigator.storage.persist(); } catch (_) {}
  await renderLibrary();
  if (localStorage.getItem('trazo.news') !== '8.1') { localStorage.setItem('trazo.news', '8.1'); if (LIB.metas.length) openNews(); }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__trazo = { DB, ED, S, T, G, GS, outlineOf, buildPdf, renderPageToCanvas, openNote, setTool, undo, redo, get curTool() { return curTool; }, get P() { return P; }, zoomAt, AI, AIS, runAi, openAiPanel, setAiZone, pageTextFor, TRO, blocksFromItems, pdfTextItems, startTrOverlay, stopTrOverlay, fixTrPage, itemsToText, renderInkRect, get PERF() { return PERF; }, get pdfOpen() { return pdfDocs.size; }, get imgsOpen() { return IMGS.size; }, changed, setPerf, clearAiZone, noteFromText, ZW, openZoomWin, closeZoomWin, zwAdvance, zwNewLine, zwView, setLock, smoothStrokes, palmScore, TC, SPRING, liveTip, bbOf, applyTheme };
})();
