// Trazo · geometría pura (sin DOM) — probada con node en tests/unit.mjs

export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// distancia mínima entre dos segmentos (para borrar con movimientos rápidos)
export function segSegDist(a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y) {
  if (segIntersect(a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y)) return 0;
  return Math.min(
    distToSeg(a1x, a1y, b1x, b1y, b2x, b2y), distToSeg(a2x, a2y, b1x, b1y, b2x, b2y),
    distToSeg(b1x, b1y, a1x, a1y, a2x, a2y), distToSeg(b2x, b2y, a1x, a1y, a2x, a2y));
}
function segIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
  const o = (px, py, qx, qy, rx, ry) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  const o1 = o(ax, ay, bx, by, cx, cy), o2 = o(ax, ay, bx, by, dx, dy);
  const o3 = o(cx, cy, dx, dy, ax, ay), o4 = o(cx, cy, dx, dy, bx, by);
  return o1 !== o2 && o3 !== o4 && o1 !== 0 && o3 !== 0;
}

export function pointInPoly(x, y, poly) { // poly: [[x,y],...]
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// puntos planos [x,y,p,x,y,p...] o [x,y,x,y...] según stride
export function toPairs(flat, stride = 3) {
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += stride) out.push([flat[i], flat[i + 1]]);
  return out;
}

export function bbox(pairs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pairs) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

export function pathLength(pairs) {
  let L = 0;
  for (let i = 1; i < pairs.length; i++) L += dist(pairs[i - 1][0], pairs[i - 1][1], pairs[i][0], pairs[i][1]);
  return L;
}

export function rdp(pairs, eps) {
  if (pairs.length < 3) return pairs.slice();
  const keep = new Uint8Array(pairs.length); keep[0] = keep[pairs.length - 1] = 1;
  const stack = [[0, pairs.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pairs[i][0], pairs[i][1], pairs[a][0], pairs[a][1], pairs[b][0], pairs[b][1]);
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pairs.filter((_, i) => keep[i]);
}

function ellipseFit(pairs) {
  let cx = 0, cy = 0;
  for (const [x, y] of pairs) { cx += x; cy += y; }
  cx /= pairs.length; cy /= pairs.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pairs) { const dx = x - cx, dy = y - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  sxx /= pairs.length; syy /= pairs.length; sxy /= pairs.length;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { cx, cy, a: Math.sqrt(2 * l1), b: Math.sqrt(Math.max(2 * l2, 1e-6)), ang };
}
function ellipseErr(pairs, e) {
  const c = Math.cos(-e.ang), s = Math.sin(-e.ang), m = (e.a + e.b) / 2;
  let err = 0;
  for (const [x, y] of pairs) {
    const dx = x - e.cx, dy = y - e.cy;
    const u = dx * c - dy * s, v = dx * s + dy * c;
    err += Math.abs(Math.sqrt((u / e.a) ** 2 + (v / e.b) ** 2) - 1) * m;
  }
  return err / pairs.length;
}
function polyErr(pairs, verts, closed) {
  let err = 0;
  const n = verts.length, segs = closed ? n : n - 1;
  for (const [x, y] of pairs) {
    let m = Infinity;
    for (let i = 0; i < segs; i++) {
      const a = verts[i], b = verts[(i + 1) % n];
      const d = distToSeg(x, y, a[0], a[1], b[0], b[1]);
      if (d < m) m = d;
    }
    err += m;
  }
  return err / pairs.length;
}
export function ellipsePoints(e, n = 72) {
  const out = [], c = Math.cos(e.ang), s = Math.sin(e.ang);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, u = e.a * Math.cos(t), v = e.b * Math.sin(t);
    out.push([e.cx + u * c - v * s, e.cy + u * s + v * c]);
  }
  return out;
}

// Reconoce línea / polilínea / triángulo / cuadrilátero / elipse a partir de un trazo a mano.
// Devuelve { type, pts:[[x,y]...], closed } o null.
// opts.strict: modo automático al soltar (más exigente y solo para trazos grandes,
// para no convertir letras como "o" o "l" en figuras).
export function recognizeShape(pairs, opts = {}) {
  if (pairs.length < 4) return null;
  const strict = !!opts.strict;
  const bb = bbox(pairs), D = Math.hypot(bb.w, bb.h);
  if (D < (strict ? (opts.minSize || 45) : 6)) return null;
  const tolL = strict ? 0.022 : 0.06, tolP = strict ? 0.035 : 0.06, tolE = strict ? 0.045 : 0.07;
  const L = pathLength(pairs);
  const first = pairs[0], last = pairs[pairs.length - 1];
  const gap = dist(first[0], first[1], last[0], last[1]);
  const closed = gap < Math.max(0.22 * D, 0.1 * L);
  if (!closed) {
    let md = 0;
    for (const [x, y] of pairs) md = Math.max(md, distToSeg(x, y, first[0], first[1], last[0], last[1]));
    if (md < (strict ? Math.min(tolL * gap, 3) : Math.max(tolL * gap, 2.2))) return { type: 'line', pts: [first.slice(), last.slice()], closed: false };
    if (strict) return null;
    const v = rdp(pairs, 0.07 * D);
    if (v.length <= 4 && polyErr(pairs, v, false) < 0.04 * D) return { type: 'poly', pts: v.map(p => p.slice()), closed: false };
    return null;
  }
  const loop = pairs.concat([first]);
  let v = rdp(loop, 0.09 * D);
  if (v.length > 2 && dist(v[0][0], v[0][1], v[v.length - 1][0], v[v.length - 1][1]) < 0.22 * D) v = v.slice(0, -1);
  // fusiona vértices casi colineales
  v = v.filter((p, i) => {
    if (v.length <= 3) return true;
    const a = v[(i - 1 + v.length) % v.length], b = v[(i + 1) % v.length];
    return distToSeg(p[0], p[1], a[0], a[1], b[0], b[1]) > 0.06 * D;
  });
  const e = ellipseFit(pairs);
  const eErr = ellipseErr(pairs, e);
  const pErr = v.length >= 3 ? polyErr(pairs, v, true) : Infinity;
  if (v.length >= 3 && v.length <= 4 && pErr <= eErr * 1.05 && pErr < tolP * D) {
    let pts = v.map(p => p.slice());
    if (pts.length === 4) pts = squareUp(pts);
    return { type: pts.length === 3 ? 'triangle' : 'quad', pts, closed: true };
  }
  if (eErr < tolE * D) {
    if (e.a / e.b < 1.18) { const r = (e.a + e.b) / 2; e.a = e.b = r; e.ang = 0; }
    return { type: 'ellipse', pts: ellipsePoints(e), closed: true, ellipse: e };
  }
  return null;
}

// Si el cuadrilátero está casi alineado a los ejes, lo vuelve rectángulo exacto.
function squareUp(pts) {
  let ok = true;
  for (let i = 0; i < 4; i++) {
    const a = pts[i], b = pts[(i + 1) % 4];
    const ang = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0])) % (Math.PI / 2);
    const off = Math.min(ang, Math.PI / 2 - ang);
    if (off > 0.2) { ok = false; break; }
  }
  if (!ok) return pts;
  const bb = bbox(pts);
  return [[bb.x0, bb.y0], [bb.x1, bb.y0], [bb.x1, bb.y1], [bb.x0, bb.y1]];
}

// Borrado preciso: divide un trazo (stride 3) quitando los puntos dentro del radio.
// Devuelve arreglo de tramos planos (cada uno con ≥ 2 puntos).
export function splitFlat(flat, stride, hit) {
  const out = []; let cur = [];
  for (let i = 0; i + 1 < flat.length; i += stride) {
    if (hit(flat[i], flat[i + 1])) { if (cur.length >= stride * 2) out.push(cur); cur = []; }
    else for (let k = 0; k < stride; k++) cur.push(flat[i + k]);
  }
  if (cur.length >= stride * 2) out.push(cur);
  return out;
}

// Densifica una polilínea (para borrar con precisión formas geométricas)
export function densify(pairs, step, closed) {
  const src = closed ? pairs.concat([pairs[0]]) : pairs;
  const out = [src[0].slice()];
  for (let i = 1; i < src.length; i++) {
    const [ax, ay] = src[i - 1], [bx, by] = src[i];
    const n = Math.max(1, Math.ceil(dist(ax, ay, bx, by) / step));
    for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
  }
  return out;
}

// Ajuste de texto por ancho (measure: (str)=>ancho)
export function wrapText(text, maxW, measure) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (measure(test) <= maxW || !line) {
        if (!line && measure(w) > maxW && w.trim()) { // palabra muy larga: partir
          let chunk = '';
          for (const ch of w) { if (measure(chunk + ch) > maxW && chunk) { lines.push(chunk); chunk = ch; } else chunk += ch; }
          line = chunk;
        } else line = test;
      } else { lines.push(line.replace(/\s+$/, '')); line = w.trimStart(); }
    }
    lines.push(line.replace(/\s+$/, ''));
  }
  return lines;
}

// SVG path a partir de polígono de contorno (curvas cuadráticas por puntos medios)
export function polyToSvg(poly, mapPt) {
  if (!poly.length) return '';
  const P = mapPt ? poly.map(mapPt) : poly;
  const f = n => (Math.round(n * 100) / 100).toString();
  if (P.length < 3) return `M${f(P[0][0])} ${f(P[0][1])}Z`;
  let d = `M${f(P[0][0])} ${f(P[0][1])}Q`;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    d += `${f(a[0])} ${f(a[1])} ${f((a[0] + b[0]) / 2)} ${f((a[1] + b[1]) / 2)} `;
  }
  return d + 'Z';
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}
// Forma "perfecta" (como al apoyar un dedo en Procreate QuickShape)
export function regularize(shape, pts) {
  if (shape.type === 'ellipse' && shape.ellipse) {
    const e = shape.ellipse, r = (e.a + e.b) / 2;
    return ellipsePoints({ cx: e.cx, cy: e.cy, a: r, b: r, ang: 0 });
  }
  if (shape.type === 'quad') {
    const bb = bbox(pts);
    const isRect = pts.every(p => (Math.abs(p[0] - bb.x0) < 0.01 || Math.abs(p[0] - bb.x1) < 0.01) && (Math.abs(p[1] - bb.y0) < 0.01 || Math.abs(p[1] - bb.y1) < 0.01));
    if (isRect) {
      const s = Math.max(bb.w, bb.h) / 2, cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
      return [[cx - s, cy - s], [cx + s, cy - s], [cx + s, cy + s], [cx - s, cy + s]];
    }
    return pts;
  }
  if (shape.type === 'triangle') {
    const c = centroid(pts);
    const R = pts.reduce((a, p) => a + Math.hypot(p[0] - c[0], p[1] - c[1]), 0) / 3;
    const a0 = Math.atan2(pts[0][1] - c[1], pts[0][0] - c[0]);
    return [0, 1, 2].map(i => [c[0] + R * Math.cos(a0 + i * 2 * Math.PI / 3), c[1] + R * Math.sin(a0 + i * 2 * Math.PI / 3)]);
  }
  return pts;
}
// Escala y gira una forma alrededor de su centroide según el arrastre del lápiz
export function transformShape(pts, from, to, deadDeg = 4) {
  const c = centroid(pts);
  const d0 = Math.hypot(from[0] - c[0], from[1] - c[1]), d1 = Math.hypot(to[0] - c[0], to[1] - c[1]);
  if (d0 < 4) return pts.map(p => p.slice());
  const f = Math.max(0.1, Math.min(10, d1 / d0));
  let rot = Math.atan2(to[1] - c[1], to[0] - c[0]) - Math.atan2(from[1] - c[1], from[0] - c[0]);
  rot = Math.atan2(Math.sin(rot), Math.cos(rot));
  if (Math.abs(rot) < deadDeg * Math.PI / 180) rot = 0;
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return pts.map(([x, y]) => { const dx = (x - c[0]) * f, dy = (y - c[1]) * f; return [c[0] + dx * cs - dy * sn, c[1] + dx * sn + dy * cs]; });
}
export function snapAngle(a, b, stepDeg = 15) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), st = stepDeg * Math.PI / 180, sn = Math.round(ang / st) * st;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a[0] + L * Math.cos(sn), a[1] + L * Math.sin(sn)];
}

// ================================================================
//  Trazo vectorial uniforme (estilo Notability / Notas de iOS)
//  Línea central Catmull-Rom → cinta con ancho suave → puntas redondas.
//  Devuelve una lista de polígonos (se rellenan juntos con regla nonzero).
// ================================================================
// Cúbica de Hermite b→c con tangentes que respetan la distancia real entre puntos (Catmull-Rom no uniforme):
// si los puntos vienen a intervalos desiguales la curva no hace ondas.
function hermite(a, b, c, d) {
  const L = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]), d1 = L(b, c) || 1e-6, d0 = L(a, b), d2 = L(c, d);
  const tan = (p, q, r, e0, e1, k) => { // derivada en q, escalada al tramo
    if (e0 < 1e-6) return (r[k] - q[k]) / e1 * d1; if (e1 < 1e-6) return (q[k] - p[k]) / e0 * d1;
    return ((q[k] - p[k]) / e0 * e1 + (r[k] - q[k]) / e1 * e0) / (e0 + e1) * d1;
  };
  const m0x = tan(a, b, c, d0, d1, 0), m0y = tan(a, b, c, d0, d1, 1), m1x = tan(b, c, d, d1, d2, 0), m1y = tan(b, c, d, d1, d2, 1);
  return t => { const t2 = t * t, t3 = t2 * t, h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = -2 * t3 + 3 * t2, h3 = t3 - t2;
    return [h0 * b[0] + h1 * m0x + h2 * c[0] + h3 * m1x, h0 * b[1] + h1 * m0y + h2 * c[1] + h3 * m1y]; };
}
function circlePoly(x, y, r, n = 16) { const o = []; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; o.push([x + r * Math.cos(a), y + r * Math.sin(a)]); } return o; }
function smoothPressure(pts, a) {
  // filtro de fase cero: ida y vuelta
  for (let i = 1; i < pts.length; i++) pts[i][2] = pts[i - 1][2] + (pts[i][2] - pts[i - 1][2]) * a;
  for (let i = pts.length - 2; i >= 0; i--) pts[i][2] = pts[i + 1][2] + (pts[i][2] - pts[i + 1][2]) * a;
}
function smoothPositions(pts, passes) {
  for (let k = 0; k < passes; k++) {
    const c = pts.map(p => p.slice());
    for (let i = 1; i < pts.length - 1; i++) { pts[i][0] = c[i - 1][0] * 0.25 + c[i][0] * 0.5 + c[i + 1][0] * 0.25; pts[i][1] = c[i - 1][1] * 0.25 + c[i][1] * 0.5 + c[i + 1][1] * 0.25; }
  }
}
function ribbon(S, flat) {
  const n = S.length;
  if (n < 2) return circlePoly(S[0][0], S[0][1], S[0][2] / 2);
  const L = [], R = [], T = [];
  for (let j = 0; j < n; j++) {
    const a = S[Math.max(0, j - 1)], b = S[Math.min(n - 1, j + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const r = S[j][2] / 2;
    L.push([S[j][0] - ty * r, S[j][1] + tx * r]); R.push([S[j][0] + ty * r, S[j][1] - tx * r]); T.push([tx, ty]);
  }
  const poly = L.slice();
  const arc = (c, r, a0, a1, k = Math.max(4, Math.min(12, Math.round(r * 5)))) => { for (let i = 1; i < k; i++) { const a = a0 + (a1 - a0) * (i / k); poly.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); } };
  const te = Math.atan2(T[n - 1][1], T[n - 1][0]), ts = Math.atan2(T[0][1], T[0][0]);
  if (!flat) arc(S[n - 1], S[n - 1][2] / 2, te + Math.PI / 2, te - Math.PI / 2);
  for (let j = n - 1; j >= 0; j--) poly.push(R[j]);
  if (!flat) arc(S[0], S[0][2] / 2, ts - Math.PI / 2, ts - Math.PI * 1.5);
  return poly;
}
// raw: [[x,y,p],...]  o: { size, infl (0..1 cuánto influye la presión), cap: 'round'|'flat', smooth, prev, next }
export function strokeOutline(raw, o = {}) {
  const size = o.size ?? 2, infl = o.infl ?? 0, flat = o.cap === 'flat', step = o.step ?? 0.45;
  let pts = [];
  for (const q of raw) { const l = pts[pts.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) >= 0.12) pts.push([q[0], q[1], q[2] ?? 0.5]); }
  if (!pts.length) return [];
  if (o.smooth && pts.length > 2) { smoothPressure(pts, 0.3); smoothPositions(pts, 2); }
  const W = p => Math.max(0.12, size * (1 - infl / 2 + infl * Math.min(1, Math.max(0, p))));
  const n = pts.length;
  let len = 0; for (let i = 1; i < n; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (n === 1 || len < 0.3) return [circlePoly(pts[0][0], pts[0][1], W(pts[0][2]) / 2)];
  // vértices cerrados (la punta de una "M"): la curva se corta ahí para que la punta quede aguda
  const cuts = [0];
  for (let i = 1; i < n - 1; i++) {
    const d1x = pts[i][0] - pts[i - 1][0], d1y = pts[i][1] - pts[i - 1][1], d2x = pts[i + 1][0] - pts[i][0], d2y = pts[i + 1][1] - pts[i][1];
    if ((d1x * d2x + d1y * d2y) / ((Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) || 1) < -0.2) cuts.push(i);
  }
  cuts.push(n - 1);
  const S = [], SEP = null;
  for (let r = 0; r < cuts.length - 1; r++) {
    const i0 = cuts[r], i1 = cuts[r + 1], run = pts.slice(i0, i1 + 1), rn = run.length;
    const P = i => {
      if (i >= 0 && i < rn) return run[i];
      if (i < 0) return (r === 0 && o.prev) || (rn > 1 ? [2 * run[0][0] - run[1][0], 2 * run[0][1] - run[1][1], run[0][2]] : run[0]);
      return (r === cuts.length - 2 && o.next) || (rn > 1 ? [2 * run[rn - 1][0] - run[rn - 2][0], 2 * run[rn - 1][1] - run[rn - 2][1], run[rn - 1][2]] : run[rn - 1]);
    };
    if (r > 0) S.push(SEP);
    for (let i = 0; i < rn - 1; i++) {
      const a = P(i - 1), b = run[i], c = run[i + 1], d = P(i + 2);
      const m = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
      const H = m > 1 ? hermite(a, b, c, d) : null;
      for (let j = 0; j < m; j++) {
        const t = j / m, q = j ? H(t) : b;
        S.push([q[0], q[1], W(b[2] + (c[2] - b[2]) * t)]);
      }
    }
    S.push([run[rn - 1][0], run[rn - 1][1], W(run[rn - 1][2])]);
  }
  // también se separan giros bruscos que queden en la curva; cada tramo lleva puntas redondas
  const pieces = [];
  let cur = [S[0]];
  for (let k = 1; k < S.length; k++) {
    const q = S[k];
    if (q === null) { pieces.push(cur); cur = [S[k + 1]]; k++; continue; }
    const l = cur[cur.length - 1];
    if (Math.hypot(q[0] - l[0], q[1] - l[1]) < 1e-3) continue;
    if (cur.length >= 2) {
      const pp = cur[cur.length - 2];
      const d1x = l[0] - pp[0], d1y = l[1] - pp[1], d2x = q[0] - l[0], d2y = q[1] - l[1];
      const dot = (d1x * d2x + d1y * d2y) / ((Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) || 1);
      if (dot < -0.2) { pieces.push(cur); cur = [l]; }
    }
    cur.push(q);
  }
  pieces.push(cur);
  return pieces.map(s => ribbon(s, flat));
}

// Filtro 1€ (Casiez et al.): suaviza mucho a baja velocidad (temblor) y poco a alta (sin retraso)
export class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.02, dCutoff = 1) { this.mc = minCutoff; this.beta = beta; this.dc = dCutoff; this.x = null; this.dx = 0; this.t = null; }
  static a(cut, dt) { const r = 2 * Math.PI * cut * dt; return r / (r + 1); }
  filter(v, t) {
    if (this.x === null) { this.x = v; this.t = t; return v; }
    // intervalo mínimo de 4 ms: Safari puede dar la misma marca de tiempo a eventos agrupados
    const dt = Math.max(1 / 250, Math.min(0.1, t - this.t)); this.t = Math.max(t, this.t + dt * 0);
    const d = (v - this.x) / dt;
    this.dx += OneEuro.a(this.dc, dt) * (d - this.dx);
    const cut = this.mc + this.beta * Math.abs(this.dx);
    this.x += OneEuro.a(cut, dt) * (v - this.x);
    return this.x;
  }
}
// Asentado final: una pasada de suavizado que no redondea las puntas agudas (stride 3, conserva extremos)
export function settleStroke(flat, passes = 2) {
  let cur = flat;
  for (let k = 0; k < passes; k++) cur = settleOnce(cur);
  return cur;
}
function settleOnce(flat) {
  const n = flat.length / 3;
  if (n < 4) return flat.slice();
  const out = flat.slice();
  for (let i = 1; i < n - 1; i++) {
    const ax = flat[(i - 1) * 3], ay = flat[(i - 1) * 3 + 1], bx = flat[i * 3], by = flat[i * 3 + 1], cx = flat[(i + 1) * 3], cy = flat[(i + 1) * 3 + 1];
    const d1x = bx - ax, d1y = by - ay, d2x = cx - bx, d2y = cy - by;
    const dot = (d1x * d2x + d1y * d2y) / ((Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) || 1);
    if (dot < 0.2) continue; // vértice: se respeta
    out[i * 3] = Math.round((ax * 0.25 + bx * 0.5 + cx * 0.25) * 100) / 100;
    out[i * 3 + 1] = Math.round((ay * 0.25 + by * 0.5 + cy * 0.25) * 100) / 100;
  }
  return out;
}

// ---------- Tinta adelantada ----------
// Predice dónde estará la punta dentro de `ms` milisegundos a partir de las últimas muestras crudas
// [[x, y, t(ms)], ...]. Frena la predicción en curvas cerradas y a baja velocidad para no pasarse de largo.
export function predictPoint(hist, ms = 14, maxDist = 14) {
  const n = hist.length;
  if (n < 3) return null;
  const c = hist[n - 1];
  let i = n - 2; while (i > 0 && c[2] - hist[i][2] < 10) i--;
  const b = hist[i], dt1 = c[2] - b[2];
  if (dt1 < 4 || dt1 > 60) return null;
  const vx = (c[0] - b[0]) / dt1, vy = (c[1] - b[1]) / dt1, sp = Math.hypot(vx, vy);
  if (sp < 0.03) return null;
  let j = i - 1; while (j > 0 && b[2] - hist[j][2] < 10) j--;
  let damp = 0.85;
  if (j >= 0) {
    const a = hist[j], dt0 = b[2] - a[2];
    if (dt0 >= 4 && dt0 <= 60) {
      const ux = (b[0] - a[0]) / dt0, uy = (b[1] - a[1]) / dt0, su = Math.hypot(ux, uy);
      const cos = su > 1e-6 ? (ux * vx + uy * vy) / (su * sp) : 1;
      if (cos < 0.3) return null;              // giro brusco: mejor no adivinar
      damp *= cos * cos * Math.min(1, sp / (su || sp) + 0.15); // frenando = predice menos
    }
  }
  const d = Math.min(maxDist, sp * ms * damp);
  return d < 0.2 ? null : [c[0] + vx / sp * d, c[1] + vy / sp * d];
}

export function convexHull(pts) {
  const p = pts.map(q => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => { const h = []; for (const q of list) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return half(p).concat(half(p.slice().reverse()));
}

// ---------- Tachar para borrar ----------
// Un rayón de ida y vuelta (≥ 5 cambios de sentido sobre su eje principal) devuelve su contorno; si no, null.
export function scribbleHull(pairs, minTurns = 5) {
  if (pairs.length < 16) return null;
  const c = centroid(pairs);
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pairs) { const dx = x - c[0], dy = y - c[1]; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
  let lo = Infinity, hi = -Infinity;
  const pr = pairs.map(([x, y]) => { const v = (x - c[0]) * ux + (y - c[1]) * uy; if (v < lo) lo = v; if (v > hi) hi = v; return v; });
  const ext = hi - lo;
  if (ext < 14) return null;
  // cambios de sentido con amplitud de al menos 35 % del ancho del rayón
  const amp = ext * 0.35;
  let turns = 0, dir = 0, ref = pr[0];
  for (const v of pr) {
    if (dir >= 0 && v > ref) { ref = v; if (!dir && v - pr[0] > amp) dir = 1; }
    else if (dir <= 0 && v < ref) { ref = v; if (!dir && pr[0] - v > amp) dir = -1; }
    if (dir === 1 && ref - v > amp) { turns++; dir = -1; ref = v; }
    else if (dir === -1 && v - ref > amp) { turns++; dir = 1; ref = v; }
  }
  let w0 = Infinity, w1 = -Infinity;
  for (const [x, y] of pairs) { const v = (y - c[1]) * ux - (x - c[0]) * uy; if (v < w0) w0 = v; if (v > w1) w1 = v; }
  // pasadas juntas (≤ 12 pt entre ida y vuelta): renglones o sombreados amplios no cuentan
  if (turns < minTurns || pathLength(pairs) < ext * 4 || (w1 - w0) / turns > 12) return null;
  return convexHull(pairs);
}
// Fracción de puntos dentro de un polígono con holgura m
export function coverage(pairs, poly, m = 0) {
  let k = 0;
  for (const [x, y] of pairs) {
    let hit = pointInPoly(x, y, poly);
    if (!hit && m > 0) for (let i = 0, n = poly.length; i < n && !hit; i++) { const a = poly[i], b = poly[(i + 1) % n]; hit = distToSeg(x, y, a[0], a[1], b[0], b[1]) <= m; }
    if (hit) k++;
  }
  return pairs.length ? k / pairs.length : 0;
}

// ================================================================
//  Trazo vectorial: de las muestras del lápiz a una curva limpia
//  1. se remuestrea a distancia constante; 2. se busca la curva más lisa que siga a la mano dentro de una
//  tolerancia de medio píxel (suavizado de Whittaker de 3.er orden: quita el temblor y no encoge las letras);
//  3. las esquinas (M, Z, 4) se respetan; 4. se guardan pocos puntos, más juntos donde hay curva.
// ================================================================
// añade a `out` (stride 3) puntos cada `step` a lo largo de flat; st = { i, rest } guarda el avance para seguir después
export function resampleInto(out, flat, step, st) {
  const n = flat.length / 3;
  if (!out.length && n) { out.push(flat[0], flat[1], flat[2]); st.i = 0; st.rest = 0; }
  for (let i = st.i + 1; i < n; i++) {
    const ax = flat[i * 3 - 3], ay = flat[i * 3 - 2], ap = flat[i * 3 - 1], bx = flat[i * 3], by = flat[i * 3 + 1], bp = flat[i * 3 + 2];
    const L = Math.hypot(bx - ax, by - ay); let s = step - st.rest;
    while (s <= L) { const t = L ? s / L : 0; out.push(ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t); s += step; }
    st.rest = L - (s - step); st.i = i;
  }
  return out;
}
// minimiza Σ w(z−y)² + λ Σ (Δ³z)² con un sistema de banda (tiempo lineal). cut: índices de esquina donde la curva puede quebrar
export function whittaker(flat, lam, { w = null, cut = null, ch = 0, out = null } = {}) {
  const n = flat.length / 3, z = out || flat.slice();
  if (n < 5) return z;
  const a0 = new Float64Array(n), a1 = new Float64Array(n), a2 = new Float64Array(n), a3 = new Float64Array(n);
  for (let i = 0; i < n; i++) a0[i] = w ? w[i] : 1;
  for (let j = 0; j + 3 < n; j++) {
    if (cut && (cut[j + 1] || cut[j + 2])) continue;
    a0[j] += lam; a0[j + 1] += 9 * lam; a0[j + 2] += 9 * lam; a0[j + 3] += lam;
    a1[j] -= 3 * lam; a1[j + 1] -= 9 * lam; a1[j + 2] -= 3 * lam;
    a2[j] += 3 * lam; a2[j + 1] += 3 * lam; a3[j] -= lam;
  }
  // LDLᵀ de banda 3
  const D = a0, l1 = a1, l2 = a2, l3 = a3;
  for (let i = 0; i < n; i++) {
    const d = D[i], u1 = l1[i], u2 = l2[i], u3 = l3[i];
    if (i + 1 < n) { D[i + 1] -= u1 * u1 / d; l1[i + 1] -= u1 * u2 / d; l2[i + 1] -= u1 * u3 / d; }
    if (i + 2 < n) { D[i + 2] -= u2 * u2 / d; l1[i + 2] -= u2 * u3 / d; }
    if (i + 3 < n) D[i + 3] -= u3 * u3 / d;
    l1[i] = u1 / d; l2[i] = u2 / d; l3[i] = u3 / d;
  }
  const b = new Float64Array(n);
  for (const c of ch === 'p' ? [2] : [0, 1]) {
    for (let i = 0; i < n; i++) {
      let v = (w ? w[i] : 1) * flat[i * 3 + c];
      if (i > 0) v -= l1[i - 1] * b[i - 1]; if (i > 1) v -= l2[i - 2] * b[i - 2]; if (i > 2) v -= l3[i - 3] * b[i - 3];
      b[i] = v;
    }
    for (let i = n - 1; i >= 0; i--) {
      let v = b[i] / D[i];
      if (i + 1 < n) v -= l1[i] * b[i + 1]; if (i + 2 < n) v -= l2[i] * b[i + 2]; if (i + 3 < n) v -= l3[i] * b[i + 3];
      b[i] = v; z[i * 3 + c] = v;
    }
  }
  return z;
}
// esquinas: un giro fuerte y concentrado en un punto. En una curva cerrada (la panza de una «a») el giro se
// reparte a lo largo del arco, así que se compara el giro a 3 y a 6 muestras: solo cuenta si ya ocurrió casi todo a 3.
export function findCorners(flat, m = 6) {
  const n = flat.length / 3, cut = new Uint8Array(n);
  if (n < m * 2 + 3) return cut;
  const q = whittaker(flat, 3), tr = new Float32Array(n), h = m >> 1;
  const turn = (i, k) => {
    const ax = q[i * 3] - q[(i - k) * 3], ay = q[i * 3 + 1] - q[(i - k) * 3 + 1], bx = q[(i + k) * 3] - q[i * 3], by = q[(i + k) * 3 + 1] - q[i * 3 + 1];
    return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
  };
  for (let i = m; i < n - m; i++) { const t = turn(i, m); if (t > CORNER.min && turn(i, h) > t * CORNER.ratio) tr[i] = t; }
  for (let i = m; i < n - m; i++) {
    if (!tr[i]) continue;
    let best = true; for (let j = -m; j <= m && best; j++) if (tr[i + j] > tr[i] || (tr[i + j] === tr[i] && j < 0)) best = false;
    if (best) cut[i] = 1;
  }
  return cut;
}
export const CORNER = { min: 1.2, ratio: 0.8 };
// Safari puede entregar posiciones enteras: ese escalón de ±½ px se suma a la tolerancia
export const isStepped = (pairs, tolr = 0.02) => { let k = 0; for (const [x, y] of pairs) if (Math.abs(x - Math.round(x)) < tolr && Math.abs(y - Math.round(y)) < tolr) k++; return pairs.length > 5 && k > pairs.length * 0.95; };
const endWeights = (n, cut, e0, e1) => { const w = new Float64Array(n).fill(1); w[0] = e0; w[n - 1] = e1; for (let i = 0; i < n; i++) if (cut[i]) w[i] = 6; return w; };
export const TOL = { base: 0.36 };
export const liveLambda = stab => 40 * Math.exp(stab * 8);
// suavizado en vivo de una ventana ya remuestreada: sin retraso, porque la punta queda anclada al lápiz
export function smoothWindow(flat, lam, first = true) {
  const n = flat.length / 3; if (n < 5) return flat;
  const cut = findCorners(flat), w = endWeights(n, cut, first ? 12 : 1, 12), z = whittaker(flat, lam, { w, cut });
  return whittaker(flat, 4000, { ch: 'p', out: z });
}
// trazo terminado. px: unidades por píxel de pantalla; stab 0–0.8; keep: no reduce puntos
export function vectorize(flat, { px = 1, stab = 0.18, keep = false, tol = 0, stepped = false } = {}) {
  const n0 = flat.length / 3; if (n0 < 4) return flat.slice();
  const rs = resampleInto([], flat, px, { i: 0, rest: 0 }), e = flat.length - 3, l = rs.length - 3;
  if (Math.hypot(flat[e] - rs[l], flat[e + 1] - rs[l + 1]) > px * 0.3) rs.push(flat[e], flat[e + 1], flat[e + 2]); else { rs[l] = flat[e]; rs[l + 1] = flat[e + 1]; }
  const n = rs.length / 3; if (n < 5) return flat.slice();
  const cut = findCorners(rs), w = endWeights(n, cut, 12, 12), T = (tol || TOL.base + stab * 0.9 + (stepped ? 0.14 : 0)) * px;
  // la curva más lisa cuyo error medio no pasa de la tolerancia
  let z = null;
  for (let lam = liveLambda(stab), k = 0; k < 7; k++, lam *= 6) {
    const c = whittaker(rs, lam, { w, cut });
    let s2 = 0, big = 0;
    for (let i = 0; i < n; i++) { const d = Math.hypot(c[i * 3] - rs[i * 3], c[i * 3 + 1] - rs[i * 3 + 1]); s2 += d * d; if (d > T * 2.4) big++; }
    if (z && (Math.sqrt(s2 / n) > T || big > n * 0.02)) break;
    z = c;
  }
  whittaker(rs, 4000, { ch: 'p', out: z });
  const R = v => Math.round(v * 100) / 100, out = [];
  if (keep) { for (let i = 0; i < z.length; i++) out.push(R(z[i])); return out; }
  // pocos puntos: uno cada 7° de giro o cada 8 px, y las esquinas
  let turn = 0, last = 0; const put = i => { out.push(R(z[i * 3]), R(z[i * 3 + 1]), R(z[i * 3 + 2])); last = i; turn = 0; };
  put(0);
  for (let i = 1; i < n - 1; i++) {
    const ax = z[i * 3] - z[i * 3 - 3], ay = z[i * 3 + 1] - z[i * 3 - 2], bx = z[i * 3 + 3] - z[i * 3], by = z[i * 3 + 4] - z[i * 3 + 1];
    turn += Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
    if (cut[i] || turn > 0.12 || i - last >= 8) put(i);
  }
  put(n - 1);
  return out;
}
