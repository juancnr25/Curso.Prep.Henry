// Lienzo · formas inteligentes: si mantienes el lápiz quieto al final del trazo, lo convierte en
// línea, elipse, círculo, triángulo, rectángulo o polilínea. pts: [{x,y,p,...}]
const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function rdp(p, eps) {
  if (p.length < 3) return p.slice(); let m = 0, k = 0; const a = p[0], b = p[p.length - 1], L = D(a, b) || 1e-6;
  for (let i = 1; i < p.length - 1; i++) { const d = L < 1e-3 ? D(p[i], a) : Math.abs((b.x - a.x) * (a.y - p[i].y) - (a.x - p[i].x) * (b.y - a.y)) / L; if (d > m) { m = d; k = i; } }
  if (m <= eps) return [a, b]; return [...rdp(p.slice(0, k + 1), eps).slice(0, -1), ...rdp(p.slice(k), eps)];
}
export function recognize(pts) {
  if (pts.length < 6) return null;
  let L = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; pts.forEach((p, i) => { if (i) L += D(p, pts[i - 1]); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); });
  const a = pts[0], b = pts[pts.length - 1], gap = D(a, b), diag = Math.hypot(x1 - x0, y1 - y0), pr = pts.reduce((s, p) => s + p.p, 0) / pts.length;
  if (diag < 18) return null;
  const poly = (c, name, closed) => { const o = []; const q = closed ? [...c, c[0]] : c; for (let i = 1; i < q.length; i++) { const n = Math.max(2, Math.ceil(D(q[i], q[i - 1]) / 4)); for (let k = i === 1 ? 0 : 1; k <= n; k++) o.push({ x: q[i - 1].x + (q[i].x - q[i - 1].x) * k / n, y: q[i - 1].y + (q[i].y - q[i - 1].y) * k / n, p: pr }); } return { name, pts: o, corners: c, closed }; };
  const dev = Math.max(...pts.map((p) => Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / (gap || 1)));
  if (gap > L * 0.88 && dev < gap * 0.07) { // línea; endereza a 0/45/90 si está cerca
    const an = Math.atan2(b.y - a.y, b.x - a.x), q = Math.round(an / (Math.PI / 4)) * Math.PI / 4, t = Math.abs(an - q) < 0.05 ? q : an; return poly([a, { x: a.x + Math.cos(t) * gap, y: a.y + Math.sin(t) * gap }], 'Línea', false);
  }
  if (gap < L * 0.22) {
    let c = rdp([...pts, a], diag * 0.075).slice(0, -1);
    c = c.filter((p, i) => { const u = c[(i + c.length - 1) % c.length], v = c[(i + 1) % c.length], t = Math.abs(Math.atan2(Math.sin(Math.atan2(v.y - p.y, v.x - p.x) - Math.atan2(p.y - u.y, p.x - u.x)), Math.cos(Math.atan2(v.y - p.y, v.x - p.x) - Math.atan2(p.y - u.y, p.x - u.x)))); return t > 0.45 && D(p, u) > diag * 0.1; });
    // elipse por momentos; se compara contra el polígono y gana el que mejor se ajusta
    const n = pts.length, mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n; let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, xx = 0, yy = 0, xy = 0;
    cx = (cx + mx) / 2; cy = (cy + my) / 2; for (const p of pts) { xx += (p.x - cx) ** 2; yy += (p.y - cy) ** 2; xy += (p.x - cx) * (p.y - cy); }
    const th = 0.5 * Math.atan2(2 * xy, xx - yy), co = Math.cos(th), si = Math.sin(th); let ra = 0, rb = 0; for (const p of pts) { const u = (p.x - cx) * co + (p.y - cy) * si, v = -(p.x - cx) * si + (p.y - cy) * co; ra += u * u; rb += v * v; } ra = Math.sqrt(2 * ra / n); rb = Math.sqrt(2 * rb / n);
    const eErr = pts.reduce((s, p) => { const u = ((p.x - cx) * co + (p.y - cy) * si) / ra, v = (-(p.x - cx) * si + (p.y - cy) * co) / rb; return s + Math.abs(Math.hypot(u, v) - 1); }, 0) / n;
    const seg = (p, u, v) => { const l = D(u, v) ** 2 || 1, t = Math.max(0, Math.min(1, ((p.x - u.x) * (v.x - u.x) + (p.y - u.y) * (v.y - u.y)) / l)); return Math.hypot(p.x - u.x - t * (v.x - u.x), p.y - u.y - t * (v.y - u.y)); };
    const pErr = c.length > 2 ? pts.reduce((s, p) => s + Math.min(...c.map((u, i) => seg(p, u, c[(i + 1) % c.length]))), 0) / n / (diag / 2.6) : 9;
    if ((c.length === 3 || c.length === 4) && pErr < eErr * 0.9 && pErr < 0.09) {
      if (c.length === 3) return poly(c, 'Triángulo', true);
      const e = [0, 1, 2, 3].map((i) => Math.atan2(c[(i + 1) % 4].y - c[i].y, c[(i + 1) % 4].x - c[i].x)), right = [0, 1, 2, 3].every((i) => { const t = Math.abs(Math.atan2(Math.sin(e[(i + 1) % 4] - e[i]), Math.cos(e[(i + 1) % 4] - e[i]))); return Math.abs(t - Math.PI / 2) < 0.38; });
      if (!right) return poly(c, 'Cuadrilátero', true);
      let s4 = 0, c4 = 0; e.forEach((t) => { s4 += Math.sin(4 * t); c4 += Math.cos(4 * t); }); let t = Math.atan2(s4, c4) / 4; if (Math.abs(t) < 0.09) t = 0; const ca = Math.cos(t), sa = Math.sin(t);
      const gx = c.reduce((s, p) => s + p.x, 0) / 4, gy = c.reduce((s, p) => s + p.y, 0) / 4; let w = 0, hh = 0; for (const p of c) { w += Math.abs((p.x - gx) * ca + (p.y - gy) * sa) / 4; hh += Math.abs(-(p.x - gx) * sa + (p.y - gy) * ca) / 4; } if (Math.abs(w / hh - 1) < 0.09) w = hh = (w + hh) / 2;
      return poly([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({ x: gx + u * w * ca - v * hh * sa, y: gy + u * w * sa + v * hh * ca })), w === hh ? 'Cuadrado' : 'Rectángulo', true);
    }
    if (eErr < 0.17) {
      const circ = Math.min(ra, rb) / Math.max(ra, rb) > 0.86; if (circ) ra = rb = (ra + rb) / 2; const T = Math.abs(th) < 0.09 || circ ? 0 : th, o = [], N = Math.max(40, Math.ceil((ra + rb) * Math.PI / 4)), t0 = Math.atan2((a.y - cy) / rb, (a.x - cx) / ra);
      for (let i = 0; i <= N; i++) { const t = t0 + i / N * 2 * Math.PI, u = Math.cos(t) * ra, v = Math.sin(t) * rb; o.push({ x: cx + u * Math.cos(T) - v * Math.sin(T), y: cy + u * Math.sin(T) + v * Math.cos(T), p: pr }); }
      return { name: circ ? 'Círculo' : 'Elipse', pts: o, closed: true };
    }
    return null;
  }
  const c = rdp(pts, diag * 0.05), err = c.length <= 7;
  return err && c.length > 2 && c.every((p, i) => !i || D(p, c[i - 1]) > diag * 0.12) ? poly(c, 'Polilínea', false) : null;
}
