// Lienzo · arranque: pestañas, barra superior, proyectos, ajustes, memoria y modo sin conexión.
import { $, $$, h, icon, MB, MEM, settings, saveSettings, toast, modal, confirmBox, popMenu, repo, memUsed, canvasBytes, seg, toggle, promptText } from './core.js';
import * as editor from './editor.js';
import * as firmas from './firmas.js';
import * as anim from './anim.js';

export const VERSION = '1.0.0';
const MODS = { editor, firmas, anim };
let tab = settings.tab && MODS[settings.tab] ? settings.tab : 'editor';

for (const [k, m] of Object.entries(MODS)) {
  const el = $('#m-' + k);
  m.mount(el);
  el.addEventListener('undo-change', updateTop);
  el.addEventListener('doc-change', updateTop);
  el.addEventListener('open-projects', openProjects);
  el.addEventListener('goto', (e) => setTab(e.detail));
}

function setTab(t) {
  if (!MODS[t]) return;
  if (t !== tab) MODS[tab].hide();
  tab = t; settings.tab = t; saveSettings();
  for (const k of Object.keys(MODS)) $('#m-' + k).classList.toggle('hidden', k !== t);
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  MODS[t].show();
  updateTop();
}
$$('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

function updateTop() {
  const m = MODS[tab];
  $('#bUndo').disabled = !(m.canUndo?.() ?? false);
  $('#bRedo').disabled = !(m.canRedo?.() ?? false);
  $('#bUndo').classList.toggle('hidden', tab === 'firmas');
  $('#bRedo').classList.toggle('hidden', tab === 'firmas');
  $('#bLayers').classList.toggle('hidden', tab !== 'editor' || !editor.hasDoc());
  $('#bLayers').classList.toggle('on', editor.layersOpen?.() ?? false);
  const name = tab === 'editor' ? editor.docName() : tab === 'anim' ? anim.animName() : '';
  $('#docname').textContent = name; $('#docname').classList.toggle('hidden', !name);
}
$('#bUndo').addEventListener('click', () => MODS[tab].undo?.());
$('#bRedo').addEventListener('click', () => MODS[tab].redo?.());
$('#bLayers').addEventListener('click', () => editor.toggleLayers());
$('#bMenu').addEventListener('click', (e) => popMenu(e.currentTarget, MODS[tab].menuItems()));
$('#bProjects').addEventListener('click', openProjects);
$('#bSettings').addEventListener('click', openSettings);
$('#docname').addEventListener('click', () => (tab === 'editor' ? editor.renameDoc() : anim.renameAnim()));

/* ---------- proyectos ---------- */
async function openProjects() {
  await Promise.all([editor.saveProject(), anim.saveProject()]);
  const list = (await repo.all('projects')).sort((a, b) => b.updated - a.updated);
  const urls = [];
  const fmt = (t) => new Date(t).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  let close;
  const grid = h('div', { class: 'proj' }, list.length ? list.map((p) => {
    const u = p.thumb ? URL.createObjectURL(p.thumb) : ''; if (u) urls.push(u);
    const card = h('div', { class: 'pcard' },
      h('button', { onclick: () => open(p) }, h('img', { src: u, alt: '' })),
      h('div', { class: 'pi' },
        h('div', {}, h('b', {}, p.name), h('small', {}, `${fmt(p.updated)} · ${p.w}×${p.h}${p.kind === 'anim' ? ` · ${p.count || p.frames?.length} cuadros` : ` · ${p.layers?.length} capas`}`)),
        h('span', { class: 'badge ' + p.kind }, p.kind === 'anim' ? 'ANIM' : 'IMG'),
        h('button', { class: 'ib', html: icon('more'), onclick: (e) => popMenu(e.currentTarget, [
          { label: 'Abrir', icon: 'folder', run: () => open(p) },
          { label: 'Renombrar…', icon: 'text', run: async () => { const n = await promptText('Nombre', p.name); if (n) { p.name = n; await repo.put('projects', p); close(null); openProjects(); } } },
          { label: 'Eliminar', icon: 'trash', danger: true, run: async () => { if (await confirmBox('Eliminar proyecto', `¿Eliminar “${p.name}”? No se puede deshacer.`, 'Eliminar', 'danger')) { await repo.del('projects', p.id); close(null); openProjects(); } } },
        ]) })));
    return card;
  }) : h('p', { class: 'mut' }, 'Todavía no hay proyectos. Se guardan solos mientras trabajas.'));
  const open = async (p) => { close(null); if (p.kind === 'anim') { setTab('anim'); await anim.openProject(p); } else { setTab('editor'); await editor.openProject(p); } updateTop(); };
  await modal({
    title: 'Mis proyectos', wide: true, body: grid, onOpen: (_, c) => (close = c),
    actions: [{ label: 'Cerrar', value: null }, { label: 'Nueva animación', value: () => { setTab('anim'); anim.newAnimDialog(); } }, { label: 'Nuevo documento', kind: 'primary', value: () => { setTab('editor'); editor.newDocDialog(); } }],
  });
  urls.forEach(URL.revokeObjectURL);
}

/* ---------- ajustes ---------- */
async function openSettings() {
  const used = memUsed(), est = await navigator.storage?.estimate?.().catch(() => null);
  const row = (a, b) => [h('span', { class: 'mut' }, a), h('span', { class: 'mono' }, b)];
  const mb = (b) => (b / MB).toFixed(1) + ' MB';
  const body = h('div', { class: 'col' },
    toggle({ label: 'Vibración al tocar (Android; Safari iOS no la permite)', value: settings.haptics, onChange: (v) => { settings.haptics = v; saveSettings(); } }),
    h('label', { class: 'fld' }, 'Apple Pencil y dedos',
      seg([['auto', 'Automático'], ['on', 'Dedos solo navegan'], ['off', 'Dedos también dibujan']], settings.pencil, (v) => { settings.pencil = v; saveSettings(); })),
    h('p', { class: 'mut' }, 'Automático: al detectar el Apple Pencil, un dedo mueve el lienzo y dos hacen zoom. Toque con 2 dedos = deshacer, 3 dedos = rehacer.'),
    h('div', { class: 'lbl' }, 'Memoria del iPad'),
    h('div', { class: 'bar' }, h('i', { style: { width: Math.min(100, used / MEM.canvasBudget * 100) + '%' } })),
    h('div', { class: 'memgrid' },
      ...row('Capas del editor', mb(canvasBytes('layer') + canvasBytes('scratch'))),
      ...row('Pantalla y cachés', mb(canvasBytes('view'))),
      ...row('Firmas', mb(canvasBytes('sig'))),
      ...row('Animación', mb(canvasBytes('anim'))),
      ...row('Historial (deshacer)', mb(used - canvasBytes())),
      ...row('Total / tope', `${mb(used)} / ${mb(MEM.canvasBudget)}`),
      ...(est ? row('Almacenamiento usado', mb(est.usage || 0)) : [])),
    h('p', { class: 'mut' }, `Documento máximo ${(MEM.maxPixels / 1e6).toFixed(1)} MP. Si el iPad va lento, reduce el tamaño de imagen o combina capas.`),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn danger', onclick: async () => {
        if (!(await confirmBox('Borrar todo', 'Se eliminarán todos los proyectos y firmas guardados en este iPad.', 'Borrar todo', 'danger'))) return;
        for (const s of ['projects', 'signatures']) for (const it of await repo.all(s)) await repo.del(s, it.id);
        toast('Datos borrados');
      } }, 'Borrar datos guardados')),
    h('p', { class: 'mut mono' }, `Lienzo v${VERSION}`));
  modal({ title: 'Ajustes', body });
}

/* ---------- memoria en la barra ---------- */
function memTick() {
  const used = memUsed(), r = used / MEM.canvasBudget, el = $('#mem');
  el.textContent = Math.round(used / MB) + ' MB';
  el.classList.toggle('warn', r > 0.7 && r <= 0.9); el.classList.toggle('bad', r > 0.9);
}
setInterval(memTick, 1500);

/* ---------- teclado (Magic Keyboard / Smart Keyboard) ---------- */
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select') || document.querySelector('.modal')) return;
  if (MODS[tab].onKey?.(e)) e.preventDefault();
});

/* ---------- guardar al salir ---------- */
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { editor.saveProject(); anim.saveProject(); } });
window.addEventListener('pagehide', () => { editor.saveProject(); anim.saveProject(); });
// evitar el zoom de página por doble toque / gesto en iOS
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
window.addEventListener('error', (e) => { console.error(e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); if (/quota|memory/i.test(String(e.reason))) toast('Memoria o espacio insuficiente'); });

/* ---------- sin conexión ---------- */
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Nueva versión lista: cierra y abre Lienzo para actualizar', 4500); });
    });
  }).catch(() => {});
}

setTab(tab);
window.__lienzo = { editor, firmas, anim, setTab, VERSION };
