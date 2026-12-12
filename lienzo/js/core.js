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
  tools: {}, sig: {}, anim: {},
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
document.addEventListener('pointerdown', (e) => { if (e.target.closest('button,.sw,input[type=range],select,label.tg')) haptic(6); }, { passive: true });
document.addEventListener('keydown', (e) => { if (e.target.matches('input,textarea')) haptic(4); }, { passive: true });

/* ===== Toast, ocupado, modales ===== */
export function toast(msg, ms = 2400) {
  const el = h('div', { class: 'toast' }, msg);
  $('#toasts').append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, ms);
}
export function busy(msg = 'Procesando…') {
  const el = h('div', { class: 'busy' }, h('div', { class: 'spin' }), h('div', {}, msg));
  document.body.append(el);
  return () => el.remove();
}
// actions: [{label, value, kind:'primary'|'danger'|''}]
export function modal({ title, body, actions = [{ label: 'Cerrar', value: null }], wide = false, onOpen, dismiss = true }) {
  return new Promise((resolve) => {
    const card = h('div', { class: 'card' + (wide ? ' wide' : '') });
    const back = h('div', { class: 'modal' }, card);
    const close = (v) => { back.classList.remove('in'); setTimeout(() => back.remove(), 180); resolve(v); };
    if (title) card.append(h('h2', {}, title));
    const b = h('div', { class: 'mbody' });
    if (typeof body === 'string') b.innerHTML = body; else if (body) b.append(body);
    card.append(b);
    if (actions.length) card.append(h('div', { class: 'mact' }, actions.map((a) => h('button', { class: 'btn ' + (a.kind || ''), onclick: () => close(typeof a.value === 'function' ? a.value(b) : a.value) }, a.label))));
    if (dismiss) back.addEventListener('pointerdown', (e) => { if (e.target === back) close(null); });
    document.body.append(back);
    requestAnimationFrame(() => back.classList.add('in'));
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
    inp.addEventListener('change', () => { resolve([...inp.files]); inp.remove(); });
    document.body.append(inp);
    inp.click();
  });
}
async function decode(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch {} }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode(); return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
// Decodifica y reduce en pasos de ½ (buena calidad sin canvas gigantes). Devuelve canvas registrado.
export async function loadImage(file, maxPixels = MEM.maxPixels, maxSide = MEM.maxSide, tag = 'tmp') {
  const src = await decode(file);
  const w0 = src.width, h0 = src.height;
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
    const r = indexedDB.open('lienzo', 1);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['projects', 'signatures']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function run(store, mode, fn) {
  const d = await openDB();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    let out; const req = fn(s); if (req) req.onsuccess = () => (out = req.result);
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
export const repo = {
  get: (store, id) => run(store, 'readonly', (s) => s.get(id)),
  put: (store, obj) => run(store, 'readwrite', (s) => s.put(obj)),
  del: (store, id) => run(store, 'readwrite', (s) => s.delete(id)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
};

/* ===== Color: paletas y selector ===== */
export const PALETTES = {
  'Tintas de firma': ['#0a1f5c', '#1f3a93', '#1d4ed8', '#0b5394', '#1e3a8a', '#000000', '#1f2937', '#3b0764', '#7f1d1d', '#14532d'],
  'Básicos': ['#000000', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#78350f'],
  'Grises': ['#0b0b0b', '#262626', '#404040', '#525252', '#737373', '#a3a3a3', '#d4d4d4', '#e5e5e5', '#f5f5f5', '#ffffff'],
  'Piel': ['#ffe0bd', '#ffcd94', '#eac086', '#d1a374', '#c68642', '#a0663f', '#8d5524', '#6b3e1f', '#4a2912', '#2d1a0c'],
  'Tierra': ['#3f2a14', '#5c4033', '#7b5e3b', '#a47551', '#c19a6b', '#556b2f', '#6b8e23', '#8f9779', '#b5a642', '#e1c699'],
  'Pastel': ['#fecaca', '#fed7aa', '#fef08a', '#bbf7d0', '#a5f3fc', '#bfdbfe', '#ddd6fe', '#fbcfe8', '#e9d5ff', '#fde68a'],
  'Neón': ['#ff073a', '#ff6ec7', '#fe019a', '#bc13fe', '#4d4dff', '#04d9ff', '#39ff14', '#ccff00', '#ffff33', '#ff9933'],
};
export function swatch(hex, onPick, extra = '') {
  return h('button', { class: 'sw ' + extra, style: { background: hex }, title: hex, 'aria-label': hex, onclick: () => onPick(hex) });
}

// Selector HSV completo con paletas, recientes y guardados. Devuelve hex o null.
export function pickColor(initial = '#111111', title = 'Color') {
  let [hh, ss, vv] = rgb2hsv(...hex2rgb(initial));
  const sv = h('canvas', { class: 'cp-sv', width: 520, height: 300 });
  const hue = h('canvas', { class: 'cp-hue', width: 520, height: 36 });
  const prevOld = h('div', { class: 'cp-old', style: { background: initial } });
  const prevNew = h('div', { class: 'cp-new' });
  const hex = h('input', { class: 'inp mono cp-hex', maxlength: 7, spellcheck: 'false', autocapitalize: 'off' });
  const savedRow = h('div', { class: 'swrow' });
  const cur = () => rgb2hex(...hsv2rgb(hh, ss, vv));
  const draw = () => {
    const x = sv.getContext('2d'), W = sv.width, H = sv.height;
    x.fillStyle = rgb2hex(...hsv2rgb(hh, 1, 1)); x.fillRect(0, 0, W, H);
    let g = x.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.lineWidth = 4; x.strokeStyle = vv > 0.5 && ss < 0.5 ? '#000' : '#fff';
    x.beginPath(); x.arc(ss * W, (1 - vv) * H, 13, 0, 7); x.stroke();
    const y = hue.getContext('2d'), HW = hue.width;
    const hg = y.createLinearGradient(0, 0, HW, 0);
    for (let i = 0; i <= 6; i++) hg.addColorStop(i / 6, rgb2hex(...hsv2rgb(i * 60 % 360, 1, 1)));
    y.fillStyle = hg; y.fillRect(0, 0, HW, hue.height);
    y.lineWidth = 4; y.strokeStyle = '#fff'; y.strokeRect(hh / 360 * HW - 4, 2, 8, hue.height - 4);
    prevNew.style.background = cur();
    if (document.activeElement !== hex) hex.value = cur();
  };
  const drag = (el, fn) => el.addEventListener('pointerdown', (e) => {
    try { el.setPointerCapture(e.pointerId); } catch {}
    const mv = (ev) => { const r = el.getBoundingClientRect(); fn(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)); draw(); };
    mv(e); el.onpointermove = mv; el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
  });
  drag(sv, (x, y) => { ss = x; vv = 1 - y; });
  drag(hue, (x) => { hh = x * 360; });
  hex.addEventListener('input', () => { if (/^#?[0-9a-f]{6}$/i.test(hex.value)) { [hh, ss, vv] = rgb2hsv(...hex2rgb(hex.value)); draw(); } });
  const set = (c) => { [hh, ss, vv] = rgb2hsv(...hex2rgb(c)); hex.value = c; draw(); };
  const renderSaved = () => {
    savedRow.replaceChildren(...settings.saved.map((c) => swatch(c, set)),
      h('button', { class: 'sw add', title: 'Guardar color', onclick: () => { const c = cur(); if (!settings.saved.includes(c)) { settings.saved = [c, ...settings.saved].slice(0, 24); saveSettings(); renderSaved(); } } }, '+'));
  };
  renderSaved();
  const groups = Object.entries(PALETTES).map(([name, list]) => h('div', { class: 'cp-group' }, h('div', { class: 'lbl' }, name), h('div', { class: 'swrow' }, list.map((c) => swatch(c, set)))));
  const body = h('div', { class: 'cp' },
    h('div', { class: 'cp-left' }, sv, hue, h('div', { class: 'cp-prev' }, prevOld, prevNew, hex)),
    h('div', { class: 'cp-right' },
      h('div', { class: 'cp-group' }, h('div', { class: 'lbl' }, 'Recientes'), h('div', { class: 'swrow' }, settings.recent.map((c) => swatch(c, set)))),
      h('div', { class: 'cp-group' }, h('div', { class: 'lbl' }, 'Mis colores'), savedRow),
      ...groups));
  draw();
  return modal({
    title, body, wide: true,
    actions: [{ label: 'Cancelar', value: null }, { label: 'Usar color', kind: 'primary', value: () => { const c = cur(); pushRecent(c); return c; } }],
  });
}

/* ===== Controles reutilizables ===== */
// Control deslizante con etiqueta y valor monoespaciado. onInput(v), onEnd(v)
export function slider({ label, min, max, step = 1, value, fmt = (v) => v, onInput, onEnd, cls = '' }) {
  const val = h('span', { class: 'v mono' }, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value });
  inp.addEventListener('input', () => { const v = +inp.value; val.textContent = fmt(v); onInput?.(v); });
  inp.addEventListener('change', () => onEnd?.(+inp.value));
  const el = h('label', { class: 'sl ' + cls }, h('span', { class: 'l' }, label), inp, val);
  el.set = (v) => { inp.value = v; val.textContent = fmt(+v); };
  return el;
}
export function toggle({ label, value, onChange }) {
  const inp = h('input', { type: 'checkbox' }); inp.checked = !!value;
  inp.addEventListener('change', () => onChange(inp.checked));
  return h('label', { class: 'tg' }, inp, h('span', { class: 'knob' }), h('span', {}, label));
}
export function seg(options, value, onChange) {
  const el = h('div', { class: 'seg' });
  const render = (v) => el.replaceChildren(...options.map(([k, lab]) => h('button', { class: k === v ? 'on' : '', onclick: () => { render(k); onChange(k); } }, lab)));
  render(value);
  return el;
}
// Menú desplegable anclado a un botón
export function popMenu(anchor, items) {
  document.querySelectorAll('.pop').forEach((p) => p.remove());
  const m = h('div', { class: 'pop' }, items.filter(Boolean).map((it) => it === '-' ? h('hr') :
    h('button', { class: it.danger ? 'danger' : '', onclick: () => { m.remove(); it.run(); } }, it.icon ? h('span', { html: icon(it.icon) }) : null, it.label)));
  document.body.append(m);
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = clamp(r.right - mw, 8, innerWidth - mw - 8) + 'px';
  m.style.top = (r.bottom + 6 + mh > innerHeight - 8 ? Math.max(8, r.top - mh - 6) : r.bottom + 6) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off, true); } }, true));
  return m;
}
