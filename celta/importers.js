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
  const t = norm(text);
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
  let cover = null;
  try {
    let ci = Object.values(manifest).find(m => /cover-image/.test(m.props));
    if (!ci) { const mc = [...opf.getElementsByTagNameNS('*', 'meta')].find(m => m.getAttribute('name') === 'cover'); if (mc) ci = manifest[mc.getAttribute('content')]; }
    if (ci && get(ci.href)) cover = await imgToDataURL(new Blob([get(ci.href)], { type: ci.type }));
  } catch (e) {}
  const spine = [...opf.getElementsByTagNameNS('*', 'itemref')].map(r => manifest[r.getAttribute('idref')]).filter(m => m && /html/.test(m.type));
  const units = []; let lastPart = null, pending = null;
  for (let s = 0; s < spine.length; s++) {
    const it = spine[s]; const raw = get(it.href); if (!raw) continue;
    let d = xml(decodeText(raw), 'application/xhtml+xml');
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(decodeText(raw), 'text/html');
    const blocks = htmlBlocks(d.body || d.documentElement);
    if (!blocks.length) continue;
    const tocTitle = tocMap[it.href];
    const pt = partOf[it.href] && partOf[it.href] !== tocTitle ? partOf[it.href] : null;
    let us = unitsFromBlocks(blocks, 2);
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
  return { title: md('title') || baseName(name), author: md('creator'), cover, units, source: 'epub' };
}
// figs: si se pasa un arreglo, las <figure> con <svg> o <img data:> se guardan como figuras
// y en el texto queda una marca \uE000<n> que el lector dibuja como imagen.
function figBlock(n, figs) {
  const cap = norm(n.querySelector('figcaption')?.textContent || '');
  let src = '';
  const svg = n.querySelector('svg');
  const img = n.querySelector('img');
  if (svg) {
    const c = svg.cloneNode(true);
    c.querySelectorAll('script,foreignObject').forEach(x => x.remove());
    for (const el of [c, ...c.querySelectorAll('*')]) for (const a of [...el.attributes]) if (/^on/i.test(a.name) || (/href$/i.test(a.name) && !/^#/.test(a.value))) el.removeAttribute(a.name);
    if (!c.getAttribute('xmlns')) c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(c));
  } else if (img && /^data:image\//.test(img.getAttribute('src') || '')) src = img.getAttribute('src');
  if (!src) return null;
  figs.push({ src, cap, alt: norm(n.getAttribute('aria-label') || img?.getAttribute('alt') || cap) });
  return { t: 'p', text: '\uE000' + (figs.length - 1) };
}
function htmlBlocks(root, figs) {
  const out = [];
  if (!root) return out;
  const BLOCK = /^(p|h[1-6]|li|blockquote|pre|div|section|article|figcaption|dd|dt|td|th|tr|ul|ol|table|header|footer|aside|nav|figure|hr|br)$/i;
  const walk = el => {
    for (const n of el.childNodes) {
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase();
      if (/^(script|style|nav|svg|math|head)$/.test(tag)) continue;
      const hasBlockKid = [...n.children].some(c => BLOCK.test(c.localName) && c.localName.toLowerCase() !== 'br');
      if (figs && tag === 'figure') { const fb = figBlock(n, figs); if (fb) { out.push(fb); continue; } }
      if (/^h[1-6]$/.test(tag)) { const t = norm(n.textContent); if (t) out.push({ t: 'h', level: +tag[1], text: t }); continue; }
      if (hasBlockKid) { walk(n); continue; }
      if (BLOCK.test(tag)) {
        // párrafos separados por <br> dentro de un mismo bloque (poesía, diálogos)
        const parts = []; let acc = '';
        for (const c of n.childNodes) { if (c.nodeType === 1 && c.localName === 'br') { parts.push(acc); acc = ''; } else acc += c.textContent; }
        parts.push(acc);
        const ps = parts.map(norm).filter(Boolean);
        const isTitle = /title|chapter|cap|heading|titulo/i.test((n.getAttribute('class') || '') + ' ' + (n.getAttribute('id') || '')) && ps.join(' ').length < 80 && !/^p$/.test(tag);
        if (isTitle && ps.length) out.push({ t: 'h', level: 2, text: ps.join(' ') });
        else if (tag === 'pre') ps.forEach(t => out.push({ t: 'p', text: t }));
        else if (ps.length > 1 && ps.every(p => p.length < 70)) out.push({ t: 'p', text: ps.join(' / ') });
        else ps.forEach(t => out.push({ t: 'p', text: t }));
      }
    }
  };
  walk(root);
  // texto suelto sin bloques
  if (!out.length && norm(root.textContent)) norm(root.textContent).split(/(?<=[.!?])\s{2,}/).forEach(t => out.push({ t: 'p', text: t }));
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
    const walk = el => { for (const c of el.childNodes) { if (c.nodeType !== 1) continue; const n = c.nodeName; if (n === 'w:t') text += c.textContent; else if (n === 'w:tab') text += ' '; else if (n === 'w:br' || n === 'w:cr') text += ' '; else if (n !== 'w:pPr' && n !== 'w:rPr' && n !== 'w:instrText') walk(c); } };
    walk(p);
    text = norm(text); if (!text) continue;
    const ps2 = p.getElementsByTagName('w:pStyle')[0]; const sid = ps2 ? ps2.getAttribute('w:val') : '';
    const st = styleName[sid] || { name: sid, lvl: null };
    const ol = p.getElementsByTagName('w:outlineLvl')[0];
    let lvl = ol ? +ol.getAttribute('w:val') : st.lvl;
    const nm = (st.name || '') + ' ' + sid;
    if (/^\s*title\b|^\s*t[ií]tulo\s*$/i.test(st.name || '') && !blocks.length) { title = title || text; continue; }
    const m = nm.match(/(heading|t[ií]tulo|ttulo)\s*(\d)/i);
    if (lvl == null && m) lvl = +m[2] - 1;
    if (lvl != null && lvl <= 5 && text.length < 150) blocks.push({ t: 'h', level: lvl + 1, text });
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
        if (h) { if (buf.length) { blocks.push({ t: 'p', text: mdStrip(buf.join(' ')) }); buf = []; } blocks.push({ t: 'h', level: h[1].length, text: mdStrip(h[2]) }); }
        else if (/^\s*([-*_]\s*){3,}$/.test(l)) { if (buf.length) { blocks.push({ t: 'p', text: mdStrip(buf.join(' ')) }); buf = []; } }
        else buf.push(l.replace(/^\s*([-*+]|\d+\.)\s+/, '').replace(/^>\s?/, ''));
      }
      if (buf.length) blocks.push({ t: 'p', text: mdStrip(buf.join(' ')) });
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
    if (merged.length && !u.title && !u.num && !u.part) merged[merged.length - 1].paras.push(...(u.paras || []));
    else merged.push(Object.assign({}, u, { paras: (u.paras || []).slice() }));
  }
  for (const u of merged) {
    const paras = (u.paras || []).map(norm).filter(Boolean);
    if (!paras.length && !u.title && !u.num) continue;
    if (u.part && u.part === lastPart) delete u.part; else if (u.part) lastPart = u.part;
    // dividir capítulos muy largos para que el lector vaya fluido
    let chunk = [], size = 0, first = true;
    const emit = () => { out.push(Object.assign({}, first ? u : { cont: true, title: u.title, num: u.num, sub: u.sub }, { paras: chunk })); first = false; chunk = []; size = 0; };
    for (const p of paras) { chunk.push(p); size += p.length; if (size > MAXC) emit(); }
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
