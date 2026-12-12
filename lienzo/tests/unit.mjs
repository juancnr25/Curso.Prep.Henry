// Pruebas unitarias del motor de imagen de Lienzo.  Uso: node lienzo/tests/unit.mjs
import * as IP from '../js/imgproc.js';

let ok = 0, fail = 0;
const check = (c, name, extra = '') => { if (c) ok++; else fail++; console.log((c ? '  OK    ' : '  FALLA ') + name + (extra ? `  [${extra}]` : '')); };
const time = (fn) => { const t = performance.now(); const r = fn(); return [r, performance.now() - t]; };

// --- foto sintética de firma: papel con degradado de luz y sombra, trazo azul, manchas sueltas ---
function fakeSignature(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y * w + x) * 4;
    const light = 235 - 70 * (x / w) - 30 * (y / h);   // iluminación desigual (sombra a la derecha)
    d[k] = light; d[k + 1] = light - 2; d[k + 2] = light - 8; d[k + 3] = 255;
  }
  const ink = (x, y, r) => {
    for (let yy = Math.floor(y - r); yy <= y + r; yy++) for (let xx = Math.floor(x - r); xx <= x + r; xx++) {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      if ((xx - x) ** 2 + (yy - y) ** 2 > r * r) continue;
      const k = (yy * w + xx) * 4; d[k] = 25; d[k + 1] = 40; d[k + 2] = 110;
    }
  };
  for (let t = 0; t < 1; t += 0.0008) ink(w * (0.1 + 0.8 * t), h * (0.5 + 0.25 * Math.sin(t * 14)), 3.2);
  ink(w * 0.05, h * 0.1, 1); ink(w * 0.95, h * 0.9, 1.2);           // manchas de polvo
  return d;
}

{
  const w = 900, h = 300, src = fakeSignature(w, h);
  const [res, ms] = time(() => IP.extractSignature(src, w, h, { speck: 20 }));
  const a = res.alpha;
  const onInk = a[Math.round(h * 0.5) * w + Math.round(w * 0.1)];
  check(onInk > 200, 'firma: el trazo queda opaco', `alfa=${onInk}`);
  check(a[20 * w + 450] === 0, 'firma: papel claro transparente');
  check(a[(h - 20) * w + (w - 30)] === 0, 'firma: papel en sombra transparente (corrección de luz)');
  check(a[Math.round(h * 0.1) * w + Math.round(w * 0.05)] === 0, 'firma: mancha suelta eliminada');
  const bb = IP.alphaBBox(a, w, h);
  check(bb && bb.x > 60 && bb.x < 110 && bb.w > 650, 'firma: caja de recorte automática', JSON.stringify(bb));
  check(ms < 2500, 'firma: tiempo razonable 900×300', ms.toFixed(0) + ' ms');
  const thick = IP.extractSignature(src, w, h, { speck: 20, thickness: 2 }).alpha;
  const sum = (x) => x.reduce((s, v) => s + v, 0);
  check(sum(thick) > sum(a) * 1.2, 'firma: grosor + engrosa');
  const thin = IP.extractSignature(src, w, h, { speck: 20, thickness: -1 }).alpha;
  check(sum(thin) < sum(a), 'firma: grosor − adelgaza');
  const col = IP.colorize(a, src, w, h, [10, 20, 200]);
  const k = (Math.round(h * 0.5) * w + Math.round(w * 0.1)) * 4;
  check(col[k] === 10 && col[k + 2] === 200, 'firma: color sólido aplicado');
}

// --- limpieza de formulario: renglones y bordes de tabla con firma que los cruza ---
{
  const w = 1000, h = 560, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = 236; d[i * 4 + 1] = 236; d[i * 4 + 2] = 230; d[i * 4 + 3] = 255; }
  const ink = (x, y, r) => { for (let yy = Math.floor(y - r); yy <= y + r; yy++) for (let xx = Math.floor(x - r); xx <= x + r; xx++) {
    if (xx < 0 || yy < 0 || xx >= w || yy >= h || (xx - x) ** 2 + (yy - y) ** 2 > r * r) continue; const k = (yy * w + xx) * 4; d[k] = 35; d[k + 1] = 50; d[k + 2] = 140; } };
  for (let x = 0; x < w; x++) { ink(x, 120 + x * 0.006, 3.5); ink(x, 420 - x * 0.004, 3.5); }   // renglones algo torcidos
  for (let y = 0; y < h; y++) { ink(20, y, 3.5); ink(975, y, 3.5); }                              // bordes de tabla
  for (let t = 0; t <= 1; t += 0.0005) ink(250 + 450 * t, 200 + 330 * t + 40 * Math.sin(t * 12), 4);  // firma que cruza la línea inferior
  for (let t = 0; t <= 1; t += 0.0008) ink(300 + 250 * t, 260 + 60 * Math.sin(t * 9), 3.5);          // rúbrica entre renglones
  const raw = IP.extractSignature(d, w, h, { speck: 0 }).alpha;
  const [res, ms] = time(() => IP.removeLines(raw, w, h, { minLen: 0.3, bridge: true }));
  const a = res.alpha;
  check(raw[120 * w + 100] > 200 && a[120 * w + 100] === 0, 'líneas: renglón superior eliminado');
  check(a[418 * w + 900] === 0, 'líneas: renglón inferior (torcido) eliminado');
  check(a[300 * w + 20] === 0 && a[300 * w + 975] === 0, 'líneas: bordes verticales eliminados');
  check(a[262 * w + 300] > 200, 'líneas: la firma entre renglones se conserva');
  // punto donde la firma cruza el renglón inferior
  let cross = -1; for (let t = 0; t <= 1; t += 0.0005) { const x = 250 + 450 * t, y = 200 + 330 * t + 40 * Math.sin(t * 12); if (Math.abs(y - (420 - x * 0.004)) < 1) { cross = Math.round(x); break; } }
  const yl = Math.round(420 - cross * 0.004);
  check(cross > 0 && a[yl * w + cross] > 150, 'líneas: el cruce de la firma se repara', `x=${cross}`);
  check(ms < 1500, 'líneas: tiempo razonable 1000×560', ms.toFixed(0) + ' ms');
  const sig = IP.alphaBBox(IP.despeckle(a, w, h, 30), w, h);
  check(sig && sig.x > 200 && sig.x + sig.w < 760, 'líneas: el recorte final abarca solo la firma', JSON.stringify(sig));
  // líneas cortas de la firma no se tocan si son menores al largo mínimo
  const tp = (t) => [Math.round(250 + 450 * t), Math.round(200 + 330 * t + 40 * Math.sin(t * 12))];
  const ok3 = [0.1, 0.3, 0.8].every((t) => { const [x, y] = tp(t); return a[y * w + x] > 200; });
  check(ok3, 'líneas: los trazos largos diagonales de la firma no se tocan');
}

// --- ediciones manuales ---
{
  const w = 200, h = 100, base = new Uint8ClampedArray(w * h).fill(0);
  for (let y = 40; y < 60; y++) for (let x = 20; x < 180; x++) base[y * w + x] = 255;  // barra de tinta
  for (let y = 10; y < 16; y++) for (let x = 5; x < 11; x++) base[y * w + x] = 255;    // letra suelta
  let a = Uint8ClampedArray.from(base);
  IP.applyOps(a, base, w, h, [{ t: 'erase', r: 6, pts: [[50, 50], [70, 50]] }]);
  check(a[50 * w + 60] === 0 && a[50 * w + 100] === 255, 'edición: borrador por trazo');
  IP.applyOps(a, base, w, h, [{ t: 'restore', r: 6, pts: [[60, 50]] }]);
  check(a[50 * w + 60] === 255, 'edición: restaurar devuelve la tinta');
  IP.applyOps(a, base, w, h, [{ t: 'blob', x: 9, y: 18 }]);
  check(a[12 * w + 7] === 0 && a[50 * w + 100] === 255, 'edición: quitar trozo tocado cerca');
  IP.applyOps(a, base, w, h, [{ t: 'lasso', pts: [[90, 30], [130, 30], [130, 70], [90, 70]] }]);
  check(a[50 * w + 110] === 0 && a[50 * w + 150] === 255, 'edición: lazo borra el interior');
  IP.applyOps(a, base, w, h, [{ t: 'keep', pts: [[140, 30], [200, 30], [200, 70], [140, 70]] }]);
  check(a[50 * w + 30] === 0 && a[50 * w + 150] === 255, 'edición: conservar área borra el exterior');
  // tampón: sigue al lápiz copia la barra desplazada; fijo repite siempre el mismo punto
  const c1 = new Uint8ClampedArray(w * h); for (let y = 40; y < 60; y++) for (let x = 20; x < 60; x++) c1[y * w + x] = 255;
  IP.applyOps(c1, c1, w, h, [{ t: 'clone', r: 6, hard: 0.9, pts: [[100, 80], [140, 80]], off: [-70, -30] }]);
  check(c1[80 * w + 110] === 255 && c1[80 * w + 139] === 0, 'tampón que sigue al lápiz copia lo que está desplazado');
  const c2 = new Uint8ClampedArray(w * h); for (let y = 40; y < 60; y++) for (let x = 20; x < 60; x++) c2[y * w + x] = 255;
  IP.applyOps(c2, c2, w, h, [{ t: 'clone', r: 6, hard: 0.9, pts: [[100, 80], [180, 80]], fix: [40, 50] }]);
  check(c2[80 * w + 110] === 255 && c2[80 * w + 175] === 255, 'tampón con origen fijo copia siempre del mismo punto');
  const c3 = new Uint8ClampedArray(w * h).fill(255);
  IP.applyOps(c3, c3, w, h, [{ t: 'clone', r: 5, hard: 0.9, pts: [[100, 50], [120, 50]], fix: [5, 5] }]);
  check(c3[50 * w + 110] === 255, 'tampón fijo sobre tinta conserva');
  const c4 = new Uint8ClampedArray(w * h).fill(255); for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) c4[y * w + x] = 0;
  IP.applyOps(c4, c4, w, h, [{ t: 'clone', r: 5, hard: 0.9, pts: [[100, 50], [120, 50]], fix: [5, 5] }]);
  check(c4[50 * w + 110] === 0, 'tampón fijo copiando papel limpia la tinta');
  const big = new Uint8ClampedArray(w * 2 * h * 2), baseB = new Uint8ClampedArray(w * 2 * h * 2).fill(255);
  IP.applyOps(big.fill(255), baseB, w * 2, h * 2, [{ t: 'erase', r: 6, pts: [[50, 50]] }], 2);
  check(big[100 * w * 2 + 100] === 0 && big[100 * w * 2 + 120] === 255, 'edición: escala a otra resolución');
}

// --- relleno ---
{
  const w = 40, h = 30, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = 255; d[i * 4 + 3] = 255; }
  for (let y = 0; y < h; y++) { const k = (y * w + 20) * 4; d[k] = 0; d[k + 1] = 0; d[k + 2] = 0; } // pared vertical
  const m = IP.floodMask(d, w, h, 5, 5, 10, true);
  check(m.count === 20 * h, 'relleno contiguo se detiene en la pared', m.count);
  const m2 = IP.floodMask(d, w, h, 5, 5, 10, false);
  check(m2.count === 39 * h, 'relleno global toma todo el color', m2.count);
  const empty = new Uint8ClampedArray(w * h * 4);
  check(IP.floodMask(empty, w, h, 1, 1, 0).count === w * h, 'relleno en capa vacía');
  check(IP.floodMask(d, w, h, -5, 2, 0).count === 0, 'relleno fuera del lienzo no falla');
}

// --- ajustes ---
{
  const px = () => new Uint8ClampedArray([100, 150, 200, 255, 0, 0, 0, 0]);
  check(IP.adjust(px(), {})[0] === 100, 'ajuste neutro no cambia');
  check(IP.adjust(px(), { brightness: 50 })[0] > 100, 'brillo aumenta');
  const g = IP.adjust(px(), { gray: true }); check(g[0] === g[1] && g[1] === g[2], 'blanco y negro');
  check(IP.adjust(px(), { invert: true })[0] === 155, 'invertir');
  check(IP.adjust(px(), { saturation: -100 })[0] === IP.adjust(px(), { saturation: -100 })[2], 'saturación −100 = gris');
  check(IP.adjust(px(), { brightness: 90 })[7] === 0, 'transparente intacto');
  check(IP.isNeutral({ ...IP.DEFAULT_ADJ }) && !IP.isNeutral({ hue: 4 }), 'detección de ajuste neutro');
  // desenfoque premultiplicado: un punto rojo en fondo transparente no se vuelve negro
  const w = 9, h = 9, d = new Uint8ClampedArray(w * h * 4); const c = (4 * w + 4) * 4; d[c] = 255; d[c + 3] = 255;
  IP.blurRGBA(d, w, h, 1, 1);
  const n = (4 * w + 5) * 4; check(d[n + 3] > 0 && d[n] > 240, 'desenfoque sin halo oscuro', `${d[n]},${d[n + 3]}`);
}

// --- rendimiento en tamaño de capa típico del iPad (2048×1536) ---
{
  const w = 2048, h = 1536, d = new Uint8ClampedArray(w * h * 4).fill(128);
  const [, ms] = time(() => IP.adjust(d, { brightness: 10, contrast: 10, saturation: 20, hue: 10 }));
  check(ms < 1500, 'ajuste 3 MP en tiempo aceptable', ms.toFixed(0) + ' ms');
  const [, ms2] = time(() => IP.floodMask(d, w, h, 10, 10, 20));
  check(ms2 < 1500, 'relleno 3 MP en tiempo aceptable', ms2.toFixed(0) + ' ms');
}

// --- color ---
{
  check(IP.rgb2hex(...IP.hex2rgb('#1f3a93')) === '#1f3a93', 'hex ida y vuelta');
  const [hh, s, v] = IP.rgb2hsv(31, 58, 147); const back = IP.hsv2rgb(hh, s, v).map(Math.round);
  check(back.join() === '31,58,147', 'hsv ida y vuelta', back.join());
}

console.log(`\n${ok} OK · ${fail} fallas`);
process.exit(fail ? 1 : 0);
