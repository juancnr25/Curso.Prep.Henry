// Lienzo · selector de color: aro de tono + cuadrado de luz, armonías, paletas y colores de la imagen.
import { $, h, icon, clamp, hex2rgb, rgb2hex, rgb2hsv, hsv2rgb, settings, saveSettings, pushRecent, PALETTES, swatch, modal } from './core.js';

const S = 272, K = 2, RO = S / 2, TH = 25, RI = RO - TH - 9, Q = RI * Math.SQRT2 * 0.985;
let ringCv = null;
function ring() {
  if (ringCv) return ringCv;
  const c = ringCv = document.createElement('canvas'); c.width = c.height = S * K; const x = c.getContext('2d'); x.scale(K, K); x.translate(RO, RO); x.lineWidth = TH;
  for (let i = 0; i < 360; i++) { x.strokeStyle = `hsl(${i} 100% 50%)`; x.beginPath(); x.arc(0, 0, RO - TH / 2 - 1, (i - 90.8) * Math.PI / 180, (i - 88.8) * Math.PI / 180); x.stroke(); }
  return c;
}
const HARM = [['Complementario', [180]], ['Análogos', [-30, 30]], ['Tríada', [120, 240]], ['Partido', [150, 210]]];

// o: { value, onInput(hex), onCommit(hex), onPicker(), imageColors() }
export function colorWidget(o) {
  let [H, Sa, V] = rgb2hsv(...hex2rgb(o.value)), first = o.value;
  const cv = h('canvas', { class: 'cw-ring', width: S * K, height: S * K, role: 'img', 'aria-label': 'Aro de color' }), x = cv.getContext('2d');
  const hex = h('input', { class: 'inp mono', maxlength: 7, spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Código hexadecimal' });
  const old = h('button', { class: 'cw-old', title: 'Volver al color anterior', onclick: () => put(first, true) }), now = h('div', { class: 'cw-now' });
  const harm = h('div', { class: 'swrow' }), palRow = h('div', { class: 'swrow' }), names = h('div', { class: 'chips' });
  const cur = () => rgb2hex(...hsv2rgb(H, Sa, V));
  const draw = () => {
    x.setTransform(K, 0, 0, K, 0, 0); x.clearRect(0, 0, S, S); x.drawImage(ring(), 0, 0, S, S);
    const q0 = (S - Q) / 2; x.save(); x.beginPath(); x.roundRect ? x.roundRect(q0, q0, Q, Q, 6) : x.rect(q0, q0, Q, Q); x.clip();
    x.fillStyle = `hsl(${H} 100% 50%)`; x.fillRect(q0, q0, Q, Q);
    let g = x.createLinearGradient(q0, 0, q0 + Q, 0); g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(q0, q0, Q, Q);
    g = x.createLinearGradient(0, q0, 0, q0 + Q); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(q0, q0, Q, Q); x.restore();
    const knob = (px, py, r, fill) => { x.beginPath(); x.arc(px, py, r, 0, 7); x.fillStyle = fill; x.fill(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke(); x.lineWidth = 1; x.strokeStyle = 'rgba(0,0,0,.45)'; x.beginPath(); x.arc(px, py, r + 2, 0, 7); x.stroke(); };
    const a = (H - 90) * Math.PI / 180, rr = RO - TH / 2 - 1; knob(RO + Math.cos(a) * rr, RO + Math.sin(a) * rr, 10, `hsl(${H} 100% 50%)`);
    knob(q0 + Sa * Q, q0 + (1 - V) * Q, 11, cur());
    now.style.background = cur(); old.style.background = first; if (document.activeElement !== hex) hex.value = cur();
  };
  const drawHarm = () => { const seen = new Set([cur()]), out = []; for (const [, ds] of HARM) for (const d of ds) { const c = rgb2hex(...hsv2rgb((H + d + 360) % 360, Sa, V)); if (!seen.has(c)) { seen.add(c); out.push(c); } } for (const k of [0.75, 0.5]) { const c = rgb2hex(...hsv2rgb(H, Sa * k, clamp(V + (1 - V) * (1 - k), 0, 1))); if (!seen.has(c)) { seen.add(c); out.push(c); } } harm.replaceChildren(...(out.length > 6 ? [...out.slice(0, 4), ...out.slice(-2)] : out).map((c) => swatch(c, (v) => put(v, true)))); };
  function put(c, commit) { [H, Sa, V] = ((n) => [n[1] < 0.01 ? H : n[0], n[1], n[2]])(rgb2hsv(...hex2rgb(c))); draw(); o.onInput?.(cur()); if (commit) { done(); } }
  function done() { drawHarm(); pushRecent(cur()); o.onCommit?.(cur()); if (tab === 'Recientes') pal(); }
  let mode = null;
  const at = (e) => { const r = cv.getBoundingClientRect(), k = S / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; };
  const mv = (e) => { const [px, py] = at(e), q0 = (S - Q) / 2; if (mode === 'h') H = (Math.atan2(py - RO, px - RO) * 180 / Math.PI + 450) % 360; else { Sa = clamp((px - q0) / Q, 0, 1); V = 1 - clamp((py - q0) / Q, 0, 1); } draw(); o.onInput?.(cur()); };
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); const [px, py] = at(e), d = Math.hypot(px - RO, py - RO); mode = d > RI + 2 ? 'h' : 's'; try { cv.setPointerCapture(e.pointerId); } catch {} mv(e); });
  cv.addEventListener('pointermove', (e) => mode && mv(e));
  const up = () => { if (mode) { mode = null; done(); } }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  hex.addEventListener('input', () => { if (/^#?[0-9a-f]{6}$/i.test(hex.value)) put('#' + hex.value.replace('#', ''), false); });
  hex.addEventListener('change', () => { hex.blur(); draw(); done(); });

  let tab = settings.pal || 'Recientes';
  const tabs = ['Recientes', 'Mis colores', ...(o.imageColors ? ['De la imagen'] : []), ...Object.keys(PALETTES)]; if (!tabs.includes(tab)) tab = 'Recientes';
  function pal() {
    names.replaceChildren(...tabs.map((n) => h('button', { class: n === tab ? 'on' : '', onclick: () => { tab = settings.pal = n; saveSettings(); pal(); } }, n)));
    const list = tab === 'Recientes' ? settings.recent : tab === 'Mis colores' ? settings.saved : tab === 'De la imagen' ? o.imageColors() : PALETTES[tab], c0 = cur();
    palRow.replaceChildren(...list.map((c) => { const b = swatch(c, (v) => put(v, true), c === c0); if (tab === 'Mis colores') b.addEventListener('contextmenu', (e) => { e.preventDefault(); settings.saved = settings.saved.filter((q) => q !== c); saveSettings(); pal(); }); return b; }),
      ...(tab === 'Mis colores' ? [h('button', { class: 'sw add', title: 'Guardar el color actual', 'aria-label': 'Guardar el color actual', html: icon('plus'), onclick: () => { const c = cur(); if (!settings.saved.includes(c)) { settings.saved = [c, ...settings.saved].slice(0, 30); saveSettings(); pal(); } } })] : []));
    if (!palRow.children.length) palRow.append(h('span', { class: 'mut' }, 'Todavía no hay colores aquí.'));
  }
  const el = h('div', { class: 'cw' }, cv,
    h('div', { class: 'cw-row' }, h('div', { class: 'cw-cmp' }, old, now), hex, o.onPicker ? h('button', { class: 'ib', title: 'Tomar color de la imagen', 'aria-label': 'Tomar color de la imagen', html: icon('picker'), onclick: () => o.onPicker() }) : null),
    h('div', { class: 'cw-sec' }, h('div', { class: 'lbl' }, 'Combinan con este color'), harm),
    h('div', { class: 'cw-sec' }, names, palRow));
  el.value = cur; el.put = (c) => { first = cur(); put(c, false); drawHarm(); };
  draw(); drawHarm(); pal();
  return el;
}
// Versión en ventana. Devuelve hex o null.
export function pickColor(initial = '#111111', title = 'Color') {
  const w = colorWidget({ value: initial });
  return modal({ title, body: w, cls: 'colorcard', actions: [{ label: 'Cancelar', value: null }, { label: 'Usar color', kind: 'primary', value: () => { const c = w.value(); pushRecent(c); return c; } }] });
}
