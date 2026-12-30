import * as G from '../geom.js';
import * as TP from '../templates.js';
globalThis.localStorage = globalThis.localStorage || { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); } };
if (!globalThis.navigator) globalThis.navigator = { onLine: true };
const AI = await import('../ai.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FALLA:', m); } };
const noisy = (pts, a = 1.2, seed = 3) => { let s = seed; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * a; return pts.map(([x, y]) => [x + r(), y + r()]); };
const lineTo = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
// línea
let r = G.recognizeShape(noisy(lineTo([10, 10], [200, 60], 40)));
ok(r && r.type === 'line', 'línea reconocida ' + JSON.stringify(r && r.type));
// rectángulo
const rect = [...lineTo([50, 50], [250, 50], 30), ...lineTo([250, 50], [250, 180], 20), ...lineTo([250, 180], [50, 180], 30), ...lineTo([50, 180], [52, 54], 20)];
r = G.recognizeShape(noisy(rect, 2));
ok(r && r.type === 'quad', 'rectángulo reconocido: ' + (r && r.type));
ok(r && r.pts.length === 4 && Math.abs(r.pts[0][0] - r.pts[3][0]) < 0.01, 'rectángulo enderezado a los ejes');
// triángulo
const tri = [...lineTo([100, 20], [180, 160], 30), ...lineTo([180, 160], [20, 160], 30), ...lineTo([20, 160], [98, 24], 30)];
r = G.recognizeShape(noisy(tri, 1.5));
ok(r && r.type === 'triangle', 'triángulo reconocido: ' + (r && r.type));
// círculo
const circ = Array.from({ length: 80 }, (_, i) => { const t = i / 76 * Math.PI * 2; return [150 + 70 * Math.cos(t), 150 + 70 * Math.sin(t)]; });
r = G.recognizeShape(noisy(circ, 2.5));
ok(r && r.type === 'ellipse', 'círculo reconocido: ' + (r && r.type));
ok(r && Math.abs(r.ellipse.a - 70) < 8, 'radio aproximado ' + (r && r.ellipse.a));
// elipse
const ell = Array.from({ length: 80 }, (_, i) => { const t = i / 77 * Math.PI * 2; return [150 + 110 * Math.cos(t), 150 + 45 * Math.sin(t)]; });
r = G.recognizeShape(noisy(ell, 2));
ok(r && r.type === 'ellipse' && r.ellipse.a / r.ellipse.b > 1.8, 'elipse reconocida');
// garabato no es forma
const scrib = Array.from({ length: 120 }, (_, i) => [i * 2, 50 + 30 * Math.sin(i * 0.5) + (i % 7) * 4]);
ok(G.recognizeShape(scrib) === null, 'garabato no se convierte en forma');
// geometría básica
ok(G.pointInPoly(5, 5, [[0, 0], [10, 0], [10, 10], [0, 10]]) && !G.pointInPoly(15, 5, [[0, 0], [10, 0], [10, 10], [0, 10]]), 'pointInPoly');
ok(Math.abs(G.distToSeg(5, 5, 0, 0, 10, 0) - 5) < 1e-9, 'distToSeg');
ok(G.segSegDist(0, 0, 10, 10, 0, 10, 10, 0) === 0, 'segmentos cruzados distancia 0');
// borrado preciso
const flat = []; for (let i = 0; i <= 20; i++) flat.push(i * 5, 0, 0.5);
const parts = G.splitFlat(flat, 3, (x) => x > 40 && x < 60);
ok(parts.length === 2 && parts[0].length / 3 === 9 && parts[1].length / 3 === 9, 'split en 2 tramos ' + parts.map(p => p.length / 3));
ok(G.densify([[0, 0], [10, 0]], 2, false).length === 6, 'densify');
// texto
const lines = G.wrapText('hola mundo que tal estás hoy', 50, s => s.length * 5);
ok(lines.every(l => l.length * 5 <= 50) && lines.join(' ') === 'hola mundo que tal estás hoy', 'wrapText ' + JSON.stringify(lines));
ok(G.wrapText('a\nb', 100, s => s.length).length === 2, 'wrapText respeta saltos');
ok(G.polyToSvg([[0, 0], [10, 0], [10, 10]]).startsWith('M0 0Q') && G.polyToSvg([[0, 0], [10, 0], [10, 10]]).endsWith('Z'), 'polyToSvg');
ok(JSON.stringify(G.hexToRgb('#f59e0b')) === '[245,158,11]', 'hexToRgb');

// --- v2: modo estricto (automático al soltar), forma perfecta, escala/giro
const smallO = Array.from({ length: 40 }, (_, i) => { const t = i / 38 * Math.PI * 2; return [50 + 8 * Math.cos(t), 50 + 8 * Math.sin(t)]; });
ok(G.recognizeShape(smallO, { strict: true }) === null, 'una "o" escrita no se vuelve círculo en modo automático');
ok(G.recognizeShape(noisy(circ, 2), { strict: true })?.type === 'ellipse', 'círculo grande sí se ajusta en modo automático');
const word = Array.from({ length: 150 }, (_, i) => [i * 1.2, 50 + 5 * Math.sin(i * 0.9)]);
ok(G.recognizeShape(word, { strict: true }) === null, 'una palabra en cursiva no se vuelve línea');
ok(G.recognizeShape(noisy(lineTo([10, 100], [300, 104], 60), 0.6), { strict: true })?.type === 'line', 'subrayado largo se endereza');
ok(G.recognizeShape(noisy(lineTo([10, 10], [60, 60], 20).concat(lineTo([60, 60], [110, 10], 20)), 0.5), { strict: true }) === null, 'una "V" no se convierte');
const eFit = G.recognizeShape(noisy(ell, 2));
const circPts = G.regularize(eFit, eFit.pts), cc = G.centroid(circPts);
const radii = circPts.map(p => Math.hypot(p[0] - cc[0], p[1] - cc[1]));
ok(Math.max(...radii) - Math.min(...radii) < 0.01, 'dedo apoyado: elipse → círculo perfecto');
const rq = G.recognizeShape(noisy(rect, 2)), sq = G.regularize(rq, rq.pts), sb = G.bbox(sq);
ok(Math.abs(sb.w - sb.h) < 0.01, 'dedo apoyado: rectángulo → cuadrado');
const tq = G.recognizeShape(noisy(tri, 1.5)), eq = G.regularize(tq, tq.pts);
const sides = [0, 1, 2].map(i => Math.hypot(eq[i][0] - eq[(i + 1) % 3][0], eq[i][1] - eq[(i + 1) % 3][1]));
ok(Math.max(...sides) - Math.min(...sides) < 0.01, 'dedo apoyado: triángulo → equilátero');
const sqPts = [[0, 0], [10, 0], [10, 10], [0, 10]];
const big = G.transformShape(sqPts, [10, 10], [15, 15]), bb2 = G.bbox(big);
ok(Math.abs(bb2.w - 20) < 0.01, 'arrastrar tras ajustar escala la forma ' + bb2.w);
const rotd = G.transformShape(sqPts, [10, 5], [5, 10]);
ok(Math.abs(rotd[0][0] - 10) < 0.01 && Math.abs(rotd[0][1]) < 0.01, 'arrastrar tras ajustar gira la forma');
const jitter = G.transformShape(sqPts, [10, 5], [10, 5.2]);
ok(Math.abs(jitter[1][1]) < 0.01, 'un temblor pequeño no gira la forma');
const sn = G.snapAngle([0, 0], [100, 9]);
ok(Math.abs(sn[1]) < 1e-9, 'línea con dedo apoyado se alinea a 15°');

// --- v3: plantillas
let bad = [];
for (const t of TP.TEMPLATES) for (const key of Object.keys(TP.PAGE_SIZES)) for (const land of [false, true]) for (const c of ['#ffffff', '#0b0b0c']) {
  const [w, h] = TP.dimsOf(key, land);
  const g = TP.paperGeometry(w, h, { t: t.id, c });
  const nums = [...g.lines.flatMap(l => l.slice(0, 4)), ...g.rects.flatMap(r => r.slice(0, 4)), ...g.texts.flatMap(x => x.slice(0, 2)), ...g.dots.flatMap(d => d.slice(0, 2))];
  if (nums.some(n => !Number.isFinite(n))) bad.push(`${t.id}/${key}/${land}: NaN`);
  for (const [x, y, rw, rh] of g.rects) if (x < -1 || y < -1 || x + rw > w + 1 || y + rh > h + 1 || rw < 0 || rh < 0) { bad.push(`${t.id}/${key}/${land}: rect fuera`); break; }
  for (const [x, y, str, size] of g.texts) if (x < 0 || y < 0 || y > h || x + str.length * size * 0.55 > w + 4) { bad.push(`${t.id}/${key}/${land}: texto fuera "${str}"`); break; }
  if (t.id !== 'blank' && !(g.lines.length + g.dots.length + g.rects.length)) bad.push(`${t.id}: vacía`);
}
ok(bad.length === 0, `${TP.TEMPLATES.length} plantillas × 7 tamaños × 2 orientaciones × 2 colores dentro de la hoja ` + bad.slice(0, 5).join('; '));
ok(TP.paperGeometry(612, 792, { t: 'ruled', c: '#fff', sp: 18 }).lines.length > TP.paperGeometry(612, 792, { t: 'ruled', c: '#fff', sp: 30 }).lines.length, 'el espaciado estrecho da más renglones');
ok(TP.paperGeometry(612, 792, { t: 'narrow', c: '#fff' }).lines.length === TP.paperGeometry(612, 792, { t: 'ruled', c: '#fff', sp: 18 }).lines.length, 'compatibilidad con "rayado fino" de v1');
ok(JSON.stringify(TP.sizeOf(842, 595)) === JSON.stringify({ key: 'a4', land: true }), 'detecta A4 horizontal');
ok(TP.paperGeometry(612, 792, { t: 'talk', c: '#fff' }).texts.some(t => t[2].includes('CHARLA')), 'formato de charla de 5 minutos con título');
ok(TP.paperGeometry(612, 792, { t: 'ruled', c: '#0b0b0c' }).lines[0][4][0] === 255, 'en hoja negra las líneas son claras');

// --- v6: trazo vectorial uniforme
const wobble = Array.from({ length: 200 }, (_, i) => [10 + i * 1.5, 50 + Math.sin(i / 9) * 12, 0.5 + (i % 2 ? 0.25 : -0.25)]);
const pcs = G.strokeOutline(wobble, { size: 2, infl: 0 });
ok(pcs.length === 1, 'un trazo continuo es una sola pieza');
// ancho medido perpendicular: con infl 0 debe ser exactamente uniforme aunque la presión salte
const poly = pcs[0];
const pts2 = [[0, 0, .2], [100, 0, .9], [200, 0, .2]];
const flatPoly = G.strokeOutline(pts2, { size: 2, infl: 0 })[0];
const ys = flatPoly.filter(p => p[0] > 20 && p[0] < 180).map(p => Math.abs(p[1]));
ok(Math.max(...ys) - Math.min(...ys) < 0.01, 'grosor uniforme con presión ruidosa (influencia 0)');
const pres = G.strokeOutline(pts2, { size: 2, infl: 0.5 })[0].filter(p => p[0] > 95 && p[0] < 105).map(p => Math.abs(p[1]));
ok(Math.max(...pres) > 1.15, 'con influencia la presión engrosa suavemente');
const mPts = [[0, 100, .5], [10, 0, .5], [20, 100, .5]];
ok(G.strokeOutline(mPts, { size: 2 }).length === 2, 'la punta de una "M" se separa en tramos con punta redonda');
ok(G.strokeOutline([[5, 5, .5]], { size: 4 })[0].length === 16, 'un toque es un punto redondo');
const flatCap = G.strokeOutline(pts2, { size: 6, cap: 'flat' })[0];
ok(Math.min(...flatCap.map(p => p[0])) > -0.01, 'resaltador con puntas planas');
// continuidad entre tramos en vivo: con contexto prev/next el borde coincide con el trazo completo
const long = Array.from({ length: 60 }, (_, i) => [i * 3, Math.sin(i / 5) * 20, .5]);
const full = G.strokeOutline(long, { size: 2 })[0];
const part = G.strokeOutline(long.slice(20, 41), { size: 2, prev: long[19], next: long[41] })[0];
const near = (P, Q) => Q.every(q => P.some(p => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.35));
ok(near(full, part.filter(p => p[0] > 63 && p[0] < 117)), 'los tramos en vivo calzan con el trazo final (sin costuras)');

// ---------- IA ----------
{
  // contornos más livianos: con paso mayor salen menos vértices y la forma no cambia
  const pts = Array.from({ length: 60 }, (_, i) => [i * 2, Math.sin(i / 6) * 20, 0.5]);
  const fine = G.strokeOutline(pts, { size: 2, step: 0.45 }).flat().length, light = G.strokeOutline(pts, { size: 2, step: 0.8 }).flat().length;
  ok(light < fine * 0.75, `paso 0.8 reduce vértices (${light} vs ${fine})`);
  const seg = [[0, 0, 0.5], [10, 0, 0.5]];
  const small = G.strokeOutline(seg, { size: 0.8 })[0].length, big = G.strokeOutline(seg, { size: 8 })[0].length;
  ok(big - small >= 12, `puntas de trazos finos con menos segmentos (${small} vs ${big})`);
  const txt = Array.from({ length: 30 }, (_, i) => `Párrafo ${i} ` + 'palabra '.repeat(60)).join('\n\n');
  const parts = AI.chunkText(txt, 2000);
  ok(parts.every(p => p.length <= 2000) && parts.length > 5, 'chunkText respeta el máximo: ' + parts.length);
  ok(parts.join('\n\n').replace(/\s+/g, ' ') === txt.replace(/\s+/g, ' '), 'chunkText no pierde texto');
  const huge = 'x'.repeat(5000) + '. ' + 'y '.repeat(3000);
  ok(AI.chunkText(huge, 1500).every(p => p.length <= 1501), 'chunkText corta párrafos gigantes');
  ok(AI.cleanKey(' Bearer "gsk_abc 123" ') === 'gsk_abc123', 'cleanKey limpia comillas, espacios y Bearer');
  const c = { prov: 'groq', qm: 'openai/gpt-oss-120b', qv: 'qwen/qwen3.8-27b', gm: 'gemini-3.8-flash' };
  ok(AI.modelOf(c, 'groq', true) === 'qwen/qwen3.8-27b', 'Groq usa el modelo de imágenes cuando hay imagen');
  ok(AI.modelOf(c, 'groq', false) === 'openai/gpt-oss-120b', 'Groq usa el modelo de texto sin imagen');
  ok(AI.modelOf(c, 'gemini', true) === 'gemini-3.8-flash', 'Gemini usa el mismo modelo para imágenes');
  ok(/límite/.test(AI.tip(new AI.AIError('x', 429, 'gemini'))), 'consejo para el límite 429');
  ok(/VPN/.test(AI.tip(new AI.AIError('x', 403, 'groq'))), 'consejo para Groq 403 (VPN)');
  ok(/clave/.test(AI.tip(new AI.AIError('x', 401, 'gemini'))), 'consejo para clave inválida');
  ok(AI.PROVIDERS.gemini.models[0][0] === 'gemini-3.8-flash' && AI.PROVIDERS.groq.models[0][0] === 'openai/gpt-oss-120b', 'modelos recomendados actuales');
  ok(!AI.ready({ prov: 'gemini', gk: '', qk: '' }) && AI.ready({ prov: 'gemini', gk: '', qk: 'gsk_1' }), 'ready detecta cualquier clave');
}

{
  const seg = AI.parseSegments('[[1]]\nUno\n\n[[ 2 ]] Dos\n[[4]] fuera\n[[3]]', 3);
  ok(seg[0] === 'Uno' && seg[1] === 'Dos' && seg[2] === null, 'parseSegments lee las marcas y detecta las faltantes');
}

{
  // tinta adelantada
  const lin = Array.from({ length: 8 }, (_, i) => [i * 5, 0, i * 5]);
  const q = G.predictPoint(lin, 14, 14);
  ok(q && q[0] > 35 && q[0] < 49 && Math.abs(q[1]) < 1e-9, 'predice hacia adelante en línea recta: ' + (q && q[0].toFixed(1)));
  const corner = [[0, 0, 0], [10, 0, 10], [20, 0, 20], [30, 0, 30], [30, 10, 41], [30, 20, 52]];
  ok(!G.predictPoint(corner.slice(0, 5), 14) || G.predictPoint(corner.slice(0, 5), 14)[0] <= 45, 'no se dispara en una esquina');
  ok(G.predictPoint([[0, 0, 0], [0.1, 0, 10], [0.2, 0, 20], [0.3, 0, 30]], 14) === null, 'a baja velocidad no predice');
  ok(G.predictPoint([[0, 0, 0], [500, 0, 5], [900, 0, 10], [1400, 0, 16]], 14, 14)[0] <= 1414.01, 'el adelanto tiene tope');
  // tachar para borrar
  const zig = (w, h, n) => { const a = [[0, 0]]; for (let i = 1; i <= n; i++) { const X = i % 2 ? w : 0, Y = h * i / n, [px, py] = a.at(-1); for (let k = 1; k <= 8; k++) a.push([px + (X - px) * k / 8, py + (Y - py) * k / 8]); } return a; };
  ok(G.scribbleHull(zig(60, 20, 8)) !== null, 'rayón de 8 pasadas detectado');
  ok(G.scribbleHull(zig(60, 60, 3)) === null, 'una Z no es un rayón');
  const cursive = Array.from({ length: 200 }, (_, i) => [i * 0.8 + Math.sin(i / 3) * 4, Math.cos(i / 3) * 8]);
  ok(G.scribbleHull(cursive) === null, 'letra cursiva (mmmm) no es un rayón');
  ok(G.scribbleHull(Array.from({ length: 80 }, (_, i) => [40 * Math.cos(i / 6), 40 * Math.sin(i / 6)])) === null, 'dar dos vueltas a un círculo no borra');
  const hull = G.convexHull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5]]);
  ok(hull.length === 4 && G.coverage([[5, 5], [20, 20]], hull) === 0.5 && G.coverage([[11, 5]], hull, 2) === 1, 'envolvente y cobertura');
}

{
  // trazo vectorial
  const N = 500, tru = i => [i * 0.5, 30 * Math.sin(i / 60)], w = (i, f, p) => Math.sin(2 * Math.PI * f * i / 240 + p);
  const noisy = Array.from({ length: N }, (_, i) => { const [x, y] = tru(i); return [x + 0.4 * w(i, 9, 1), y + 0.5 * w(i, 10, 2), 0.5]; }).flat();
  const err = f => { let s = 0, n = 0; for (let i = 0; i + 2 < f.length; i += 3) { s += (f[i + 1] - 30 * Math.sin(f[i] / 0.5 / 60)) ** 2; n++; } return Math.sqrt(s / n); };
  const v = G.vectorize(noisy, { px: 0.8 });
  ok(err(v) < err(noisy) * 0.45, `quita el temblor: error ${err(noisy).toFixed(2)} → ${err(v).toFixed(2)}`);
  ok(v.length < noisy.length / 5, `guarda pocos puntos: ${noisy.length / 3} → ${v.length / 3}`);
  ok(Math.hypot(v[0] - noisy[0], v[1] - noisy[1]) < 0.3 && Math.hypot(v.at(-3) - noisy.at(-3), v.at(-2) - noisy.at(-2)) < 0.3, 'respeta el inicio y el final');
  const M = [[0, 40], [10, 0], [20, 30], [30, 0], [40, 40]], mm = []; for (let k = 0; k < 4; k++) for (let j = 0; j < 40; j++) mm.push(M[k][0] + (M[k + 1][0] - M[k][0]) * j / 40, M[k][1] + (M[k + 1][1] - M[k][1]) * j / 40, 0.5); mm.push(40, 40, 0.5);
  const vm = G.vectorize(mm, { px: 0.8 }), near = q => { let b = 9; for (let i = 0; i < vm.length; i += 3) b = Math.min(b, Math.hypot(vm[i] - q[0], vm[i + 1] - q[1])); return b; };
  ok(M.slice(1, 4).every(q => near(q) < 0.8), 'la M conserva sus tres puntas: ' + M.slice(1, 4).map(q => near(q).toFixed(2)));
  const loop = Array.from({ length: 200 }, (_, i) => [6 * Math.cos(i / 32), 6 * Math.sin(i / 32), 0.5]).flat(), rl = G.resampleInto([], loop, 0.8, { i: 0, rest: 0 });
  ok(G.findCorners(rl).reduce((a, b) => a + b, 0) === 0, 'una curva cerrada pequeña no se toma por esquina');
  const step = Array.from({ length: 300 }, (_, i) => [Math.round(i * 0.4), Math.round(i * 0.13), 0.5]).flat(), vs = G.vectorize(step, { px: 1, stepped: true });
  let dv = 0; for (let i = 0; i < vs.length; i += 3) dv = Math.max(dv, Math.abs(vs[i + 1] - vs[i] * 0.325)); ok(dv < 0.6, 'posiciones enteras de Safari: la recta sale recta ' + dv.toFixed(2));
  const st = { i: 0, rest: 0 }, a = [], full = G.resampleInto([], noisy, 0.8, { i: 0, rest: 0 }); for (let k = 30; k <= noisy.length; k += 30) G.resampleInto(a, noisy.slice(0, k), 0.8, st);
  ok(a.length === full.length && a.every((q, i) => Math.abs(q - full[i]) < 1e-9), 'remuestrear por partes da lo mismo que de una vez');
  const t0 = performance.now(); for (let i = 0; i < 20; i++) G.vectorize(noisy, { px: 0.8 }); ok((performance.now() - t0) / 20 < 8, 'rápido: ' + ((performance.now() - t0) / 20).toFixed(2) + ' ms por trazo de 500 puntos');
}
console.log(`Unitarias: ${pass} OK, ${fail} fallas`);
process.exit(fail ? 1 : 0);
