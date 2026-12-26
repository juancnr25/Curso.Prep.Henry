/* Sincronización del Lector con Supabase.
   - Se conecta solo con una clave. De ella salen (PBKDF2) la huella que ubica tus datos y la llave que los cifra.
   - Todo viaja cifrado con AES-GCM: en Supabase no se puede leer ni el título de un libro.
   - Cada registro se une con el del otro equipo; nada se pisa a ciegas.
   Registros: b:<libro> ficha · c:<libro>:<n> contenido · p:<libro> página · n:<libro> subrayados, notas y tinta · s:2 estadísticas, separadas por equipo */
window.LectorSync = function (A) {
'use strict';
const CFG = window.LECTOR_SYNC_CFG || {
  url: 'https://uomjdvqhdnfpgaprzsra.supabase.co',
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVvbWpkdnFoZG5mcGdhcHJ6c3JhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyNDExNDAsImV4cCI6MjA5OTgxNzE0MH0.3A2_seCXg7nJqXldVai2xb8tXKRXh5kHKyaCOE_IGqU'
};
const KK = 'lector-clave', ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', PIEZA = 480000, SONDEO = 45000;
const te = new TextEncoder(), td = new TextDecoder();
const J = JSON.stringify;
// Comparación que no depende del orden de los campos
const orden = o => Array.isArray(o) ? (typeof o[0] === 'number' ? J(o) : '[' + o.map(orden).join() + ']') : o && typeof o === 'object' ? '{' + Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => J(k) + ':' + orden(o[k])).join() + '}' : J(o) || 'null';
const same = (a, b) => a === b || orden(a) === orden(b);
const err = (code, msg) => Object.assign(new Error(msg || code), {code});

/* ---- memoria local de la sincronización ---- */
let dbp = null;
const db = () => dbp || (dbp = new Promise((ok, no) => { const r = indexedDB.open('lector-sync', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => { dbp = null; no(r.error); }; }));
const op = async (mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
const k_ = k => sp.slice(0, 16) + '|' + k;
const rec = k => op('readonly', s => s.get(k_(k)));
const setRec = (k, v) => op('readwrite', s => s.put(v, k_(k)));
const delRec = k => op('readwrite', s => s.delete(k_(k)));
const recKeys = async pre => { const p = k_(pre), a = await op('readonly', s => s.getAllKeys(IDBKeyRange.bound(p, p + '\uffff'))); return a.map(x => x.slice(17)); };

/* ---- clave y cifrado ---- */
let clave = null, sp = null, aes = null;
const norm = k => String(k || '').normalize('NFC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
function nueva() { const r = crypto.getRandomValues(new Uint8Array(64)); let s = ''; for (const x of r) if (x < 248 && s.length < 16) s += ABC[x % 31]; return s.match(/.{4}/g).join('-'); }
async function derivar(k) {
  const base = await crypto.subtle.importKey('raw', te.encode(norm(k)), 'PBKDF2', false, ['deriveBits']);
  const b = new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2', salt:te.encode('lector-sync-v1'), iterations:300000, hash:'SHA-256'}, base, 512));
  return {sp: [...b.slice(0, 32)].map(x => x.toString(16).padStart(2, '0')).join(''), aes: await crypto.subtle.importKey('raw', b.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt'])};
}
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
let ffP = null;
const ff = () => ffP || (ffP = import(new URL('vendor/fflate.mjs', document.baseURI).href).catch(e => { ffP = null; throw e; }));
async function cifrar(u8, id) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:te.encode(id)}, aes, u8));
  const o = new Uint8Array(12 + ct.length); o.set(iv); o.set(ct, 12); return b64(o);
}
async function descifrar(s, id) { const u = unb64(s); return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM', iv:u.slice(0, 12), additionalData:te.encode(id)}, aes, u.slice(12))); }
const zip = async o => (await ff()).gzipSync(te.encode(J(o)), {level:6, mtime:0});
const unzip = async u => JSON.parse(td.decode((await ff()).gunzipSync(u)));
const pack = async (o, id) => cifrar(await zip(o), id), unpack = async row => unzip(await descifrar(row.data, row.id));
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s)))].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join('');

/* ---- red ---- */
async function rpc(fn, body, keep) {
  const c = new AbortController(), to = setTimeout(() => c.abort(), 60000), s = J(body);
  let r;
  try { r = await fetch(CFG.url + '/rest/v1/rpc/' + fn, {method:'POST', headers:{'Content-Type':'application/json', apikey:CFG.key, Authorization:'Bearer ' + CFG.key}, body:s, signal:c.signal, keepalive: !!keep && s.length < 50000}); }
  catch (e) { throw err('red'); } finally { clearTimeout(to); }
  if (!r.ok) throw err('http', 'Supabase respondió ' + r.status);
  try { return await r.json(); } catch (e) { throw err('red'); }
}
const FALLO = {'no-existe':'Esa clave ya no existe en la nube.', lleno:'No queda espacio en la nube. Quita algún libro.', grande:'Un registro es demasiado grande para la nube.', cupo:'Ya no se pueden crear más claves en este Supabase.'};
const put = (id, base, data, o = {}) => rpc('lector_put', {p_space:sp, p_id:id, p_base:base, p_data:data, p_del:!!o.del, p_dev:DEV}, o.keep);
const RID = id => encodeURIComponent(id), LID = r => decodeURIComponent(r.slice(2));
const DEV = (() => { const u = navigator.userAgent; if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return 'iPad'; if (/iPhone/.test(u)) return 'iPhone'; if (/Android/.test(u)) return 'Android'; if (/Windows/.test(u)) return 'PC'; if (/Macintosh/.test(u)) return 'Mac'; return 'otro equipo'; })();

/* ---- unir cambios de dos equipos ---- */
// B = lo último que ambos tenían igual, L = este equipo, R = la nube
function unirLista(B, L, R) {
  const m = a => new Map((a || []).map(x => [x.id, x])), b = m(B), l = m(L), r = m(R), out = [];
  for (const [id, x] of r) {
    const y = l.get(id), z = b.get(id);
    if (y) out.push(same(x, y) ? x : z && same(x, z) ? y : z && same(y, z) ? x : (y.m || y.d || 0) >= (x.m || x.d || 0) ? y : x);
    else if (!(z && same(x, z))) out.push(x);          // si no cambió en la nube y aquí falta, lo borraste aquí
  }
  for (const [id, y] of l) if (!r.has(id)) { const z = b.get(id); if (!(z && same(y, z))) out.push(y); }
  return out;
}
const unirNotas = (B, L, R) => { B = B || {}; return {hl:unirLista(B.hl, L.hl, R.hl), ink:unirLista(B.ink, L.ink, R.ink), notes:unirLista(B.notes, L.notes, R.notes)}; };
// Cada equipo escribe solo sus contadores y estos solo crecen: unir es quedarse con el mayor. Repetirlo no cambia nada.
function unirStats(L, R) {
  const ks = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])];
  const mx = (a, b) => { const o = {}; for (const k of ks(a, b)) { const x = (a || {})[k], y = (b || {})[k]; o[k] = Array.isArray(x || y) ? Array.from({length:24}, (_, i) => Math.max((x || [])[i] || 0, (y || [])[i] || 0)) : typeof (x ?? y) === 'number' ? Math.max(x || 0, y || 0) : x || y; } return o; };
  const mapa = (a, b) => { const o = {}; for (const k of ks(a, b)) o[k] = mx((a || {})[k], (b || {})[k]); return o; };
  const reg = (a, b) => ({days:mapa((a || {}).days, (b || {}).days), books:mapa((a || {}).books, (b || {}).books)});
  const antes = (a, b) => { const o = {}; for (const k of ks(a, b)) o[k] = [(a || {})[k], (b || {})[k]].filter(Boolean).sort()[0]; return o; };
  const ult = (a, b) => !a ? b : !b ? a : (b.t || 0) > (a.t || 0) || ((b.t || 0) === (a.t || 0) && orden(b) > orden(a)) ? b : a;
  const eq = {}; for (const k of ks(L.eq, R.eq)) { const a = (L.eq || {})[k], b = (R.eq || {})[k]; eq[k] = Object.assign({n:(a && a.n) || (b && b.n) || ''}, reg(a, b)); }
  const usa = ult(L.usa, R.usa), mismo = same(L.usa, R.usa);
  return {eq, hist: L.hist || R.hist ? reg(L.hist, R.hist) : null, usa, done:antes(L.done, R.done), goals:ult(L.goals, R.goals), ach: mismo ? antes(L.ach, R.ach) : (same(usa, L.usa) ? L.ach : R.ach) || {}};
}

/* ---- recibir ---- */
async function aplicar(row) {
  const st = await rec(row.id) || {}; if ((st.ver || 0) >= row.ver) return;
  const tipo = row.id[0], id = LID(row.id);
  if (tipo === 'b') {
    if (row.del) { await A.quitarLibro(id); await setRec(row.id, {ver:row.ver, del:1}); await delRec('p:' + RID(id)); await delRec('n:' + RID(id)); await delRec('x:' + RID(id)); return; }
    const m = await unpack(row);
    if (!(await A.tieneLibro(id))) { const g = await gemelo(m.fp, id); if (g) await A.renombrar(g, id); }
    await setRec(row.id, {ver:row.ver, meta:m}); return;
  }
  if (row.del || row.id === 's:-') { await setRec(row.id, {ver:row.ver}); return; }   // s:- es el registro de tiempo antiguo: ya no se usa
  const R = await unpack(row);
  if (tipo === 'p') {
    const L = A.pos(id);
    // Primer encuentro entre equipos: gana quien va más adelante. Después, la lectura más reciente.
    if (!st.ver && L && L.u != null) {
      const t = Math.max(L.t || 0, R.t) + 1;
      if ((L.f || 0) > (R.f || 0)) A.ponerPos(id, Object.assign({}, L, {t: L.t > R.t ? L.t : t}), null);
      else if ((R.f || 0) > (L.f || 0)) A.ponerPos(id, Object.assign({}, R, {t: R.t > (L.t || 0) ? R.t : t}), row.dev);
      dirty.add(id);
    } else if (!L || R.t > (L.t || 0)) await A.ponerPos(id, R, row.dev);
    await setRec(row.id, {ver:row.ver, t:R.t}); return;
  }
  // notas y estadísticas: unión de tres partes
  const base = st.pend && (R.w || []).includes(st.pend.n) ? st.pend.d : st.base; // lo subí yo y se cortó antes de confirmarlo
  const w = R.w || []; delete R.w;
  if (tipo === 'n') {
    if (A.ocupado(id)) throw err('luego');
    // Si aquí no está el libro (por ejemplo, iOS borró los datos), lo que falta no cuenta como borrado
    const L = await A.notas(id), M = unirNotas(await A.tieneLibro(id) ? base : null, L, R);
    if (!same(M, L)) await A.ponerNotas(id, M);
    if (!same(M, R)) dirty.add(id);
  } else if (tipo === 's') {
    const L = A.stats(), M = unirStats(L, R);
    if (!same(M, L)) A.ponerStats(M);
    if (!same(M, R)) dirtyS = true;
  }
  await setRec(row.id, {ver:row.ver, base:R, w});
}
async function bajar() {
  let cursor = (await rec('cursor')) || 0;
  for (;;) {
    const r = await rpc('lector_pull', {p_space:sp, p_since:cursor});
    if (!r.ok) throw err(r.err, FALLO[r.err]);
    const rows = r.rows.slice().sort((a, b) => (a.id[0] === 'b' ? 0 : 1) - (b.id[0] === 'b' ? 0 : 1) || a.ver - b.ver);
    for (const row of rows) await aplicar(row);
    if (r.upto !== cursor) { cursor = r.upto; await setRec('cursor', cursor); }
    if (!r.more) return;
  }
}

/* ---- enviar ---- */
const dirty = new Set(); let dirtyS = true, full = true;
async function enviado(ver) { const c = (await rec('cursor')) || 0; if (ver === c + 1) await setRec('cursor', ver); }  // nadie más escribió: no hace falta volver a bajarlo
async function mandarPos(id) {
  const rid = 'p:' + RID(id);
  for (let i = 0; i < 4; i++) {
    const L = A.pos(id), st = await rec(rid) || {}; if (!L || !(L.t > (st.t || 0))) return;
    const o = {t:L.t, f:L.f || 0}; for (const k of ['u', 'a', 'off']) if (L[k] != null) o[k] = L[k];
    const r = await put(rid, st.ver || 0, await pack(o, rid), {keep:document.hidden});
    if (r.ok) { await setRec(rid, {ver:r.ver, t:L.t}); await enviado(r.ver); return; }
    if (r.err !== 'conflicto') throw err(r.err, FALLO[r.err]);
    if (!r.row.ok) { await delRec(rid); continue; }
    await aplicar(r.row);
  }
}
async function mandarUnido(rid, leer, vacio) {
  for (let i = 0; i < 5; i++) {
    const L = await leer(), st = await rec(rid) || {}; if (same(L, st.base || vacio)) return;
    const d = JSON.parse(J(L)), n = Math.random().toString(36).slice(2, 10), w = [...(st.w || []), n].slice(-8);
    await setRec(rid, Object.assign({}, st, {pend:{n, d}}));
    const r = await put(rid, st.ver || 0, await pack(Object.assign({}, d, {w}), rid));
    if (r.ok) { await setRec(rid, {ver:r.ver, base:d, w}); await enviado(r.ver); return; }
    if (r.err !== 'conflicto') throw err(r.err, FALLO[r.err]);
    if (!r.row.ok) { await setRec(rid, {}); continue; }
    await aplicar(r.row);
  }
}
const VN = {hl:[], ink:[], notes:[]};
async function huella(id, book) {
  const k = 'x:' + RID(id), h = await rec(k); if (h) return h;
  const b = book || await A.libro(id); if (!b) return null;
  const x = await sha(J([b.title, b.units.map(u => [u.num || '', u.title || '', u.sub || '', u.part || '', u.paras])])); await setRec(k, x); return x;
}
// El mismo libro agregado por separado en dos equipos se reconoce por su texto y pasa a ser uno solo
async function gemelo(fp, menos) {
  if (!fp) return null;
  for (const id of await A.ids()) if (id !== menos) { const st = await rec('b:' + RID(id)); if (!(st && st.ver) && await huella(id) === fp) return id; }
  return null;
}
async function subirLibro(id) {
  const rid = 'b:' + RID(id), b = await A.libro(id); if (!b) return;
  const fp = await huella(id, b), z = await zip(b), n = Math.max(1, Math.ceil(z.length / PIEZA));
  for (let i = 0; i < n; i++) {
    const c = `c:${RID(id)}:${i}`, r = await put(c, null, await cifrar(z.subarray(i * PIEZA, (i + 1) * PIEZA), c));
    if (!r.ok) throw err(r.err, FALLO[r.err]);
  }
  const m = {t:b.title, au:b.author || '', ch:b.chars, ad:b.added, src:b.source || '', n, fp}, r = await put(rid, 0, await pack(m, rid));
  if (r.ok) await setRec(rid, {ver:r.ver, meta:m}); else if (r.err === 'conflicto') await aplicar(r.row); else throw err(r.err, FALLO[r.err]);
}
async function bajarLibro(id, m) {
  const ps = [];
  for (let i = 0; i < m.n; i++) { const c = `c:${RID(id)}:${i}`, r = await rpc('lector_get', {p_space:sp, p_id:c}); if (!r.ok) throw err('incompleto', 'Falta una parte de «' + m.t + '» en la nube.'); ps.push(await descifrar(r.data, c)); }
  const z = new Uint8Array(ps.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of ps) { z.set(p, o); o += p.length; }
  const b = await unzip(z); b.id = id; await A.ponerLibro(b); if (m.fp) await setRec('x:' + RID(id), m.fp);
  for (const k of ['p:', 'n:']) { const rid = k + RID(id), r = await rpc('lector_get', {p_space:sp, p_id:rid}); if (r.ok) { await delRec(rid); await aplicar(r); } }
}
async function enviar() {
  // libros quitados aquí
  for (const k of await recKeys('q:')) {
    const id = LID(k), rid = 'b:' + RID(id), st = await rec(rid);
    if (st && st.ver && !st.del) { const r = await put(rid, null, null, {del:true}); if (!r.ok) throw err(r.err, FALLO[r.err]); await setRec(rid, {ver:r.ver, del:1}); await delRec('p:' + RID(id)); await delRec('n:' + RID(id)); }
    await delRec('x:' + RID(id)); await delRec(k);
  }
  const ids = await A.ids(), nube = new Map(); let fallo = null;
  for (const k of await recKeys('b:')) { const st = await rec(k); if (st && st.ver && !st.del) nube.set(LID(k), st.meta); }
  const todo = full ? new Set(ids) : new Set(dirty); full = false; dirty.clear();
  try {
    for (const id of todo) if (nube.has(id)) { await mandarPos(id); await mandarUnido('n:' + RID(id), () => A.notas(id), VN); }
    const sub = ids.filter(id => !nube.has(id)), baj = [...nube.keys()].filter(id => !ids.includes(id));
    let i = 0;
    for (const id of sub) { estado('ocupado', `Subiendo libros: ${++i} de ${sub.length}`); await subirLibro(id); await mandarPos(id); await mandarUnido('n:' + RID(id), () => A.notas(id), VN); }
    if (dirtyS) { dirtyS = false; try { await mandarUnido('s:2', async () => A.stats(), null); } catch (e) { dirtyS = true; throw e; } }
    i = 0;
    for (const id of baj) {
      estado('ocupado', `Descargando libros: ${++i} de ${baj.length}`);
      try { await bajarLibro(id, nube.get(id)); A.refrescar(); } catch (e) { if (e.code === 'red') throw e; fallo = e; }
    }
  } catch (e) { todo.forEach(x => dirty.add(x)); throw e; }
  if (fallo) throw fallo;
}

/* ---- buzón: libros nuevos que Claude deja para esta clave ----
   Cada archivo llega cifrado con su propia llave; solo quien tiene tu clave de sincronización recibe esa llave.
   Un fallo aquí nunca detiene la sincronización: se intenta otra vez más tarde. */
let buzonT = 0;
async function buzon() {
  if (Date.now() - buzonT < 300000) return;
  const r = await rpc('lector_buzon_ver', {p_space:sp}); if (!r.ok) return;
  let falta = false;
  for (const x of r.libros) {
    const id = 'buzon-' + x.id, vis = 'z:' + x.id;
    if (await rec(vis)) continue;
    const st = await rec('b:' + RID(id));                                    // otro equipo ya lo recibió, o lo quitaste
    if ((st && st.ver) || await A.tieneLibro(id)) { await setRec(vis, 1); continue; }
    try {
      estado('ocupado', 'Recibiendo «' + x.t + '»');
      const q = await fetch(x.url, {cache:'no-store'}); if (!q.ok) throw err('http');
      const u = new Uint8Array(await q.arrayBuffer()), k = await crypto.subtle.importKey('raw', Uint8Array.from(x.k.match(/../g), h => parseInt(h, 16)), 'AES-GCM', false, ['decrypt']);
      const z = new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM', iv:u.slice(0, 12), additionalData:te.encode(x.id)}, k, u.slice(12)));
      const b = await A.importar(td.decode((await ff()).gunzipSync(z))); b.id = id;
      // Si ya lo habías cargado a mano, no se repite
      const fp = await sha(J([b.title, b.units.map(u => [u.num || '', u.title || '', u.sub || '', u.part || '', u.paras])])); let ya = false;
      for (const c of await recKeys('b:')) { const m = await rec(c); if (m && !m.del && m.meta && m.meta.fp === fp) ya = true; }
      if (!ya) for (const i of await A.ids()) if (await huella(i) === fp) { ya = true; break; }
      if (!ya) { await A.ponerLibro(b); await A.refrescar(); A.llego(b.title); }
      await setRec(vis, 1);
    } catch (e) { falta = true; console.warn('buzón', x.id, e); }
  }
  if (!falta) buzonT = Date.now();
}

/* ---- ciclo ---- */
let corriendo = null, otra = false, tmr = 0, sondeo = 0, est = {s:'off', msg:'', t:0};
function estado(s, msg) { est = {s, msg:msg || '', t: s === 'ok' ? Date.now() : est.t}; A.alCambiar(est); }
const conCandado = fn => navigator.locks ? navigator.locks.request('lector-sync', fn) : fn();
function correr() {
  if (!sp) return Promise.resolve();
  if (corriendo) { otra = true; return corriendo; }
  corriendo = (async () => {
    clearTimeout(tmr); tmr = 0; let luego = 0; const mio = sp;
    try { if (est.s !== 'ok') estado('ocupado', 'Sincronizando…'); await conCandado(async () => {
      // Al salir de la app, la página va primero: iOS da muy poco tiempo
      if (document.hidden) for (const id of [...dirty]) { const b = await rec('b:' + RID(id)); if (b && b.ver && !b.del) await mandarPos(id); }
      await bajar(); if (!document.hidden) try { await buzon(); } catch (e) { console.warn('buzón', e); } await enviar();
    }); if (sp === mio) estado('ok'); }
    catch (e) {
      if (sp !== mio) return;
      if (e.code === 'luego') luego = 4000;
      else if (e.code === 'red') { estado('sinred', 'Sin conexión. Se enviará cuando vuelva el internet.'); }
      else { estado('error', e.name === 'OperationError' ? 'No pude leer los datos de la nube con esta clave.' : e.message || String(e)); console.warn('sync', e); }
    } finally { corriendo = null; if (otra) { otra = false; luego = luego || 800; } if (luego) pronto(luego); }
  })();
  return corriendo;
}
function pronto(ms) { if (!sp) return; const t = Date.now() + ms; if (tmr && pronto.t <= t) return; clearTimeout(tmr); pronto.t = t; tmr = setTimeout(() => { tmr = 0; correr(); }, ms); }
function arrancar() { clearInterval(sondeo); sondeo = setInterval(() => { if (!document.hidden && est.s !== 'error') correr(); }, SONDEO); return correr(); }
addEventListener('online', () => pronto(500));
document.addEventListener('visibilitychange', () => { if (sp) correr(); });

/* ---- para la app ---- */
async function conectar(k, crear) {
  if (norm(k).length < 12) throw err('corta', 'La clave tiene 16 letras y números. Revísala.');
  const d = await derivar(k), r = await rpc('lector_open', {p_space:d.sp, p_create:!!crear});
  if (!r.ok) throw err(r.err, r.err === 'no-existe' ? 'No encuentro esa clave. Revisa que esté igual que en tu otro equipo.' : FALLO[r.err]);
  if (corriendo) await corriendo;
  clave = String(k).trim(); sp = d.sp; aes = d.aes; A.guardar(KK, clave);
  // Reconexión: se vuelve a comparar todo sin tomar como borrado lo que falte aquí
  await delRec('cursor'); for (const p of ['p:', 'n:']) for (const x of await recKeys(p)) await delRec(x);
  await delRec('s:2'); full = true; dirtyS = true; est.t = 0;
  buzonT = 0; arrancar(); return clave;
}
return {
  get activa() { return !!sp || !!A.leer(KK); }, get clave() { return clave || A.leer(KK); }, get estado() { return est; }, equipo:DEV,
  iniciar() { return this.lista = this._ini(); },
  async _ini() { const k = A.leer(KK); if (!k) return; clave = k; try { const d = await derivar(k); sp = d.sp; aes = d.aes; } catch (e) { return estado('error', 'Este navegador no permite cifrar los datos.'); } arrancar(); },
  crear: () => conectar(nueva(), true), conectar: k => conectar(k, false), ahora: () => { full = true; buzonT = 0; dirtyS = true; return correr(); },
  desconectar() { clearInterval(sondeo); clearTimeout(tmr); tmr = 0; sp = aes = clave = null; A.borrar(KK); dirty.clear(); estado('off'); },
  tocar(que, id) { if (!sp) return; if (que === 's') { dirtyS = true; return pronto(60000); } if (id) dirty.add(id); pronto(que === 'p' ? 2500 : que === 'b' ? 600 : 4000); },
  async quitado(id) { if (!A.leer(KK)) return; if (!sp) await this.lista; if (sp) { await setRec('q:' + RID(id), 1); dirty.delete(id); pronto(300); } },
  _: {unirLista, unirStats, unirNotas, norm, derivar}
};
};
