// Lienzo · galería: una hoja para rayar de inmediato, los cuatro comienzos y tus obras en la pared.
import { $, h, icon, settings, saveSettings, repo, popMenu, promptText, confirmBox, toast, seg, ago, mkCanvas, freeCanvas, ctx2d, uid, clamp } from './core.js';
import { Stroke, BRUSHES, penPoint } from './brush.js';
import { instrument } from './instruments.js';
import * as TL from './timelapse.js';

let root, go, wall, pad, urls = [], visible = false;
// Cada trazo en la hoja usa un pincel distinto: es la forma más rápida de conocerlos
const DECK = [['pluma', '#111111', 15], ['acuarela', '#1f7a8c', 86], ['oleo', '#d9562b', 54], ['neon', '#bc13fe', 17], ['caligrafia', '#0a1f5c', 30], ['carbon', '#262626', 46], ['aerografo', '#f59e0b', 150], ['resaltador', '#9dc34a', 48], ['seco', '#8c2f39', 60], ['salpicado', '#0b6474', 150]];
function makePad() {
  const cv = h('canvas', { 'aria-label': 'Hoja de garabatos' }), which = h('span', { class: 'which' }); let ink = null, live = null, s = null, n = settings.deck | 0, used = false, D = 1;
  const el = h('div', { class: 'pad' }, cv, h('div', { class: 'say' }, h('h2', {}, 'Raya aquí'), h('p', {}, 'Cada trazo cambia de pincel. Si te gusta lo que sale, sigue en el editor.')), which, h('div', { class: 'pbtn' }, h('button', { class: 'btn sm', 'data-a': 'clear', onclick: () => { used = false; el.classList.remove('used'); ctx2d(ink).clearRect(0, 0, ink.width, ink.height); paint(); } }, 'Limpiar'), h('button', { class: 'btn sm primary', 'data-a': 'keep', onclick: keep }, 'Seguir en el editor')));
  const deck = () => DECK[n % DECK.length], label = () => (which.textContent = BRUSHES[deck()[0]].name); label();
  const size = () => { const r = el.getBoundingClientRect(); if (r.width < 40) return; D = Math.min(2, devicePixelRatio || 1); const w = Math.round(r.width * D), q = Math.round(r.height * D); if (cv.width === w && cv.height === q) return; const old = ink; cv.width = w; cv.height = q; ink = mkCanvas(w, q, 'ui'); if (old) { ctx2d(ink).drawImage(old, 0, 0); freeCanvas(old); } freeCanvas(live); live = mkCanvas(w, q, 'ui'); paint(); };
  let raf = 0; const paint = () => { raf ||= requestAnimationFrame(() => { raf = 0; const x = ctx2d(cv); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, cv.width, cv.height); if (!ink) return; x.drawImage(ink, 0, 0); if (s) { const b = BRUSHES[deck()[0]]; x.globalAlpha = b.op; x.globalCompositeOperation = b.blend || 'source-over'; x.drawImage(live, 0, 0); } }); };
  const at = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * D, y: (e.clientY - r.top) * D }; };
  cv.addEventListener('pointerdown', (e) => { if (s || !ink) return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {} const [id, color, z] = deck(); s = { pid: e.pointerId, eng: new Stroke(ctx2d(live), id, { size: z * D, color, W: cv.width, H: cv.height, seed: Date.now() & 65535, stab: 0.12 }) }; s.eng.add(penPoint(e, at(e))); used = true; el.classList.add('used'); paint(); });
  cv.addEventListener('pointermove', (e) => { if (!s || s.pid !== e.pointerId) return; const ev = e.getCoalescedEvents?.() || []; for (const v of ev.length ? ev : [e]) s.eng.add(penPoint(v, at(v))); paint(); });
  const end = (e) => { if (!s || s.pid !== e.pointerId) return; const b = BRUSHES[deck()[0]], x = ctx2d(ink), y = ctx2d(live); s.eng.end(); s.eng.settle(); x.save(); x.globalAlpha = b.op; x.globalCompositeOperation = b.blend || 'source-over'; x.drawImage(live, 0, 0); x.restore(); y.setTransform(1, 0, 0, 1, 0, 0); y.clearRect(0, 0, live.width, live.height); s = null; n++; settings.deck = n % DECK.length; saveSettings(); label(); paint(); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end); cv.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  async function keep() { const k = Math.min(2, 2048 / ink.width), c = mkCanvas(ink.width * k, ink.height * k, 'tmp'), x = ctx2d(c); x.imageSmoothingQuality = 'high'; x.drawImage(ink, 0, 0, c.width, c.height); await go('scribble', c); freeCanvas(c); used = false; el.classList.remove('used'); ctx2d(ink).clearRect(0, 0, ink.width, ink.height); paint(); }
  new ResizeObserver(size).observe(el); el.size = size; return el;
}
const start = (art, t, d, a) => h('button', { class: 'start', 'data-a': a, onclick: () => go(a) }, art, h('span', {}, h('b', {}, t), h('small', {}, d)));
const ins = (id, ink) => { const t = document.createElement('template'); t.innerHTML = instrument(id); t.content.firstChild.style.setProperty('--ink', ink); return t.content.firstChild; }, gl = (n) => h('span', { class: 'gl', html: icon(n) });

export async function render() {
  if (!root) return; const [ps, sg] = await Promise.all([repo.all('projects'), repo.all('signatures')]).catch(() => [[], []]); const f = settings.wall || 'todo';
  let L = [...ps.map((p) => ({ t: p.updated, p, k: p.kind === 'anim' ? 'anim' : 'img' })), ...sg.map((s) => ({ t: s.created, p: s, k: 'sig' }))].sort((a, b) => b.t - a.t); const has = L.length; if (f !== 'todo') L = L.filter((x) => x.k === f);
  $('.whead', root).classList.toggle('hidden', !has); const old = urls; urls = []; const W = wall.clientWidth || 900, HH = W < 600 ? 130 : 172, gap = 14;
  const items = L.map((x) => { const p = x.p, b = x.k === 'sig' ? p.blob : p.thumb, u = b ? URL.createObjectURL(b) : ''; if (u) urls.push(u); return { ...x, u, ar: clamp((p.w || 4) / (p.h || 3), 0.52, 2.5) }; });
  // filas justificadas: cada obra conserva su proporción real
  const rows = []; let row = [], sum = 0; for (const it of items) { row.push(it); sum += it.ar; if (sum * HH + gap * (row.length - 1) >= W) { rows.push([row, (W - gap * (row.length - 1)) / sum]); row = []; sum = 0; } } if (row.length) rows.push([row, HH]);
  wall.replaceChildren(...rows.flatMap(([r, q]) => r.map((it) => card(it, Math.floor(it.ar * q * 100) / 100 - 0.02, q)))); if (!L.length) wall.append(h('p', { class: 'none' }, has ? 'No tienes obras de este tipo todavía.' : 'Lo que hagas se guarda solo y aparece aquí, en este iPad.')); old.forEach((u) => setTimeout(() => URL.revokeObjectURL(u), 1000));
}
function card(it, w, q) {
  const p = it.p, sub = it.k === 'sig' ? 'Firma' : it.k === 'anim' ? frames(p.count || p.frames?.length || 1) : ago(p.updated); const open = () => go('open', it);
  return h('div', { class: 'work ' + it.k, style: { width: w + 'px' } }, h('button', { class: 'im', style: { height: q + 'px' }, 'aria-label': 'Abrir ' + p.name, onclick: open }, h('img', { src: it.u, alt: '' })), it.k === 'anim' ? h('span', { class: 'kind', html: icon('film') }) : null,
    h('div', { class: 'cap' }, h('div', {}, h('b', {}, p.name), h('small', {}, sub)), h('button', { class: 'ib', 'aria-label': 'Opciones de ' + p.name, html: icon('more'), onclick: (e) => popMenu(e.currentTarget, [{ label: 'Abrir', icon: 'folder', run: open }, { label: 'Renombrar', icon: 'text', run: () => ren(it) }, it.k !== 'sig' && { label: 'Duplicar', icon: 'copy', run: () => dup(it) }, it.k === 'img' && { label: 'Ver el proceso', icon: 'clock', run: () => TL.play(p) }, '-', { label: 'Eliminar', icon: 'trash', danger: true, run: () => del(it) }]) })));
}
const store = (it) => (it.k === 'sig' ? 'signatures' : 'projects');
const frames = (n) => (n === 1 ? '1 cuadro' : n + ' cuadros');
async function ren(it) { const n = await promptText('Nombre', it.p.name); if (n) { it.p.name = n; await repo.put(store(it), it.p); render(); } }
async function dup(it) { await repo.put('projects', { ...it.p, id: uid(), name: it.p.name + ' copia', created: Date.now(), updated: Date.now() }); render(); toast('Obra duplicada'); }
async function del(it) { if (!(await confirmBox('Eliminar «' + it.p.name + '»', 'Se borrará de este iPad y no podrás recuperarla.', 'Eliminar', 'danger'))) return; await repo.del(store(it), it.p.id); if (it.k === 'img') TL.drop(it.p.id); render(); }

export function mount(el, onGo) {
  root = el; go = onGo; pad = makePad(); wall = h('div', { class: 'wall' });
  root.append(h('div', { class: 'home' }, h('div', { class: 'hhead' }, h('h1', {}, 'Lienzo'), h('button', { class: 'ib', title: 'Ajustes', 'aria-label': 'Ajustes', 'data-a': 'settings', html: icon('gear'), onclick: () => go('settings') })),
    h('div', { class: 'hero' }, pad, h('div', { class: 'starts' }, start(ins('pincel', '#e2603a'), 'Lienzo nuevo', 'Dibuja y pinta por capas', 'new'), start(gl('image'), 'Retocar una foto', 'Filtros, corrector y tampón', 'photo'), start(ins('tinta', '#2f5bd0'), 'Crear una firma', 'De una hoja a un PNG sin fondo', 'sign'), start(gl('film'), 'Animar', 'Dibuja cuadro por cuadro', 'anim'))),
    h('div', { class: 'whead hidden' }, h('h2', {}, 'Tus obras'), seg([['todo', 'Todo'], ['img', 'Imágenes'], ['anim', 'Animaciones'], ['sig', 'Firmas']], settings.wall || 'todo', (v) => { settings.wall = v; saveSettings(); render(); })), wall));
  let w = 0; new ResizeObserver(() => { if (visible && Math.abs(wall.clientWidth - w) > 4) { w = wall.clientWidth; render(); } }).observe(wall);
}
export function show() { visible = true; pad.size(); render(); }
export function hide() { visible = false; }
