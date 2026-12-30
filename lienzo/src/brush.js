// Lienzo · motor de pinceles. Dibuja de forma incremental sobre un canvas auxiliar: cada movimiento
// del lápiz solo pinta el tramo nuevo, así un trazo largo cuesta lo mismo que uno corto.
import { clamp, mkCanvas, ctx2d, hex2rgb, rgb2hex } from './core.js';

/* ---------- catálogo ---------- */
// mode: ribbon (línea nítida) · nib (plumilla plana) · grain (papel) · soft · bristle · spray · neon · water
// size: tamaño inicial · sp: cuánto afecta la presión al ancho · fp: a la carga · tau: suavizado en ms
export const BRUSHES = {
  grafito: { name: 'Grafito', fam: 'lapiz', mode: 'grain', size: 8, op: 1, flow: 0.5, sp: 0.45, fp: 0.85, tau: 9, step: 0.2, grain: 'fino', spread: 0.34, tilt: 3 },
  carbon: { name: 'Carboncillo', fam: 'lapiz', mode: 'grain', size: 34, op: 1, flow: 0.34, sp: 0.35, fp: 0.8, tau: 9, step: 0.1, grain: 'grueso', spread: 0.5, tilt: 1.6 },
  crayon: { name: 'Crayón', fam: 'lapiz', mode: 'grain', size: 24, op: 1, flow: 0.85, sp: 0.25, fp: 0.5, tau: 12, step: 0.1, grain: 'cera', spread: 0.42, tilt: 0.6 },
  pluma: { name: 'Pluma', fam: 'tinta', mode: 'ribbon', size: 14, op: 1, sp: 0.92, tau: 16, taper: true },
  tecnica: { name: 'Técnica', fam: 'tinta', mode: 'ribbon', size: 6, op: 1, sp: 0, tau: 18 },
  caligrafia: { name: 'Caligrafía', fam: 'tinta', mode: 'nib', size: 26, op: 1, sp: 0.35, tau: 16, thick: 0.1, angle: -0.75 },
  oleo: { name: 'Óleo', fam: 'pincel', mode: 'bristle', size: 48, op: 1, flow: 0.85, sp: 0.5, fp: 0.35, tau: 16, step: 0.035, vary: 0.2, gaps: 0.12 },
  acuarela: { name: 'Acuarela', fam: 'pincel', mode: 'water', size: 60, op: 0.62, sp: 0.6, tau: 20 },
  seco: { name: 'Pincel seco', fam: 'pincel', mode: 'bristle', size: 56, op: 1, flow: 0.6, sp: 0.4, fp: 0.6, tau: 14, step: 0.035, vary: 0.1, gaps: 0.62 },
  rotulador: { name: 'Rotulador', fam: 'marcador', mode: 'ribbon', size: 18, op: 1, sp: 0.12, tau: 14 },
  resaltador: { name: 'Resaltador', fam: 'marcador', mode: 'nib', size: 40, op: 0.42, sp: 0, tau: 16, thick: 0.22, angle: -1.25, blend: 'multiply' },
  alcohol: { name: 'Marcador', fam: 'marcador', mode: 'nib', size: 44, op: 0.8, sp: 0.1, tau: 16, thick: 0.4, angle: -0.6 },
  aerografo: { name: 'Aerógrafo', fam: 'aero', mode: 'soft', size: 120, op: 1, flow: 0.07, sp: 0.2, fp: 0.95, tau: 12, step: 0.05 },
  salpicado: { name: 'Salpicado', fam: 'aero', mode: 'spray', size: 130, op: 1, flow: 1, sp: 0.4, fp: 0.6, tau: 8, step: 0.12 },
  neon: { name: 'Neón', fam: 'aero', mode: 'neon', size: 16, op: 1, sp: 0.35, tau: 18 },
  dura: { name: 'Goma dura', fam: 'goma', mode: 'ribbon', size: 40, op: 1, sp: 0.25, tau: 6 },
  suave: { name: 'Goma suave', fam: 'goma', mode: 'soft', size: 90, op: 1, flow: 0.16, sp: 0.2, fp: 0.7, tau: 8, step: 0.06 },
};
export const FAMILIES = { lapiz: 'Lápiz', tinta: 'Tinta', pincel: 'Pincel', marcador: 'Marcador', aero: 'Aerosol', goma: 'Goma' };
export const familyBrushes = (fam) => Object.keys(BRUSHES).filter((k) => BRUSHES[k].fam === fam);

/* ---------- texturas ---------- */
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const G = 256, grainCache = new Map(), tintCache = new Map();
function grainMask(kind) {
  let m = grainCache.get(kind); if (m) return m;
  const r = rng(kind.length * 977 + 11), cfg = { fino: [1, 0.42, 1.5], grueso: [2, 0.5, 2.4], cera: [2, 0.36, 3.2] }[kind];
  // ruido de valor en dos octavas, periódico para que el mosaico no se note
  const oct = (cell) => { const n = G / cell, v = new Float32Array(n * n).map(() => r()), o = new Float32Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const fx = x / cell, fy = y / cell, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
      o[y * G + x] = (v[y0 * n + x0] * (1 - tx) + v[y0 * n + x1] * tx) * (1 - ty) + (v[y1 * n + x0] * (1 - tx) + v[y1 * n + x1] * tx) * ty; } return o; };
  const a = oct(cfg[0]), b = oct(cfg[0] * 4); m = new Uint8ClampedArray(G * G);
  for (let i = 0; i < m.length; i++) m[i] = 255 * clamp((a[i] * 0.68 + b[i] * 0.32 - cfg[1]) * cfg[2] + 0.5, 0, 1);
  grainCache.set(kind, m); return m;
}
function grainTile(kind, color) {
  const key = kind + color; let c = tintCache.get(key); if (c) return c;
  if (tintCache.size > 12) { const k = tintCache.keys().next().value; tintCache.delete(k); }
  const m = grainMask(kind), [r, g, b] = hex2rgb(color), d = new ImageData(G, G);
  for (let i = 0; i < m.length; i++) { d.data[i * 4] = r; d.data[i * 4 + 1] = g; d.data[i * 4 + 2] = b; d.data[i * 4 + 3] = m[i]; }
  c = document.createElement('canvas'); c.width = c.height = G; ctx2d(c).putImageData(d, 0, 0); tintCache.set(key, c); return c;
}
const T = 128;
function softTip(color) {
  const key = 'soft' + color; let c = tintCache.get(key); if (c) return c;
  const [r, g, b] = hex2rgb(color); c = document.createElement('canvas'); c.width = c.height = T; const d = new ImageData(T, T), h = T / 2;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const q = Math.hypot(x + 0.5 - h, y + 0.5 - h) / h, i = (y * T + x) * 4; d.data[i] = r; d.data[i + 1] = g; d.data[i + 2] = b; d.data[i + 3] = q >= 1 ? 0 : 255 * Math.pow(1 - q * q, 2); }
  ctx2d(c).putImageData(d, 0, 0); tintCache.set(key, c); return c;
}
function bristleTip(color, vary, gaps) {
  const key = 'bris' + color + vary + gaps; let c = tintCache.get(key); if (c) return c;
  const [r, g, b] = hex2rgb(color), R = rng(71); c = document.createElement('canvas'); c.width = c.height = T; const x = ctx2d(c), h = T / 2;
  const n = Math.round(150 * (1 - gaps * 0.72));
  for (let i = 0; i < n; i++) {
    const a = R() * 6.283, q = Math.sqrt(R()) * h * 0.9, k = 1 + (R() - 0.5) * 2 * vary, w = (R() - 0.5) * 60 * vary;
    x.globalAlpha = 0.55 + R() * 0.45; x.fillStyle = rgb2hex(r * k + w, g * k + w, b * k + w);
    x.beginPath(); x.ellipse(h + Math.cos(a) * q * 0.42, h + Math.sin(a) * q, 1.6 + R() * 3.4, 1.4 + R() * 3, 0, 0, 7); x.fill();
  }
  tintCache.set(key, c); return c;
}

/* ---------- simetría ---------- */
export const SYMMETRY = [['off', 'Sin simetría'], ['v', 'Espejo'], ['h', 'Horizontal'], ['q', 'Cuadrante'], ['r6', 'Radial 6'], ['r8', 'Mandala 8'], ['r12', 'Mandala 12']];
export function symTransforms(kind, W, H) {
  const id = [1, 0, 0, 1, 0, 0]; if (!kind || kind === 'off') return [id];
  const mx = [-1, 0, 0, 1, W, 0], my = [1, 0, 0, -1, 0, H];
  if (kind === 'v') return [id, mx]; if (kind === 'h') return [id, my]; if (kind === 'q') return [id, mx, my, [-1, 0, 0, -1, W, H]];
  const n = +kind.slice(1), out = [], cx = W / 2, cy = H / 2, mirror = kind !== 'r6';
  const m = mirror ? n / 2 : n;
  for (let i = 0; i < m; i++) {
    const a = i * 2 * Math.PI / m, c = Math.cos(a), s = Math.sin(a);
    out.push([c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy]);
    if (mirror) out.push([-c, -s, -s, c, cx + c * cx + s * cy, cy + s * cx - c * cy]);
  }
  return out;
}

/* ---------- trazo ---------- */
const lerp = (a, b, t) => a + (b - a) * t;
export class Stroke {
  // ctx: canvas auxiliar vacío en la zona a pintar. o: { size, color, sym, W, H, seed }
  constructor(ctx, id, o) {
    this.x = ctx; this.b = BRUSHES[id]; this.o = o; this.sym = o.sym || [[1, 0, 0, 1, 0, 0]]; this.R = rng(o.seed ?? 7);
    this.box = null; this.q = null; this.prev = null; this.mid = null; this.carry = 0; this.dist = 0; this.last = null; this.raw = null; this.dir = null; this.t = 0; this.ended = false; this.n = 0;
    const m = this.b.mode;
    if (m === 'grain') { this.pat = ctx.createPattern(grainTile(this.b.grain, o.color), 'repeat'); this.tip = softTip(o.color); }
    else if (m === 'bristle') this.tip = bristleTip(o.color, this.b.vary, this.b.gaps);
    else if (m === 'soft') this.tip = softTip(o.color);
    else if (m === 'neon') { this.tip = softTip(o.color); const [r, g, b] = hex2rgb(o.color); this.core = rgb2hex(lerp(r, 255, 0.82), lerp(g, 255, 0.82), lerp(b, 255, 0.82)); }
  }
  // p: { x, y, p presión 0..1, tilt 0..1, az azimut, t ms, pen }
  add(p) {
    this.raw = p;
    if (!this.q) {
      this.t = p.t || 0; this.q = { x: p.x, y: p.y, p: p.pen ? Math.min(p.p, 0.35) : (this.b.taper ? 0.25 : 0.6), tilt: p.tilt || 0, az: p.az };
      this.prev = this.q; this.mid = this.q; this.last = this.q; return;
    }
    const dt = clamp((p.t || 0) - this.t, 4, 34); this.t = p.t || this.t + 4;
    let pr = p.p;
    if (!p.pen) { const v = Math.hypot(p.x - this.q.x, p.y - this.q.y) / dt / Math.max(1, this.o.size / 22); pr = this.b.taper ? clamp(0.95 - v * 0.3, 0.22, 0.95) : 0.7; }
    const k = 1 - Math.exp(-dt / ((this.b.tau || 1) + (this.o.stab || 0) * 130)), kp = 1 - Math.exp(-dt / 22), c = this.q;
    const q = { x: lerp(c.x, p.x, k), y: lerp(c.y, p.y, k), p: lerp(c.p, pr, kp), tilt: lerp(c.tilt, p.tilt || 0, kp), az: p.az ?? c.az };
    if (Math.hypot(q.x - this.last.x, q.y - this.last.y) < 0.35) { this.q = q; return; }
    this.curve(q); this.q = q;
  }
  curve(q) {
    const b = this.last, m = { x: (b.x + q.x) / 2, y: (b.y + q.y) / 2, p: (b.p + q.p) / 2, tilt: (b.tilt + q.tilt) / 2, az: q.az };
    this.seg(this.mid, b, m); this.mid = m; this.last = q;
  }
  seg(a, c, b) {
    const L = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y); if (L < 1e-3) return;
    const n = Math.max(1, Math.ceil(L / 1.5));
    let px = a.x, py = a.y;
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t, x = u * u * a.x + 2 * u * t * c.x + t * t * b.x, y = u * u * a.y + 2 * u * t * c.y + t * t * b.y;
      const d = Math.hypot(x - px, y - py); if (d < 1e-4) continue;
      const pr = lerp(a.p, b.p, t), tl = lerp(a.tilt, b.tilt, t);
      this.dist += d;
      const ang = Math.atan2(y - py, x - px);
      this.dir = this.dir == null ? ang : this.dir + Math.atan2(Math.sin(ang - this.dir), Math.cos(ang - this.dir)) * Math.min(1, d / Math.max(3, this.o.size * 0.12));
      this.go(px, py, x, y, d, pr, tl, b.az); px = x; py = y;
    }
  }
  width(p, tilt) { const b = this.b; let w = this.o.size * (1 - b.sp + b.sp * Math.pow(clamp(p, 0, 1), 0.8) * 1.25); if (b.tilt && tilt > 0.35) w *= 1 + b.tilt * (tilt - 0.35) / 0.65; return Math.max(0.6, w); }
  go(x0, y0, x1, y1, d, p, tilt, az) {
    const m = this.b.mode, w = this.width(p, tilt);
    if (m === 'ribbon' || m === 'water' || m === 'neon' || m === 'nib') {
      // acumular pasos cortos hasta un tramo proporcional al ancho
      this.rx ??= x0; this.ry ??= y0; this.rw ??= w;
      const D = Math.hypot(x1 - this.rx, y1 - this.ry); if (D < Math.max(1, w * 0.06) && !this.force) return;
      this.line(this.rx, this.ry, x1, y1, this.rw, w, az); this.rx = x1; this.ry = y1; this.rw = w; return;
    }
    const sp = Math.max(0.6, w * this.b.step); this.carry += d;
    while (this.carry >= sp) { this.carry -= sp; const k = 1 - this.carry / d; this.stamp(lerp(x0, x1, clamp(k, 0, 1)), lerp(y0, y1, clamp(k, 0, 1)), w, p, tilt); }
  }
  each(fn) { const x = this.x; for (const s of this.sym) { x.setTransform(s[0], s[1], s[2], s[3], s[4], s[5]); fn(x); } x.setTransform(1, 0, 0, 1, 0, 0); }
  grow(px, py, r) {
    for (const s of this.sym) {
      const x = s[0] * px + s[2] * py + s[4], y = s[1] * px + s[3] * py + s[5];
      if (!this.box) this.box = { x0: x - r, y0: y - r, x1: x + r, y1: y + r };
      else { const b = this.box; if (x - r < b.x0) b.x0 = x - r; if (y - r < b.y0) b.y0 = y - r; if (x + r > b.x1) b.x1 = x + r; if (y + r > b.y1) b.y1 = y + r; }
    }
  }
  line(x0, y0, x1, y1, w0, w1, az) {
    const m = this.b.mode, w = (w0 + w1) / 2, col = this.o.color; this.n++;
    this.grow(x1, y1, w * (m === 'neon' ? 3.4 : 0.8) + 3); if (this.n === 1) this.grow(x0, y0, w * (m === 'neon' ? 3.4 : 0.8) + 3);
    if (m === 'nib') {
      const a = az != null ? az + Math.PI / 2 : this.b.angle, nx = Math.cos(a) * w / 2, ny = Math.sin(a) * w / 2;
      this.each((x) => { x.globalAlpha = 1; x.fillStyle = x.strokeStyle = col; x.lineJoin = 'round'; x.lineWidth = Math.max(1, this.o.size * this.b.thick);
        x.beginPath(); x.moveTo(x0 - nx, y0 - ny); x.lineTo(x0 + nx, y0 + ny); x.lineTo(x1 + nx, y1 + ny); x.lineTo(x1 - nx, y1 - ny); x.closePath(); x.fill(); x.stroke(); });
      return;
    }
    let jx = 0, jy = 0, jw = w, halo = false;
    if (m === 'water') { const a = this.R() * 6.283; jx = Math.cos(a) * w * 0.035; jy = Math.sin(a) * w * 0.035; jw = w * (0.94 + this.R() * 0.12); }
    if (m === 'neon') { this.acc = (this.acc ?? 1e9) + Math.hypot(x1 - x0, y1 - y0); if (this.acc > w * 0.16) { halo = true; this.acc = 0; } }
    this.each((x) => {
      x.globalAlpha = 1; x.lineCap = 'round'; x.strokeStyle = m === 'neon' ? this.core : col; x.lineWidth = m === 'neon' ? w * 0.42 : jw;
      x.beginPath(); x.moveTo(x0 + jx, y0 + jy); x.lineTo(x1 + jx, y1 + jy); x.stroke();
      if (!halo) return;                        // el resplandor va por debajo del tubo encendido
      const R = w * 3.1, r2 = w * 0.62;
      x.globalCompositeOperation = 'destination-over'; x.globalAlpha = 0.5; x.drawImage(this.tip, x1 - r2, y1 - r2, r2 * 2, r2 * 2);
      x.globalAlpha = 0.085; x.drawImage(this.tip, x1 - R, y1 - R, R * 2, R * 2); x.globalCompositeOperation = 'source-over';
    });
  }
  stamp(x0, y0, w, p, tilt) {
    const b = this.b, R = this.R, fl = b.flow * (1 - b.fp + b.fp * Math.pow(clamp(p, 0, 1), 1.2) * 1.3); this.n++;
    const r = w / 2; this.grow(x0, y0, r * (b.mode === 'spray' ? 1.5 : 1.15) + 2);
    if (b.mode === 'soft') { this.each((x) => { x.globalAlpha = clamp(fl, 0, 1); x.drawImage(this.tip, x0 - r, y0 - r, w, w); }); return; }
    if (b.mode === 'bristle') {
      const a = this.dir || 0; const c = Math.cos(a) * w / T, s = Math.sin(a) * w / T, x = this.x;
      for (const m of this.sym) {
        x.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]); x.transform(c, s, -s, c, x0, y0); x.globalAlpha = clamp(fl, 0, 1); x.drawImage(this.tip, -T / 2, -T / 2);
      }
      x.setTransform(1, 0, 0, 1, 0, 0); return;
    }
    if (b.mode === 'spray') {
      const n = 2 + (R() * 5 | 0), dots = [];
      for (let i = 0; i < n; i++) { const a = R() * 6.283, q = r * Math.pow(R(), 0.7) * 1.25; dots.push([x0 + Math.cos(a) * q, y0 + Math.sin(a) * q, Math.max(0.5, this.o.size * 0.008 + Math.pow(R(), 5) * this.o.size * 0.055), 0.45 + R() * 0.55]); }
      this.each((x) => { x.fillStyle = this.o.color; for (const [dx, dy, dr, da] of dots) { x.globalAlpha = da * clamp(fl, 0.25, 1); x.beginPath(); x.arc(dx, dy, dr, 0, 7); x.fill(); } }); return;
    }
    // papel: manchas pequeñas rellenas con un patrón de grano fijo al documento
    const k = w < 4 ? 1 : w < 16 ? 2 : 4, lean = tilt > 0.35 ? 1 - (tilt - 0.35) * 0.75 : 1, bl = [];
    for (let i = 0; i < k; i++) { const a = R() * 6.283, q = r * b.spread * Math.sqrt(R()) * 1.6; bl.push([x0 + Math.cos(a) * q, y0 + Math.sin(a) * q, Math.max(0.45, r * (k === 1 ? 0.92 : lerp(0.36, 0.66, R())))]); }
    this.each((x) => { x.fillStyle = this.pat; x.globalAlpha = clamp(fl * lean, 0.02, 1); for (const [dx, dy, dr] of bl) { x.beginPath(); x.arc(dx, dy, dr, 0, 7); x.fill(); } });
  }
  end() {
    if (this.ended || !this.q) return; this.ended = true;
    const p = this.raw;
    if (this.dist < 1.2 && Math.hypot(p.x - this.q.x, p.y - this.q.y) < 1.2) {   // un toque deja un punto
      const w = this.width(Math.max(0.45, p.p), 0); this.dir = 0; this.force = true;
      if (this.b.mode === 'nib' || this.b.mode === 'ribbon' || this.b.mode === 'water' || this.b.mode === 'neon') this.line(this.q.x, this.q.y, this.q.x + 0.1, this.q.y + 0.1, w, w, p.az);
      else for (let i = 0; i < (this.b.mode === 'soft' ? 5 : 6); i++) this.stamp(this.q.x, this.q.y, w, 0.7, 0);
      return;
    }
    // alcanzar la punta real del lápiz
    const f = { ...p, p: this.b.taper ? Math.min(p.p, 0.18) : p.p, tilt: this.q.tilt };
    if (p.pen || !this.b.taper) f.p = this.b.taper ? Math.min(this.q.p, 0.2) : this.q.p;
    if (Math.hypot(f.x - this.last.x, f.y - this.last.y) > 0.3) this.curve({ x: f.x, y: f.y, p: f.p, tilt: f.tilt, az: this.q.az });
    this.force = true; this.seg(this.mid, { ...this.mid }, { ...this.last, p: f.p });
  }
  // caja entera recortada al documento
  bounds() {
    if (!this.box) return null; const b = this.box, x = clamp(Math.floor(b.x0), 0, this.o.W), y = clamp(Math.floor(b.y0), 0, this.o.H), x1 = clamp(Math.ceil(b.x1), 0, this.o.W), y1 = clamp(Math.ceil(b.y1), 0, this.o.H);
    return x1 > x && y1 > y ? { x, y, w: x1 - x, h: y1 - y } : null;
  }
  // la acuarela «seca» al soltar: borde cargado de pigmento, centro aguado y grano de papel
  settle() {
    if (this.b.mode !== 'water') return; const b = this.bounds(); if (!b) return;
    const k = Math.min(1, Math.sqrt(1.4e6 / (b.w * b.h))), sw = Math.max(1, Math.round(b.w * k)), sh = Math.max(1, Math.round(b.h * k));
    let src = this.x, c = null;
    if (k < 1) { c = mkCanvas(sw, sh, 'tmp'); src = ctx2d(c); src.drawImage(this.x.canvas, b.x, b.y, b.w, b.h, 0, 0, sw, sh); }
    const d = src.getImageData(k < 1 ? 0 : b.x, k < 1 ? 0 : b.y, sw, sh), n = sw * sh, a = new Float32Array(n), m = grainMask('grueso');
    for (let i = 0; i < n; i++) a[i] = d.data[i * 4 + 3];
    const r = clamp(Math.round(this.o.size * k * 0.11), 2, 22), bl = blur2(a, sw, sh, r);
    for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) {
      if (!a[i]) continue; const e = clamp((255 - bl[i]) / 128, 0, 1), g = m[(((y / k) | 0) & 255) * G + (((x / k) | 0) & 255)] / 255;
      d.data[i * 4 + 3] = a[i] * clamp(0.5 + 0.62 * e * e + (g - 0.5) * 0.16, 0, 1);
    }
    if (c) { src.putImageData(d, 0, 0); this.x.clearRect(b.x, b.y, b.w, b.h); this.x.drawImage(c, 0, 0, sw, sh, b.x, b.y, b.w, b.h); c.width = c.height = 0; } else this.x.putImageData(d, b.x, b.y);
  }
}
function blur2(src, w, h, r) {
  let a = src, t = new Float32Array(a.length), o = new Float32Array(a.length); const W = 2 * r + 1;
  for (let k = 0; k < 2; k++) {
    for (let y = 0; y < h; y++) { let s = 0, i = y * w; for (let x = -r; x <= r; x++) s += x >= 0 && x < w ? a[i + x] : 0; for (let x = 0; x < w; x++) { t[i + x] = s / W; s += (x + r + 1 < w ? a[i + x + r + 1] : 0) - (x - r >= 0 ? a[i + x - r] : 0); } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += y >= 0 && y < h ? t[y * w + x] : 0; for (let y = 0; y < h; y++) { o[y * w + x] = s / W; s += (y + r + 1 < h ? t[(y + r + 1) * w + x] : 0) - (y - r >= 0 ? t[(y - r) * w + x] : 0); } }
    a = o; if (!k) o = new Float32Array(o.length);
  }
  return a;
}

/* ---------- muestras ---------- */
// Dibuja una muestra real del pincel en un canvas (biblioteca de pinceles y bandeja)
export function sample(canvas, id, color, sizePx) {
  const x = ctx2d(canvas), W = canvas.width, H = canvas.height, b = BRUSHES[id]; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
  const size = sizePx || clamp(b.size * (W / 420), W * 0.012, H * 0.62), s = new Stroke(x, id, { size, color, W, H, seed: 5 }), pad = Math.min(W * 0.12, size * 0.7 + 8);
  for (let i = 0; i <= 60; i++) { const t = i / 60; s.add({ x: pad + (W - pad * 2) * t, y: H / 2 + Math.sin(t * Math.PI * 2) * (H / 2 - size / 2 - 4) * 0.62, p: 0.12 + 0.88 * Math.sin(Math.PI * Math.min(1, t * 1.06)), pen: true, t: i * 9, tilt: 0 }); }
  s.end(); s.settle();
  if (b.op < 1) { x.globalCompositeOperation = 'destination-in'; x.globalAlpha = 1; x.fillStyle = `rgba(0,0,0,${b.op})`; x.fillRect(0, 0, W, H); x.globalCompositeOperation = 'source-over'; }
  x.globalAlpha = 1;
}
// Punto a partir de un evento de puntero
export function penPoint(e, p) {
  const pen = e.pointerType === 'pen'; let tilt = 0, az = null;
  if (pen) {
    if (e.altitudeAngle != null) { tilt = 1 - e.altitudeAngle / (Math.PI / 2); az = e.azimuthAngle; }
    else if (e.tiltX || e.tiltY) { const tx = Math.tan(e.tiltX * Math.PI / 180), ty = Math.tan(e.tiltY * Math.PI / 180); tilt = Math.atan(Math.hypot(tx, ty)) / (Math.PI / 2); az = Math.atan2(ty, tx); }
  }
  return { x: p.x, y: p.y, p: pen ? (e.pressure || 0.3) : 0.6, tilt, az: tilt > 0.15 ? az : null, t: e.timeStamp, pen };
}
