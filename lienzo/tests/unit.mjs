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
