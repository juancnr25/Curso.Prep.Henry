/* Importadores del Lector: convierten PDF, EPUB, DOCX, TXT, MD, HTML (con figuras) y JSON
   al formato interno { title, author, cover, units:[{title, num, sub, part, paras[]}] } */
(function () {
'use strict';
const BASE = new URL('./', document.currentScript ? document.currentScript.src : location.href).href;
const ROMAN = /^(?=[IVXLCDM])M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})\.?$/;
const CHAP_RX = /^(cap[ií]tulo|chapter|parte|part|libro|book|pr[oó]logo|prologue|ep[ií]logo|epilogue|introducci[oó]n|introduction|prefacio|preface|pre[aá]mbulo|ap[eé]ndice|appendix|conclusi[oó]n|conclusion|agradecimientos|reconocimientos|acknowledg|nota del autor|interludio)\b/i;
const PART_RX = /^(parte|part|libro|book|secci[oó]n)\b/i;
const TERM = /[.!?:;»"”’)\]…]$/;
const norm = s => s.replace(/\s+/g, ' ').trim();
/* Cursivas y negritas: mientras se arma el libro viajan como marcas dentro del texto y finalize() las
   pasa a unit.fmt = {párrafo: [[inicio, fin, 1 cursiva | 2 negrita | 3 ambas]]}. El texto queda limpio,
   así los subrayados y la sincronización no cambian. */
const M = { i: ['\uE010', '\uE011'], b: ['\uE012', '\uE013'] }, RX_M = /[\uE010-\uE013]/g;
const plano = s => String(s).replace(RX_M, '');
const env = (t, k) => plano(t).trim() ? M[k][0] + t + M[k][1] : t;
function quitarMarcas(p) {
  if (p.search(RX_M) < 0) return { p: norm(p), f: null };
  let out = '', i = 0, b = 0, runs = [], ini = 0, est = 0;
  const corte = n => { if (n === est) return; if (est && out.length > ini) runs.push([ini, out.length, est]); ini = out.length; est = n; };
  for (const c of p) {
    if (c === M.i[0]) i++; else if (c === M.i[1]) i = Math.max(0, i - 1); else if (c === M.b[0]) b++; else if (c === M.b[1]) b = Math.max(0, b - 1);
    else { if (/\s/.test(c)) { if (!out || out.endsWith(' ')) continue; corte((i ? 1 : 0) | (b ? 2 : 0)); out += ' '; } else { corte((i ? 1 : 0) | (b ? 2 : 0)); out += c; } }
  }
  corte(0);
  const n = out.trimEnd().length; out = out.slice(0, n);
  runs = runs.map(r => [r[0], Math.min(n, r[1]), r[2]]).filter(r => r[1] > r[0]);
  return { p: out, f: runs.length ? runs : null };
}
function ponerMarcas(p, f) {
  if (!f) return p; let o = '', k = 0;
  for (const [a, z, t] of f) { let x = p.slice(a, z); if (t & 1) x = env(x, 'i'); if (t & 2) x = env(x, 'b'); o += p.slice(k, a) + x; k = z; }
  return o + p.slice(k);
}
const key = s => norm(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]/g, '');

let fflateP = null;
function fflate() { return fflateP || (fflateP = import(BASE + 'vendor/fflate.mjs')); }
async function unzip(buf) {
  const { unzipSync } = await fflate();
  return unzipSync(new Uint8Array(buf));
}
function decodeText(bytes) {
  let t = new TextDecoder('utf-8').decode(bytes);
  if ((t.match(/�/g) || []).length > 3) t = new TextDecoder('windows-1252').decode(bytes);
  return t.replace(/^﻿/, '');
}
function baseName(n) { return n.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim(); }
function joinLine(a, b) {
  if (!a) return b;
  if (/[A-Za-zÀ-ÿ]-$/.test(a)) {
    if (/^[a-záéíóúñü]/.test(b)) return a.slice(0, -1) + b;   // guion de corte de palabra
    return a + b;                                            // guion real (Madeira-Mamoré)
  }
  return a + ' ' + b;
}
async function imgToDataURL(blob, maxW = 360) {
  try {
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, maxW / bmp.width);
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch (e) { return null; }
}

// Imagen interior: conserva los dibujos pequeños tal cual y reduce las fotos grandes
async function figURL(blob, maxW) {
  try {
    const bmp = await createImageBitmap(blob); if (bmp.width < 48 || bmp.height < 24) return null;
    const s = Math.min(1, maxW / bmp.width), w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
    if (s === 1 && blob.size < 160000 && /png|jpe?g|webp|gif/.test(blob.type)) return { src: await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); }), w, h };
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
    return { src: c.toDataURL('image/jpeg', 0.82), w, h };
  } catch (e) { return null; }
}

/* ---------------- Unidades a partir de bloques ---------------- */
// blocks: [{t:'h', level, text} | {t:'p', text}]
function unitsFromBlocks(blocks, splitLevel) {
  const units = []; let cur = null, part = null;
  const push = () => { if (cur && (cur.paras.length || cur.title || cur.num)) units.push(cur); };
  for (const b of blocks) {
    if (b.t === 'h' && b.level <= splitLevel) {
      if (PART_RX.test(b.text) && b.level < splitLevel) { part = b.text; continue; }
      if (cur && !cur.paras.length && (cur.title || cur.num) && !cur.sub) { cur.sub = b.text; continue; }
      push(); cur = makeUnit(b.text, part); part = null;
    } else {
      if (!cur) cur = { title: '', paras: [] };
      if (b.t === 'h') cur.paras.push('\uE001' + b.text); else cur.paras.push(b.text);   // subtítulo dentro del capítulo
    }
  }
  push();
  return units;
}
function makeUnit(text, part) {
  const t = norm(plano(text));
  const u = { title: t, paras: [] };
  if (ROMAN.test(t) || /^\d{1,3}\.?$/.test(t)) { u.num = t.replace(/\.$/, ''); u.title = ''; }
  if (part) u.part = part;
  return u;
}

/* ---------------- PDF ---------------- */
async function fromPDF(buf, name, progress) {
  const pdfjs = await import(BASE + 'vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = BASE + 'vendor/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true }).promise;
  const N = doc.numPages;
  let meta = {}; try { meta = (await doc.getMetadata()).info || {}; } catch (e) {}
  const pages = []; let chars = 0;
  for (let p = 1; p <= N; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const lines = buildLines(tc.items);
    lines.forEach(l => chars += l.text.length);
    pages.push({ lines, w: vp.width, h: vp.height });
    page.cleanup();
    if (p % 4 === 0 || p === N) progress(p / N * 0.9, `Leyendo página ${p} de ${N}`);
  }
  if (chars < N * 40) throw new Error('Este PDF parece escaneado: sus páginas son imágenes y no tienen texto que se pueda extraer.');
  // portada: primera página renderizada
  let cover = null;
  try {
    const pg = await doc.getPage(1); const v0 = pg.getViewport({ scale: 1 }); const s = 360 / v0.width; const v = pg.getViewport({ scale: s });
    const c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
    await pg.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
    cover = c.toDataURL('image/jpeg', 0.8);
  } catch (e) {}
  progress(0.93, 'Reconstruyendo párrafos y capítulos');
  let outline = null;
  try { outline = await pdfOutline(doc); } catch (e) {}
  await doc.destroy();
  const units = pdfUnits(pages, outline);
  return { title: norm(meta.Title || '') || baseName(name), author: norm(meta.Author || ''), cover, units, source: 'pdf' };
}
function buildLines(items) {
  const lines = []; let cur = null;
  for (const it of items) {
    if (!it.str && !it.hasEOL) continue;
    const t = it.transform, x = t[4], y = t[5];
    const size = Math.hypot(t[2], t[3]) || it.height || 10;
    if (!it.str.trim()) { if (cur && it.hasEOL) cur.eol = true; if (cur && it.str) cur.items.push({ x, w: it.width, s: it.str, size }); continue; }
    if (!cur || cur.eol || Math.abs(y - cur.y) > Math.max(2, 0.5 * Math.min(size, cur.size))) {
      cur = { y, size, items: [] }; lines.push(cur);
    }
    cur.items.push({ x, w: it.width, s: it.str, size });
    if (it.hasEOL) cur.eol = true;
  }
  return lines.map(l => {
    const its = l.items.slice().sort((a, b) => a.x - b.x);
    let text = '', end = null, big = 0, bigLen = 0;
    for (const i of its) {
      if (end != null && i.x - end > 0.18 * i.size && !/\s$/.test(text) && !/^\s/.test(i.s)) text += ' ';
      text += i.s; end = i.x + i.w;
      if (i.s.trim().length > bigLen) { bigLen = i.s.trim().length; big = i.size; }
    }
    const xs = its.filter(i => i.s.trim());
    return { text: norm(text), x: xs.length ? xs[0].x : 0, xr: end || 0, y: l.y, size: big || l.size };
  }).filter(l => l.text);
}
async function pdfOutline(doc) {
  const ol = await doc.getOutline();
  if (!ol || ol.length < 2) return null;
  async function pageOf(dest) {
    try {
      if (typeof dest === 'string') dest = await doc.getDestination(dest);
      if (!dest) return null;
      return await doc.getPageIndex(dest[0]);
    } catch (e) { return null; }
  }
  const out = [];
  const withKids = ol.filter(o => o.items && o.items.length).length;
  const parts = withKids >= 2 && withKids >= ol.length * 0.5;
  for (const o of ol) {
    const pi = await pageOf(o.dest);
    if (parts) {
      let first = true;
      for (const k of o.items) { const kp = await pageOf(k.dest); if (kp != null) { out.push({ title: norm(k.title), page: kp, part: first ? norm(o.title) : null }); first = false; } }
      if (first && pi != null) out.push({ title: norm(o.title), page: pi });
    } else if (pi != null) out.push({ title: norm(o.title), page: pi });
  }
  out.sort((a, b) => a.page - b.page);
  const distinct = new Set(out.map(o => o.page)).size;
  const span = out.length ? out[out.length - 1].page - out[0].page : 0;
  // índices de mala calidad (todo apunta a la página 1, etc.) se ignoran
  if (out.length < 3 || distinct < Math.max(3, out.length * 0.5) || span < doc.numPages * 0.3) return null;
  return out;
}
function mode(arr, r = 1) {
  const m = new Map(); let best = null, bc = 0;
  for (const [v, w] of arr) { const k = Math.round(v / r) * r; const c = (m.get(k) || 0) + w; m.set(k, c); if (c > bc) { bc = c; best = k; } }
  return best;
}
function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }
function pdfUnits(pages, outline) {
  const N = pages.length;
  // 1) encabezados y pies repetidos
  const cnt = new Map();
  const nk = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  pages.forEach(pg => {
    const seen = new Set();
    [...pg.lines.slice(0, 3), ...pg.lines.slice(-3)].forEach(l => { const k = nk(l.text); if (!seen.has(k)) { seen.add(k); cnt.set(k, (cnt.get(k) || 0) + 1); } });
  });
  const thr = Math.max(3, N * 0.15);
  const all = [];
  pages.forEach(pg => pg.lines.forEach(l => all.push([l.size, l.text.length])));
  const body = mode(all, 0.5) || 10;
  pages.forEach(pg => {
    const n = pg.lines.length;
    pg.lines = pg.lines.filter((l, i) => {
      const edge = i < 3 || i >= n - 3;
      if (edge && cnt.get(nk(l.text)) >= thr && l.text.length < 90) return false;
      if (edge && /^[-–—|\s]*\d{1,4}[-–—|\s]*$/.test(l.text) && l.size <= body * 1.15) return false;
      return true;
    });
  });
  // 2) métricas
  const widths = [], gaps = [];
  pages.forEach(pg => {
    const lefts = pg.lines.filter(l => Math.abs(l.size - body) < body * 0.15).map(l => [l.x, 1]);
    pg.left = mode(lefts, 1) ?? 0;
    pg.lines.forEach((l, i) => {
      if (Math.abs(l.size - body) < body * 0.15 && l.text.length > 30) widths.push(l.xr - l.x);
      const nx = pg.lines[i + 1]; if (nx && Math.abs(nx.size - body) < body * 0.15) { const g = l.y - nx.y; if (g > 0) gaps.push(g); }
    });
  });
  const full = median(widths) || 300, gap = median(gaps) || body * 1.3;
  // 3) secuencia de líneas con marcas
  const seq = [];
  pages.forEach((pg, pi) => pg.lines.forEach((l, i) => {
    const prev = pg.lines[i - 1];
    const gapAbove = prev ? prev.y - l.y : Infinity;
    const center = (l.x + l.xr) / 2, cx = pg.w / 2;
    const centered = Math.abs(center - cx) < pg.w * 0.08 && (l.xr - l.x) < full * 0.7;
    seq.push(Object.assign({}, l, { page: pi, first: i === 0, last: i === pg.lines.length - 1, gapAbove, centered, left: pg.left, pw: pg.w }));
  }));
  // 4) detección de títulos
  const isHeading = l => {
    const len = l.text.length;
    if (len > 90) return false;
    const isolated = l.first || l.gapAbove > gap * 1.8;
    if (l.size >= body * 1.3 && len <= 80) return true;
    if ((ROMAN.test(l.text) || /^\d{1,3}\.?$/.test(l.text)) && (l.centered || l.size > body * 1.1) && isolated) return true;
    if (CHAP_RX.test(l.text) && len <= 60 && isolated && (l.centered || l.size > body * 1.05 || l.first)) return true;
    return false;
  };
  const pageLines = []; seq.forEach((l, i) => { (pageLines[l.page] = pageLines[l.page] || []).push(i); });
  const marks = new Array(seq.length).fill(null); // 'h' | 'part' | 'skip'
  if (outline) {
    for (const o of outline) {
      const idx = pageLines[o.page]; if (!idx || !idx.length) continue;
      const k = key(o.title); let hit = -1, consumed = 0;
      for (let j = 0; j < Math.min(idx.length, 8) && hit < 0; j++) {
        let acc = '';
        for (let m = j; m < Math.min(idx.length, j + 4); m++) {
          acc = key(acc + ' ' + seq[idx[m]].text);
          if (acc && (k === acc || (k.startsWith(acc) && acc.length > 1))) { if (k === acc) { hit = j; consumed = m - j + 1; break; } } else break;
        }
      }
      const start = hit >= 0 ? idx[hit] : idx[0];
      marks[start] = { t: 'h', title: o.title, part: o.part, skip: hit >= 0 ? consumed : 0 };
    }
  } else {
    for (let i = 0; i < seq.length; i++) if (isHeading(seq[i])) marks[i] = { t: 'h' };
    // páginas casi vacías seguidas de un capítulo = título de parte
    for (let p = 0; p < N; p++) {
      const idx = pageLines[p]; if (!idx || !idx.length || idx.length > 2) continue;
      if (idx.some(i => seq[i].text.length > 40)) continue;
      let q = p + 1; while (q < N && !(pageLines[q] && pageLines[q].length)) q++;
      if (q >= N) continue;
      const nxt = pageLines[q][0];
      if (marks[nxt] && marks[nxt].t === 'h') { idx.forEach(i => marks[i] = { t: 'part' }); }
    }
  }
  // 5) recorrer y construir
  const units = []; let cur = null, para = null, prev = null, part = null, headBuf = null;
  const flush = () => { if (para && cur) { const t = norm(para); if (t) cur.paras.push(t); } para = null; };
  const newUnit = u => { flush(); if (cur && (cur.paras.length || cur.title || cur.num)) units.push(cur); cur = u; prev = null; };
  for (let i = 0; i < seq.length; i++) {
    const l = seq[i], m = marks[i];
    if (m && m.t === 'part') { const t = seq.filter((x, j) => marks[j] && marks[j].t === 'part' && x.page === l.page).map(x => x.text).join(' '); if (part !== t) part = t; continue; }
    if (m && m.t === 'h') {
      if (outline) {
        const u = makeUnit(m.title, m.part || null); newUnit(u);
        if (m.skip) { i += m.skip - 1; }
        continue;
      }
      // encadenar títulos consecutivos (Capítulo 3 / El regreso)
      if (headBuf && i - headBuf.i === 1 && !cur.paras.length && !para) {
        if (!cur.num && !cur.title) cur.title = l.text; else if (!cur.sub) cur.sub = l.text; else cur.sub += ' ' + l.text;
        headBuf.i = i; continue;
      }
      if (PART_RX.test(l.text) && l.text.length < 40) {
        const nx = seq[i + 1];
        if (nx && marks[i + 1] && marks[i + 1].t === 'h') { part = l.text; continue; }
      }
      const u = makeUnit(l.text, part); part = null; newUnit(u); headBuf = { i }; continue;
    }
    if (!cur) cur = { title: '', paras: [] };
    const w = l.xr - l.x;
    const indent = l.x - l.left;
    const indented = indent > body * 0.6 && indent < l.pw * 0.3;
    let np;
    if (!prev || !para) np = true;
    else {
      const pShort = (prev.xr - prev.x) < full * 0.82, pTerm = TERM.test(prev.text);
      const bigGap = l.page === prev.page && l.gapAbove > gap * 1.55;
      if (bigGap) np = true;
      else if (indented) np = pTerm || pShort;
      else np = pShort && pTerm;
      if (l.page === prev.page && l.size < body * 0.85 && prev.size >= body * 0.85) np = true; // notas al pie
    }
    if (np) { flush(); para = l.text; } else para = joinLine(para, l.text);
    prev = l;
  }
  newUnit(null);
  return units;
}

/* ---------------- EPUB ---------------- */
async function fromEPUB(buf, name, progress) {
  const files = await unzip(buf);
  const get = p => files[p] || files[decodeURIComponent(p)];
  const xml = (s, type = 'application/xml') => new DOMParser().parseFromString(s, type);
  const cont = xml(decodeText(get('META-INF/container.xml')));
  const opfPath = cont.getElementsByTagName('rootfile')[0].getAttribute('full-path');
  const dir = opfPath.includes('/') ? opfPath.replace(/[^/]+$/, '') : '';
  const resolve = (base, href) => { const u = new URL(href, 'http://x/' + base); return decodeURIComponent(u.pathname.slice(1)); };
  const opf = xml(decodeText(get(opfPath)));
  const md = tag => { const e = opf.getElementsByTagNameNS('*', tag)[0]; return e ? norm(e.textContent) : ''; };
  const manifest = {};
  for (const it of opf.getElementsByTagNameNS('*', 'item')) manifest[it.getAttribute('id')] = { href: resolve(dir, it.getAttribute('href')), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' };
  // índice (nav EPUB3 o NCX)
  const tocMap = {}, partOf = {};
  const navItem = Object.values(manifest).find(m => /\bnav\b/.test(m.props));
  const ncxItem = Object.values(manifest).find(m => m.type === 'application/x-dtbncx+xml');
  try {
    if (navItem) {
      const nd = xml(decodeText(get(navItem.href)), 'application/xhtml+xml');
      const nav = [...nd.getElementsByTagName('nav')].find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || nd.getElementsByTagName('nav')[0];
      const walk = (ol, parent) => { for (const li of [...ol.children].filter(c => c.localName === 'li')) {
        const a = [...li.children].find(c => c.localName === 'a' || c.localName === 'span');
        const sub = [...li.children].find(c => c.localName === 'ol');
        const t = a ? norm(a.textContent) : '';
        if (a && a.getAttribute('href')) { const h = resolve(navItem.href, a.getAttribute('href')).split('#')[0]; if (!tocMap[h]) tocMap[h] = t; if (parent) partOf[h] = partOf[h] || parent; }
        if (sub) walk(sub, sub.children.length ? t : parent);
      } };
      const ol = nav && [...nav.getElementsByTagName('ol')][0]; if (ol) walk(ol, null);
    } else if (ncxItem) {
      const nd = xml(decodeText(get(ncxItem.href)));
      const walk = (el, parent) => { for (const np of [...el.children].filter(c => c.localName === 'navPoint')) {
        const t = norm(np.getElementsByTagNameNS('*', 'text')[0]?.textContent || '');
        const src = np.getElementsByTagNameNS('*', 'content')[0]?.getAttribute('src');
        if (src) { const h = resolve(ncxItem.href, src).split('#')[0]; if (!tocMap[h]) tocMap[h] = t; if (parent) partOf[h] = partOf[h] || parent; }
        if ([...np.children].some(c => c.localName === 'navPoint')) walk(np, t);
      } };
      walk(nd.getElementsByTagNameNS('*', 'navMap')[0], null);
    }
  } catch (e) {}
  // portada
  let cover = null, coverHref = '';
  try {
    let ci = Object.values(manifest).find(m => /cover-image/.test(m.props));
    if (!ci) { const mc = [...opf.getElementsByTagNameNS('*', 'meta')].find(m => m.getAttribute('name') === 'cover'); if (mc) ci = manifest[mc.getAttribute('content')]; }
    if (ci) coverHref = ci.href;
    if (ci && get(ci.href)) cover = await imgToDataURL(new Blob([get(ci.href)], { type: ci.type }));
  } catch (e) {}
  // clases de las hojas de estilo que ponen cursiva o negrita
  const est = { i: new Set(), b: new Set() };
  for (const m of Object.values(manifest)) if (/css/.test(m.type) && get(m.href)) for (const [, sel, reg] of decodeText(get(m.href)).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const it = /font-style\s*:\s*(italic|oblique)/i.test(reg), ne = /font-weight\s*:\s*(bold|[6-9]00)/i.test(reg); if (!it && !ne) continue;
    for (const q of sel.split(',')) { const c = q.trim().match(/^(?:span|em|i|b|strong|small|a)?\.([\w-]+)$/); if (c) { if (it) est.i.add(c[1]); if (ne) est.b.add(c[1]); } }
  }
  // imágenes del libro, reducidas al tamaño de la pantalla
  const figs = [], cacheImg = {}; let peso = 0;
  async function imagen(href) {
    if (href in cacheImg) return cacheImg[href];
    const by = get(href); if (!by || peso > 20e6) return cacheImg[href] = null;
    const ty = (Object.values(manifest).find(m => m.href === href) || {}).type || '';
    let o = null;
    if (/svg/.test(ty) || /\.svg$/i.test(href)) o = { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(decodeText(by)) };
    else o = await figURL(new Blob([by], { type: ty || 'image/jpeg' }), peso > 10e6 ? 700 : 1200);
    if (o) peso += o.src.length;
    return cacheImg[href] = o;
  }
  const spine = [...opf.getElementsByTagNameNS('*', 'itemref')].map(r => manifest[r.getAttribute('idref')]).filter(m => m && /html/.test(m.type));
  const units = []; let lastPart = null, pending = null;
  for (let s = 0; s < spine.length; s++) {
    const it = spine[s]; const raw = get(it.href); if (!raw) continue;
    let d = xml(decodeText(raw), 'application/xhtml+xml');
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(decodeText(raw), 'text/html');
    const raiz = d.body || d.documentElement;
    for (const sv of [...raiz.getElementsByTagName('svg')]) { const im = sv.getElementsByTagName('image')[0]; if (im && sv.getElementsByTagName('image').length === 1 && !sv.getElementsByTagName('path').length) { const n = d.createElementNS('http://www.w3.org/1999/xhtml', 'img'); n.setAttribute('src', im.getAttribute('href') || im.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''); sv.replaceWith(n); } }
    for (const im of [...raiz.getElementsByTagName('img')]) {
      const src = im.getAttribute('src') || ''; if (/^data:/.test(src)) continue;
      let h = ''; try { h = resolve(it.href, src); } catch (e) {}
      const o = h && h !== coverHref ? await imagen(h) : null;
      if (o) { im.setAttribute('src', o.src); if (o.w) { im.setAttribute('width', o.w); im.setAttribute('height', o.h); } } else im.remove();
    }
    const blocks = htmlBlocks(raiz, figs, est);
    if (!blocks.length) continue;
    const tocTitle = tocMap[it.href];
    const pt = partOf[it.href] && partOf[it.href] !== tocTitle ? partOf[it.href] : null;
    let us = unitsFromBlocks(blocks, 2);
    if (!us.length) { pending = plano(blocks[0].text); continue; }   // la página solo trae el título de una parte
    if (us.length === 1 || !us[0].title && !us[0].num) {
      if (tocTitle && !us[0].title && !us[0].num) { const mu = makeUnit(tocTitle); us[0].title = mu.title; us[0].num = mu.num; }
    }
    // documento que es solo el título de una parte
    const parentTitles = Object.values(partOf);
    if (tocTitle && parentTitles.includes(tocTitle) && us.reduce((a, u) => a + u.paras.join('').length, 0) < 300) { pending = tocTitle; continue; }
    const want = pending || pt;
    if (us[0] && want && want !== lastPart) { us[0].part = want; lastPart = want; }
    pending = null;
    us.forEach(u => units.push(u));
    progress(s / spine.length * 0.95, `Procesando sección ${s + 1} de ${spine.length}`);
  }
  return { title: md('title') || baseName(name), author: md('creator'), cover, units, figs: figs.length ? figs : undefined, source: 'epub' };
}
// figs: si se pasa un arreglo, las <figure> con <svg> o <img data:> se guardan como figuras
// y en el texto queda una marca \uE000<n> que el lector dibuja como imagen.
function figBlock(n, figs) {
  const cap = norm(n.querySelector('figcaption')?.textContent || '');
  let src = '', w = 0, h = 0;
  const svg = n.querySelector('svg');
  const img = n.localName === 'img' ? n : n.querySelector('img');
  if (svg) {
    const c = svg.cloneNode(true);
    c.querySelectorAll('script,foreignObject').forEach(x => x.remove());
    for (const el of [c, ...c.querySelectorAll('*')]) for (const a of [...el.attributes]) if (/^on/i.test(a.name) || (/href$/i.test(a.name) && !/^#/.test(a.value))) el.removeAttribute(a.name);
    if (!c.getAttribute('xmlns')) c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(c));
  } else if (img && /^data:image\//.test(img.getAttribute('src') || '')) { src = img.getAttribute('src'); w = parseInt(img.getAttribute('width'), 10) || 0; h = parseInt(img.getAttribute('height'), 10) || 0; }
  if (!src) return null;
  const f = { src, cap, alt: norm(n.getAttribute('aria-label') || img?.getAttribute('alt') || cap) };
  if (n.localName === 'img' && w && h) { f.w = w; f.h = h; }
  figs.push(f);
  return { t: 'p', text: '\uE000' + (figs.length - 1) };
}
// Texto de un nodo con sus cursivas y negritas marcadas
function rico(n, est) {
  if (n.nodeType === 3) return n.data;
  if (n.nodeType !== 1) return '';
  const tag = n.localName.toLowerCase();
  if (/^(script|style|svg|math|head)$/.test(tag)) return '';
  if (tag === 'br') return '\n';
  let t = ''; for (const c of n.childNodes) t += rico(c, est);
  const cls = (n.getAttribute('class') || '').split(/\s+/).filter(Boolean), st = n.getAttribute('style') || '', inl = /^(span|a|small|font|i|em|b|strong|cite|dfn|var)$/.test(tag);
  if (/^(i|em|cite|dfn|var)$/.test(tag) || (inl && (/font-style\s*:\s*(italic|oblique)/i.test(st) || cls.some(c => (est && est.i.has(c)) || /^(i|it|ital(ic|ics|ica)?|cursivas?)$/i.test(c))))) t = env(t, 'i');
  if (/^(b|strong)$/.test(tag) || (inl && (/font-weight\s*:\s*(bold|[6-9]00)/i.test(st) || cls.some(c => (est && est.b.has(c)) || /^(b|bold|negritas?)$/i.test(c))))) t = env(t, 'b');
  return t;
}
const BLOCK = /^(p|h[1-6]|li|blockquote|pre|div|section|article|main|figcaption|dd|dt|dl|td|th|tr|ul|ol|table|thead|tbody|tfoot|caption|header|footer|aside|nav|figure|hr)$/i;
function htmlBlocks(root, figs, est) {
  const out = [];
  if (!root) return out;
  // un bloque de texto: separa por <br> (poesía, diálogos) y antepone la viñeta de las listas
  const emitir = (txt, tag, pre) => {
    const ps = txt.split('\n').map(norm).filter(p => plano(p).trim());
    if (!ps.length) return;
    if (pre && !/^([•·▪◦‣*–—-]|\d+[.)])\s/.test(plano(ps[0]))) ps[0] = pre + ps[0];
    if (tag !== 'pre' && ps.length > 1 && ps.every(p => plano(p).length < 70)) out.push({ t: 'p', text: ps.join(' / ') });
    else ps.forEach(t => out.push({ t: 'p', text: t }));
  };
  const plana = s => s.replace(/[\t\r\n ]+/g, ' ');   // los saltos de línea del archivo no son saltos del libro
  const deBloque = n => { let t = ''; for (const c of n.childNodes) t += ricoP(c); return t; };
  const ricoP = n => { if (n.nodeType === 3) return plana(n.data); if (n.nodeType !== 1) return ''; const c = n.cloneNode(true), w = c.ownerDocument.createTreeWalker(c, 4); let x; const ns = []; while ((x = w.nextNode())) ns.push(x); ns.forEach(y => { y.data = plana(y.data); }); return rico(c, est); };
  const vineta = n => {
    const pa = n.parentNode && n.parentNode.localName ? n.parentNode.localName.toLowerCase() : '';
    if (pa === 'ol') return ([...n.parentNode.children].filter(c => /^li$/i.test(c.localName)).indexOf(n) + (parseInt(n.parentNode.getAttribute('start'), 10) || 1)) + '. ';
    return pa === 'ul' ? '• ' : '';
  };
  const walk = el => {
    let acc = '', pre = el.localName && /^li$/i.test(el.localName) ? vineta(el) : '';
    const suelta = () => { if (plano(acc).trim()) { emitir(acc, '', pre); pre = ''; } acc = ''; };
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { acc += plana(n.data); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase();
      if (/^(script|style|nav|math|head|template)$/.test(tag)) continue;
      if (tag === 'svg') continue;
      const kids = [...n.children], hasBlockKid = kids.some(c => BLOCK.test(c.localName)) || (!BLOCK.test(tag) && !!n.querySelector('p,div,ul,ol,table,h1,h2,h3,h4,h5,h6,blockquote,figure'));
      if (tag === 'img') { suelta(); const fb = figs && figBlock(n, figs); if (fb) out.push(fb); continue; }
      if (!BLOCK.test(tag) && !hasBlockKid && !(figs && n.querySelector('img'))) { acc += ricoP(n); continue; }
      suelta();
      if (figs && tag === 'figure') { const fb = figBlock(n, figs); if (fb) { out.push(fb); continue; } }
      if (/^h[1-6]$/.test(tag)) { if (figs) for (const im of n.querySelectorAll('img')) { const fb = figBlock(im, figs); if (fb) out.push(fb); } const t = norm(n.textContent); if (t) out.push({ t: 'h', level: +tag[1], text: t }); continue; }
      if (tag === 'tr') { const t = kids.map(c => norm(ricoP(c).replace(/\n/g, ' '))).filter(x => plano(x)).join(' · '); if (t && !n.querySelector('p p, div p')) { out.push({ t: 'p', text: t }); continue; } }
      if (hasBlockKid) { walk(n); continue; }
      if (figs) for (const im of n.querySelectorAll('img')) { const fb = figBlock(im, figs); if (fb) out.push(fb); }
      let t = tag === 'pre' ? n.textContent : deBloque(n); const lim = norm(plano(t.replace(/\n/g, ' ')));
      const isTitle = /title|chapter|cap|heading|titulo/i.test((n.getAttribute('class') || '') + ' ' + (n.getAttribute('id') || '')) && lim.length < 80 && !/^p$/.test(tag);
      if (isTitle && lim) { out.push({ t: 'h', level: 2, text: lim }); continue; }
      const cs = (n.getAttribute('class') || '').split(/\s+/); if (est && cs.some(c => est.i.has(c))) t = t.split('\n').map(x => env(x, 'i')).join('\n');
      emitir(t, tag, tag === 'li' ? vineta(n) : '');
    }
    suelta();
  };
  walk(root);
  return out;
}

/* ---------------- DOCX ---------------- */
async function fromDOCX(buf, name, progress) {
  const files = await unzip(buf);
  const d = new DOMParser().parseFromString(decodeText(files['word/document.xml']), 'application/xml');
  let title = '', author = '';
  try { const c = new DOMParser().parseFromString(decodeText(files['docProps/core.xml']), 'application/xml'); title = norm(c.getElementsByTagName('dc:title')[0]?.textContent || ''); author = norm(c.getElementsByTagName('dc:creator')[0]?.textContent || ''); } catch (e) {}
  // nombres de estilos (para documentos en español: "Título 1")
  const styleName = {};
  try {
    const sd = new DOMParser().parseFromString(decodeText(files['word/styles.xml']), 'application/xml');
    for (const s of sd.getElementsByTagName('w:style')) { const id = s.getAttribute('w:styleId'); const nm = s.getElementsByTagName('w:name')[0]; const ol = s.getElementsByTagName('w:outlineLvl')[0]; styleName[id] = { name: nm ? nm.getAttribute('w:val') : id, lvl: ol ? +ol.getAttribute('w:val') : null }; }
  } catch (e) {}
  const blocks = [];
  const ps = d.getElementsByTagName('w:p');
  for (const p of ps) {
    let text = '';
    const walk = el => { for (const c of el.childNodes) { if (c.nodeType !== 1) continue; const n = c.nodeName; if (n === 'w:r') { const a = text; text = ''; walk(c); let x = text; const pr = [...c.children].find(q => q.nodeName === 'w:rPr'), on = k => { const e = pr && [...pr.children].find(q => q.nodeName === k); return !!e && !/^(0|false|none)$/.test(e.getAttribute('w:val') || ''); }; if (on('w:i')) x = env(x, 'i'); if (on('w:b')) x = env(x, 'b'); text = a + x; } else if (n === 'w:t') text += c.textContent; else if (n === 'w:tab') text += ' '; else if (n === 'w:br' || n === 'w:cr') text += ' '; else if (n !== 'w:pPr' && n !== 'w:rPr' && n !== 'w:instrText') walk(c); } };
    walk(p);
    text = norm(text); if (!plano(text).trim()) continue;
    const ps2 = p.getElementsByTagName('w:pStyle')[0]; const sid = ps2 ? ps2.getAttribute('w:val') : '';
    const st = styleName[sid] || { name: sid, lvl: null };
    const ol = p.getElementsByTagName('w:outlineLvl')[0];
    let lvl = ol ? +ol.getAttribute('w:val') : st.lvl;
    const nm = (st.name || '') + ' ' + sid;
    if (/^\s*title\b|^\s*t[ií]tulo\s*$/i.test(st.name || '') && !blocks.length) { title = title || norm(plano(text)); continue; }
    const m = nm.match(/(heading|t[ií]tulo|ttulo)\s*(\d)/i);
    if (lvl == null && m) lvl = +m[2] - 1;
    if (lvl != null && lvl <= 5 && text.length < 150) blocks.push({ t: 'h', level: lvl + 1, text: norm(plano(text)) });
    else if (p.getElementsByTagName('w:numPr').length) blocks.push({ t: 'p', text: '• ' + text });
    else blocks.push({ t: 'p', text });
  }
  progress(0.9, 'Armando capítulos');
  const lv = blocks.filter(b => b.t === 'h').map(b => b.level);
  const split = lv.length ? Math.min(...lv) + (lv.filter(l => l === Math.min(...lv)).length < 2 ? 1 : 0) : 1;
  return { title: title || baseName(name), author, units: unitsFromBlocks(blocks, split), source: 'docx' };
}

/* ---------------- TXT / Markdown ---------------- */
function fromText(text, name, isMD) {
  text = text.replace(/\r\n?/g, '\n');
  const blocks = [];
  const raw = text.split(/\n\s*\n/);
  const lines = text.split('\n');
  const onePerLine = raw.length < lines.length * 0.08 && lines.length > 20; // sin líneas en blanco: cada línea es un párrafo
  const chunks = onePerLine ? lines : raw;
  for (let c of chunks) {
    c = c.replace(/\n+$/, ''); if (!c.trim()) continue;
    if (isMD) {
      const ls = c.split('\n'); let buf = [];
      for (const l of ls) {
        const h = l.match(/^(#{1,6})\s+(.*)$/);
        if (h) { if (buf.length) { blocks.push({ t: 'p', text: mdRico(buf.join(' ')) }); buf = []; } blocks.push({ t: 'h', level: h[1].length, text: mdStrip(h[2]) }); }
        else if (/^\s*([-*_]\s*){3,}$/.test(l)) { if (buf.length) { blocks.push({ t: 'p', text: mdRico(buf.join(' ')) }); buf = []; } }
        else {
          const li = l.match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
          if (li) { if (buf.length) blocks.push({ t: 'p', text: mdRico(buf.join(' ')) }); buf = [(/\d/.test(li[1]) ? li[1] : '•') + ' ' + li[2]]; }
          else buf.push(l.replace(/^>\s?/, ''));
        }
      }
      if (buf.length) blocks.push({ t: 'p', text: mdRico(buf.join(' ')) });
      continue;
    }
    const one = norm(c);
    const single = !c.trim().includes('\n');
    if (single && one.length <= 70 && (CHAP_RX.test(one) || ROMAN.test(one) || /^\d{1,3}\.?$/.test(one) || (one === one.toUpperCase() && /[A-ZÁÉÍÓÚÑ]{3}/.test(one) && one.length <= 50))) blocks.push({ t: 'h', level: PART_RX.test(one) ? 1 : 2, text: one });
    else blocks.push({ t: 'p', text: c.split('\n').map(s => s.trim()).reduce((a, b) => joinLine(a, b), '') });
  }
  const lv = blocks.filter(b => b.t === 'h').map(b => b.level);
  const minL = lv.length ? Math.min(...lv) : 1;
  const split = isMD ? (lv.filter(l => l === minL).length < 2 ? minL + 1 : minL) : 2;
  let title = baseName(name);
  if (isMD && blocks[0] && blocks[0].t === 'h' && blocks[0].level === 1 && lv.filter(l => l === 1).length === 1) title = blocks.shift().text;
  return { title, author: '', units: unitsFromBlocks(blocks, split), source: isMD ? 'md' : 'txt' };
}
function mdRico(s) {
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(\S|\S.*?\S)\1/g, (m, a, t) => env(t, 'b'))
    .replace(/\*([^*\s]|[^*\s][^*]*[^*\s])\*/g, (m, t) => env(t, 'i')).replace(/(^|[^\p{L}\p{N}_])_([^_\s]|[^_\s][^_]*[^_\s])_(?![\p{L}\p{N}_])/gu, (m, a, t) => a + env(t, 'i'));
  return norm(s.replace(/(\*\*|`)/g, ''));
}
function mdStrip(s) { return norm(s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|\*|_|`)/g, '')); }

/* ---------------- HTML ---------------- */
function fromHTML(text, name) {
  const d = new DOMParser().parseFromString(text, 'text/html');
  const figs = [];
  const blocks = htmlBlocks(d.body, figs);
  const lv = blocks.filter(b => b.t === 'h').map(b => b.level);
  const minL = lv.length ? Math.min(...lv) : 1;
  let title = norm(d.title || '') || baseName(name);
  if (blocks[0] && blocks[0].t === 'h' && lv.filter(l => l === minL).length === 1) { title = blocks.shift().text; }
  const lv2 = blocks.filter(b => b.t === 'h').map(b => b.level);
  return { title, author: norm(d.querySelector('meta[name=author]')?.content || ''), units: unitsFromBlocks(blocks, lv2.length ? Math.min(...lv2) : 2), figs: figs.length ? figs : undefined, source: 'html' };
}

/* ---------------- JSON (formato del lector) ---------------- */
function fromJSON(text, name) {
  const d = JSON.parse(text);
  if (d.units && d.front && d.units.some(u => u.kind)) { // formato del primer lector (El sueño del celta)
    return { title: d.front.title, author: d.front.author, front: d.front, source: 'json',
      units: d.units.map(u => u.kind === 'chapter' ? { num: u.title, title: '', part: u.part || undefined, paras: u.paras } : { title: u.title, paras: u.paras, epigraph: u.epigraph, epigraphAuthor: u.epigraphAuthor, sign: u.id === 'epilogo' }) };
  }
  if (Array.isArray(d.units)) return d;
  throw new Error('El JSON no tiene el formato del lector.');
}

/* ---------------- Normalización final ---------------- */
const MAXC = 26000;
function finalize(book) {
  const out = [];
  let lastPart = null;
  // bloques sin título después del primero: continúan el capítulo anterior
  const merged = [];
  for (const u of book.units) {
    const ps = (u.paras || []).map((p, k) => ponerMarcas(p, u.fmt && u.fmt[k])), c = Object.assign({}, u, { paras: ps }); delete c.fmt;
    if (merged.length && !u.title && !u.num && !u.part) merged[merged.length - 1].paras.push(...ps);
    else merged.push(c);
  }
  for (const u of merged) {
    const paras = (u.paras || []).map(quitarMarcas).filter(x => x.p);
    if (!paras.length && !u.title && !u.num) continue;
    if (u.part && u.part === lastPart) delete u.part; else if (u.part) lastPart = u.part;
    // dividir capítulos muy largos para que el lector vaya fluido
    let chunk = [], size = 0, first = true, fmt = null;
    const emit = () => { out.push(Object.assign({}, first ? u : { cont: true, title: u.title, num: u.num, sub: u.sub }, { paras: chunk }, fmt ? { fmt } : {})); first = false; chunk = []; size = 0; fmt = null; };
    for (const { p, f } of paras) { if (f) (fmt = fmt || {})[chunk.length] = f; chunk.push(p); size += p.length; if (size > MAXC) emit(); }
    if (chunk.length || first) emit();
  }
  if (!out.length) throw new Error('No encontré texto legible en el archivo.');
  // si el primer bloque no tiene título y es corto, son preliminares
  if (!out[0].title && !out[0].num && !out[0].cont) out[0].title = out.length > 1 ? 'Inicio' : '';
  if (out.length > 1 && key((out[0].title || '') + ' ' + (out[0].sub || '')) === key(book.title || '')) { out[0].title = 'Inicio'; out[0].sub = ''; }
  book.units = out;
  book.chars = out.reduce((a, u) => a + u.paras.reduce((b, p) => b + p.length, 0), 0);
  book.id = book.id || ('b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
  book.added = Date.now();
  return book;
}

async function importFile(file, progress) {
  progress = progress || (() => {});
  const name = file.name || 'libro';
  const ext = (name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || '';
  progress(0.02, 'Abriendo archivo');
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 5));
  const isPDF = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
  const isZip = head[0] === 0x50 && head[1] === 0x4B;
  let book;
  if (isPDF || ext === 'pdf') book = await fromPDF(buf, name, progress);
  else if (ext === 'epub' || (isZip && ext !== 'docx')) {
    const files = isZip ? await unzip(buf) : null;
    if (files && files['word/document.xml']) book = await fromDOCX(buf, name, progress);
    else book = await fromEPUB(buf, name, progress);
  }
  else if (ext === 'docx') book = await fromDOCX(buf, name, progress);
  else {
    const text = decodeText(new Uint8Array(buf));
    if (ext === 'json' || /^\s*\{/.test(text)) book = fromJSON(text, name);
    else if (ext === 'html' || ext === 'htm' || ext === 'xhtml' || /^\s*<(!doctype|html)/i.test(text)) book = fromHTML(text, name);
    else if (ext === 'md' || ext === 'markdown') book = fromText(text, name, true);
    else if (ext === 'txt' || ext === '' || ext === 'text') book = fromText(text, name, false);
    else throw new Error(`No sé leer archivos .${ext}. Usa PDF, EPUB, DOCX, TXT, MD o HTML.`);
  }
  progress(0.98, 'Guardando');
  return finalize(book);
}
window.LectorImport = { importFile };
})();
