// Lienzo · filtros. Cada filtro es una receta corta: curva, saturación, tinte de sombras y luces, viñeta y grano.
import { clamp } from './imgproc.js';
// c contraste · e exposición · f negros levantados · s saturación · w temperatura · sh/hi tinte · t cuánto tinte · v viñeta · g grano
export const LOOKS = [
  { id: 'natural', name: 'Original' },
  { id: 'vivo', name: 'Vivo', c: 0.16, e: 0.04, s: 1.32 },
  { id: 'claro', name: 'Mañana', c: -0.06, e: 0.14, f: 0.04, s: 1.06, w: 6 },
  { id: 'calido', name: 'Brasa', c: 0.1, e: 0.03, s: 1.12, w: 22, v: 0.12 },
  { id: 'frio', name: 'Lluvia', c: 0.06, s: 0.88, w: -20, sh: [20, 48, 74], t: 0.12 },
  { id: 'cine', name: 'Cine', c: 0.2, s: 1.04, sh: [0, 62, 78], hi: [255, 178, 104], t: 0.3, v: 0.22 },
  { id: 'selva', name: 'Selva', c: 0.14, s: 1.12, sh: [6, 44, 30], hi: [246, 236, 176], t: 0.24, v: 0.16 },
  { id: 'rollo', name: 'Rollo 400', c: 0.04, f: 0.09, s: 0.92, w: 8, sh: [34, 40, 66], hi: [255, 232, 196], t: 0.18, g: 0.09, v: 0.1 },
  { id: 'lavado', name: 'Desvanecido', c: -0.16, e: 0.06, f: 0.16, s: 0.7, w: 6 },
  { id: 'puerto', name: 'Puerto', c: 0.12, f: 0.05, s: 0.82, sh: [28, 22, 58], hi: [255, 206, 168], t: 0.34, v: 0.18 },
  { id: 'mono', name: 'Mono', c: 0.1, s: 0 },
  { id: 'noir', name: 'Noir', c: 0.42, e: -0.04, s: 0, v: 0.34, g: 0.07 },
  { id: 'plata', name: 'Plata', c: 0.02, f: 0.1, e: 0.05, s: 0, sh: [30, 34, 42], hi: [246, 244, 238], t: 0.4, g: 0.06 },
  { id: 'sepia', name: 'Archivo', c: 0.04, f: 0.06, s: 0, sh: [52, 32, 18], hi: [250, 228, 188], t: 0.85, v: 0.2, g: 0.05 },
  { id: 'cian', name: 'Cianotipo', c: 0.16, s: 0, sh: [6, 32, 78], hi: [232, 244, 250], t: 1 },
  { id: 'duo', name: 'Ámbar', c: 0.22, s: 0, sh: [22, 14, 32], hi: [255, 186, 74], t: 1 },
];
export function applyLook(data, w, h, k, amount = 1) {
  const L = typeof k === 'string' ? LOOKS.find((l) => l.id === k) : k; if (!L || L.id === 'natural' || !amount) return data;
  const { c = 0, e = 0, f = 0, s = 1, w: tw = 0, sh, hi, t = 0, v = 0, g = 0 } = L, lut = new Float32Array(256), ex = Math.pow(2, e * 2);
  for (let i = 0; i < 256; i++) { let q = clamp(i / 255 * ex, 0, 1); const S = q * q * (3 - 2 * q); q = c >= 0 ? q + (S - q) * c * 2.2 : q + (0.5 - q) * -c; lut[i] = (f + clamp(q, 0, 1) * (1 - f)) * 255; }
  const cx = w / 2, cy = h / 2, md = cx * cx + cy * cy; let seed = 12345;
  for (let y = 0, i = 0; y < h; y++) { const dy = (y - cy) ** 2; for (let x = 0; x < w; x++, i += 4) {
    if (!data[i + 3]) continue; let r = lut[data[i]], gg = lut[data[i + 1]], b = lut[data[i + 2]]; let l = 0.299 * r + 0.587 * gg + 0.114 * b;
    if (s !== 1) { r = l + (r - l) * s; gg = l + (gg - l) * s; b = l + (b - l) * s; } if (tw) { r += tw; b -= tw; gg += tw * 0.12; }
    if (t) { const q = l / 255, a = sh || [l, l, l], z = hi || [l, l, l]; const tr = a[0] + (z[0] - a[0]) * q, tg = a[1] + (z[1] - a[1]) * q, tb = a[2] + (z[2] - a[2]) * q; r += (tr - r) * t; gg += (tg - gg) * t; b += (tb - b) * t; }
    if (v) { const q = 1 - v * Math.pow(((x - cx) ** 2 + dy) / md, 1.3) * 1.25; r *= q; gg *= q; b *= q; }
    if (g) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; const q = ((seed >> 8 & 255) - 127.5) * g; r += q; gg += q; b += q; }
    data[i] += (r - data[i]) * amount; data[i + 1] += (gg - data[i + 1]) * amount; data[i + 2] += (b - data[i + 2]) * amount;
  } }
  return data;
}
