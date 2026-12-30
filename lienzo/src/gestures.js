// Lienzo · vista (zoom, giro, desplazamiento) y gestos compartidos por los tres módulos.
// Reglas de palma: el lápiz manda. Si la mano se apoyó antes, su gesto se anula y la hoja vuelve
// a donde estaba; un toque que el iPad cancela (la palma) no cuenta como gesto de 2 o 3 dedos.
import { clamp, fingersNavigate, notePen, settings } from './core.js';

export class View {
  constructor(onChange) { this.s = 1; this.r = 0; this.ox = 0; this.oy = 0; this.fitted = true; this.onChange = onChange; this.anim = 0; }
  get() { return { s: this.s, r: this.r, ox: this.ox, oy: this.oy }; }
  put(v) { Object.assign(this, v); this.onChange(); }
  toDoc(x, y) { const c = Math.cos(this.r), s = Math.sin(this.r), dx = x - this.ox, dy = y - this.oy; return { x: (c * dx + s * dy) / this.s, y: (-s * dx + c * dy) / this.s }; }
  toScreen(x, y) { const c = Math.cos(this.r) * this.s, s = Math.sin(this.r) * this.s; return { x: c * x - s * y + this.ox, y: s * x + c * y + this.oy }; }
  apply(ctx, dpr) { const c = Math.cos(this.r) * this.s * dpr, s = Math.sin(this.r) * this.s * dpr; ctx.setTransform(c, s, -s, c, this.ox * dpr, this.oy * dpr); }
  // coloca el punto del documento a bajo el punto de pantalla p
  pin(a, p) { const c = Math.cos(this.r) * this.s, s = Math.sin(this.r) * this.s; this.ox = p.x - (c * a.x - s * a.y); this.oy = p.y - (s * a.x + c * a.y); }
  fitBox(w, h, box, pad = 20) {
    const s = Math.min((box.w - pad * 2) / w, (box.h - pad * 2) / h);
    return { s, r: 0, ox: box.x + (box.w - w * s) / 2, oy: box.y + (box.h - h * s) / 2 };
  }
  // si interrumpes una transición con el lápiz, la vista salta a su destino en lugar de quedar a medias
  stop() { cancelAnimationFrame(this.anim); this.anim = 0; if (this.goal) { const g = this.goal; this.goal = null; this.put(g); } }
  // transición corta con frenado (encuadrar, 100 %)
  to(v, ms = 260) {
    cancelAnimationFrame(this.anim); this.anim = 0; this.goal = null;
    if (!ms || matchMedia('(prefers-reduced-motion: reduce)').matches) return this.put(v);
    const a = this.get(), t0 = performance.now(); this.goal = v;
    a.r = Math.atan2(Math.sin(a.r), Math.cos(a.r));
    const step = (t) => {
      const k = clamp((t - t0) / ms, 0, 1), e = 1 - Math.pow(1 - k, 3);
      this.s = a.s * Math.pow(v.s / a.s, e); this.r = a.r + (v.r - a.r) * e; this.ox = a.ox + (v.ox - a.ox) * e; this.oy = a.oy + (v.oy - a.oy) * e;
      this.onChange(); if (k < 1) this.anim = requestAnimationFrame(step); else { this.anim = 0; this.goal = null; }
    };
    this.anim = requestAnimationFrame(step);
  }
  zoomAt(k, x, y, min = 0.03, max = 40) { const a = this.toDoc(x, y); this.s = clamp(this.s * k, min, max); this.pin(a, { x, y }); this.fitted = false; this.onChange(); }
}

// o: { view, rotate, ready(), down(e,p), move(e,p), up(e,p), cancel(), busy(), tap2, tap3, dbl, longPress{start,move,end}, gestureStart, gestureEnd, hover(e|null), pan() }
export function attachGestures(el, o) {
  const P = new Map(), dead = new Set();     // dead: contactos ignorados hasta que se levanten (palma)
  let tool = null, g = null, penT = -1e9, lastTap = null, lp = null;
  const loc = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const touches = () => [...P.values()].filter((p) => p.type === 'touch' && !dead.has(p.id));
  const mean = (ps) => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length });

  function begin(ps) {
    const mid = mean(ps), v = o.view;
    v.stop();
    const two = ps.length > 1, d = two ? Math.hypot(ps[1].x - ps[0].x, ps[1].y - ps[0].y) : 0, a = two ? Math.atan2(ps[1].y - ps[0].y, ps[1].x - ps[0].x) : 0;
    const base = g || { t0: performance.now(), v0: v.get(), fit0: v.fitted, maxN: 0, moved: 0, ok: true, active: false, start: mid };
    g = { ...base, ids: ps.map((p) => p.id), mid0: mid, d0: d, a0: a, s0: v.s, r0: v.r, anchor: v.toDoc(mid.x, mid.y), zooming: false, turning: false, last: mid, vx: 0, vy: 0, tl: performance.now() };
    g.maxN = Math.max(g.maxN, ps.length);
  }
  function step() {
    const ps = g.ids.map((i) => P.get(i)).filter(Boolean); if (!ps.length) return;
    const mid = mean(ps), v = o.view, now = performance.now();
    g.moved = Math.max(g.moved, Math.hypot(mid.x - g.start.x, mid.y - g.start.y), ...ps.map((p) => Math.hypot(p.x - p.x0, p.y - p.y0)));
    if (!g.active) { if (g.moved < 8) return; g.active = true; g.mid0 = mid; g.anchor = v.toDoc(mid.x, mid.y); o.gestureStart?.(); }
    if (ps.length > 1 && g.d0 > 0) {
      const d = Math.hypot(ps[1].x - ps[0].x, ps[1].y - ps[0].y), a = Math.atan2(ps[1].y - ps[0].y, ps[1].x - ps[0].x);
      if (!g.zooming && Math.abs(d / g.d0 - 1) > 0.05) { g.zooming = true; g.d0 = d; g.s0 = v.s; }
      if (g.zooming) v.s = clamp(g.s0 * d / g.d0, 0.03, 40);
      if (o.rotate) {
        let da = Math.atan2(Math.sin(a - g.a0), Math.cos(a - g.a0));
        if (!g.turning && Math.abs(da) > 0.16) { g.turning = true; g.a0 = a; g.r0 = v.r; da = 0; }
        if (g.turning) { let r = g.r0 + da; const q = Math.round(r / (Math.PI / 2)) * (Math.PI / 2); if (Math.abs(r - q) < 0.06) r = q; v.r = r; }
      }
    }
    v.pin(g.anchor, mid);
    const dt = Math.max(1, now - g.tl); g.vx = g.vx * 0.6 + (mid.x - g.last.x) / dt * 0.4; g.vy = g.vy * 0.6 + (mid.y - g.last.y) / dt * 0.4; g.last = mid; g.tl = now;
    v.fitted = false; v.onChange();
  }
  function finish(canceled) {
    const G = g; g = null; if (!G) return;
    const dur = performance.now() - G.t0;
    if (G.active) {
      const sp = Math.hypot(G.vx, G.vy);
      if (!canceled && sp > 0.35 && performance.now() - G.tl < 40 && !matchMedia('(prefers-reduced-motion: reduce)').matches) glide(G.vx, G.vy); else o.gestureEnd?.();
      return;
    }
    o.gestureEnd?.();
    if (canceled || !G.ok || dur > 320 || G.moved > 12 || performance.now() - penT < 700) return;
    if (G.maxN === 1) {
      const now = performance.now();
      if (lastTap && now - lastTap.t < 320 && Math.hypot(lastTap.x - G.start.x, lastTap.y - G.start.y) < 30) { lastTap = null; o.dbl?.(G.start); } else lastTap = { t: now, ...G.start };
    } else if (settings.taps !== false) { if (G.maxN === 2) o.tap2?.(); else if (G.maxN === 3) o.tap3?.(); }
  }
  function glide(vx, vy) {
    const v = o.view; let t = performance.now();
    const st = (now) => { const dt = Math.min(32, now - t); t = now; v.ox += vx * dt; v.oy += vy * dt; const f = Math.pow(0.994, dt); vx *= f; vy *= f; v.onChange(); if (Math.hypot(vx, vy) > 0.03) v.anim = requestAnimationFrame(st); else { v.anim = 0; o.gestureEnd?.(); } };
    v.stop(); v.anim = requestAnimationFrame(st);
  }
  function dropGesture(restore) {      // el lápiz bajó con la mano ya apoyada
    if (!g) return;
    g.ids.forEach((i) => dead.add(i));
    if (restore && g.active && performance.now() - g.t0 < 1500) { o.view.fitted = g.fit0; o.view.put(g.v0); }
    g = null; o.gestureEnd?.();
  }
  const clearLP = () => { if (lp) { clearTimeout(lp.t); if (lp.on) o.longPress?.end(false); lp = null; } };

  function down(e) {
    if (o.ready && !o.ready()) return;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    const q = loc(e), p = { id: e.pointerId, type: e.pointerType, x: q.x, y: q.y, x0: q.x, y0: q.y, t: performance.now() };
    P.set(p.id, p);
    o.view.stop();
    if (e.pointerType === 'pen') {
      notePen(); penT = performance.now(); clearLP();
      dropGesture(true);
      for (const t of touches()) dead.add(t.id);
      if (tool) { o.cancel(); tool = null; }
      if (o.pan?.()) { begin([p]); return; }
      tool = p.id; o.down(e, o.view.toDoc(q.x, q.y)); return;
    }
    if (e.pointerType === 'touch') {
      if (tool != null && P.get(tool)?.type === 'pen') { dead.add(p.id); return; }     // palma mientras escribes
      if (performance.now() - penT < 250) { dead.add(p.id); return; }
      const ts = touches();
      if (tool != null) {   // segundo dedo: si el trazo recién empieza era un gesto; si ya avanzó, se respeta el trazo
        const f = P.get(tool);
        if (f && performance.now() - f.t > 260 && Math.hypot(f.x - f.x0, f.y - f.y0) > 24) { dead.add(p.id); return; }
        o.cancel(); tool = null;
      }
      clearLP();
      if (ts.length >= 2 || fingersNavigate() || o.pan?.()) begin(ts.slice(0, 3));
      else { tool = p.id; o.down(e, o.view.toDoc(q.x, q.y)); }
      if (ts.length === 1 && o.longPress) lp = { id: p.id, on: false, t: setTimeout(() => {
        const a = P.get(p.id); if (!a || Math.hypot(a.x - a.x0, a.y - a.y0) > 7 || touches().length !== 1) { lp = null; return; }
        if (tool === p.id) { o.cancel(); tool = null; }
        g = null; lp.on = true; o.longPress.start(o.view.toDoc(a.x, a.y), a);
      }, 480) };
      return;
    }
    if (e.button === 1 || e.button === 2 || o.pan?.()) { begin([p]); return; }
    if (g || tool != null) return;
    tool = p.id; o.down(e, o.view.toDoc(q.x, q.y));
  }
  function move(e) {
    const q = loc(e), p = P.get(e.pointerId);
    if (e.pointerType !== 'touch') o.hover?.(o.view.toDoc(q.x, q.y));
    if (!p || dead.has(p.id)) return;
    p.x = q.x; p.y = q.y;
    if (lp && lp.id === p.id && lp.on) { o.longPress.move(o.view.toDoc(q.x, q.y), q); return; }
    if (lp && lp.id === p.id && Math.hypot(p.x - p.x0, p.y - p.y0) > 7) clearLP();
    if (g && g.ids.includes(p.id)) { step(); return; }
    if (tool === p.id) {
      if (p.type === 'pen') penT = performance.now();
      const evs = e.getCoalescedEvents?.() || []; 
      if (evs.length > 1) { const r = el.getBoundingClientRect(); for (const v of evs) o.move(v, o.view.toDoc(v.clientX - r.left, v.clientY - r.top)); }
      else o.move(e, o.view.toDoc(q.x, q.y));
      o.moved?.();
    }
  }
  function up(e) {
    const p = P.get(e.pointerId); P.delete(e.pointerId);
    const canceled = e.type === 'pointercancel';
    if (dead.delete(e.pointerId) || !p) return;
    if (lp && lp.id === p.id) { const on = lp.on; clearTimeout(lp.t); lp = null; if (on) { o.longPress.end(!canceled); return; } }
    if (g && g.ids.includes(p.id)) {
      if (canceled) g.ok = false;
      const rest = g.ids.filter((i) => i !== p.id).map((i) => P.get(i)).filter(Boolean);
      if (!rest.length) finish(canceled); else if (g.active) begin(rest); else g.ids = rest.map((r) => r.id);
      return;
    }
    if (tool === p.id) {
      tool = null; if (p.type === 'pen') penT = performance.now();
      if (canceled) o.cancel(); else { const q = loc(e); o.up(e, o.view.toDoc(q.x, q.y)); }
    }
  }
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') o.hover?.(null); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });   // iOS: sin lupa ni selección
  el.addEventListener('wheel', (e) => {
    if (o.ready && !o.ready()) return;
    e.preventDefault(); const q = loc(e), v = o.view; v.stop();
    if (e.ctrlKey || e.metaKey) v.zoomAt(Math.exp(-e.deltaY * 0.01), q.x, q.y); else { v.ox -= e.deltaX; v.oy -= e.deltaY; v.fitted = false; v.onChange(); }
  }, { passive: false });
  return { abort() { if (tool != null) { o.cancel(); tool = null; } g = null; clearLP(); P.clear(); dead.clear(); }, get toolActive() { return tool != null; } };
}
