// Lienzo · procesamiento de píxeles (funciones puras, sin DOM). Probadas en tests/unit.mjs
// Todo trabaja sobre arreglos tipados para no crear canvas extra (memoria del iPad mini 5).

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ---------- desenfoque de caja separable (3 pasadas ≈ gaussiano) ---------- */
function blurLine(src, dst, n, stride, off, r, ch) {
  // src/dst: arreglos; recorre n muestras separadas por stride desde off; ch canales intercalados
  const w = 2 * r + 1;
  for (let c = 0; c < ch; c++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += src[off + clamp(i, 0, n - 1) * stride + c];
    for (let i = 0; i < n; i++) {
      dst[off + i * stride + c] = acc / w;
      const add = clamp(i + r + 1, 0, n - 1), sub = clamp(i - r, 0, n - 1);
      acc += src[off + add * stride + c] - src[off + sub * stride + c];
    }
  }
}

export function boxBlurGray(src, w, h, r, passes = 2) {
  r = Math.max(0, Math.round(r));
  let a = Float32Array.from(src);
  if (!r) return a;
  let b = new Float32Array(a.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) blurLine(a, b, w, 1, y * w, r, 1);
    for (let x = 0; x < w; x++) blurLine(b, a, h, w, x, r, 1);
  }
  return a;
}

// RGBA con alfa premultiplicado para no oscurecer bordes. Modifica data en el lugar.
export function blurRGBA(data, w, h, r, passes = 3) {
  r = Math.max(0, Math.round(r));
  if (!r) return data;
  const n = w * h, f = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const k = i * 4, a = data[k + 3] / 255;
    f[k] = data[k] * a; f[k + 1] = data[k + 1] * a; f[k + 2] = data[k + 2] * a; f[k + 3] = data[k + 3];
  }
  const t = new Float32Array(n * 4);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) blurLine(f, t, w, 4, y * w * 4, r, 4);
    for (let x = 0; x < w; x++) blurLine(t, f, h, w * 4, x * 4, r, 4);
  }
  for (let i = 0; i < n; i++) {
    const k = i * 4, a = f[k + 3];
    if (a < 0.5) { data[k + 3] = 0; continue; }
    const ia = 255 / a;
    data[k] = f[k] * ia; data[k + 1] = f[k + 1] * ia; data[k + 2] = f[k + 2] * ia; data[k + 3] = a;
  }
  return data;
}

// Máscara de enfoque: data += amount·(data − blur)
export function sharpen(data, w, h, amount, radius = 1) {
  if (!amount) return data;
  const b = new Uint8ClampedArray(data);
  blurRGBA(b, w, h, radius, 2);
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    data[i] = data[i] + amount * (data[i] - b[i]);
    data[i + 1] = data[i + 1] + amount * (data[i + 1] - b[i + 1]);
    data[i + 2] = data[i + 2] + amount * (data[i + 2] - b[i + 2]);
  }
  return data;
}

/* ---------- ajustes de color (LUT + matriz) ---------- */
export const DEFAULT_ADJ = { brightness: 0, contrast: 0, exposure: 0, saturation: 0, hue: 0, temperature: 0, sharpen: 0, blur: 0, threshold: 0, gray: false, sepia: false, invert: false };

export function isNeutral(p) {
  for (const k in DEFAULT_ADJ) if ((p[k] ?? DEFAULT_ADJ[k]) !== DEFAULT_ADJ[k]) return false;
  return true;
}

export function adjust(data, p) {
  p = { ...DEFAULT_ADJ, ...p };
  // LUT por canal: exposición → brillo → contraste → temperatura
  const ex = Math.pow(2, p.exposure / 50), br = p.brightness * 1.28;
  const c = p.contrast * 2.55, cf = (259 * (c + 255)) / (255 * (259 - c));
  const lr = new Uint8ClampedArray(256), lg = new Uint8ClampedArray(256), lb = new Uint8ClampedArray(256);
  const tr = p.temperature * 0.5;
  for (let i = 0; i < 256; i++) {
    let v = i * ex + br;
    v = cf * (v - 128) + 128;
    lr[i] = v + tr; lg[i] = v + tr * 0.1; lb[i] = v - tr;
  }
  // matriz de saturación + giro de tono (como el hue-rotate de CSS)
  const s = 1 + p.saturation / 100, a = (p.hue * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  const hm = [
    0.213 + co * 0.787 - si * 0.213, 0.715 - co * 0.715 - si * 0.715, 0.072 - co * 0.072 + si * 0.928,
    0.213 - co * 0.213 + si * 0.143, 0.715 + co * 0.285 + si * 0.14, 0.072 - co * 0.072 - si * 0.283,
    0.213 - co * 0.213 - si * 0.787, 0.715 - co * 0.715 + si * 0.715, 0.072 + co * 0.928 + si * 0.072,
  ];
  const sr = (1 - s) * 0.2126, sg = (1 - s) * 0.7152, sb = (1 - s) * 0.0722;
  const sm = [sr + s, sg, sb, sr, sg + s, sb, sr, sg, sb + s];
  const m = new Array(9);
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) m[r * 3 + k] = sm[r * 3] * hm[k] + sm[r * 3 + 1] * hm[3 + k] + sm[r * 3 + 2] * hm[6 + k];
  const useM = s !== 1 || p.hue !== 0;
  const th = p.threshold;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    let r = lr[data[i]], g = lg[data[i + 1]], b = lb[data[i + 2]];
    if (useM) {
      const R = r * m[0] + g * m[1] + b * m[2], G = r * m[3] + g * m[4] + b * m[5], B = r * m[6] + g * m[7] + b * m[8];
      r = R; g = G; b = B;
    }
    if (p.gray || th) { const l = 0.299 * r + 0.587 * g + 0.114 * b; r = g = b = th ? (l >= th ? 255 : 0) : l; }
    if (p.sepia) { const R = r * 0.393 + g * 0.769 + b * 0.189, G = r * 0.349 + g * 0.686 + b * 0.168, B = r * 0.272 + g * 0.534 + b * 0.131; r = R; g = G; b = B; }
    if (p.invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
    data[i] = r; data[i + 1] = g; data[i + 2] = b;
  }
  return data;
}

// Aplica ajustes + nitidez + desenfoque (scale: factor de la vista previa para escalar radios)
export function applyAll(data, w, h, p, scale = 1) {
  if (p.blur) blurRGBA(data, w, h, Math.max(1, p.blur * scale), 3);
  adjust(data, p);
  if (p.sharpen) sharpen(data, w, h, p.sharpen / 50, Math.max(1, 1.5 * scale));
  return data;
}

/* ---------- bote de pintura / borrador mágico ---------- */
// Devuelve máscara (1 = seleccionado) y caja. tol 0..255 sobre la mayor diferencia RGBA.
export function floodMask(data, w, h, x0, y0, tol, contiguous = true) {
  x0 = Math.floor(x0); y0 = Math.floor(y0);
  const mask = new Uint8Array(w * h);
  if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return { mask, count: 0, x0: 0, y0: 0, x1: -1, y1: -1 };
  const k0 = (y0 * w + x0) * 4, R = data[k0], G = data[k0 + 1], B = data[k0 + 2], A = data[k0 + 3];
  const match = (i) => {
    const k = i * 4;
    // píxeles transparentes: solo cuenta el alfa (su RGB es basura)
    if (A === 0 || data[k + 3] === 0) return Math.abs(data[k + 3] - A) <= tol;
    return Math.max(Math.abs(data[k] - R), Math.abs(data[k + 1] - G), Math.abs(data[k + 2] - B), Math.abs(data[k + 3] - A)) <= tol;
  };
  let count = 0, bx0 = w, by0 = h, bx1 = -1, by1 = -1;
  const mark = (x, y) => { mask[y * w + x] = 1; count++; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; };
  if (!contiguous) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (match(y * w + x)) mark(x, y);
  } else {
    const stack = new Int32Array(Math.max(1024, w * 2 + h * 2)); let sp = 0;
    let st = stack;
    const push = (x, y) => { if (sp + 2 > st.length) { const n = new Int32Array(st.length * 2); n.set(st); st = n; } st[sp++] = x; st[sp++] = y; };
    push(x0, y0);
    while (sp) {
      const y = st[--sp], x = st[--sp];
      let l = x;
      while (l >= 0 && !mask[y * w + l] && match(y * w + l)) l--;
      l++;
      let up = false, dn = false;
      for (let xx = l; xx < w; xx++) {
        const i = y * w + xx;
        if (mask[i] || !match(i)) break;
        mark(xx, y);
        if (y > 0) { const u = i - w; if (!mask[u] && match(u)) { if (!up) { push(xx, y - 1); up = true; } } else up = false; }
        if (y < h - 1) { const d = i + w; if (!mask[d] && match(d)) { if (!dn) { push(xx, y + 1); dn = true; } } else dn = false; }
      }
    }
  }
  return { mask, count, x0: bx0, y0: by0, x1: bx1, y1: by1 };
}

/* ---------- firmas ---------- */
export function otsu(hist) {
  let total = 0, sum = 0;
  for (let i = 0; i < hist.length; i++) { total += hist[i]; sum += i * hist[i]; }
  let wB = 0, sumB = 0, best = 0, t = 0;
  for (let i = 0; i < hist.length; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; t = i; }
  }
  return t;
}

function maxFilter1D(src, dst, n, stride, off, r) {
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    const a = Math.max(0, i - r), b = Math.min(n - 1, i + r);
    for (let j = a; j <= b; j++) { const v = src[off + j * stride]; if (v > m) m = v; }
    dst[off + i * stride] = m;
  }
}
export function maxFilterGray(src, w, h, r) {
  const t = new Float32Array(src.length), o = new Float32Array(src.length);
  for (let y = 0; y < h; y++) maxFilter1D(src, t, w, 1, y * w, r);
  for (let x = 0; x < w; x++) maxFilter1D(t, o, h, w, x, r);
  return o;
}

// Morfología en escala de grises 3×3 (dilate=true engrosa, false adelgaza). iters ≥ 0
export function morph(alpha, w, h, iters, dilate) {
  let a = alpha, t = new Uint8ClampedArray(a.length), o = new Uint8ClampedArray(a.length);
  for (let it = 0; it < iters; it++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let v = a[i];
      const l = x > 0 ? a[i - 1] : v, r = x < w - 1 ? a[i + 1] : v;
      t[i] = dilate ? Math.max(v, l, r) : Math.min(v, l, r);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let v = t[i];
      const u = y > 0 ? t[i - w] : v, d = y < h - 1 ? t[i + w] : v;
      o[i] = dilate ? Math.max(v, u, d) : Math.min(v, u, d);
    }
    if (a === alpha) { a = o; o = new Uint8ClampedArray(a.length); } else { const s = a; a = o; o = s; }
  }
  return iters ? a : Uint8ClampedArray.from(alpha);
}

// Quita manchas: componentes del núcleo (alfa ≥ 128) más pequeñas que minArea, y el halo suave lejano
export function despeckle(alpha, w, h, minArea) {
  const n = w * h, lab = new Int32Array(n), keep = new Uint8Array(n);
  const stack = new Int32Array(n);
  let cur = 0;
  for (let s = 0; s < n; s++) {
    if (alpha[s] < 128 || lab[s]) continue;
    cur++; let sp = 0, area = 0; stack[sp++] = s; lab[s] = cur;
    const members = [];
    while (sp) {
      const i = stack[--sp]; members.push(i); area++;
      const x = i % w, y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (!lab[j] && alpha[j] >= 128) { lab[j] = cur; stack[sp++] = j; }
      }
    }
    if (area >= minArea) for (const i of members) keep[i] = 1;
  }
  // halo: los píxeles suaves solo sobreviven a ≤2 px de un núcleo conservado
  let near = keep;
  for (let it = 0; it < 2; it++) {
    const nx = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (near[i] || (x > 0 && near[i - 1]) || (x < w - 1 && near[i + 1]) || (y > 0 && near[i - w]) || (y < h - 1 && near[i + w])) nx[i] = 1;
    }
    near = nx;
  }
  const out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) out[i] = keep[i] ? alpha[i] : near[i] && alpha[i] < 128 ? alpha[i] : 0;
  return out;
}

// Extrae la tinta de una foto de firma. Corrige iluminación desigual estimando el papel.
// opts: sensitivity -50..50, softness 0..1, speck (área mínima px), thickness -3..3
export function extractSignature(rgba, w, h, opts = {}) {
  const o = { sensitivity: 0, softness: 0.35, speck: 12, thickness: 0, ...opts };
  const n = w * h, L = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = i * 4, a = rgba[k + 3] / 255;
    L[i] = (0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2]) * a + 255 * (1 - a);
  }
  // papel: reducir, filtro de máximo (borra la tinta), suavizar, ampliar bilineal
  const k = Math.max(1, Math.round(Math.max(w, h) / 220));
  const sw = Math.ceil(w / k), sh = Math.ceil(h / k), small = new Float32Array(sw * sh), cnt = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = ((y / k) | 0) * sw + ((x / k) | 0); small[j] += L[y * w + x]; cnt[j]++; }
  for (let j = 0; j < small.length; j++) small[j] /= cnt[j] || 1;
  const rad = Math.max(2, Math.ceil(Math.max(14, Math.max(w, h) / 55) / k));
  let bg = maxFilterGray(small, sw, sh, rad);
  bg = boxBlurGray(bg, sw, sh, rad, 2);
  const d = new Float32Array(n), hist = new Uint32Array(256);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / k - 0.5)), y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / k - 0.5)), x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const b = (bg[y0 * sw + x0] * (1 - tx) + bg[y0 * sw + x1] * tx) * (1 - ty) + (bg[y1 * sw + x0] * (1 - tx) + bg[y1 * sw + x1] * tx) * ty;
      const v = clamp(1 - L[y * w + x] / Math.max(b, 24), 0, 1);
      d[y * w + x] = v; hist[Math.min(255, (v * 255) | 0)]++;
    }
  }
  // Otsu sobre la oscuridad relativa, ignorando el papel puro (domina el histograma)
  const h2 = hist.slice(); for (let i = 0; i < 8; i++) h2[i] = 0;
  let t = otsu(h2) / 255;
  t = clamp(t, 0.08, 0.6) * (1 - o.sensitivity / 100);
  t = clamp(t, 0.02, 0.9);
  const soft = 0.015 + o.softness * 0.16, lo = t - soft, hi = t + soft;
  let alpha = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) { const v = (d[i] - lo) / (hi - lo); alpha[i] = v <= 0 ? 0 : v >= 1 ? 255 : 255 * v * v * (3 - 2 * v); }
  if (o.speck > 0) alpha = despeckle(alpha, w, h, o.speck);
  if (o.thickness) alpha = morph(alpha, w, h, Math.abs(o.thickness), o.thickness > 0);
  return { alpha, threshold: t };
}

export function alphaBBox(alpha, w, h, thr = 8) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[y * w + x] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Caja de contenido de un RGBA (canal alfa)
export function rgbaBBox(data, w, h, thr = 0) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) { const row = y * w * 4; for (let x = 0; x < w; x++) if (data[row + x * 4 + 3] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Pinta la máscara de firma: color sólido o tinta original
export function colorize(alpha, rgba, w, h, rgb, original = false) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, k = 0; i < w * h; i++, k += 4) {
    if (!alpha[i]) continue;
    if (original) { out[k] = rgba[k]; out[k + 1] = rgba[k + 1]; out[k + 2] = rgba[k + 2]; }
    else { out[k] = rgb[0]; out[k + 1] = rgb[1]; out[k + 2] = rgb[2]; }
    out[k + 3] = alpha[i];
  }
  return out;
}

/* ---------- color ---------- */
export function hex2rgb(h) {
  h = String(h).replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgb2hex = (r, g, b) => '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
export function rgb2hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return [h, mx ? d / mx : 0, mx];
}
export function hsv2rgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
