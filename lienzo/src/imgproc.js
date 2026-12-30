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
export const DEFAULT_ADJ = { brightness: 0, contrast: 0, exposure: 0, shadows: 0, highlights: 0, vignette: 0, saturation: 0, hue: 0, temperature: 0, sharpen: 0, blur: 0, threshold: 0, gray: false, sepia: false, invert: false };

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
    if (p.shadows) { const q = 1 - clamp(v / 255, 0, 1); v += p.shadows * 0.9 * q * q * clamp(v / 40, 0.25, 1); }
    if (p.highlights) { const q = clamp(v / 255, 0, 1); v += p.highlights * 0.9 * q * q * clamp((255 - v) / 40, 0.25, 1); }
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
  if (p.vignette) {
    const cx = w / 2, cy = h / 2, md = cx * cx + cy * cy, k = p.vignette / 100;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const q = Math.pow(((x - cx) ** 2 + (y - cy) ** 2) / md, 1.2) * Math.abs(k); if (k > 0) { data[i] *= 1 - q; data[i + 1] *= 1 - q; data[i + 2] *= 1 - q; } else { data[i] += (255 - data[i]) * q; data[i + 1] += (255 - data[i + 1]) * q; data[i + 2] += (255 - data[i + 2]) * q; } }
  }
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

/* ---------- limpieza de firmas: líneas de formulario y ediciones ---------- */
// Detecta líneas rectas largas (renglones, bordes de tabla) y las quita.
// o.minLen: fracción del ancho/alto (0.1–0.9); o.bridge: reconstruye trazos que cruzan la línea.
export function removeLines(alpha, w, h, o = {}) {
  const minLen = o.minLen ?? 0.3, bridge = o.bridge ?? true, thr = 96, gap = 3;
  const n = w * h, B = new Uint8Array(n), L = new Uint8Array(n); // L: bit 1 = horizontal, bit 2 = vertical
  for (let i = 0; i < n; i++) B[i] = alpha[i] >= thr ? 1 : 0;
  const minH = Math.max(24, Math.round(w * minLen)), minV = Math.max(24, Math.round(h * minLen));
  const maxT = Math.max(4, Math.round(Math.min(w, h) * 0.03));
  // 1) corridas largas con tolerancia de ±1 fila/columna (líneas algo torcidas) y huecos cortos
  for (let y = 0; y < h; y++) {
    let start = -1, last = -1;
    for (let x = 0; x <= w; x++) {
      const v = x < w && (B[y * w + x] || (y > 0 && B[(y - 1) * w + x]) || (y < h - 1 && B[(y + 1) * w + x]));
      if (v) { if (start < 0) start = x; last = x; continue; }
      if (start >= 0 && (x >= w || x - last > gap)) { if (last - start + 1 >= minH) for (let k = start; k <= last; k++) if (B[y * w + k]) L[y * w + k] |= 1; start = -1; }
    }
  }
  for (let x = 0; x < w; x++) {
    let start = -1, last = -1;
    for (let y = 0; y <= h; y++) {
      const v = y < h && (B[y * w + x] || (x > 0 && B[y * w + x - 1]) || (x < w - 1 && B[y * w + x + 1]));
      if (v) { if (start < 0) start = y; last = y; continue; }
      if (start >= 0 && (y >= h || y - last > gap)) { if (last - start + 1 >= minV) for (let k = start; k <= last; k++) if (B[k * w + x]) L[k * w + x] |= 2; start = -1; }
    }
  }
  // 2) completar el grosor: las filas del borde de una línea torcida forman corridas cortas
  for (let it = 0; it < 3; it++) {
    const add = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!B[i]) continue;
      let m = 0;
      if (!(L[i] & 1) && ((y > 0 && (L[i - w] & 1)) || (y < h - 1 && (L[i + w] & 1)))) m |= 1;
      if (!(L[i] & 2) && ((x > 0 && (L[i - 1] & 2)) || (x < w - 1 && (L[i + 1] & 2)))) m |= 2;
      if (m) add.push(i, m);
    }
    for (let k = 0; k < add.length; k += 2) L[add[k]] |= add[k + 1];
  }
  // 3) reparar cruces: une la entrada del trazo por un lado de la línea con su salida por el otro
  const R = new Uint8Array(n);
  if (bridge) {
    const kept = new Uint8Array(n), bh = new Uint8Array(n);
    for (let i = 0; i < n; i++) { kept[i] = B[i] && !L[i] ? 1 : 0; bh[i] = L[i] & 1; }
    bridgeBands(kept, bh, w, h, maxT, R);
    const kT = transpose(kept, w, h), bT = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bT[x * h + y] = (L[y * w + x] & 2) ? 1 : 0;
    const rT = new Uint8Array(n); bridgeBands(kT, bT, h, w, maxT, rT);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rT[x * h + y]) R[y * w + x] = 1;
  }
  // 4) quitar la línea y su borde suave (si está cerca de la línea y lejos de la firma)
  const dil = (m, it) => { let a = m; for (let k = 0; k < it; k++) { const b = new Uint8Array(n); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (a[i] || (x > 0 && a[i - 1]) || (x < w - 1 && a[i + 1]) || (y > 0 && a[i - w]) || (y < h - 1 && a[i + w])) b[i] = 1; } a = b; } return a; };
  const lineM = new Uint8Array(n), keptM = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) { if (L[i] && !R[i]) { lineM[i] = 1; count++; } else if (B[i]) keptM[i] = 1; }
  const nearLine = dil(lineM, 2), nearKept = dil(keptM, 1);
  const out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) out[i] = lineM[i] ? (R[i] ? alpha[i] : 0) : (alpha[i] < thr && nearLine[i] && !nearKept[i]) ? 0 : (R[i] ? Math.max(alpha[i], 255) : alpha[i]);
  return { alpha: out, count };
}
function transpose(a, w, h) { const t = new Uint8Array(a.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t[x * h + y] = a[y * w + x]; return t; }
// Bandas horizontales (band=1). Para cada línea busca tramos de firma que tocan arriba y abajo
// y rellena la banda interpolando de uno a otro (sirve para trazos diagonales).
function bridgeBands(kept, band, w, h, maxT, R) {
  const lab = new Int32Array(w * h), stack = [];
  let id = 0;
  for (let s = 0; s < band.length; s++) {
    if (!band[s] || lab[s]) continue;
    id++; lab[s] = id; stack.push(s);
    const y0 = new Int32Array(w).fill(-1), y1 = new Int32Array(w).fill(-1);
    let minX = w, maxX = -1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w;
      if (y0[x] < 0 || y < y0[x]) y0[x] = y; if (y > y1[x]) y1[x] = y;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && band[j] && !lab[j]) { lab[j] = id; stack.push(j); }
    }
    if (maxX - minX < 8) continue;
    const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && kept[y * w + x];
    const runs = (hit) => { const r = []; let a = -1, last = -2; for (let x = minX; x <= maxX + 1; x++) { const v = x <= maxX && hit(x); if (v) { if (a < 0 || x - last > 2) { if (a >= 0) r.push([a, last]); a = x; } last = x; } } if (a >= 0) r.push([a, last]); return r; };
    const ok = (x) => y0[x] >= 0 && y1[x] - y0[x] + 1 <= maxT * 2;
    const top = runs((x) => ok(x) && (at(x, y0[x] - 1) || at(x, y0[x] - 2)));
    const bot = runs((x) => ok(x) && (at(x, y1[x] + 1) || at(x, y1[x] + 2)));
    for (const [a0, a1] of top) {
      let best = null, bd = Infinity;
      for (const [b0, b1] of bot) { const d = Math.abs((a0 + a1) / 2 - (b0 + b1) / 2); if (d < bd && d <= maxT * 2.5 + Math.max(a1 - a0, b1 - b0)) { bd = d; best = [b0, b1]; } }
      if (!best) continue;
      const [b0, b1] = best;
      for (let x = Math.max(minX, Math.min(a0, b0) - 1); x <= Math.min(maxX, Math.max(a1, b1) + 1); x++) {
        if (y0[x] < 0) continue;
        const th = y1[x] - y0[x] + 1;
        for (let y = y0[x]; y <= y1[x]; y++) {
          const t = (y - y0[x] + 0.5) / th, lo = a0 + (b0 - a0) * t, hi = a1 + (b1 - a1) * t;
          if (x >= lo - 1.5 && x <= hi + 1.5 && band[y * w + x]) R[y * w + x] = 1;
        }
      }
    }
  }
}

// Pinta una cápsula (segmento con radio r): 'erase' pone alfa 0, 'restore' copia de base. Devuelve la caja tocada.
export function paintCapsule(alpha, base, w, h, x0, y0, x1, y1, r, mode) {
  const bx0 = Math.max(0, Math.floor(Math.min(x0, x1) - r)), by0 = Math.max(0, Math.floor(Math.min(y0, y1) - r));
  const bx1 = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + r)), by1 = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + r));
  const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1e-9, r2 = r * r;
  for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
    const t = clamp(((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / L2, 0, 1);
    const ex = x0 + dx * t - x - 0.5, ey = y0 + dy * t - y - 0.5;
    if (ex * ex + ey * ey > r2) continue;
    const i = y * w + x; alpha[i] = mode === 'erase' ? 0 : base[i];
  }
  return { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1 };
}

// Máscara de polígono (regla par-impar) por barrido de filas
export function polygonMask(w, h, pts) {
  const m = new Uint8Array(w * h), n = pts.length;
  if (n < 3) return m;
  const xs = [];
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5; xs.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > cy) !== (yj > cy)) xs.push(xi + (cy - yi) / (yj - yi) * (xj - xi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = a; x <= b; x++) m[y * w + x] = 1;
    }
  }
  return m;
}

// Borra el trozo de tinta conectado más cercano al punto (letras, sellos, manchas). Devuelve píxeles borrados.
export function removeComponentAt(alpha, w, h, px, py, searchR = 10) {
  px = Math.round(px); py = Math.round(py);
  let seed = -1, best = Infinity;
  for (let y = Math.max(0, py - searchR); y <= Math.min(h - 1, py + searchR); y++) for (let x = Math.max(0, px - searchR); x <= Math.min(w - 1, px + searchR); x++) {
    const d = (x - px) ** 2 + (y - py) ** 2;
    if (alpha[y * w + x] >= 64 && d < best && d <= searchR * searchR) { best = d; seed = y * w + x; }
  }
  if (seed < 0) return 0;
  const comp = new Uint8Array(w * h), stack = [seed]; comp[seed] = 1;
  let count = 0;
  while (stack.length) {
    const i = stack.pop(); count++;
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx; if (!comp[j] && alpha[j] >= 64) { comp[j] = 1; stack.push(j); }
    }
  }
  // incluir el borde suave (2 px) que rodea al trozo
  for (let it = 0; it < 2; it++) {
    const add = [];
    for (let i = 0; i < comp.length; i++) if (!comp[i] && alpha[i]) { const x = i % w; if ((x > 0 && comp[i - 1]) || (x < w - 1 && comp[i + 1]) || comp[i - w] || comp[i + w]) add.push(i); }
    for (const i of add) comp[i] = 1;
  }
  for (let i = 0; i < comp.length; i++) if (comp[i]) alpha[i] = 0;
  return count;
}

// Tampón sobre la máscara de tinta: copia un disco de radio r desde (sx,sy) hacia (cx,cy).
// snap es la copia tomada al empezar el trazo (así lo copiado no se vuelve a copiar). Devuelve la caja tocada.
export function cloneDab(alpha, snap, w, h, cx, cy, sx, sy, r, hard = 0.5) {
  const x0 = Math.max(0, Math.floor(cx - r)), y0 = Math.max(0, Math.floor(cy - r)), x1 = Math.min(w - 1, Math.ceil(cx + r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  const inner = r * clamp(hard, 0, 0.98), dx = Math.round(sx - cx), dy = Math.round(sy - cy);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy); if (d > r) continue;
    const wgt = d <= inner ? 1 : 1 - (d - inner) / (r - inner);
    const qx = x + dx, qy = y + dy, v = qx >= 0 && qy >= 0 && qx < w && qy < h ? snap[qy * w + qx] : 0, i = y * w + x;
    alpha[i] = alpha[i] + (v - alpha[i]) * wgt;
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
// Recorre un trazo de tampón. op: {r, hard, pts, off:[dx,dy]} (sigue al lápiz) o {fix:[sx,sy]} (origen fijo)
export function cloneStroke(alpha, w, h, op, scale = 1) {
  const snap = Uint8ClampedArray.from(alpha), r = Math.max(1, op.r * scale), sp = Math.max(1, r * 0.25);
  const at = (x, y) => op.fix ? cloneDab(alpha, snap, w, h, x, y, op.fix[0] * scale, op.fix[1] * scale, r, op.hard)
    : cloneDab(alpha, snap, w, h, x, y, x + op.off[0] * scale, y + op.off[1] * scale, r, op.hard);
  const p = op.pts.map(([x, y]) => [x * scale, y * scale]);
  at(p[0][0], p[0][1]);
  let rem = sp;
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1], [bx, by] = p[i], L = Math.hypot(bx - ax, by - ay);
    let t = rem; while (t <= L) { at(ax + (bx - ax) * t / L, ay + (by - ay) * t / L); t += sp; }
    rem = t - L;
  }
  return alpha;
}

// Repite las ediciones manuales (guardadas en coordenadas del recorte) a cualquier resolución.
// op: {t:'erase'|'restore', r, pts:[[x,y]...]} | {t:'lasso'|'keep', pts} | {t:'blob', x, y}
export function applyOps(alpha, base, w, h, ops, scale = 1) {
  for (const op of ops) {
    if (op.t === 'erase' || op.t === 'restore') {
      const r = Math.max(0.75, op.r * scale), p = op.pts;
      for (let i = 0; i < p.length; i++) { const a = p[Math.max(0, i - 1)], b = p[i]; paintCapsule(alpha, base, w, h, a[0] * scale, a[1] * scale, b[0] * scale, b[1] * scale, r, op.t); }
    } else if (op.t === 'lasso' || op.t === 'keep') {
      const m = polygonMask(w, h, op.pts.map(([x, y]) => [x * scale, y * scale])), inside = op.t === 'lasso';
      for (let i = 0; i < m.length; i++) if (!!m[i] === inside) alpha[i] = 0;
    } else if (op.t === 'clone') cloneStroke(alpha, w, h, op, scale);
    else if (op.t === 'blob') removeComponentAt(alpha, w, h, op.x * scale, op.y * scale, Math.max(3, Math.round((op.sr ?? 12) * scale)));
  }
  return alpha;
}

/* ---------- niveles automáticos ---------- */
export function autoAdjust(data) {
  const H = new Uint32Array(256); let n = 0, sat = 0;
  for (let i = 0; i < data.length; i += 16) { if (data[i + 3] < 128) continue; const r = data[i], g = data[i + 1], b = data[i + 2]; H[(0.299 * r + 0.587 * g + 0.114 * b) | 0]++; sat += Math.max(r, g, b) - Math.min(r, g, b); n++; }
  if (!n) return {};
  const q = (t) => { let a = 0; for (let i = 0; i < 256; i++) { a += H[i]; if (a >= n * t) return i; } return 255; };
  const lo = q(0.01), hi = q(0.99), mid = q(0.5), s = sat / n;
  return { exposure: Math.round(clamp((118 - mid) / 3.4, -28, 34)), contrast: Math.round(clamp((200 - (hi - lo)) / 4.5, 0, 26)), shadows: Math.round(clamp((70 - q(0.2)) / 2.4, 0, 28)), highlights: Math.round(clamp((228 - q(0.95)) / 4, -22, 8)), saturation: Math.round(clamp((52 - s) / 2, 0, 18)) };
}
