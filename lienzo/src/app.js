// Lienzo · arranque: galería, barra superior, ajustes y modo sin conexión.
import { $, h, icon, MB, MEM, settings, saveSettings, toast, modal, confirmBox, popMenu, repo, memUsed, seg, toggle } from './core.js';
import { DEFS } from './instruments.js';
import * as home from './home.js';
import * as editor from './editor.js';
import * as firmas from './firmas.js';
import * as anim from './anim.js';

export const VERSION = '2.0.0';
const BUILD = 4;   // igual al número de sw.js; una prueba lo comprueba
$('#defs').innerHTML = DEFS;
const MODS = { home, editor, firmas, anim }; let tab = null;
home.mount($('#m-home'), go);
for (const k of ['editor', 'firmas', 'anim']) { const el = $('#m-' + k); MODS[k].mount(el); el.addEventListener('undo-change', topBar); el.addEventListener('doc-change', topBar); el.addEventListener('status', (e) => { $('#status').textContent = e.detail; }); el.addEventListener('goto', (e) => setTab(e.detail)); }

export async function setTab(t) {
  if (!MODS[t] || t === tab) return; const old = tab; tab = t; document.querySelector('.pop')?.close(); $('#status').textContent = '';
  $('#top').classList.toggle('hidden', t === 'home'); for (const k of Object.keys(MODS)) $('#m-' + k).classList.toggle('hidden', k !== t); MODS[t].show(); topBar();
  if (old) { await MODS[old].hide(); if (tab === 'home') home.render(); }
}
async function go(a, x) {
  if (a === 'new') { if (await editor.newDocDialog()) { setTab('editor'); anim.closeAnim(); } }
  else if (a === 'photo') { if (await editor.newFromPhoto()) { setTab('editor'); anim.closeAnim(); } }
  else if (a === 'scribble') { await editor.newDoc(x.width, x.height, '#ffffff', 'Garabato'); await editor.placeCanvas(x, 'Garabato'); editor.setTool('brush'); setTab('editor'); }
  else if (a === 'sign') { setTab('firmas'); firmas.reset(); }
  else if (a === 'anim') { if (await anim.newAnimDialog()) { setTab('anim'); editor.closeDoc(); } }
  else if (a === 'settings') openSettings();
  else if (a === 'open') { const r = await repo.get(x.k === 'sig' ? 'signatures' : 'projects', x.p.id); if (!r) { toast('Esta obra ya no existe'); return home.render(); } if (x.k === 'sig') firmas.openSaved(r); else if (x.k === 'anim') { await editor.closeDoc(); if (await anim.openProject(r)) setTab('anim'); } else { await anim.closeAnim(); if (await editor.openProject(r)) setTab('editor'); } }
}
let topRaf = 0; function topBar() { topRaf ||= requestAnimationFrame(() => { topRaf = 0; paintTop(); }); }
function paintTop() {
  const m = MODS[tab]; if (!m || tab === 'home') return; $('#bUndo').disabled = !m.canUndo(); $('#bRedo').disabled = !m.canRedo(); const n = m.docName(); $('#docname').textContent = n; $('#docname').classList.toggle('hidden', !n);
  $('#bUndo').parentNode.classList.toggle('hidden', !n); $('#topActions').replaceChildren(...m.topActions().map((a) => h('button', { class: 'ib' + (a.on ? ' on' : ''), title: a.label, 'aria-label': a.label, 'data-top': a.icon, html: icon(a.icon), onclick: (e) => a.run(e.currentTarget) }))); $('#topActions').classList.toggle('hidden', !m.topActions().length); $('#bExport').classList.toggle('hidden', !m.exportItems().length);
}
$('#bHome').addEventListener('click', () => setTab('home')); $('#bUndo').addEventListener('click', () => MODS[tab].undo()); $('#bRedo').addEventListener('click', () => MODS[tab].redo());
$('#bExport').addEventListener('click', (e) => { const it = MODS[tab].exportItems(); it.length === 1 ? it[0].run() : popMenu(e.currentTarget, it); }); $('#docname').addEventListener('click', () => MODS[tab].rename?.());

async function openSettings() {
  const est = await navigator.storage?.estimate?.().catch(() => null), mb = (b) => (b / MB).toFixed(b > 10 * MB ? 0 : 1) + ' MB', put = (k) => (v) => { settings[k] = v; saveSettings(); editor.refresh(); };
  const act = await modal({ title: 'Ajustes', body: h('div', { class: 'col' },
    h('div', { class: 'fld' }, 'Mano con la que dibujas', seg([['right', 'Derecha'], ['left', 'Izquierda']], settings.hand, put('hand'), 'fill')),
    h('div', { class: 'fld' }, 'Los dedos', seg([['auto', 'Automático'], ['on', 'Solo mueven'], ['off', 'También dibujan']], settings.pencil, put('pencil'), 'fill')),
    h('div', { class: 'fld' }, 'Fondo alrededor del lienzo', seg([['#0c0c0d', 'Negro'], ['#19191a', 'Grafito'], ['#5c5c5e', 'Gris medio'], ['#cfcfd0', 'Claro']], settings.surround, put('surround'), 'fill')),
    h('div', { class: 'setg' }, toggle({ label: 'Tocar con 2 y 3 dedos', hint: 'Dos dedos deshacen, tres rehacen', value: settings.taps !== false, onChange: put('taps') }), toggle({ label: 'Formas inteligentes', hint: 'Mantén el lápiz quieto al terminar el trazo y se endereza', value: settings.shapes !== false, onChange: put('shapes') }), toggle({ label: 'Grabar el proceso', hint: 'Para armar el video de cómo hiciste cada obra', value: settings.timelapse, onChange: put('timelapse') }), toggle({ label: 'Vibrar al tocar', hint: 'En Android. El iPad no tiene motor de vibración', value: settings.haptics, onChange: put('haptics') })),
    h('div', { class: 'memgrid' }, h('span', {}, 'Memoria gráfica en uso'), h('b', { class: 'mono' }, `${mb(memUsed())} de ${mb(MEM.canvasBudget)}`), ...(est ? [h('span', {}, 'Guardado en este iPad'), h('b', { class: 'mono' }, mb(est.usage || 0))] : []), h('span', {}, 'Versión'), h('b', { class: 'mono' }, VERSION))), actions: [{ label: 'Borrar todo lo guardado', kind: 'danger quiet', value: 'wipe' }, { label: 'Listo', kind: 'primary', value: null }] });
  if (act === 'wipe' && await confirmBox('Borrar todo', 'Se eliminarán todas las obras y firmas de este iPad. No hay copia en internet.', 'Borrar todo', 'danger')) { for (const s of ['projects', 'signatures', 'process']) for (const k of await repo.keys(s)) await repo.del(s, k); home.render(); toast('Se borró todo'); }
}
document.addEventListener('keydown', (e) => { if (e.target.matches?.('input,textarea,select') || document.querySelector('.modal')) return; if (MODS[tab].onKey?.(e)) e.preventDefault(); });
const flush = () => { editor.saveProject(); anim.saveProject(); }; document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); }); window.addEventListener('pagehide', flush);
for (const n of ['gesturestart', 'gesturechange']) document.addEventListener(n, (e) => e.preventDefault()); document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); if (/quota|memory/i.test(String(e.reason))) toast('Falta memoria o espacio en el iPad', 3500); });

navigator.storage?.persist?.().catch(() => {});
async function offerUpdate() {
  // solo avisa si lo recién descargado es más nuevo que lo que ya está abierto
  const newest = Math.max(0, ...(await caches.keys()).map((k) => +(k.match(/^lienzo-v(\d+)$/)?.[1] || 0)));
  if (newest > BUILD) toast('Hay una versión nueva de Lienzo', 8000, { label: 'Actualizar', run: async () => { await Promise.all([editor.saveProject(), anim.saveProject()]); location.reload(); } });
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').then((reg) => {
  reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate().catch(() => {}); }); });
  let last = 0; const look = () => { if (document.hidden || Date.now() - last < 6e5) return; last = Date.now(); reg.update().catch(() => {}); };
  setTimeout(look, 2500); document.addEventListener('visibilitychange', look);
}).catch(() => {});
setTab('home');
window.__lienzo = { home, editor, firmas, anim, setTab, go, VERSION, settings };
