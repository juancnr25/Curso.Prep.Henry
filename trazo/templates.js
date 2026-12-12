// Trazo · plantillas de página (geometría pura, sin DOM). Unidades = puntos PDF.
// Cada plantilla devuelve líneas, puntos, rectángulos y textos que se dibujan igual
// en el lienzo y en el PDF exportado.

export const PAGE_SIZES = {
  letter: { name: 'Carta', w: 612, h: 792 },
  a4: { name: 'A4', w: 595, h: 842 },
  a5: { name: 'A5', w: 420, h: 595 },
  b5: { name: 'B5', w: 499, h: 709 },
  legal: { name: 'Oficio', w: 612, h: 1008 },
  square: { name: 'Cuadrado', w: 612, h: 612 },
  ipad: { name: 'Pantalla iPad', w: 576, h: 768 },
};
export function sizeOf(w, h) {
  for (const [k, s] of Object.entries(PAGE_SIZES)) {
    if (Math.abs(s.w - w) < 1 && Math.abs(s.h - h) < 1) return { key: k, land: false };
    if (Math.abs(s.w - h) < 1 && Math.abs(s.h - w) < 1) return { key: k, land: true };
  }
  return { key: 'letter', land: w > h };
}
export function dimsOf(key, land) {
  const s = PAGE_SIZES[key] || PAGE_SIZES.letter;
  return land ? [s.h, s.w] : [s.w, s.h];
}

// sp: opciones de espaciado [estrecho, medio, ancho]
export const TEMPLATES = [
  { id: 'blank', cat: 'basic', name: 'Sencillo' },
  { id: 'ruled', cat: 'basic', name: 'Regla', sp: [22, 29, 36] },
  { id: 'margin', cat: 'basic', name: 'Escolar con margen', sp: [22, 29, 36] },
  { id: 'grid', cat: 'basic', name: 'Cuadrícula', sp: [12, 18, 24] },
  { id: 'dots', cat: 'basic', name: 'Punto', sp: [12, 18, 24] },
  { id: 'iso', cat: 'basic', name: 'Isométrica', sp: [14, 20, 28] },
  { id: 'mm', cat: 'basic', name: 'Milimetrada' },
  { id: 'cornell', cat: 'note', name: 'Cornell', sp: [18, 24, 30] },
  { id: 'twocol', cat: 'note', name: 'Dos columnas', sp: [18, 24, 30] },
  { id: 'music', cat: 'note', name: 'Pentagrama' },
  { id: 'calli', cat: 'note', name: 'Caligrafía', sp: [24, 32, 42] },
  { id: 'story', cat: 'note', name: 'Guion gráfico' },
  { id: 'daily', cat: 'plan', name: 'Agenda diaria' },
  { id: 'weekly', cat: 'plan', name: 'Semana' },
  { id: 'monthly', cat: 'plan', name: 'Mes' },
  { id: 'todo', cat: 'plan', name: 'Lista de tareas', sp: [22, 28, 36] },
  { id: 'habits', cat: 'plan', name: 'Hábitos' },
  { id: 'meeting', cat: 'work', name: 'Acta de reunión' },
  { id: 'inspect', cat: 'work', name: 'Checklist de inspección' },
  { id: 'talk', cat: 'work', name: 'Charla de 5 minutos' },
  { id: 'ast', cat: 'work', name: 'AST / análisis de riesgos' },
];
export const CATS = [['basic', 'Básicas'], ['note', 'Cuadernos'], ['plan', 'Planificadores'], ['work', 'Trabajo']];
export const TPL = Object.fromEntries(TEMPLATES.map(t => [t.id, t]));
// alias de versiones anteriores
const ALIAS = { narrow: { t: 'ruled', sp: 18 } };

function hexLum(hex) {
  const h = String(hex || '#fff').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}
export const isDarkPaper = hex => hexLum(hex) < 0.45;
const tw = (s, size, bold) => s.length * size * (bold ? 0.6 : 0.54);

export function paperGeometry(w, h, paperIn) {
  let paper = paperIn || { t: 'blank', c: '#ffffff' };
  if (ALIAS[paper.t]) paper = Object.assign({}, paper, ALIAS[paper.t]);
  const dark = isDarkPaper(paper.c);
  const C = dark
    ? { line: [255, 255, 255, 0.2], soft: [255, 255, 255, 0.1], red: [248, 113, 113, 0.5], ink: [229, 231, 235, 0.85], box: [255, 255, 255, 0.32], fill: [255, 255, 255, 0.05], dot: [255, 255, 255, 0.3] }
    : { line: [70, 130, 190, 0.34], soft: [90, 120, 160, 0.22], red: [220, 80, 80, 0.55], ink: [55, 65, 81, 0.9], box: [80, 100, 130, 0.55], fill: [70, 130, 190, 0.08], dot: [80, 100, 130, 0.45] };
  const g = { lines: [], dots: [], rects: [], texts: [] };
  const L = (x1, y1, x2, y2, c = C.line, lw = 0.6) => g.lines.push([x1, y1, x2, y2, c, lw]);
  const R = (x, y, ww, hh, c = C.box, lw = 0.8, fill = null) => g.rects.push([x, y, ww, hh, c, lw, fill]);
  const T = (x, y, s, size = 9, bold = false, c = C.ink) => g.texts.push([x, y, s, size, c, bold]);
  const def = TPL[paper.t] || {};
  const sp = paper.sp || (def.sp ? def.sp[1] : 24);
  const M = Math.round(Math.min(w, h) * 0.06); // margen
  const ruled = (x1, x2, y1, y2, s = sp, c = C.line) => { for (let y = y1; y <= y2 + 0.01; y += s) L(x1, y, x2, y, c); };
  const title = (s, y = M + 14) => { T(M, y, s, 15, true); return y + 12; };
  const field = (x, y, label, x2) => { T(x, y, label, 9, true); L(x + tw(label, 9, true) + 4, y + 2, x2, y + 2, C.box, 0.7); };
  const table = (x, y, width, cols, headH, rowH, rows) => {
    // cols: [[título, fracción], ...]
    R(x, y, width, headH, C.box, 0.8, C.fill);
    let cx = x;
    const xs = [];
    for (const [t, f] of cols) {
      const cw = width * f;
      T(cx + 4, y + headH / 2 + 3, t, 8.5, true);
      xs.push(cx); cx += cw;
    }
    const y2 = y + headH + rowH * rows;
    R(x, y, width, y2 - y, C.box, 0.8);
    for (let i = 1; i < xs.length; i++) L(xs[i], y, xs[i], y2, C.box, 0.6);
    for (let r = 1; r < rows; r++) L(x, y + headH + r * rowH, x + width, y + headH + r * rowH, C.soft, 0.5);
    return { y2, xs };
  };

  switch (paper.t) {
    case 'ruled': {
      // Estilo Notability: renglones con margen a los lados y el primero a un renglón del borde.
      // Las hojas antiguas sin espaciado guardado conservan su diseño (24 pt desde 72 pt) para no desalinear lo escrito.
      if (!paper.sp) { ruled(0, w, 72, h - 20, 24); break; }
      const mx = Math.round(w * 0.06);
      ruled(mx, w - mx, sp, h - sp * 0.5);
      break;
    }
    case 'margin': {
      ruled(0, w, Math.max(60, sp * 3), h - 20);
      L(M * 1.6, 0, M * 1.6, h, C.red, 0.9);
      break;
    }
    case 'grid': for (let x = sp; x < w; x += sp) L(x, 0, x, h, C.soft, 0.5); for (let y = sp; y < h; y += sp) L(0, y, w, y, C.soft, 0.5); break;
    case 'dots': for (let y = sp; y < h; y += sp) for (let x = sp; x < w; x += sp) g.dots.push([x, y, 0.85, C.dot]); break;
    case 'iso': {
      const dx = sp * Math.cos(Math.PI / 6), t30 = Math.tan(Math.PI / 6);
      for (let x = 0; x <= w; x += dx) L(x, 0, x, h, C.soft, 0.4);
      const span = h + w * t30;
      for (let c = -w * t30; c <= span; c += sp) { L(0, c, w, c + w * t30, C.soft, 0.4); L(0, c + w * t30, w, c, C.soft, 0.4); }
      break;
    }
    case 'mm': {
      const mm = 2.8346;
      for (let i = 1, x = 2 * mm; x < w; x += 2 * mm, i++) L(x, 0, x, h, i % 5 ? C.soft : C.line, i % 5 ? 0.3 : 0.6);
      for (let i = 1, y = 2 * mm; y < h; y += 2 * mm, i++) L(0, y, w, y, i % 5 ? C.soft : C.line, i % 5 ? 0.3 : 0.6);
      break;
    }
    case 'cornell': {
      const top = 60, bottom = h - Math.max(110, h * 0.18), cue = w * 0.3;
      L(0, top - 12, w, top - 12, C.red, 0.9);
      ruled(0, w, top + sp, bottom - 6);
      L(cue, top - 12, cue, bottom, C.red, 0.9);
      L(0, bottom, w, bottom, C.red, 0.9);
      T(8, top, 'Ideas clave', 8, true); T(cue + 8, top, 'Notas', 8, true); T(8, bottom + 14, 'Resumen', 8, true);
      break;
    }
    case 'twocol': ruled(M, w / 2 - 10, 72, h - 30); ruled(w / 2 + 10, w - M, 72, h - 30); L(w / 2, 60, w / 2, h - 30, C.red, 0.8); break;
    case 'music': {
      const gap = 6, staff = gap * 4;
      for (let y = M + 30; y + staff < h - M; y += staff + 34) for (let i = 0; i < 5; i++) L(M, y + i * gap, w - M, y + i * gap, C.box, 0.6);
      break;
    }
    case 'calli': {
      const asc = sp * 0.33;
      for (let y = M + 20; y + sp < h - M; y += sp + 12) {
        L(M, y, w - M, y, C.soft, 0.5); L(M, y + asc, w - M, y + asc, C.line, 0.5);
        L(M, y + sp - asc, w - M, y + sp - asc, C.line, 0.8); L(M, y + sp, w - M, y + sp, C.soft, 0.5);
        for (let x = M + 6; x < w - M - sp * 0.4; x += 26) L(x + sp * 0.36, y, x, y + sp, C.soft, 0.3);
      }
      break;
    }
    case 'story': {
      const cols = w > h ? 3 : 2, rows = w > h ? 2 : 3;
      const gx = 18, cw = (w - 2 * M - gx * (cols - 1)) / cols, ch = (h - 2 * M - 30 - rows * 40) / rows;
      title('Guion gráfico', M + 6);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = M + c * (cw + gx), y = M + 26 + r * (ch + 40);
        R(x, y, cw, ch * 0.78, C.box, 0.9);
        T(x + 4, y + 12, String(r * cols + c + 1), 8, true);
        L(x, y + ch * 0.78 + 14, x + cw, y + ch * 0.78 + 14, C.line); L(x, y + ch * 0.78 + 30, x + cw, y + ch * 0.78 + 30, C.line);
      }
      break;
    }
    case 'daily': {
      const y0 = title('Agenda del día');
      field(w - M - 170, M + 14, 'Fecha:', w - M);
      const split = w > h ? w * 0.6 : w * 0.62;
      const hy = y0 + 18, rows = 16, rh = (h - M - hy) / rows;
      for (let i = 0; i <= rows; i++) L(M, hy + i * rh, split - 10, hy + i * rh, C.line);
      for (let i = 0; i < rows; i++) T(M + 2, hy + i * rh + 11, `${i + 6}:00`, 8);
      L(M + 36, hy, M + 36, hy + rows * rh, C.soft, 0.5);
      const px = split + 6, pw = w - M - px;
      T(px, hy - 4, 'Prioridades', 9, true);
      R(px, hy + 2, pw, 120, C.box, 0.8);
      for (let i = 0; i < 4; i++) { R(px + 8, hy + 14 + i * 26, 10, 10, C.box, 0.8); L(px + 24, hy + 24 + i * 26, px + pw - 8, hy + 24 + i * 26, C.line); }
      T(px, hy + 146, 'Notas', 9, true);
      ruled(px, w - M, hy + 166, h - M, 22);
      break;
    }
    case 'weekly': {
      const y0 = title('Semana'); field(w - M - 190, M + 14, 'Del:', w - M);
      const days = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo', 'Notas'];
      const cols = w > h ? 4 : 2, rows = 8 / cols, gx = 10;
      const cw = (w - 2 * M - gx * (cols - 1)) / cols, ch = (h - M - y0 - 12 - gx * (rows - 1)) / rows;
      days.forEach((d, i) => {
        const c = i % cols, r = Math.floor(i / cols), x = M + c * (cw + gx), y = y0 + 12 + r * (ch + gx);
        R(x, y, cw, ch, C.box, 0.8); R(x, y, cw, 18, C.box, 0.6, C.fill); T(x + 6, y + 13, d, 9, true);
        ruled(x + 6, x + cw - 6, y + 18 + 20, y + ch - 6, 20, C.soft);
      });
      break;
    }
    case 'monthly': {
      const y0 = title('Mes'); field(w - M - 190, M + 14, 'Mes / año:', w - M);
      const hd = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'], cw = (w - 2 * M) / 7, top = y0 + 14, ch = (h - M - top - 18) / 6;
      R(M, top, w - 2 * M, 18, C.box, 0.6, C.fill);
      hd.forEach((d, i) => T(M + i * cw + 6, top + 13, d, 9, true));
      R(M, top, w - 2 * M, 18 + ch * 6, C.box, 0.8);
      for (let i = 1; i < 7; i++) L(M + i * cw, top, M + i * cw, top + 18 + ch * 6, C.box, 0.6);
      for (let r = 0; r < 6; r++) L(M, top + 18 + r * ch, w - M, top + 18 + r * ch, C.box, 0.6);
      break;
    }
    case 'todo': {
      const y0 = title('Lista de tareas');
      field(w - M - 170, M + 14, 'Fecha:', w - M);
      for (let y = y0 + 26; y < h - M; y += sp) { R(M, y - 12, 11, 11, C.box, 0.8); L(M + 20, y, w - M, y, C.line); }
      break;
    }
    case 'habits': {
      const y0 = title('Seguimiento de hábitos'); field(w - M - 190, M + 14, 'Mes:', w - M);
      const days = 31, nameW = Math.min(150, w * 0.26), cw = (w - 2 * M - nameW) / days, top = y0 + 14, rows = 14, rh = Math.min(28, (h - M - top - 20) / rows);
      R(M, top, w - 2 * M, 20, C.box, 0.6, C.fill); T(M + 6, top + 14, 'Hábito', 9, true);
      for (let d = 0; d < days; d++) T(M + nameW + d * cw + (d < 9 ? cw * 0.32 : cw * 0.12), top + 14, String(d + 1), 6.5);
      R(M, top, w - 2 * M, 20 + rows * rh, C.box, 0.8);
      L(M + nameW, top, M + nameW, top + 20 + rows * rh, C.box, 0.8);
      for (let d = 1; d < days; d++) L(M + nameW + d * cw, top, M + nameW + d * cw, top + 20 + rows * rh, C.soft, 0.4);
      for (let r = 0; r < rows; r++) L(M, top + 20 + r * rh, w - M, top + 20 + r * rh, C.soft, 0.5);
      break;
    }
    case 'meeting': {
      let y = title('ACTA DE REUNIÓN') + 14;
      const mid = w / 2;
      field(M, y, 'Fecha:', mid - 12); field(mid, y, 'Hora:', w - M); y += 22;
      field(M, y, 'Lugar:', mid - 12); field(mid, y, 'Responsable:', w - M); y += 26;
      const free = h - M - y;
      const ah = Math.max(36, Math.min(70, free * 0.16));
      T(M, y, 'Asistentes', 10, true); R(M, y + 6, w - 2 * M, ah, C.box, 0.8); ruled(M + 6, w - M - 6, y + 24, y + ah, 18, C.soft); y += ah + 24;
      T(M, y, 'Temas tratados', 10, true);
      const ty2 = y + Math.max(44, (h - M - y) * 0.48);
      ruled(M, w - M, y + 22, ty2, 22); y = ty2 + 22;
      T(M, y, 'Acuerdos', 10, true);
      const rowH = 22, rows = Math.max(1, Math.floor((h - M - y - 30) / rowH));
      table(M, y + 8, w - 2 * M, [['Acuerdo', 0.56], ['Responsable', 0.26], ['Fecha límite', 0.18]], 20, rowH, rows);
      break;
    }
    case 'inspect': {
      let y = title('LISTA DE VERIFICACIÓN / INSPECCIÓN') + 14;
      const mid = w / 2;
      field(M, y, 'Área:', mid - 12); field(mid, y, 'Fecha:', w - M); y += 22;
      field(M, y, 'Actividad / equipo:', mid - 12); field(mid, y, 'Inspector:', w - M); y += 18;
      const foot = 70, rows = Math.floor((h - M - y - 20 - foot) / 22);
      const t = table(M, y, w - 2 * M, [['N°', 0.06], ['Ítem a verificar', 0.44], ['C', 0.06], ['NC', 0.06], ['NA', 0.06], ['Observaciones', 0.32]], 20, 22, rows);
      for (let r = 0; r < rows; r++) T(M + 6, y + 20 + r * 22 + 15, String(r + 1), 8, false, C.box);
      const fy = h - M - 10;
      L(M, fy, M + (w - 2 * M) * 0.4, fy, C.box, 0.7); L(w - M - (w - 2 * M) * 0.4, fy, w - M, fy, C.box, 0.7);
      T(M, fy + 12, 'Firma del inspector', 8); T(w - M - (w - 2 * M) * 0.4, fy + 12, 'V°B° supervisor', 8);
      void t;
      break;
    }
    case 'talk': {
      let y = title('CHARLA DE SEGURIDAD (5 MINUTOS)') + 14;
      const mid = w / 2;
      field(M, y, 'Tema:', w - M); y += 22;
      field(M, y, 'Fecha:', mid - 12); field(mid, y, 'Hora:', w - M); y += 22;
      field(M, y, 'Lugar:', mid - 12); field(mid, y, 'Expositor:', w - M); y += 26;
      T(M, y, 'Puntos clave', 10, true);
      const ky2 = y + Math.min(150, (h - y) * 0.3);
      ruled(M, w - M, y + 22, ky2, 22); y = ky2 + 24;
      T(M, y, 'Asistentes', 10, true);
      const rows = Math.max(4, Math.floor((h - M - y - 30) / 22));
      table(M, y + 8, w - 2 * M, [['N°', 0.07], ['Nombres y apellidos', 0.5], ['DNI', 0.18], ['Firma', 0.25]], 20, 22, rows);
      for (let r = 0; r < rows; r++) T(M + 6, y + 28 + r * 22 + 15, String(r + 1), 8, false, C.box);
      break;
    }
    case 'ast': {
      let y = title('ANÁLISIS DE SEGURIDAD EN EL TRABAJO (AST)') + 14;
      const mid = w / 2;
      field(M, y, 'Trabajo:', w - M); y += 22;
      field(M, y, 'Área:', mid - 12); field(mid, y, 'Fecha:', w - M); y += 22;
      field(M, y, 'Supervisor:', mid - 12); field(mid, y, 'N° permiso:', w - M); y += 18;
      const foot = 60, rows = Math.floor((h - M - y - 20 - foot) / 40);
      table(M, y, w - 2 * M, [['Paso de la tarea', 0.25], ['Peligro', 0.22], ['Riesgo', 0.2], ['Medidas de control', 0.33]], 20, 40, rows);
      const fy = h - M - 10;
      L(M, fy, M + (w - 2 * M) * 0.4, fy, C.box, 0.7); L(w - M - (w - 2 * M) * 0.4, fy, w - M, fy, C.box, 0.7);
      T(M, fy + 12, 'Elaborado por', 8); T(w - M - (w - 2 * M) * 0.4, fy + 12, 'Revisado por', 8);
      break;
    }
  }
  return g;
}
