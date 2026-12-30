// Lienzo · retoque: corrector con fusión sin costuras y búsqueda automática de textura; contorno de máscaras.
import { clamp } from './imgproc.js';

// Rellena donde w=0 con una membrana suave a partir de lo conocido (pirámide pull-push). v: 3 canales por píxel
export function membrane(v, wt, w, h) {
  if (w <= 1 && h <= 1) return v;
  const W = (w + 1) >> 1, H = (h + 1) >> 1, V = new Float32Array(W * H * 3), Q = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, k = wt[i]; if (!k) continue; const j = (y >> 1) * W + (x >> 1); Q[j] += k; V[j * 3] += v[i * 3] * k; V[j * 3 + 1] += v[i * 3 + 1] * k; V[j * 3 + 2] += v[i * 3 + 2] * k; }
  let hole = false;
  for (let j = 0; j < Q.length; j++) { if (Q[j]) { V[j * 3] /= Q[j]; V[j * 3 + 1] /= Q[j]; V[j * 3 + 2] /= Q[j]; Q[j] = Math.min(1, Q[j]); } else hole = true; }
  if (hole) membrane(V, Q, W, H);
  for (let y = 0; y < h; y++) { const fy = clamp((y - 0.5) / 2, 0, H - 1), y0 = fy | 0, y1 = Math.min(H - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) { const i = y * w + x, k = wt[i]; if (k >= 1) continue; const fx = clamp((x - 0.5) / 2, 0, W - 1), x0 = fx | 0, x1 = Math.min(W - 1, x0 + 1), tx = fx - x0;
      for (let c = 0; c < 3; c++) { const u = (V[(y0 * W + x0) * 3 + c] * (1 - tx) + V[(y0 * W + x1) * 3 + c] * tx) * (1 - ty) + (V[(y1 * W + x0) * 3 + c] * (1 - tx) + V[(y1 * W + x1) * 3 + c] * tx) * ty; v[i * 3 + c] = v[i * 3 + c] * k + u * (1 - k); } } }
  return v;
}

// Funde src sobre dst (mismo tamaño, RGBA) donde mask>0. ring: máscara de píxeles de referencia en el borde
export function seamless(dst, src, mask, w, h, inner = false) {
  const n = w * h, v = new Float32Array(n * 3), q = new Float32Array(n); let any = 0;
  const band = inner ? null : dilate(mask, w, h, 5);
  for (let i = 0; i < n; i++) {
    const ok = inner ? mask[i] > 12 && mask[i] < 170 : !mask[i] && band[i]; if (!ok) continue; const k = i * 4; if (dst[k + 3] < 128 || src[k + 3] < 40) continue;
    q[i] = 1; any++; v[i * 3] = dst[k] - src[k]; v[i * 3 + 1] = dst[k + 1] - src[k + 1]; v[i * 3 + 2] = dst[k + 2] - src[k + 2];
  }
  if (any) membrane(v, q, w, h);
  for (let i = 0; i < n; i++) {
    const m = mask[i] / 255; if (!m) continue; const k = i * 4; if (src[k + 3] < 8) continue;
    for (let c = 0; c < 3; c++) { const s = clamp(src[k + c] + (any ? v[i * 3 + c] : 0), 0, 255); dst[k + c] = dst[k + 3] ? dst[k + c] + (s - dst[k + c]) * m : s; }
    dst[k + 3] = Math.max(dst[k + 3], src[k + 3] * m);
  }
  return dst;
}
function dilate(m, w, h, r) {
  const t = new Uint8Array(m.length), o = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) { let last = -1e9; for (let x = 0; x < w; x++) { if (m[y * w + x]) last = x; if (x - last <= r) t[y * w + x] = 1; } last = 1e9; for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) last = x; if (last - x <= r) t[y * w + x] = 1; } }
  for (let x = 0; x < w; x++) { let last = -1e9; for (let y = 0; y < h; y++) { if (t[y * w + x]) last = y; if (y - last <= r) o[y * w + x] = 1; } last = 1e9; for (let y = h - 1; y >= 0; y--) { if (t[y * w + x]) last = y; if (last - y <= r) o[y * w + x] = 1; } }
  return o;
}

// Busca el desplazamiento cuya textura encaja mejor con el borde de la zona marcada.
// data: RGBA de la ventana (w×h), mask: 0..255. Devuelve {dx, dy} o null
export function findPatch(data, w, h, mask) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const f = Math.max(1, Math.max(x1 - x0, y1 - y0) / 26, Math.max(w, h) / 190), sw = Math.floor(w / f), sh = Math.floor(h / f); if (sw < 6 || sh < 6) return null;
  const c = new Float32Array(sw * sh * 3), al = new Uint8Array(sw * sh), mk = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const a0 = Math.floor(x * f), b0 = Math.floor(y * f), a1 = Math.min(w, Math.ceil((x + 1) * f)), b1 = Math.min(h, Math.ceil((y + 1) * f)), st = Math.max(1, Math.floor(f / 3)); let r = 0, g = 0, b = 0, n = 0, m = 0, tr = 0;
    for (let v = b0; v < b1; v += st) for (let u = a0; u < a1; u += st) { const i = v * w + u, k = i * 4; r += data[k]; g += data[k + 1]; b += data[k + 2]; n++; if (mask[i] > 8) m = 1; if (data[k + 3] < 128) tr = 1; }
    const j = y * sw + x; c[j * 3] = r / n; c[j * 3 + 1] = g / n; c[j * 3 + 2] = b / n; mk[j] = m; al[j] = tr;
  }
  const band = dilate(mk, sw, sh, 3), ring = [], ins = [];
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const j = y * sw + x; if (mk[j]) ins.push([x, y]); else if (band[j] && !al[j]) ring.push([x, y]); }
  if (ring.length < 6) return null; const thin = (a, n) => { const s = Math.max(1, a.length / n), o = []; for (let i = 0; i < a.length; i += s) o.push(a[i | 0]); return o; };
  const R = thin(ring, 90), I = thin(ins, 60); let best = null, bc = Infinity;
  for (let dy = -sh + 1; dy < sh; dy++) for (let dx = -sw + 1; dx < sw; dx++) {
    if (Math.abs(dx) + Math.abs(dy) < 3) continue; let ok = true;
    for (const [x, y] of I) { const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= sw || v >= sh || mk[v * sw + u] || al[v * sw + u]) { ok = false; break; } } if (!ok) continue;
    let s = 0, n = 0, lim = bc * R.length; let mr = 0, mg = 0, mb = 0;
    for (const [x, y] of R) { const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= sw || v >= sh || mk[v * sw + u]) continue; const a = (y * sw + x) * 3, b = (v * sw + u) * 3, p = c[a] - c[b], q = c[a + 1] - c[b + 1], t = c[a + 2] - c[b + 2]; s += p * p + q * q + t * t; mr += p; mg += q; mb += t; n++; if (s > lim * 3) break; }
    if (n < R.length * 0.7) continue;
    // la diferencia de color constante la corrige la fusión: pesa menos que la diferencia de textura
    const mean = (mr * mr + mg * mg + mb * mb) / (n * n), cost = (s / n - mean) + mean * 0.35 + (dx * dx + dy * dy) * 0.02; if (cost < bc) { bc = cost; best = [dx, dy]; }
  }
  return best && { dx: Math.round(best[0] * f), dy: Math.round(best[1] * f) };
}

// Contorno de una máscara binaria como texto de trazado SVG (regla par-impar)
export function maskPath(m, w, h, ox = 0, oy = 0) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x], seen = new Uint8Array((w + 1) * (h + 1)); let d = '';
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
    if (!(at(x, y) && !at(x, y - 1)) || seen[y * (w + 1) + x] & 1) continue;
    let cx = x, cy = y, dir = 0, pts = [[x, y]];          // 0 → derecha, 1 ↓, 2 ←, 3 ↑; la tinta queda a la derecha
    for (let g = 0; g < 4e6; g++) {
      if (dir === 0) seen[cy * (w + 1) + cx] |= 1;
      cx += [1, 0, -1, 0][dir]; cy += [0, 1, 0, -1][dir];
      const fl = [[0, -1], [0, 0], [-1, 0], [-1, -1]][dir], fr = [[0, 0], [-1, 0], [-1, -1], [0, -1]][dir], L = at(cx + fl[0], cy + fl[1]), Rr = at(cx + fr[0], cy + fr[1]);
      const nd = L ? (dir + 3) % 4 : Rr ? dir : (dir + 1) % 4; if (nd !== dir) pts.push([cx, cy]); dir = nd;
      if (cx === x && cy === y && dir === 0) break;
    }
    if (pts.length < 4) continue; d += 'M' + pts.map(([a, b]) => `${a + ox} ${b + oy}`).join('L') + 'Z';
  }
  return d;
}
