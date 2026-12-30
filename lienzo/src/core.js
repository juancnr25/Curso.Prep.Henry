// Lienzo · núcleo compartido: memoria, IndexedDB, color, modales, archivos, vibración.
import { clamp, hex2rgb, rgb2hex, rgb2hsv, hsv2rgb } from './imgproc.js';
export { clamp, hex2rgb, rgb2hex };

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}
export const icon = (id, cls = '') => `<svg class="i ${cls}"><use href="#i-${id}"/></svg>`;

/* ===== Presupuesto de memoria (iPad mini 5: A12, 3 GB) =====
   Safari limita la memoria total de <canvas> por pestaña y iOS cierra la app si el
   proceso crece mucho. Llevamos la cuenta de cada canvas grande y del historial. */
export const MB = 1048576;
export const MEM = {
  canvasBudget: 300 * MB,   // tope total de canvas que nos permitimos
  layerBudget: 200 * MB,    // capas + lienzo auxiliar del editor
  undoBudget: 80 * MB,      // historial (ImageData en memoria JS, no canvas)
  maxPixels: 6.3e6,         // documento máximo ≈ 2900×2175 (foto de 8 MP se reduce)
  maxSide: 4096,            // límite de Safari por lado
  maxDpr: 2,
};
const registry = new Map();
export function mkCanvas(w, hgt, tag = 'tmp') {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hgt));
  registry.set(c, tag);
  return c;
}
// Safari libera el respaldo de un canvas al dejarlo en 0×0; si no, lo retiene hasta el GC
export function freeCanvas(c) { if (!c) return; c.width = 0; c.height = 0; registry.delete(c); }
export function canvasBytes(tag) { let b = 0; for (const [c, t] of registry) if (!tag || t === tag) b += c.width * c.height * 4; return b; }
export const memHooks = [];  // otros módulos añaden bytes (historial)
export function memUsed() { return canvasBytes() + memHooks.reduce((s, f) => s + f(), 0); }
export const ctx2d = (c, o) => c.getContext('2d', o);

/* ===== Ajustes ===== */
const SKEY = 'lienzo.settings.v1';
export const settings = Object.assign({
  haptics: true, pencil: 'auto', penSeen: false, recent: ['#111111', '#1f3a93', '#f59e0b', '#06b6d4', '#ef4444', '#ffffff'], saved: [],
  tools: {}, sig: {}, anim: {}, taps: true, hand: 'right', surround: '#19191a', timelapse: true,
}, safeJSON(localStorage.getItem(SKEY)));
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
let saveT;
export function saveSettings() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch {} }, 250); }
export function pushRecent(hex) {
  hex = hex.toLowerCase();
  settings.recent = [hex, ...settings.recent.filter((c) => c !== hex)].slice(0, 12);
  saveSettings();
}
// ¿los dedos solo mueven el lienzo? (al detectar el Apple Pencil, en modo automático)
export const fingersNavigate = () => settings.pencil === 'on' || (settings.pencil === 'auto' && settings.penSeen);
export function notePen() {
  if (settings.penSeen) return;
  settings.penSeen = true; saveSettings();
  if (settings.pencil === 'auto') toast('Apple Pencil detectado: ahora los dedos mueven y hacen zoom');
}

/* ===== Vibración (no-op en Safari iOS, útil en Android) ===== */
export function haptic(ms = 8) { if (settings.haptics && navigator.vibrate) try { navigator.vibrate(ms); } catch {} }
document.addEventListener('pointerdown', (e) => { if (e.target.closest?.('button,.sl,.vs,select,label.tg')) haptic(6); }, { passive: true });
document.addEventListener('keydown', (e) => { if (e.target.matches('input,textarea')) haptic(4); }, { passive: true });

/* ===== Avisos, espera y ventanas ===== */
// Un solo aviso a la vez, arriba y centrado: no tapa la bandeja ni los paneles. act: {label, run}
let toastEl = null, toastT = 0;
export function toast(msg, ms = 2200, act = null) {
  clearTimeout(toastT); toastEl?.remove();
  const el = toastEl = h('div', { class: 'toast', role: 'status' }, h('span', {}, msg), act ? h('button', { onclick: () => { hide(); act.run(); } }, act.label) : null);
  const hide = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 200); if (toastEl === el) toastEl = null; };
  $('#toasts').append(el); void el.offsetWidth; el.classList.add('in');
  toastT = setTimeout(hide, act ? Math.max(ms, 4500) : ms);
}
// La espera solo aparece si la tarea tarda de verdad (evita parpadeos en operaciones cortas)
export function busy(msg = 'Procesando…') {
  const txt = h('div', {}, msg), el = h('div', { class: 'busy' }, h('div', { class: 'spin' }), txt);
  document.body.append(el); const t = setTimeout(() => el.classList.add('in'), 180);
  const done = () => { clearTimeout(t); el.remove(); }; done.text = (m) => (txt.textContent = m); return done;
}
// actions: [{label, value, kind:'primary'|'danger'|''}]
export function modal({ title, body, actions = [{ label: 'Cerrar', value: null }], wide = false, cls = '', onOpen, dismiss = true }) {
  return new Promise((resolve) => {
    const card = h('div', { class: 'card ' + (wide ? 'wide ' : '') + cls, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '' });
    const back = h('div', { class: 'modal' }, card); let closed = false;
    const close = (v) => { if (closed) return; closed = true; document.removeEventListener('keydown', key, true); back.classList.remove('in'); setTimeout(() => back.remove(), 180); resolve(v); };
    const key = (e) => { if (e.key === 'Escape' && dismiss && back === $$('.modal').at(-1)) { e.stopPropagation(); close(null); } };
    if (title) card.append(h('div', { class: 'mhead' }, h('h2', {}, title), dismiss ? h('button', { class: 'ib', title: 'Cerrar', 'aria-label': 'Cerrar', html: icon('x'), onclick: () => close(null) }) : null));
    const b = h('div', { class: 'mbody' });
    if (typeof body === 'string') b.innerHTML = body; else if (body) b.append(body);
    card.append(b);
    if (actions.length) card.append(h('div', { class: 'mact' }, actions.map((a) => h('button', { class: 'btn ' + (a.kind || ''), onclick: () => close(typeof a.value === 'function' ? a.value(b) : a.value) }, a.label))));
    if (dismiss) back.addEventListener('pointerdown', (e) => { if (e.target === back) close(null); });
    document.addEventListener('keydown', key, true);
    document.body.append(back); void back.offsetWidth; back.classList.add('in');
    onOpen?.(b, close);
  });
}
export async function promptText(title, value = '', placeholder = '') {
  const inp = h('input', { class: 'inp', value, placeholder, enterkeyhint: 'done' });
  return modal({
    title, body: inp, onOpen: (b, close) => { setTimeout(() => inp.focus(), 60); inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') close(inp.value.trim()); }); },
    actions: [{ label: 'Cancelar', value: null }, { label: 'Aceptar', kind: 'primary', value: () => inp.value.trim() }],
  });
}
export const confirmBox = (title, text, ok = 'Aceptar', kind = 'primary') => modal({ title, body: h('p', {}, text), actions: [{ label: 'Cancelar', value: false }, { label: ok, kind, value: true }] });

/* ===== Archivos ===== */
export function pickFiles(accept = 'image/*', multiple = false) {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
    if (multiple) inp.multiple = true;
    const end = (v) => { resolve(v); inp.remove(); };
    inp.addEventListener('change', () => end([...inp.files])); inp.addEventListener('cancel', () => end([]));
    document.body.append(inp); inp.click();
  });
}
// <img> primero: respeta la orientación EXIF de las fotos del iPhone en todas las versiones de Safari
async function decode(file) {
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return img; }
  catch { return await createImageBitmap(file); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 4000); }
}
// Decodifica y reduce en pasos de ½ (buena calidad sin canvas gigantes). Devuelve canvas registrado.
export async function loadImage(file, maxPixels = MEM.maxPixels, maxSide = MEM.maxSide, tag = 'tmp') {
  const src = await decode(file);
  const w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
  const k = Math.min(1, Math.sqrt(maxPixels / (w0 * h0)), maxSide / Math.max(w0, h0));
  const tw = Math.max(1, Math.round(w0 * k)), th = Math.max(1, Math.round(h0 * k));
  let cur = src, cw = w0, ch = h0, tmp = null;
  while (cw / 2 >= tw * 1.05 && ch / 2 >= th * 1.05) {
    const nw = Math.round(cw / 2), nh = Math.round(ch / 2), c = mkCanvas(nw, nh, 'tmp'), x = ctx2d(c);
    x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, nw, nh);
    if (tmp) freeCanvas(tmp);
    tmp = c; cur = c; cw = nw; ch = nh;
  }
  const out = mkCanvas(tw, th, tag), x = ctx2d(out);
  x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, tw, th);
  if (tmp) freeCanvas(tmp);
  src.close?.();
  return { canvas: out, origW: w0, origH: h0, scaled: k < 1 };
}
export const toBlob = (c, type = 'image/png', q = 0.92) => new Promise((res) => c.toBlob(res, type, q));
export const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };

// Safari exige que share() salga directo de un toque: preparamos el archivo y mostramos un botón.
export async function deliver(blob, name, note = '') {
  const file = new File([blob], name, { type: blob.type });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  const size = blob.size > MB ? (blob.size / MB).toFixed(1) + ' MB' : Math.max(1, Math.round(blob.size / 1024)) + ' KB';
  const body = h('div', { class: 'deliver' },
    h('div', { class: 'mono' }, `${name} · ${size}`),
    note ? h('p', { class: 'mut' }, note) : null,
    h('p', { class: 'mut' }, canShare ? 'Toca Compartir y elige “Guardar imagen” o “Guardar en Archivos”.' : 'Toca Descargar para guardarlo.'));
  const download = () => {
    const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  return modal({
    title: 'Archivo listo', body,
    actions: [
      { label: 'Cerrar', value: null },
      ...(canShare ? [{ label: 'Descargar', value: () => (download(), 'dl') }] : []),
      { label: canShare ? 'Compartir' : 'Descargar', kind: 'primary', value: () => { if (canShare) navigator.share({ files: [file], title: name }).catch(() => {}); else download(); return 'ok'; } },
    ],
  });
}

/* ===== IndexedDB (patrón repositorio) ===== */
let dbp;
function openDB() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('lienzo', 2);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['projects', 'signatures', 'process']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; res(r.result); };
    r.onblocked = () => toast('Cierra las otras pestañas de Lienzo para continuar', 6000);
    r.onerror = () => { dbp = null; rej(r.error); };
  }));
}
async function run(store, mode, fn) {
  const d = await openDB();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    let out; const req = fn(s); if (req) req.onsuccess = () => (out = req.result);
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Almacenamiento lleno'));
  });
}
// Safari en navegación privada rechaza los Blob dentro de IndexedDB: en ese caso los guarda como bytes
const plain = (v) => v && typeof v === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype);
async function pack(v) {
  if (v instanceof Blob) return { $b: await v.arrayBuffer(), t: v.type };
  if (!plain(v)) return v;
  if (Array.isArray(v)) return Promise.all(v.map(pack));
  const o = {}; for (const k in v) o[k] = await pack(v[k]); return o;
}
function unpack(v) {
  if (!plain(v)) return v;
  if (v.$b) return new Blob([v.$b], { type: v.t });
  if (Array.isArray(v)) return v.map(unpack);
  const o = {}; for (const k in v) if (k !== '$p') o[k] = unpack(v[k]); return o;
}
const open1 = (r) => (r?.$p ? unpack(r) : r), openN = (l) => l.map(open1);
let bytes = false;
async function put(store, obj) {
  const packed = async () => { const o = { ...(await pack(obj)), $p: 1 }; return run(store, 'readwrite', (s) => s.put(o)); };
  if (bytes) return packed();
  try { return await run(store, 'readwrite', (s) => s.put(obj)); } catch (e) {
    if (e?.name === 'QuotaExceededError') throw e;
    const r = await packed(); bytes = true;
    toast('Si navegas en privado, exporta tus obras antes de cerrar: Safari las borra', 6000); return r;
  }
}
const span = (pre) => IDBKeyRange.bound(pre, pre + '\uffff');
export const repo = {
  get: (store, id) => run(store, 'readonly', (s) => s.get(id)).then(open1),
  put,
  del: (store, id) => run(store, 'readwrite', (s) => s.delete(id)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()).then(openN),
  range: (store, pre) => run(store, 'readonly', (s) => s.getAll(span(pre))).then(openN),
  keys: (store, pre) => run(store, 'readonly', (s) => s.getAllKeys(pre ? span(pre) : undefined)),
  delRange: (store, pre) => run(store, 'readwrite', (s) => s.delete(span(pre))),
};

/* ===== Color: paletas ===== */
export const PALETTES = {
  'Tintas de firma': ['#0a1f5c', '#1f3a93', '#1d4ed8', '#0b5394', '#1e3a8a', '#000000', '#1f2937', '#3b0764', '#7f1d1d', '#14532d'],
  'Básicos': ['#000000', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#78350f'],
  'Selva': ['#0b2b1d', '#1c5b34', '#3f8f3b', '#9dc34a', '#e8d24d', '#d9562b', '#8c2f39', '#5b3a29', '#2b6f8a', '#9fd3d6'],
  'Río al atardecer': ['#1b1b3a', '#4a2b5e', '#8c3b62', '#d1495b', '#f0803c', '#f7b267', '#fde2a7', '#5d7f8c', '#2f4858', '#0f1a24'],
  'Achiote y huito': ['#1a1423', '#2b2d42', '#6b2d2a', '#a63a24', '#d2562a', '#e9a15b', '#f0d5a8', '#7c6a4f', '#46503c', '#1f2e2a'],
  'Piel': ['#ffe0bd', '#ffcd94', '#eac086', '#d1a374', '#c68642', '#a0663f', '#8d5524', '#6b3e1f', '#4a2912', '#2d1a0c'],
  'Pastel': ['#fecaca', '#fed7aa', '#fef08a', '#bbf7d0', '#a5f3fc', '#bfdbfe', '#ddd6fe', '#fbcfe8', '#e9d5ff', '#fde68a'],
  'Neón': ['#ff073a', '#ff6ec7', '#fe019a', '#bc13fe', '#4d4dff', '#04d9ff', '#39ff14', '#ccff00', '#ffff33', '#ff9933'],
  'Grises': ['#0b0b0b', '#262626', '#404040', '#525252', '#737373', '#a3a3a3', '#d4d4d4', '#e5e5e5', '#f5f5f5', '#ffffff'],
};
export { rgb2hsv, hsv2rgb };

/* ===== Controles reutilizables ===== */
// Deslizador de precisión: se arrastra desde cualquier punto de la fila y avanza relativo al dedo.
// Doble toque vuelve al valor inicial. Si el rango cruza el cero, la barra crece desde el centro.
export function slider({ label, min, max, step = 1, value, def, fmt = (v) => v, onInput, onEnd, cls = '', curve = 1 }) {
  let v = value; const dflt = def ?? value, bip = min < 0 && max > 0;
  const toT = (x) => Math.pow((x - min) / (max - min), 1 / curve), toV = (t) => { const x = min + (max - min) * Math.pow(t, curve); return clamp(Math.round(x / step) * step, min, max); };
  const val = h('span', { class: 'v mono' }), bar = h('i'), track = h('span', { class: 'trk' }, bar, h('b'));
  const el = h('div', { class: 'sl ' + cls, role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max }, h('span', { class: 'l' }, label), track, val);
  const paint = () => { const t = toT(v), z = bip ? toT(0) : 0; bar.style.left = Math.min(t, z) * 100 + '%'; bar.style.width = Math.abs(t - z) * 100 + '%'; track.lastChild.style.left = t * 100 + '%'; val.textContent = fmt(+(+v).toFixed(4)); el.setAttribute('aria-valuenow', v); };
  const set = (x, fire) => { x = +clamp(x, min, max).toFixed(6); if (x === v) return; v = x; paint(); if (fire) onInput?.(v); };
  let d = null, tap = 0;
  el.addEventListener('pointerdown', (e) => {
    try { el.setPointerCapture(e.pointerId); } catch {}
    const now = performance.now(); if (now - tap < 300) { set(dflt, true); onEnd?.(v); tap = 0; return; } tap = now;
    const r = track.getBoundingClientRect(), onKnob = Math.abs(e.clientX - (r.left + toT(v) * r.width)) < 26, inside = e.clientX > r.left - 6 && e.clientX < r.right + 6;
    if (inside && !onKnob && e.pointerType === 'mouse') { set(toV(clamp((e.clientX - r.left) / r.width, 0, 1)), true); }
    d = { x: e.clientX, t: toT(v), w: r.width, moved: false }; el.classList.add('drag');
  });
  el.addEventListener('pointermove', (e) => { if (!d) return; const dx = e.clientX - d.x; if (!d.moved && Math.abs(dx) < 3) return; d.moved = true; tap = 0; set(toV(clamp(d.t + dx / d.w, 0, 1)), true); });
  const up = () => { if (!d) return; const m = d.moved; d = null; el.classList.remove('drag'); if (m) onEnd?.(v); };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('keydown', (e) => { const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!k) return; e.preventDefault(); e.stopPropagation(); set(v + k * step * (e.shiftKey ? 10 : 1), true); onEnd?.(v); });
  el.set = (x, fire) => set(x, fire); el.get = () => v; paint();
  return el;
}
export function toggle({ label, value, onChange, hint }) {
  const inp = h('input', { type: 'checkbox' }); inp.checked = !!value;
  inp.addEventListener('change', () => onChange(inp.checked));
  return h('label', { class: 'tg' }, h('span', { class: 'tl' }, label, hint ? h('small', {}, hint) : null), inp, h('span', { class: 'knob' }));
}
export function seg(options, value, onChange, cls = '') {
  const el = h('div', { class: 'seg ' + cls, role: 'group' });
  const render = (v) => el.replaceChildren(...options.map(([k, lab, ic]) => h('button', { class: k === v ? 'on' : '', 'aria-pressed': k === v ? 'true' : 'false', 'data-k': k, onclick: () => { render(k); onChange(k); } }, ic ? h('span', { class: 'si', html: icon(ic) }) : null, lab)));
  render(value); el.set = render; return el;
}
// Menú desplegable anclado a un botón. item: {label, icon, run, danger, on, hint} | '-'
export function popMenu(anchor, items) {
  const open = $('.pop'); if (open) { open.close(); if (open.anchor === anchor) return; }
  const m = h('div', { class: 'pop', role: 'menu' }, items.filter(Boolean).map((it) => it === '-' ? h('hr') :
    h('button', { class: it.danger ? 'danger' : '', role: 'menuitem', onclick: () => { m.close(); it.run(); } }, it.icon ? h('span', { class: 'pi', html: icon(it.icon) }) : null, h('span', { class: 'pl' }, it.label, it.hint ? h('small', {}, it.hint) : null), it.on ? h('span', { class: 'pi ck', html: icon('check') }) : null)));
  const off = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) m.close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); m.close(); } };
  m.anchor = anchor; m.close = () => { m.remove(); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', esc, true); };
  document.body.append(m);
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight, below = r.bottom + 8 + mh < innerHeight - 8;
  m.style.left = clamp(r.left + r.width / 2 > innerWidth / 2 ? r.right - mw : r.left, 8, innerWidth - mw - 8) + 'px';
  m.style.top = (below ? r.bottom + 8 : Math.max(8, r.top - mh - 8)) + 'px';
  document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', esc, true);
  return m;
}
export function swatch(hex, onPick, on = false) { return h('button', { class: 'sw' + (on ? ' on' : ''), style: { background: hex }, title: hex, 'aria-label': 'Color ' + hex, onclick: () => onPick(hex) }); }
// tiempo relativo corto para la galería
export function ago(t) { const s = (Date.now() - t) / 1000; if (s < 60) return 'ahora'; if (s < 3600) return `hace ${Math.floor(s / 60)} min`; if (s < 86400) return `hace ${Math.floor(s / 3600)} h`; if (s < 172800) return 'ayer'; return new Date(t).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }); }
export const cleanName = (n, f = 'imagen') => (n || f).replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || f;
