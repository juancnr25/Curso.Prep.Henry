import * as G from '../geom.js';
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
console.log(`Unitarias: ${pass} OK, ${fail} fallas`);
process.exit(fail ? 1 : 0);
