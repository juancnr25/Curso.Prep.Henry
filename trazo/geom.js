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
export function recognizeShape(pairs) {
  if (pairs.length < 4) return null;
  const bb = bbox(pairs), D = Math.hypot(bb.w, bb.h);
  if (D < 6) return null;
  const L = pathLength(pairs);
  const first = pairs[0], last = pairs[pairs.length - 1];
  const gap = dist(first[0], first[1], last[0], last[1]);
  const closed = gap < Math.max(0.22 * D, 0.1 * L);
  if (!closed) {
    let md = 0;
    for (const [x, y] of pairs) md = Math.max(md, distToSeg(x, y, first[0], first[1], last[0], last[1]));
    if (md < Math.max(0.06 * gap, 2.2)) return { type: 'line', pts: [first.slice(), last.slice()], closed: false };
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
  if (v.length >= 3 && v.length <= 4 && pErr <= eErr * 1.05 && pErr < 0.06 * D) {
    let pts = v.map(p => p.slice());
    if (pts.length === 4) pts = squareUp(pts);
    return { type: pts.length === 3 ? 'triangle' : 'quad', pts, closed: true };
  }
  if (eErr < 0.07 * D) {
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
