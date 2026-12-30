// Lienzo · video del proceso. Guarda una foto pequeña del lienzo después de cada cambio (≈20 KB) en
// IndexedDB, no en memoria. Al pasar de 600 fotos conserva una de cada dos.
import { h, icon, mkCanvas, freeCanvas, ctx2d, toBlob, repo, toast, modal, busy, deliver, stamp, sleep, cleanName } from './core.js';
const MAX = 600, SIDE = 720, key = (id, n) => `${id}:${String(n).padStart(7, '0')}`;
let id = null, n = 0, count = 0, ready = Promise.resolve(), chain = Promise.resolve();
export function open(docId) { id = docId; n = count = 0; ready = repo.keys('process', docId + ':').then((k) => { if (id !== docId) return; count = k.length; n = k.length ? +k.at(-1).split(':')[1] + 1 : 0; }).catch(() => {}); }
export const drop = (docId) => repo.delRange('process', docId + ':');
export function capture(doc, draw) {
  const did = doc.id, k = Math.min(1, SIDE / Math.max(doc.w, doc.h)), c = mkCanvas(Math.round(doc.w * k / 2) * 2, Math.round(doc.h * k / 2) * 2, 'tmp'); draw(ctx2d(c), k);
  chain = chain.then(async () => {
    await ready; const b = await toBlob(c, 'image/jpeg', 0.74); freeCanvas(c); if (!b || id !== did) return; await repo.put('process', { id: key(did, n++), b }); count++;
    if (count > MAX) { const ks = await repo.keys('process', did + ':'); for (let i = 1; i < ks.length; i += 2) await repo.del('process', ks[i]); count = Math.ceil(ks.length / 2); }
  }).catch((e) => { freeCanvas(c); console.warn('proceso', e); });
}
export async function play(doc) {
  await chain; const F = (await repo.range('process', doc.id + ':')).map((r) => r.b); if (F.length < 3) return toast('Dibuja un poco más: el video se arma con tus trazos', 2800);
  const first = await createImageBitmap(F.at(-1)), W = first.width, Q = first.height, cv = h('canvas', { width: W, height: Q, style: { width: '100%', maxHeight: '52vh', objectFit: 'contain', display: 'block', borderRadius: '4px', background: '#fff' } }), x = cv.getContext('2d'); first.close?.();
  let i = 0, on = true, alive = true; const fps = () => Math.min(30, Math.max(8, F.length / 12)); const paint = async (k) => { const b = await createImageBitmap(F[k]); x.fillStyle = '#fff'; x.fillRect(0, 0, W, Q); const s = Math.min(W / b.width, Q / b.height); x.drawImage(b, (W - b.width * s) / 2, (Q - b.height * s) / 2, b.width * s, b.height * s); b.close?.(); };
  const bar = h('input', { type: 'range', class: 'scrub', min: 0, max: F.length - 1, value: 0, 'aria-label': 'Avance', oninput: () => { on = false; sync(); i = +bar.value; paint(i); } }), btn = h('button', { class: 'ib', 'aria-label': 'Reproducir o pausar', onclick: () => { if (i >= F.length - 1) i = 0; on = !on; sync(); } }), sync = () => (btn.innerHTML = icon(on ? 'pause' : 'play')); sync();
  (async () => { while (alive) { const t = performance.now(); if (on) { await paint(i); bar.value = i; if (i < F.length - 1) i++; else { on = false; sync(); } } await sleep(Math.max(8, 1000 / fps() - (performance.now() - t))); } })();
  const r = await modal({ title: 'Así se hizo', wide: true, body: h('div', { class: 'col' }, cv, h('div', { class: 'row' }, btn, bar)), actions: [{ label: 'Cerrar', value: null }, { label: 'Guardar video', kind: 'primary', value: 'v' }] }); alive = false; if (r === 'v') await record(cv, paint, F.length, fps(), cleanName(doc.name) + ' proceso');
}
export const videoMime = () => (window.MediaRecorder && HTMLCanvasElement.prototype.captureStream ? ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) : null);
// Graba un canvas pintando n cuadros a tiempo real. paint(i) puede ser asíncrono
export async function record(cv, paint, n, fps, name, note = '') {
  const mime = videoMime(); if (!mime) return toast('Este navegador no puede grabar video', 3000); const done = busy('Grabando el video…'), chunks = []; let stream;
  try {
    await paint(0); stream = cv.captureStream(30); const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 7e6 }); rec.ondataavailable = (e) => e.data.size && chunks.push(e.data); const end = new Promise((r) => (rec.onstop = r)); rec.start(250); let t = performance.now();
    for (let i = 0; i < n; i++) { await paint(i); stream.getVideoTracks()[0]?.requestFrame?.(); if (i % 5 === 0) done.text(`Grabando el video… ${Math.round(i / n * 100)}%`); t += 1000 / fps; await sleep(Math.max(0, t - performance.now())); } await sleep(900); rec.stop(); await end;
  } catch (e) { console.error(e); toast('No se pudo grabar el video'); return; } finally { stream?.getTracks().forEach((t) => t.stop()); done(); }
  const b = new Blob(chunks, { type: mime.split(';')[0] }); if (!b.size) return toast('El video salió vacío. Inténtalo otra vez.'); deliver(b, `${name}-${stamp()}.${mime.includes('mp4') ? 'mp4' : 'webm'}`, note);
}
