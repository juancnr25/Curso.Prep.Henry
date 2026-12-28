/* Bolsillo · núcleo: fechas, dinero, ciclo, proyección y lectura de textos. Sin pantalla ni red: se prueba solo. */
"use strict";
const APP_VERSION = "2.6.1";
const CATS = [["comida", "Comida y mercado"], ["delivery", "Delivery y restaurantes"], ["transporte", "Transporte"], ["servicios", "Servicios"], ["vivienda", "Vivienda"], ["salud", "Salud"], ["familia", "Familia"], ["tecno", "Tecnología"], ["ocio", "Ocio y salidas"], ["ropa", "Ropa y cuidado"], ["educacion", "Educación"], ["deudas", "Deudas y préstamos"], ["otros", "Otros"]];
const CATN = Object.fromEntries(CATS);
const CATC = { comida: "Comida", delivery: "Delivery", transporte: "Transporte", servicios: "Servicios", vivienda: "Vivienda", salud: "Salud", familia: "Familia", tecno: "Tecnología", ocio: "Ocio", ropa: "Ropa", educacion: "Educación", deudas: "Deudas", otros: "Otros" };
const SUG = { comida: 22, delivery: 7, transporte: 7, servicios: 9, vivienda: 20, salud: 4, familia: 8, tecno: 4, ocio: 6, ropa: 3, educacion: 3, deudas: 5, otros: 2 };
const FIJAS = ["vivienda", "servicios", "deudas"], NOIMP = ["vivienda", "servicios", "deudas", "salud", "educacion"];
const MEDIOS = [["yape", "Yape"], ["plin", "Plin"], ["debito", "Débito"], ["efectivo", "Efectivo"], ["transferencia", "Transferencia"], ["otro", "Otro"]];
const MEDN = Object.fromEntries(MEDIOS);
const TIPOS_ING = ["Sueldo", "Bono", "Sobretiempo", "Reintegro o devolución", "Trabajo extra o venta", "Otro"];
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"];
const MESL = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];
const DIA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DEF = { fijo: 0, diaCobro: 1, ahorroPct: 20, varAhorro: true, tc: 3.75, topes: {}, hormiga: 15, hormigaPct: 5, impulso: 150, nocheDesde: 22, prox: null, regimen: true, refCampo: "2026-10-07", diasCampo: 21, diasDesc: 21, turnos: [], campoCero: true, contexto: "", evitado: 0, prov: "anthropic", keys: {}, models: {}, modelsX: {}, lists: {}, iaVia: "auto", fijos: [] };

let cfg = { ...DEF };
const store = { gastos: [], ingresos: [], espera: [], metas: [], planes: [] };

/* ---------- fechas ---------- */
const pad = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = s => { const [a, b, c] = String(s).slice(0, 10).split("-").map(Number); return new Date(a, (b || 1) - 1, c || 1); };
const addD = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const dim = (y, m) => new Date(y, m + 1, 0).getDate();
const diff = (a, b) => Math.round((b - a) / 864e5);
const fd = d => d.getDate() + " " + MES[d.getMonth()];
const nowHM = () => { const n = new Date(); return pad(n.getHours()) + ":" + pad(n.getMinutes()); };
const dias = n => `${n} día${n === 1 ? "" : "s"}`;
function fdRel(d) { const k = diff(d, today()); return k === 0 ? "Hoy" : k === 1 ? "Ayer" : k === -1 ? "Mañana" : `${DIA[d.getDay()].replace(/^./, c => c.toUpperCase())} ${fd(d)}${d.getFullYear() !== today().getFullYear() ? " " + d.getFullYear() : ""}`; }

/* ---------- dinero ---------- */
/* Acepta 1,250.50 · 1.250,50 · 12,50 · 1,250 · S/ 45. Con tres cifras tras el separador son miles. */
function num(v) {
  if (typeof v === "number") return v;
  let t = String(v ?? "").replace(/^\s*(S\/\.?|US\$|\$)/i, "").replace(/[^\d.,-]/g, "").replace(/[.,]+$/, "");
  if (!/\d/.test(t)) return NaN;
  const p = t.lastIndexOf("."), c = t.lastIndexOf(",");
  if (p >= 0 && c >= 0) { const miles = p > c ? /,/g : /\./g; t = t.replace(miles, "").replace(",", "."); }
  else if (c >= 0) t = /^-?\d{1,3}(,\d{3})+$/.test(t) && !/^-?0/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  return parseFloat(t);
}
const numDec = v => parseFloat(String(v ?? "").replace(",", ".")); // tipo de cambio: 3.753 es decimal
const NF2 = new Intl.NumberFormat("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), NF0 = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 0 });
let oculto = false; // "ocultar montos": todo lo que pasa por S y S0 sale con puntos
const sinOcultar = fn => { const o = oculto; oculto = false; try { return fn(); } finally { oculto = o; } };
const S = n => oculto ? "S/\u00a0•••" : (n < 0 ? "-" : "") + "S/\u00a0" + NF2.format(Math.abs(n || 0));
const S0 = n => { if (oculto) return "S/\u00a0•••"; const r = Math.round(Math.abs(n || 0)); return (n < 0 && r ? "-" : "") + "S/\u00a0" + NF0.format(r); };
const pen = x => (+x.monto || 0) * (x.moneda === "USD" ? (+cfg.tc || 3.75) : 1);
const sum = a => a.reduce((t, x) => t + pen(x), 0);
const r2 = n => Math.round(n * 100) / 100;
const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clean = o => JSON.parse(JSON.stringify(o));
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

/* ---------- ciclo y rotación ---------- */
/* El sueldo casi nunca llega el mismo día. Cada ciclo empieza el día en que te pagaron de verdad;
   si todavía no lo sabes, en la fecha que esperas o en tu día de cobro aproximado.
   "k" cuenta los meses de cobro: es el nombre fijo del ciclo aunque su fecha se mueva. */
const kMes = d => d.getFullYear() * 12 + d.getMonth();
const nominal = k => { const pd = Math.min(31, Math.max(1, +cfg.diaCobro || 1)), y = Math.floor(k / 12), m = k - y * 12; return new Date(y, m, Math.min(pd, dim(y, m))); };
const kCerca = d => { const k = kMes(d); return [k, k - 1, k + 1].reduce((b, x) => Math.abs(diff(nominal(x), d)) < Math.abs(diff(nominal(b), d)) ? x : b); };
const tagDe = d => { let k = kMes(d); if (nominal(k) > d) k--; return ymd(nominal(k)); };
const sueldos = () => store.ingresos.filter(i => i.tipo === "Sueldo" && i.fecha);
let memoC = { f: null, M: null };
function cobros() {
  const L = sueldos(), p = cfg.prox, f = [cfg.diaCobro, cfg.tc, p ? p.k + p.f : "", ...L.map(i => i.id + i.fecha + i.monto + i.moneda + (i.ck ?? "") + (i.desde || ""))].join("|"); if (memoC.f === f) return memoC.M;
  const M = new Map(); L.forEach(i => { const d = parse(i.fecha), k = i.ck ?? kCerca(d), x = M.get(k), h = i.desde || ""; if (!x) M.set(k, { f: d, m: pen(i), real: true, h }); else { x.m += pen(i); if (d < x.f) { x.f = d; x.h = h; } } });
  if (p && p.f && !M.has(p.k)) M.set(p.k, { f: parse(p.f), real: false }); memoC = { f, M }; return M;
}
const iniCobro = k => { const x = cobros().get(k); return x ? x.f : nominal(k); };
function cycleOf(d) {
  let k = kMes(d) + 2; while (iniCobro(k) > d) k--; const s = iniCobro(k); let j = k + 1; while (iniCobro(j) <= s) j++;
  const x = cobros().get(k), real = !!(x && x.real); return { s, e: addD(iniCobro(j), -1), k, id: ymd(nominal(k)), real, m: real ? r2(x.m) : null, h: real ? x.h : "", hs: (cobros().get(j) || {}).h || "" };
}
/* El día del cobro se parte en dos si sabes la hora: lo de antes sale del sueldo anterior */
const enCiclo = (x, c) => { const d = parse(x.fecha); return +d === +c.s ? !(c.h && x.hora && x.hora < c.h) : +d === +addD(c.e, 1) ? !!(c.hs && x.hora && x.hora < c.hs) : d > c.s && d <= c.e; };
/* El sueldo que toca confirmar: el que ya debió llegar o el que está por llegar en estos días */
function cobroPend() {
  if (!(+cfg.fijo > 0)) return null; const t = today(), c = cycleOf(t); if (!c.real && diff(c.s, t) <= 10) return { k: c.k, f: c.s, toca: true };
  const n = cycleOf(addD(c.e, 1)); return !n.real && diff(t, n.s) <= 6 ? { k: n.k, f: n.s, toca: false } : null;
}
/* Rotación: las fechas reales que anotas mandan; después de la última siguen los días de tu régimen. */
let memoT = { a: null, L: [] };
const turnos = () => { const a = cfg.turnos || []; if (memoT.a !== a) memoT = { a, L: a.filter(x => x && x.f).map(x => ({ d: parse(x.f), t: x.t })).sort((x, y) => x.d - y.d) }; return memoT.L; };
function fase(d) {
  if (!cfg.regimen || !cfg.refCampo) return null;
  const C = +cfg.diasCampo || 21, D = +cfg.diasDesc || 21, T = C + D, A = turnos(); let i = A.length - 1; while (i >= 0 && A[i].d > d) i--;
  const b = i >= 0 ? A[i] : { d: parse(cfg.refCampo), t: "campo" }, L1 = b.t === "campo" ? C : D, otro = b.t === "campo" ? "descanso" : "campo";
  const tramo = x => { let k = diff(b.d, x) % T; if (k < 0) k += T; const a = k < L1, s = addD(x, a ? -k : L1 - k); return { f: a ? b.t : otro, s, e: addD(s, (a ? L1 : T - L1) - 1) }; };
  let g = tramo(d); const sig = A[i + 1];
  if (sig) { const fin = addD(sig.d, -1), u = tramo(fin); /* lo que venía justo antes del cambio real se estira o se recorta hasta esa fecha */
    if (u.f !== sig.t || (i >= 0 && +u.s <= +b.d)) { if (+g.s === +u.s) g.e = fin; }
    else { const ant = tramo(addD(u.s, -1)); if (+g.s === +u.s || +g.s === +ant.s) g = { ...ant, e: fin }; } }
  return { f: g.f, dia: diff(g.s, d) + 1, de: diff(g.s, g.e) + 1, ini: g.s, fin: g.e };
}
const night = h => { if (!h) return false; const x = +h.split(":")[0]; return x >= (+cfg.nocheDesde || 22) || x < 5; };
function isImpulse(g) { if (g.fijoRef || g.plan || g.viaje || NOIMP.includes(g.categoria) || pen(g) < (+cfg.impulso || 150)) return false; return night(g.hora) || fase(parse(g.fecha))?.f === "descanso"; }
const inR = (x, s, e) => { const d = parse(x.fecha); return d >= s && d <= e; };

/* ---------- gastos fijos ---------- */
function dues(f, s, e) { const dd = Math.min(31, Math.max(1, +f.dia || 1)), out = []; for (let y = s.getFullYear(), m = s.getMonth(); new Date(y, m, 1) <= e; m === 11 ? (y++, m = 0) : m++) { const d = new Date(y, m, Math.min(dd, dim(y, m))); if (d >= s && d <= e) out.push(d); } return out; }
function fijosCiclo(ref) {
  const c = cycleOf(ref || today()), { s, e } = c, usados = new Set(), enC = store.gastos.filter(g => enCiclo(g, c));
  return (cfg.fijos || []).filter(f => +f.monto > 0).flatMap(f => dues(f, s, e).map(due => {
    const tag = f.id + "@" + tagDe(due), n = norm(f.nombre);
    const g = store.gastos.find(x => x.fijoRef === tag) || enC.find(x => !x.fijoRef && !usados.has(x.id) && n && norm(x.comercio).includes(n) && Math.abs(pen(x) - f.monto) < 1);
    if (g) usados.add(g.id);
    return { ...f, monto: +f.monto, due, tag, paid: !!g, gid: g && g.id, real: g ? pen(g) : +f.monto };
  })).sort((a, b) => a.due - b.due);
}

/* ---------- ritmo de gasto ---------- */
const ultimoRegistro = () => { const h = ymd(today()); return store.gastos.reduce((m, g) => g.fecha > m && g.fecha <= h ? g.fecha : m, ""); };
/* En campo la empresa cubre comida y lavandería: esos días no se gasta ni se espera que registres */
const sinGasto = d => { if (!cfg.regimen || !cfg.campoCero) return false; const f = fase(d); return !!f && f.f === "campo"; };
/* Días completos sin registrar nada. Con 3 o más, esos días no cuentan como "gasto cero" en el promedio. */
function hueco() { const u = ultimoRegistro(); if (!u) return 0; const t = today(); let n = 0; for (let d = addD(parse(u), 1); d <= t; d = addD(d, 1)) if (!sinGasto(d)) n++; return n; }
function ritmo(sin) {
  const t = today(), from = addD(t, -84), u = ultimoRegistro(); if (!u) return null;
  let st = parse(store.gastos.reduce((m, g) => g.fecha < m ? g.fecha : m, "9999")); if (st < from) st = from;
  const fin = hueco() >= 3 ? addD(parse(u), 1) : t, n = diff(st, fin); if (n < 5) return null;
  const acc = { campo: [0, 0], descanso: [0, 0] }; let tot = 0;
  for (let d = st; d < fin; d = addD(d, 1)) { const f = fase(d); if (f) acc[f.f][1]++; }
  store.gastos.forEach(g => { if (g.id === sin || g.plan || g.viaje || g.fijoRef || FIJAS.includes(g.categoria)) return; const d = parse(g.fecha); if (d < st || d >= fin) return; const f = fase(d), m = pen(g); if (f) acc[f.f][0] += m; tot += m; });
  const cero = cfg.regimen && cfg.campoCero, all = tot / n, m0 = k => acc[k][1] >= 4 ? acc[k][0] / acc[k][1] : all, r = k => !cero ? m0(k) : k === "campo" ? 0 : acc.descanso[1] ? acc.descanso[0] / acc.descanso[1] : all;
  return { campo: r("campo"), descanso: r("descanso"), visto: { campo: m0("campo"), descanso: m0("descanso") }, todo: all, n, medido: { campo: acc.campo[1] >= 4, descanso: acc.descanso[1] >= 4 }, en: d => { const f = fase(d); return f ? r(f.f) : all; } };
}

/* ---------- estado del ciclo ---------- */
function stats(ref, extra, skip) {
  const cic = cycleOf(ref || today()), { s, e } = cic, t = today(), cur = t >= s && t <= e;
  const list = store.gastos.filter(g => g.id !== skip && enCiclo(g, cic)); if (extra) list.push(extra);
  const spent = sum(list), varIn = sum(store.ingresos.filter(i => i.tipo !== "Sueldo" && enCiclo(i, cic)));
  const fijo = cic.real ? cic.m : +cfg.fijo || 0, ahorro = fijo * (+cfg.ahorroPct || 0) / 100, gastable = fijo - ahorro + (cfg.varAhorro ? 0 : varIn);
  const byCat = {}; list.forEach(g => byCat[g.categoria] = (byCat[g.categoria] || 0) + pen(g));
  const fx = fijosCiclo(s), pend = fx.filter(f => !f.paid), PL = cur && cic.real ? planEnUso() : null, plan = PL && !PL.fuera ? PL : null, nomP = plan ? plan.items.filter(i => i.tipo !== "entra" && !i.paso && !i.pausa).map(i => norm(i.que)).filter(Boolean) : [], enP = f => nomP.some(n => n.includes(norm(f.nombre)) || norm(f.nombre).includes(n));
  /* con el sueldo ya en la mano, los pagos de tu plan se separan igual que los gastos fijos */
  const porPagar = pend.filter(f => !enP(f)).reduce((a, f) => a + f.monto, 0), planPag = plan ? r2(pagosPlan(plan, e).out.filter(x => !x.fijo && (x.tipo !== "compra" || x.prio === 1)).reduce((a, x) => a + x.monto, 0)) : 0;
  const left = gastable - spent, libre = left - (cur ? porPagar + planPag : 0), restDays = cur ? diff(t, e) + 1 : 0;
  const R = cur ? ritmo() : null, pr = cur && plan && plan.vivirD != null ? { en: vivirDe(plan).en } : R; let q = libre, agota = null; const hu = cur ? hueco() : 0; /* si dijiste cuánto gastas para vivir, eso manda sobre el promedio */
  if (pr) { if (hu >= 3) for (let d = addD(parse(ultimoRegistro()), 1); d < t; d = addD(d, 1)) if (d >= s) q -= pr.en(d); for (let d = addD(t, 1); d <= e; d = addD(d, 1)) { q -= pr.en(d); if (q < 0 && !agota) agota = d; } if (libre < 0) agota = t; }
  const hormigas = list.filter(g => pen(g) < (+cfg.hormiga || 15) && !FIJAS.includes(g.categoria) && !g.fijoRef && !g.plan);
  return { s, e, cic, list, spent, varIn, fijo, ahorro, gastable, byCat, cur, fx, pend, porPagar, plan, planPag, left, libre, restDays, diario: restDays ? libre / restDays : 0, R, pr, cierre: pr ? q : null, agota, hueco: hu, hormigas, impuls: list.filter(isImpulse) };
}
/* Cuánto queda libre al final de cada día del ciclo; después de hoy, la proyección. */
function serie(st) {
  const t = today(), pagos = new Set([...st.fx.filter(f => f.gid).map(f => f.gid), ...st.list.filter(g => st.plan && g.plan && g.plan.startsWith(st.plan.id + "|")).map(g => g.id)]), base = st.gastable - st.porPagar - st.planPag - sum(st.list.filter(g => pagos.has(g.id))), out = []; let q = base;
  const porDia = {}; st.list.forEach(g => { if (!pagos.has(g.id)) porDia[g.fecha] = (porDia[g.fecha] || 0) + pen(g); });
  for (let d = st.s; d <= st.e; d = addD(d, 1)) { const fut = d > t; if (fut && !st.pr) break; const g = porDia[ymd(d)] || 0; q -= fut ? Math.max(g, st.pr.en(d)) : g; out.push({ d, q, g, fut }); }
  return { base, pts: out };
}
/* Con el sueldo en la mano: lo que te queda de él y a dónde va. Siempre se cumple
   entró + por entrar = salió + por pagar + alimentos + pasajes + vivir + ahorro + sobra */
function cuentaSueldo(st) {
  if (!st.cur || !st.cic.real) return null; const p = st.plan, e = st.e, dentro = f => f && f >= ymd(st.s) && f <= ymd(e);
  let sinG = 0; if (p) p.items.forEach(i => (i.pagos || []).forEach(x => { if (!x.g && dentro(x.f)) sinG += i.tipo === "entra" ? -x.m : x.m; })); /* pagos marcados sin registrar el gasto */
  const entro = r2(st.fijo + st.varIn), salio = r2(st.spent + sinG), O = p ? pagosPlan(p, e).out.filter(x => !x.fijo && (x.tipo !== "compra" || x.prio === 1)) : [], S = f => r2(O.filter(f).reduce((a, x) => a + x.monto, 0));
  const casa = S(x => x.it && x.it.hogar), viaje = S(x => x.viaje), por = r2(S(x => !x.viaje && !(x.it && x.it.hogar)) + st.porPagar), s = p ? simula(p, "todo", e) : null, vivir = s ? s.vivir : 0, entra = s ? r2(s.entra - s.sueldos.reduce((a, x) => a + x.monto, 0)) : 0, queda = r2(entro - salio);
  return { entro, salio, queda, por, casa, viaje, vivir, entra, ahorro: r2(st.ahorro), sobra: r2(queda + entra - por - casa - viaje - vivir - st.ahorro) };
}
function presFase(st) {
  const f = fase(today()); if (!f || !st.cur || !st.fijo) return null; const R = st.R, cero = !!cfg.campoCero, ratio = cero ? 0 : R && R.medido.campo && R.medido.descanso && R.descanso > 0 ? Math.min(1, R.campo / R.descanso) : .4;
  let Dd = 0, Dc = 0; for (let d = today(); d <= st.e; d = addD(d, 1)) { const x = fase(d); x && x.f === "descanso" ? Dd++ : Dc++; }
  const u = Math.max(st.libre, 0) / Math.max(1, Dd + Dc * ratio); return { f, cero, Dd, Dc, porDiaD: u, porDiaC: u * ratio, hoy: f.f === "descanso" ? u : u * ratio, paraDescanso: u * Dd };
}

/* Lo que puedes gastar hoy: distinto en campo y en descanso. Es la misma cifra en toda la app. */
const porDiaHoy = st => { const p = presFase(st); return Math.max(0, p ? p.hoy : st.diario); };

/* ---------- alertas: cada una dice qué pasa y qué hacer ---------- */
function alerts(st) {
  const a = [], c = cfg; if (!(+c.fijo)) return [];
  if (st.hueco >= 3) a.push({ n: "ambar", t: `Llevas ${st.hueco} días sin registrar`, d: `El último gasto es del ${fd(parse(ultimoRegistro()))}. Lo que pagaste después no está descontado.`, a: ["Ponte al día", "alDia"] });
  if (st.cur) {
    const Q = cuentaSueldo(st), corto = Q && st.plan && Q.sobra < -.5;
    if (corto) a.push({ n: "rojo", t: `Te faltan ${S0(-Q.sobra)} para pagar todo`, d: "Tu sueldo no cubre lo que queda en tu plan. Revisa qué pago puede esperar.", a: ["Ver plan", "plan"] });
    else if (st.libre < 0) a.push({ n: "rojo", t: `Te pasaste ${S0(-st.libre)}`, d: st.porPagar + st.planPag ? `Ya cuento ${S0(st.porPagar + st.planPag)} de pagos que te faltan. Congela Ocio, Delivery y Tecnología hasta tu próximo sueldo.` : `Estás usando tu ahorro del ciclo. Congela Ocio, Delivery y Tecnología hasta tu próximo sueldo.` });
    else if (st.agota) a.push({ n: "rojo", t: `A este ritmo te quedas sin plata el ${fd(st.agota)}`, d: `Te faltarían ${S0(-st.cierre)} para llegar al cobro. Baja a ${S0(porDiaHoy(st) || (presFase(st) || {}).porDiaD || 0)} por día${(presFase(st) || {}).cero ? " de descanso" : ""}.` });
    else if (st.cierre != null && st.cierre < st.gastable * .08) a.push({ n: "ambar", t: "Vas justo", d: `Cerrarías con ${S0(st.cierre)} de margen. Un gasto grande te saca del presupuesto.` });
    st.pend.filter(x => diff(today(), x.due) <= 3).forEach(x => { const dd = diff(today(), x.due); a.push({ n: dd < 0 ? "rojo" : "ambar", t: `${x.nombre} ${dd < 0 ? "está vencido" : dd === 0 ? "vence hoy" : dd === 1 ? "vence mañana" : `vence en ${dias(dd)}`}`, d: `${S0(x.monto)}, con fecha ${fd(x.due)}.`, a: ["Ya lo pagué", "fijo:" + x.id] }); });
  }
  const topes = CATS.map(([k, n]) => { const tp = +(c.topes[k] || 0), sp = st.byCat[k] || 0; return { k, n, tp, sp, p: tp ? sp / tp : 0 }; }).filter(x => x.p >= .8).sort((x, y) => y.p - x.p);
  topes.forEach(x => { if (x.p > 1.005) a.push({ n: "rojo", t: `${CATC[x.k]}: pasaste el tope`, d: `${S0(x.sp)} de ${S0(x.tp)}, ${Math.round(x.p * 100)} %.`, a: ["Ver gastos", "cat:" + x.k] }); else if (x.p < .995 && !FIJAS.includes(x.k)) a.push({ n: "ambar", t: `${CATC[x.k]} va en ${Math.round(x.p * 100)} % del tope`, d: `Te quedan ${S0(x.tp - x.sp)} hasta tu próximo sueldo.`, a: ["Ver gastos", "cat:" + x.k] }); });
  const hs = sum(st.hormigas);
  if (st.hormigas.length >= 3 && hs >= c.fijo * (+c.hormigaPct || 5) / 100) a.push({ n: "ambar", t: `${st.hormigas.length} compras chicas suman ${S0(hs)}`, d: `Repetido todo el año son ${S0(hs * 12)}.`, a: ["Ver cuáles", "hormiga"] });
  if (st.impuls.length) a.push({ n: "ambar", t: `${st.impuls.length} compra${st.impuls.length > 1 ? "s" : ""} con pinta de impulso`, d: st.impuls.slice(-3).map(g => `${g.comercio || CATN[g.categoria]} ${S0(pen(g))}`).join(", ") + "." });
  const due = store.espera.filter(x => Date.now() - x.creado >= 48 * 36e5);
  if (due.length) a.push({ n: "info", t: due.length > 1 ? `Decide ${due.length} compras en espera` : `¿Todavía quieres ${due[0].que}?`, d: "Ya pasaron 48 horas desde que lo anotaste.", a: ["Decidir", "comprar"] });
  const pv = planEnUso(); if (pv) pv.items.forEach(i => { const d = i.tipo !== "entra" && !i.paso && !i.pausa && (+i.prio || 1) === 1 && proximaFecha(i); if (!d) return; const k = diff(today(), d); if (k <= 2) a.push({ n: k < 0 ? "rojo" : "ambar", t: `${i.que} ${k < 0 ? "ya venció" : k === 0 ? "toca hoy" : k === 1 ? "toca mañana" : "toca en 2 días"}`, d: `${S0(pendItem(i))}, según tu plan.`, a: ["Ver plan", "plan"] }); });
  if (st.cur && !(c.fijos || []).length && !(st.plan && st.plan.items.length)) a.push({ n: "info", t: "Agrega tus gastos fijos", d: "Alquiler, internet, cuotas. Sin ellos, la plata libre sale más alta de lo real.", a: ["Agregar", "fijos"] });
  const o = { rojo: 0, ambar: 1, info: 2 }; return a.sort((x, y) => o[x.n] - o[y.n]);
}

/* ---------- ¿cómo pega este gasto? ---------- */
function evaluar(g, skip) {
  if (g.viaje && planEnUso()) return { lvl: 0, r: ["Tus pasajes ya estaban separados en tu plan."] };
  const st0 = stats(today(), null, skip), m = pen(g), r = []; let lvl = 0; const up = n => lvl = Math.max(lvl, n), tp = +(cfg.topes[g.categoria] || 0);
  if (tp) { const af = (st0.byCat[g.categoria] || 0) + m, p = af / tp; if (p > 1.005) { up(2); r.push(`Pasas tu tope de ${CATC[g.categoria]}: ${S0(af)} de ${S0(tp)}.`); } else if (p >= .8) { up(1); r.push(`Llegas al ${Math.round(p * 100)} % del tope de ${CATC[g.categoria]}.`); } }
  const inCur = parse(g.fecha) >= st0.s && parse(g.fecha) <= st0.e;
  if (+cfg.fijo > 0 && st0.cur && inCur) {
    if (m > Math.max(st0.libre, 0)) { up(2); r.push(`Cuesta más de lo que te queda libre (${S0(Math.max(st0.libre, 0))}).`); }
    else if (m > st0.libre * .25) { up(1); r.push(`Se lleva el ${Math.round(m / st0.libre * 100)} % de lo que te queda hasta tu próximo sueldo.`); }
    if (st0.restDays && st0.libre > 0) { const h = porDiaHoy(st0); if (h > 0) r.push(`Para hoy pasas de ${S0(h)} por día a ${S0(Math.max(0, h * (st0.libre - m) / st0.libre))}.`); }
    if (st0.cierre != null && st0.cierre >= 0 && st0.cierre - m < 0) { up(2); r.push("Con esto no llegas al cobro a tu ritmo actual."); }
  }
  if (isImpulse(g)) { up(1); r.push(night(g.hora) ? "Es de noche: una compra grande a esta hora suele ser impulso." : "Estás en descanso y el monto es alto: dale 48 horas."); }
  if (m > 0 && m < (+cfg.hormiga || 15) && !FIJAS.includes(g.categoria)) r.push(`Compra chica número ${st0.hormigas.length + 1} del ciclo: ya suman ${S0(sum(st0.hormigas) + m)}.`);
  if (!r.length) r.push("Entra en tu presupuesto sin mover ninguna alarma.");
  return { lvl, r };
}

/* ---------- lo que la app aprende de ti ---------- */
const CATKW = [["comida", /tambo|oxxo|\bmass\b|plaza ?vea|tottus|metro|wong|vivanda|makro|mercado|bodega|minimarket|panader|abarrote/i], ["delivery", /rappi|pedidos ?ya|kfc|poll|chifa|restaur|pizza|burger|bembos|starbucks|caf[eé]|men[uú]|almuerzo|cena|desayuno|juane|cevich/i], ["transporte", /uber|didi|cabify|indrive|taxi|moto|grifo|repsol|primax|petroper|pecsa|\bbus\b|pasaje|peaje|gasolina|vuelo|latam|sky airline/i], ["servicios", /claro|movistar|entel|bitel|\bluz\b|electro|sedapal|sedaloreto|\bagua\b|internet|netflix|spotify|youtube|recarga/i], ["vivienda", /alquiler|cuarto|departamento/i], ["salud", /farmacia|inkafarma|mifarma|botica|cl[ií]nica|hospital|laborator|dentista|consulta/i], ["familia", /mam[aá]|pap[aá]|hij[oa]|herman|familia/i], ["ropa", /saga|ripley|oechsle|zara|h&m|calzado|zapat|ropa|peluquer|barber/i], ["tecno", /hiraoka|coolbox|\befe\b|curacao|celular|xiaomi|samsung|apple store|electr[oó]nic/i], ["ocio", /cine|bar\b|cerveza|discoteca|concierto|juego|steam/i], ["educacion", /curso|universidad|colegio|libro|udemy|coursera|matr[ií]cula/i], ["deudas", /pr[eé]stamo|cuota|cr[eé]dito|deuda|tarjeta/i]];
function comercios() {
  const M = new Map(), t = Date.now();
  store.gastos.forEach(g => { const k = norm(g.comercio); if (!k || k === "gasto sin detalle") return; const x = M.get(k) || { k, n: 0, tot: 0, montos: {}, cat: {}, med: {}, nombre: g.comercio, ult: "", score: 0, fijo: 0 };
    x.n++; x.tot += pen(g); const m = r2(+g.monto || 0); if ((g.moneda || "PEN") === "PEN") x.montos[m] = (x.montos[m] || 0) + 1; x.cat[g.categoria] = (x.cat[g.categoria] || 0) + 1; x.med[g.medio] = (x.med[g.medio] || 0) + 1; if (g.fecha >= x.ult) { x.ult = g.fecha; x.nombre = g.comercio; } if (g.fijoRef) x.fijo++;
    x.score += Math.exp(-Math.max(0, (t - parse(g.fecha)) / 864e5) / 30); M.set(k, x); });
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0];
  return [...M.values()].map(x => { const [mm, c] = top(x.montos) || [0, 0]; return { ...x, cat: top(x.cat)[0], medio: top(x.med)[0], monto: c >= 2 && c / x.n >= .5 ? +mm : null }; }).sort((a, b) => b.score - a.score);
}
const frecuentes = (n = 6) => comercios().filter(x => x.n >= 2 && !x.fijo && !["vivienda", "deudas"].includes(x.cat)).slice(0, n);
function deducir(txt) { const k = norm(txt); if (k.length < 2) return null; const L = comercios(), x = L.find(c => c.k === k) || (k.length >= 4 && L.find(c => c.k.startsWith(k))); if (x) return { categoria: x.cat, medio: x.medio, visto: true }; const w = CATKW.find(([, re]) => re.test(txt)); return w ? { categoria: w[0] } : null; }
/* Pagos que aparecen en dos ciclos o más con monto parecido y todavía no son fijos */
function recurrentes() {
  const F = (cfg.fijos || []).map(f => norm(f.nombre)), M = new Map(); store.gastos.forEach(g => { const k = norm(g.comercio); if (!k || g.fijoRef || F.some(f => f && k.includes(f)) || pen(g) < 15) return; const c = ymd(cycleOf(parse(g.fecha)).s); (M.get(k) || M.set(k, []).get(k)).push({ c, m: pen(g), g }); });
  return [...M.values()].map(v => { const cs = new Set(v.map(x => x.c)), av = v.reduce((a, x) => a + x.m, 0) / v.length; return { nombre: v[v.length - 1].g.comercio, cat: v[v.length - 1].g.categoria, medio: v[v.length - 1].g.medio, ciclos: cs.size, n: v.length, monto: r2(av), dia: parse(v[v.length - 1].g.fecha).getDate(), estable: v.every(x => Math.abs(x.m - av) <= Math.max(3, av * .12)) }; }).filter(x => x.ciclos >= 2 && x.n <= x.ciclos + 1 && x.estable).sort((a, b) => b.monto - a.monto);
}
function duplicado(o, skip) { return store[o.tipo ? "ingresos" : "gastos"].find(g => g.id !== skip && g.fecha === o.fecha && Math.abs(pen(g) - pen(o)) < .01 && (norm(g.comercio) === norm(o.comercio) || (g.hora && o.hora && Math.abs(min(g.hora) - min(o.hora)) <= 3))); }
const min = h => { const [a, b] = h.split(":").map(Number); return a * 60 + b; };

/* ---------- texto rápido: "12.50 almuerzo yape ayer" ---------- */
function leerTexto(txt) {
  let t = " " + String(txt).trim() + " "; const o = { fecha: ymd(today()) };
  const quita = re => { const m = t.match(re); if (m) t = t.replace(m[0], " "); return m; };
  for (const [k, re] of [["yape", /\s(?:con |por |en )?yape\s/i], ["plin", /\s(?:con |por |en )?plin\s/i], ["efectivo", /\s(?:en |con )?efectivo\s/i], ["debito", /\s(?:con |en )?(?:tarjeta|d[eé]bito)\s/i], ["transferencia", /\s(?:por |con )?transferencia\s/i]]) if (quita(re)) { o.medio = k; break; }
  if (quita(/\s(?:antier|anteayer)\s/i)) o.fecha = ymd(addD(today(), -2)); else if (quita(/\sayer\s/i)) o.fecha = ymd(addD(today(), -1)); else quita(/\shoy\s/i);
  let m = quita(/\s(?:el |del )?(\d{1,2})[\/-](\d{1,2})\s/) || null; if (m) { const y = today().getFullYear(); let d = new Date(y, +m[2] - 1, +m[1]); if (d > today()) d = new Date(y - 1, +m[2] - 1, +m[1]); o.fecha = ymd(d); }
  else if ((m = quita(new RegExp("\\s(?:el |del )?(\\d{1,2})(?: de)? (" + MES.join("|") + ")[a-z]*\\s", "i")))) { const mi = MES.indexOf(m[2].toLowerCase()); let d = new Date(today().getFullYear(), mi, +m[1]); if (d > today()) d = new Date(d.getFullYear() - 1, mi, +m[1]); o.fecha = ymd(d); }
  m = quita(/\s(?:S\/\.?\s*|US?\$\s*)?(\d[\d.,]*)\s*(soles|sol|d[oó]lares|usd)?(?=\s)/i); if (m) { o.monto = num(m[1]); if (/US|\$|d[oó]l/i.test(m[0])) o.moneda = "USD"; }
  o.comercio = t.replace(/\s+/g, " ").trim().replace(/^(de|en|por|a|para)\s+/i, "").replace(/\s+(de|en|por|a|con)$/i, "").replace(/^./, c => c.toUpperCase());
  return o;
}

/* ---------- notificaciones de Yape y bancos (APK) ---------- */
function capParse(c) {
  const tx = `${c.title || ""} ${c.text || ""}`.replace(/\s+/g, " ").trim(), mm = tx.match(/(S\/\.?|S\.|PEN)\s*([\d][\d.,]*)/i) || tx.match(/(US\$|USD|\$)\s*([\d][\d.,]*)/i); if (!mm) return null;
  const monto = num(mm[2]); if (!(monto > 0)) return null;
  const ingreso = /te yape|recibiste|te envi|te pag|abono|dep[oó]sito|te transfiri|ingres[oó] a tu/i.test(tx) && !/yapeaste|pagaste|enviaste|consumo|compra/i.test(tx);
  const tn = tx.replace(mm[0], " "); // sin el monto: el punto de "1,250.00" cortaba la búsqueda del nombre
  const q = ingreso ? tn.match(/(?:\bde|desde)\s+([^.,:\n]{2,40}?)(?:\s+por|\s+el|\.|,|$)/i) : (tn.match(/(?:yapeaste|plineaste|pagaste|enviaste|transferiste)[^.]*?\ba\s+([^.,:\n]{2,40}?)(?:\s+por|\s+el|\.|,|$)/i) || tn.match(/\ben\s+([A-Z0-9][^.,:\n]{2,40}?)(?:\s+por|\s+el|\.|,|$)/));
  const quien = (q ? q[1] : c.title || "").trim(), medio = /yape/i.test(c.pkg || "") ? "yape" : /plin/i.test(tx) ? "plin" : "debito", d = new Date(+c.time || Date.now()), v = deducir(quien) || deducir(tx) || {};
  return { key: c.key, monto, moneda: mm[1].includes("$") || /usd/i.test(mm[1]) ? "USD" : "PEN", ingreso, quien, medio, cat: v.categoria || "otros", fecha: ymd(d), hora: pad(d.getHours()) + ":" + pad(d.getMinutes()), raw: tx };
}

/* ---------- metas, cierre y saldos ---------- */
function metaNecesario(m) { const falta = Math.max(0, (+m.objetivo || 0) - (+m.ahorrado || 0)); if (!m.fecha) return { falta, porCiclo: null }; const meses = Math.max(1, (parse(m.fecha) - today()) / (864e5 * 30.44)); return { falta, porCiclo: falta / meses, meses }; }
function gastoMensualProm() { const p = []; let r = addD(cycleOf(today()).s, -1); for (let i = 0; i < 3; i++) { const s = stats(r); if (s.spent) p.push(s.spent); r = addD(s.s, -1); } return p.length ? p.reduce((a, b) => a + b, 0) / p.length : (stats().gastable || 0); }
function resumenPrevio() { const p = stats(addD(cycleOf(today()).s, -1)); if (!p.spent && !p.varIn) return null; const pp = stats(addD(p.s, -1)); const cambios = CATS.map(([k]) => ({ k, a: p.byCat[k] || 0, b: pp.byCat[k] || 0 })).filter(x => x.a || x.b).map(x => ({ ...x, d: x.a - x.b })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)); return { p, pp, ingreso: p.fijo + p.varIn, ahorroReal: p.fijo + p.varIn - p.spent, cambios, tag: p.cic.id }; }
function conciliar(saldos) {
  const prev = cfg.conc, total = Object.values(saldos).reduce((a, b) => a + (+b || 0), 0); if (!prev) return { primero: true, total };
  const f0 = prev.fecha.slice(0, 10), d0 = parse(f0); let cobros = 0; for (let d = addD(d0, 1); d <= today(); d = addD(d, 1)) { const c = cycleOf(d); if (+c.s === +d && !c.real) cobros++; } /* los sueldos confirmados ya están en los ingresos */
  const nuevo = x => x.fecha > f0 || (x.fecha === f0 && (+x.creado || 0) > prev.ts), ing = sum(store.ingresos.filter(nuevo)) + cobros * (+cfg.fijo || 0), reg = sum(store.gastos.filter(nuevo)), real = prev.total + ing - total;
  return { primero: false, total, prev, cobros, ing, reg, real, dif: real - reg };
}
const sugTopes = c => { const g = (+c.fijo || 0) * (1 - (+c.ahorroPct || 0) / 100), t = {}; Object.entries(SUG).forEach(([k, p]) => t[k] = Math.round(g * p / 100 / 5) * 5); return t; };

/* ---------- análisis ---------- */
function ciclos(n = 6) { const out = []; let r = today(); for (let i = 0; i < n; i++) { const s = stats(r); out.unshift(s); r = addD(s.s, -1); } while (out.length > 1 && !out[0].spent) out.shift(); return out; }
function cuando(lista) { const M = Array.from({ length: 4 }, () => Array(7).fill(0)); lista.forEach(g => { if (!g.hora || g.fijoRef || FIJAS.includes(g.categoria)) return; const h = +g.hora.slice(0, 2), b = h < 5 ? 3 : h < 12 ? 0 : h < 18 ? 1 : 2, d = (parse(g.fecha).getDay() + 6) % 7; M[b][d] += pen(g); }); return M; }
/* Busca en todos los ciclos: para saber de qué mes es un pago */
function buscar(q) {
  const T = norm(q).split(" ").filter(Boolean); if (!T.length) return [];
  return [...store.gastos.map(g => ({ ...g, col: "gastos" })), ...store.ingresos.map(g => ({ ...g, col: "ingresos" }))].filter(x => { const d = parse(x.fecha), h = norm([x.comercio, x.nota, CATN[x.categoria], x.tipo, MEDN[x.medio], MESL[d.getMonth()], d.getFullYear(), fd(d), (+x.monto || 0).toFixed(2)].join(" ")); return T.every(w => h.includes(w)); }).sort(orden);
}
const orden = (a, b) => (b.fecha + (b.hora || "")).localeCompare(a.fecha + (a.hora || "")) || (b.creado || 0) - (a.creado || 0);

/* ---------- Plan: qué pasa con tu plata si pagas esto y compras aquello ----------
   Es una simulación aparte. Nada de aquí cambia los gastos registrados ni la plata libre. */
const TIPOP = { deuda: "Deuda", pago: "Pago", compra: "Compra", entra: "Me entra" };
const PRIO = { 1: "Obligatorio", 2: "Importante", 3: "Puede esperar" };
const MODOS = { equilibrio: "Equilibrado", todo: "Todo en su fecha", minimo: "Solo lo obligatorio" };
const masMeses = (d, k) => { const y = d.getFullYear(), m = d.getMonth() + k, n = new Date(y, m, 1); return new Date(n.getFullYear(), n.getMonth(), Math.min(d.getDate(), dim(n.getFullYear(), n.getMonth()))); };
const suma = v => { const p = String(v ?? "").split("+").map(num).filter(x => isFinite(x)); return p.length ? r2(p.reduce((a, b) => a + b, 0)) : NaN; };
const planNuevo = o => ({ id: "pl" + nid(), nombre: "Mi plan", saldo: null, saldoTs: Date.now(), reserva: +cfg.fijo ? Math.max(50, Math.round(cfg.fijo * .05 / 50) * 50) : 100, vivirC: null, vivirD: null, mes: mesAhora(), hz: null, modo: "equilibrio", items: [], creado: Date.now(), ...o });
/* Tres finales posibles: la víspera del próximo cobro y los dos cobros siguientes */
function horizontes() { const h = []; let r = today(); for (let i = 0; i < 3; i++) { const c = cycleOf(r); h.push(c.e); r = addD(c.e, 1); } return h; }
/* Gasto diario para vivir: lo que escribiste o, si no, tu promedio real de campo y de descanso */
function vivirDe(plan) { const R = ritmo(), v = k => plan[k] != null ? +plan[k] : R ? Math.round(k === "vivirC" ? R.campo : R.descanso) : 0; const c = cfg.regimen && cfg.campoCero ? 0 : v("vivirC"), d = v("vivirD"); return { c, d, auto: !!R && (plan.vivirD == null || (plan.vivirC == null && !(cfg.regimen && cfg.campoCero))), falta: !R && plan.vivirD == null && plan.vivirC == null, en: x => { const f = fase(x); return f && f.f === "campo" ? c : d; } }; }
/* Todo lo que hay que pagar hasta "fin": lo del plan, cuota por cuota, y tus gastos fijos pendientes */
function pagosPlan(plan, fin) {
  const t = today(), out = [], luego = [];
  for (const it of plan.items) { if (it.hecho || it.paso || it.pausa || it.tipo === "entra" || !(+it.monto > 0)) continue; const n = Math.max(1, +it.veces || 1);
    for (let k = +it.hechas || 0; k < n; k++) { const f = it.fecha ? masMeses(parse(it.fecha), k) : k ? masMeses(t, k) : null, p = { it, k, n, que: it.que, tipo: it.tipo, monto: k === (+it.hechas || 0) ? pendItem(it) : +it.monto, prio: +it.prio || 1, tea: +it.tea || 0, parte: !!it.parte, pide: f, venc: !!f && f < t }; if (f && f > fin) { luego.push(p); continue; } out.push(p); } }
  const nombres = plan.items.filter(i => i.tipo !== "entra" && !i.paso && !i.pausa).map(i => norm(i.que)).filter(Boolean);
  for (let r = t; r <= fin;) { const c = cycleOf(r); fijosCiclo(c.s).filter(f => !f.paid && f.due <= fin && !nombres.some(n => n.includes(norm(f.nombre)) || norm(f.nombre).includes(n))).forEach(f => out.push({ fijo: f, k: 0, n: 1, que: f.nombre, tipo: "pago", monto: f.monto, prio: 1, tea: 0, parte: false, pide: f.due, venc: f.due < t })); r = addD(c.e, 1); }
  /* pasajes para volver a casa: uno por cada salida de campo */
  if (+plan.pasaje > 0) salidas(t, fin).forEach(d => { if (!store.gastos.some(g => g.viaje && Math.abs(diff(parse(g.viaje), d)) <= 12)) out.push({ viaje: true, k: 0, n: 1, que: "Pasajes de retorno", tipo: "pago", monto: +plan.pasaje, prio: 1, tea: 0, parte: false, pide: d, venc: false }); });
  return { out, luego };
}
/* Días en que sales de campo, desde mañana */
const salidas = (t, fin) => { const L = []; for (let d = addD(t, 1); d <= fin; d = addD(d, 1)) { const f = fase(d); if (f && f.f === "descanso" && f.dia === 1) L.push(d); } return L; };
function entradasPlan(plan, fin) {
  const t = today(), E = []; if (+cfg.fijo > 0) for (let c = cycleOf(t); addD(c.e, 1) <= fin; c = cycleOf(addD(c.e, 1))) E.push({ d: addD(c.e, 1), que: "Sueldo", monto: r2(cfg.fijo * (1 - (+cfg.ahorroPct || 0) / 100)), sueldo: true });
  for (const it of plan.items) if (it.tipo === "entra" && !it.hecho && !it.paso && +it.monto > 0) { const n = Math.max(1, +it.veces || 1); for (let k = +it.hechas || 0; k < n; k++) { let d = it.fecha ? masMeses(parse(it.fecha), k) : masMeses(t, k); if (d < t) d = t; if (d <= fin) E.push({ d, que: it.que || "Ingreso", monto: +it.monto, it }); } }
  return E.sort((a, b) => a.d - b.d);
}
/* Motor del plan. "saldo[i]" es tu plata al final del día i.
   Equilibrado: primero lo obligatorio por fecha, después lo demás solo si ningún día futuro baja de la reserva. */
function simula(plan, modo, fin) {
  const t = today(), n = diff(t, fin) + 1, V = vivirDe(plan), E = entradasPlan(plan, fin), { out: P, luego } = pagosPlan(plan, fin), B = [], res = +plan.reserva || 0; let q = saldoHoy(plan) || 0, viv = 0;
  for (let i = 0; i < n; i++) { const d = addD(t, i), v = V.en(d); viv += v; q += E.filter(e => +e.d === +d).reduce((a, e) => a + e.monto, 0) - v; B.push(r2(q)); }
  const base = B.slice(), pasos = E.map(e => ({ tipo: "entra", d: e.d, que: e.que, monto: e.monto, it: e.it, sueldo: e.sueldo })), fuera = [];
  const idx = p => p.pide ? Math.max(0, diff(t, p.pide)) : 0, desde = i => { let m = Infinity; for (let j = n - 1; j >= i; j--) m = Math.min(m, B[j]); return m; };
  const pon = (p, i, m, x) => { for (let j = i; j < n; j++) B[j] = r2(B[j] - m); pasos.push({ ...p, d: addD(t, i), monto: r2(m), total: p.monto, tarde: p.pide ? Math.max(0, diff(p.venc ? t : p.pide, addD(t, i))) : 0, ...x }); };
  const cabe = (i, m, r) => { for (let j = i; j < n; j++) if (desde(j) >= r + m - .005) return j; return -1; };
  const peso = { deuda: 0, pago: 1, compra: 2 }, cola = P.slice().sort((a, b) => a.prio - b.prio || (a.prio === 1 ? idx(a) - idx(b) : 0) || peso[a.tipo] - peso[b.tipo] || b.tea - a.tea || idx(a) - idx(b) || a.monto - b.monto);
  for (const p of cola) {
    if (modo === "minimo" && p.prio !== 1) { fuera.push({ ...p, espera: true }); continue; }
    const i = idx(p); if (modo === "todo") { pon(p, i, p.monto); continue; }
    let j = cabe(i, p.monto, res), r = res; if (p.prio === 1 && j !== i) { const j0 = cabe(i, p.monto, 0); if (j0 >= 0 && (j < 0 || j0 < j)) { j = j0; r = 0; } }
    if (p.parte && j !== i) { let falta = p.monto, k = i, pz = 0; const piso = p.prio === 1 ? 0 : res, antes = B.slice(), np = pasos.length; while (falta > .5 && k < n && pz < 6) { const hay = Math.floor(Math.min(falta, desde(k) - piso)); if (hay >= Math.min(falta, Math.max(20, p.monto * .1))) { const m = Math.abs(falta - hay) < 1 ? falta : hay; pon(p, k, m, { pz: ++pz }); falta = r2(falta - m); } k++; } if (falta <= .5) { pasos.filter(x => x.it === p.it && x.k === p.k && x.pz).forEach(x => { x.partes = pz; }); continue; } if (pz && j < 0) { pasos.filter(x => x.it === p.it && x.k === p.k && x.pz).forEach(x => { x.partes = pz; }); fuera.push({ ...p, falta, resto: true }); continue; } antes.forEach((v, z) => { B[z] = v; }); pasos.length = np; }
    if (j >= 0) pon(p, j, p.monto, { justo: r === 0 && res > 0 }); else fuera.push({ ...p, falta: r2(p.monto + (p.prio === 1 ? 0 : res) - Math.max(...B.map((_, z) => z < i ? -Infinity : desde(z)))) });
  }
  const ord = { entra: 0 }; pasos.sort((a, b) => a.d - b.d || (ord[a.tipo] ?? 1) - (ord[b.tipo] ?? 1) || (a.prio || 0) - (b.prio || 0)); /* saldo después de cada paso; el último del día ya descuenta lo que gastas para vivir */
  for (let i = 0; i < pasos.length;) { let j = i; while (j < pasos.length && +pasos[j].d === +pasos[i].d) j++; let q1 = B[diff(t, pasos[i].d)] - pasos.slice(i, j).reduce((a, p) => a + (p.tipo === "entra" ? p.monto : -p.monto), 0); for (; i < j; i++) { q1 = r2(q1 + (pasos[i].tipo === "entra" ? pasos[i].monto : -pasos[i].monto)); pasos[i].queda = q1; } }
  let mi = 0; B.forEach((v, i) => { if (v < B[mi]) mi = i; }); const neg = B.findIndex(v => v < -.005), S1 = f => r2(pasos.filter(f).reduce((a, p) => a + p.monto, 0));
  return { modo, fin, B, base, pasos, fuera, luego, final: B[n - 1], min: B[mi], minD: addD(t, mi), falla: neg < 0 ? null : addD(t, neg), tarde: pasos.filter(p => p.tarde > 0 && p.prio === 1), entra: S1(p => p.tipo === "entra"), pagos: S1(p => (p.tipo === "deuda" || p.tipo === "pago") && !p.viaje && !(p.it && p.it.hogar)), viajes: S1(p => p.viaje), casa: S1(p => p.it && p.it.hogar), compras: S1(p => p.tipo === "compra"), vivir: r2(viv), sueldos: E.filter(e => e.sueldo), V };
}
/* Hasta cuándo mirar, si no lo elegiste: el primer cobro que cubre todas tus fechas y donde entra más de lo que quieres */
function finAuto(plan) { const H = horizontes(), t = today(), ult = plan.items.filter(i => !i.hecho && !i.paso && !i.pausa && !i.luego && i.fecha).reduce((m, i) => { const d = masMeses(parse(i.fecha), +i.hechas || 0); return d > m ? d : m; }, t); if (cycleOf(t).real && ult <= H[0]) return 0; let mejor = null; H.forEach((h, i) => { if (h < ult && i < 2) return; const s = simula(plan, "equilibrio", h), k = s.fuera.length + s.tarde.length; if (!mejor || k < mejor.k) mejor = { i, k }; }); return mejor ? mejor.i : 2; }
function verPlan(plan) { const H = horizontes(), hz = plan.hz != null ? plan.hz : finAuto(plan), fin = H[hz], S = {}; Object.keys(MODOS).forEach(m => { S[m] = simula(plan, m, fin); }); return { H, hz, fin, S, s: S[plan.modo] || S.equilibrio }; }
/* "Tienes hoy" se mueve solo: parte del saldo que escribiste y le aplica lo que registraste con fecha y hora posteriores */
function despuesDe(x, ts) { const d = new Date(+ts), f = ymd(d), h = pad(d.getHours()) + ":" + pad(d.getMinutes()); return x.fecha !== f ? x.fecha > f : x.hora && x.hora !== h ? x.hora > h : (+x.creado || 0) > +ts; }
function movSaldo(plan) {
  const ts = +plan.saldoTs || 0, f = x => despuesDe(x, ts), g = plan.demo ? 0 : sum(store.gastos.filter(f)), i = plan.demo ? 0 : sum(store.ingresos.filter(x => !x.yaEnSaldo && f(x))); let s = 0;
  plan.items.forEach(it => (it.pagos || []).forEach(p => { if (!p.g && (+p.ts || 0) > ts) s += it.tipo === "entra" ? -p.m : p.m; })); return { g: r2(g), i: r2(i), s: r2(s), n: r2(i - g - s) };
}
const saldoHoy = plan => plan.saldo == null ? null : r2(+plan.saldo + movSaldo(plan).n);

/* ---------- el plan se cumple: cada pago queda anotado con su fecha, su medio y su captura ----------
   it.hechas: cuotas completas · it.ab: lo abonado a la cuota abierta · it.pagos: historial [{ g, f, m, me, ts, k, c }] */
const pendItem = it => it.hecho || it.paso || it.pausa ? 0 : Math.max(0, r2(+it.monto - (+it.ab || 0)));
const completa = (it, m) => (+it.ab || 0) + m >= +it.monto - Math.max(.5, Math.min(5, +it.monto * .05)); /* un recibo que llega por unos soles menos también cuenta como pagado */
/* Si bajaste el monto de un pago hasta lo que ya abonaste, ese pago está hecho */
function sana(plan) {
  let toca = false; const items = plan.items.map(i => { const P = i.pagos || [], k = +i.hechas || 0; if (i.hecho || !P.length || !(+i.ab > 0) || !completa(i, 0)) return i; toca = true; const u = P.reduce((a, p, n) => p.k === k ? n : a, -1); return { ...i, ab: 0, hechas: k + 1, hecho: k + 1 >= Math.max(1, +i.veces || 1), pagos: P.map((p, n) => n === u ? { ...p, c: true } : p) }; }); return toca ? { ...plan, items } : plan;
}
function aplicaPago(plan, id, pago, cierra) {
  return { ...plan, items: plan.items.map(i => { if (i.id !== id) return i; const k = +i.hechas || 0, c = cierra ?? completa(i, pago.m), h = c ? k + 1 : k; return { ...i, pagos: [...(i.pagos || []), { ts: Date.now(), ...pago, m: r2(pago.m), k, ...(c ? { c: true } : {}) }], ab: c ? 0 : r2((+i.ab || 0) + pago.m), hechas: h, hecho: h >= Math.max(1, +i.veces || 1), visto: Date.now() }; }) };
}
function quitaPago(plan, ref) {
  return { ...plan, items: plan.items.map(i => { const P = i.pagos || [], x = P.find(p => (p.g || p.id) === ref); if (!x) return i; let R = P.filter(p => p !== x), h = +i.hechas || 0; if (x.k === h - 1) { h--; R = R.map(p => p.k === h && p.c ? { ...p, c: undefined } : p); } return { ...i, pagos: R, hechas: h, hecho: false, ab: r2(R.filter(p => p.k === h).reduce((a, p) => a + p.m, h ? 0 : +i.ab0 || 0)) }; }) };
}
/* ¿A qué pago del plan corresponde este gasto? Compara el monto con lo que falta y las palabras del nombre. */
const VACP = new Set("pago pagos del los las por para con cuota deuda mes abono yape plin transferencia operacion soles servicio servicios".split(" "));
const palabras = s => norm(s).replace(/[^a-z0-9ñ ]/g, " ").split(" ").filter(w => w.length > 2 && !VACP.has(w));
function casaPlan(o, plan, usados) {
  if (!plan) return []; const m = pen(o), T = palabras([o.comercio, o.nota].join(" ")), una = (a, b) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)));
  return plan.items.filter(i => i.tipo !== "entra" && pendItem(i) > 0 && !(usados && usados.has(i.id))).map(i => { const r = pendItem(i), d = Math.abs(m - r), M = !(m > 0) ? 0 : d <= Math.max(.5, r * .01) ? 3 : d <= Math.max(1, r * .05) ? 2 : m < r ? 0 : -1, n = palabras(i.que).filter(w => T.some(t => una(t, w))).length; return { i, r, M, n, p: M + Math.min(n, 2) * 2 }; }).filter(x => x.n || x.M >= 2).sort((a, b) => b.p - a.p || (a.i.prio || 1) - (b.i.prio || 1));
}
const mejorCasa = (o, plan, usados) => { const L = casaPlan(o, plan, usados); return L.length && L[0].p >= 3 && L[0].p > (L[1] ? L[1].p : 0) ? L[0].i : null; };
/* Gastos que ya registraste y que parecen un pago del plan sin marcar */
function sugierePlan(plan) {
  const no = new Set(plan.noG || []), desde = ymd(new Date(+plan.creado)); return store.gastos.filter(g => !g.plan && !g.fijoRef && !no.has(g.id) && (+g.creado || 0) > +plan.creado && g.fecha >= desde).sort(orden).map(g => ({ g, L: casaPlan(g, plan).filter(x => x.p >= 3 || (x.n && x.M >= 0)).slice(0, 3) })).filter(x => x.L.length);
}
/* Un mes en cifras: cuántos pagos van, cuánto pagaste, cuánto falta y con qué medio */
const cumplido = i => !!i.hecho || (+i.veces > 1 && (i.pagos || []).some(p => p.c));
function totalMes(plan) {
  const I = plan.items.filter(i => i.tipo !== "entra"), P = I.flatMap(i => (i.pagos || []).map(p => ({ ...p, it: i }))).concat(I.filter(i => i.hecho && !(i.pagos || []).length).map(i => ({ it: i, m: +i.monto, f: null, viejo: true }))), medios = {}; P.forEach(p => { const k = p.me || "otro"; medios[k] = r2((medios[k] || 0) + p.m); });
  const A = I.filter(i => !cumplido(i) && !i.paso && !i.pausa); return { n: I.filter(i => !i.paso && !(i.pausa && !cumplido(i))).length, hechos: I.filter(cumplido).length, pagado: r2(P.reduce((a, p) => a + p.m, 0)), falta: r2(A.reduce((a, i) => a + pendItem(i), 0)), faltan: A.length, P: P.sort((a, b) => (b.f || "").localeCompare(a.f || "") || (b.ts || 0) - (a.ts || 0)), medios: Object.entries(medios).sort((a, b) => b[1] - a[1]), sin: A, paso: I.filter(i => i.paso), pausa: I.filter(i => i.pausa && !i.paso && !cumplido(i)) };
}
/* ---------- alimentos de la casa: cuánto puedes dejar hoy y qué puede esperar para dejar más ----------
   Paga todo lo del plan en su fecha y busca el día con menos plata hasta el próximo cobro. Lo que sobra ese día es lo que puedes dejar. */
function paraCasa(plan, piso = 0) {
  const fin = horizontes()[0], base = { ...plan, items: plan.items.filter(i => !i.hogar) }, s = simula(base, "todo", fin), dd = diff(today(), fin) + 1, m = r2(s.min - piso); return { fin, dias: dd, semanas: Math.max(1, dd / 7), monto: Math.floor(m + .005), minD: s.minD, porSemana: Math.max(0, m) / Math.max(1, dd / 7) };
}
/* Pagos que pueden esperar: lo que marcaste como no obligatorio se deja para después; una deuda se parte en dos. Servicios, pensiones y alquiler no entran. */
function palancas(plan) {
  const fin = horizontes()[0], O = pagosPlan(plan, fin).out; return plan.items.filter(i => i.tipo !== "entra" && !i.hogar && O.some(x => x.it === i)).map(i => { const p = r2(O.filter(x => x.it === i).reduce((t, x) => t + x.monto, 0)); return i.tipo === "compra" || (+i.prio || 1) > 1 ? { id: i.id, que: i.que, acc: "pausa", libera: p, prio: +i.prio || 1, it: i } : i.tipo === "deuda" && (+i.veces || 1) === 1 && p >= 40 ? { id: i.id, que: i.que, acc: "mitad", libera: Math.floor(p / 2), prio: 1, it: i } : null; }).filter(Boolean).sort((a, b) => b.prio - a.prio || b.libera - a.libera);
}
function aplicaPalancas(plan, sel) {
  const S = new Map(sel.map(x => [x.id, x])), luego = ymd(addD(horizontes()[0], 1)), extra = []; const items = plan.items.map(i => { const x = S.get(i.id); if (!x) return i; if (x.acc === "pausa") return { ...i, pausa: true }; const { pagos, hechas, hecho, ab, visto, ...b } = i; extra.push({ ...b, id: i.id + "b", que: `${i.que}, saldo`, monto: x.libera, fecha: luego, luego: true, creado: Date.now() }); return { ...i, monto: r2(+i.monto - x.libera) }; }); return { ...plan, items: [...items, ...extra] };
}
/* Sin IA: primero lo que puede esperar, luego lo importante y al final partir deudas, solo hasta llegar a tu meta */
function eligePalancas(L, falta) { const out = []; let q = falta; for (const x of L) { if (falta != null && q <= 0) break; if (falta == null && x.acc === "mitad") continue; out.push(x); q -= x.libera; } if (falta != null) for (let i = out.length - 1; i >= 0; i--) if (q + out[i].libera <= 0) { q += out[i].libera; out.splice(i, 1); } return out; }
function dejaCasa(plan, monto) { const v = plan.items.find(i => i.hogar), m = r2(monto); if (!v) return m > 0 ? { ...plan, items: [...plan.items, { id: nid(), que: "Alimentos de la casa", tipo: "pago", prio: 1, veces: 1, fecha: "", monto: m, hogar: true, creado: Date.now() }] } : plan; const pg = r2((v.pagos || []).reduce((a, p) => a + p.m, 0)); return { ...plan, items: m > 0 || pg > 0 ? plan.items.map(i => i !== v ? i : { ...i, monto: r2(pg + m), ab: m > 0 ? pg : 0, hechas: m > 0 ? 0 : 1, hecho: !(m > 0), pagos: (i.pagos || []).map(p => ({ ...p, k: 0, c: undefined })) }) : plan.items.filter(i => i !== v) }; }
/* Planes por mes */
const mesDe = d => ymd(d).slice(0, 7), mesPlan = p => p.mes || mesDe(new Date(+p.creado || Date.now()));
const mesMas = (m, n) => { const [y, k] = m.split("-").map(Number); return mesDe(new Date(y, k - 1 + n, 1)); };
const nomMes = m => { const [y, k] = m.split("-").map(Number); return `${MESL[k - 1]} ${y}`; }, mayus = t => t.replace(/^./, c => c.toUpperCase());
const nomPlan = p => /^(Mi plan|Plan \d+)?$/.test(p.nombre || "") ? mayus(nomMes(mesPlan(p))) : p.nombre;
const planesOrd = () => [...store.planes].sort((a, b) => mesPlan(a).localeCompare(mesPlan(b)) || (+a.creado || 0) - (+b.creado || 0));
/* El mes trabajado que paga este ciclo: si cobras a fin de mes o en los primeros días del siguiente, es el mismo sueldo */
const mesCiclo = c => { const n = nominal(c.k); return (+cfg.diaCobro || 1) <= 15 ? mesMas(mesDe(n), -1) : mesDe(n); };
const mesAhora = () => { const c = cycleOf(today()); return c.real ? mesCiclo(c) : mesDe(today()); };
const mesNuevo = () => { const L = planesOrd(), h = mesAhora(), u = L.length ? mesMas(mesPlan(L[L.length - 1]), 1) : h; return u > h ? u : h; };
/* Lo que pasa al mes siguiente: lo pendiente, las cuotas que siguen y los pagos que se repiten */
function itemsSiguiente(plan) {
  return plan.items.filter(i => !i.paso && !i.hogar).map(i => { const n = Math.max(1, +i.veces || 1), h = +i.hechas || 0, { pagos, hecho, hechas, visto, ab, pausa, luego, ...b } = i, f = i.fecha ? parse(i.fecha) : null;
    if (i.hecho) { const rep = n === 1 && i.tipo === "pago"; return { de: i.id, it: { ...b, veces: 1, fecha: f ? ymd(masMeses(f, h || 1)) : "" }, si: rep, por: rep ? "Se repite cada mes" : "Ya lo terminaste" }; }
    return { de: i.id, mueve: true, it: { ...b, veces: n - h, ...(+ab > 0 ? n - h > 1 ? { ab: +ab, ab0: +ab } : { monto: Math.max(0, r2(+i.monto - +ab)) } : {}), fecha: f ? ymd(masMeses(f, h)) : "" }, si: true, por: pausa ? "Lo dejaste para después" : n > 1 && h ? `Cuota ${h + 1} de ${n}` : i.tipo === "entra" ? "Todavía no te entra" : +ab > 0 ? "Quedó una parte" : "Quedó pendiente" }; });
}

/* "Tengo 1,800. El 5 pago 600 del préstamo, debo 350 a mi hermano y quiero zapatillas de 250" → plan, sin IA */
function fechaFutura(t) {
  const h = today(), fut = (y, m, d) => { let x = new Date(y, m, Math.min(d, dim(y, m))); if (x < h) x = masMeses(x, 12); return x; }; let m;
  if ((m = t.match(/\bpasado ma[ñn]ana\b/i))) return [addD(h, 2), m[0]]; if ((m = t.match(/\bma[ñn]ana\b/i))) return [addD(h, 1), m[0]]; if ((m = t.match(/\bhoy\b/i))) return [h, m[0]];
  if ((m = t.match(/\b(?:(?:para |antes d)?(?:el |del )(?:d[ií]a )?)?(\d{1,2})[\/-](\d{1,2})\b/)) && +m[2] >= 1 && +m[2] <= 12 && +m[1] <= 31) return [fut(h.getFullYear(), +m[2] - 1, +m[1]), m[0]];
  if ((m = t.match(new RegExp("\\b(?:(?:para |antes d)?(?:el |del )(?:d[ií]a )?)?(\\d{1,2})(?: de)? (" + MES.join("|") + ")[a-z]*\\b", "i")))) return [fut(h.getFullYear(), MES.indexOf(m[2].toLowerCase().slice(0, 3)), +m[1]), m[0]];
  if ((m = t.match(/\b(?:a |para )?(?:fin|fines) de mes\b/i))) return [new Date(h.getFullYear(), h.getMonth() + 1, 0), m[0]];
  if ((m = t.match(/\b(?:para |antes d)?(?:el |del )(?:d[ií]a )?(\d{1,2})\b(?!\s*(?:soles|sol\b|cuotas|%|[.,]\d))/i)) && +m[1] >= 1 && +m[1] <= 31) { let x = new Date(h.getFullYear(), h.getMonth(), Math.min(+m[1], dim(h.getFullYear(), h.getMonth()))); if (x < h) x = masMeses(new Date(h.getFullYear(), h.getMonth(), 1), 1), x = new Date(x.getFullYear(), x.getMonth(), Math.min(+m[1], dim(x.getFullYear(), x.getMonth()))); return [x, m[0]]; }
  if ((m = t.match(/\b(?:el |este )?(domingo|lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado)\b/i))) { const k = DIA.findIndex(x => norm(x) === norm(m[1])), n = (k - h.getDay() + 7) % 7 || 7; return [addD(h, n), m[0]]; } return null;
}
function leerPlan(txt) {
  const o = { saldo: null, vivir: null, items: [] }, NUM = /(?:S\/\.?\s*|US?\$\s*)?\d[\d.,]*\d|\d/, tiene = s => NUM.test(s); let ctxT = null;
  const seg = String(txt).replace(/\r/g, "").split(/\n|;|\.(?=\s|$)|,(?!\d)/).flatMap(s => { const p = s.split(/\s(?:y|e|adem[áa]s|tambi[ée]n)\s/i), sinF = x => { const f = fechaFutura(x); return f ? x.replace(f[1], " ") : x; }; return p.length > 1 && p.every(x => tiene(sinF(x))) ? p : [s]; }).map(s => s.trim()).filter(Boolean);
  for (const s0 of seg) {
    let s = " " + s0 + " ", m; if ((m = s.match(/(\d[\d.,]*)\s*(?:soles\s*)?(?:al|por|cada) d[ií]a|(\d[\d.,]*)\s*(?:soles\s*)?diari[oa]s?/i))) { o.vivir = num(m[1] || m[2]); continue; }
    const esT = /\b(tengo|tenemos|cuento con|me quedan?|hay|saldo|dispongo)\b/i.test(s) && !/\btengo (que|una? deuda|deudas?)\b/i.test(s); if (esT || (ctxT === "tengo" && /^\s*(?:S\/\.?\s*)?\d[\d.,]*\s*(?:soles)?\s*(?:en |de )?(?:el |la )?(yape|plin|efectivo|banco|bcp|cuenta|ahorros?|tarjeta)?\s*$/i.test(s))) { const ns = (s.match(/\d[\d.,]*/g) || []).map(num).filter(x => x > 0); if (ns.length) { o.saldo = r2((o.saldo || 0) + ns.reduce((a, b) => a + b, 0)); ctxT = "tengo"; continue; } }
    const it = { tipo: "pago", que: "", monto: 0, fecha: "", prio: 1, veces: 1 }; if ((m = s.match(/(?:en |por |faltan |son )?(\d{1,2})\s*(?:cuotas|meses|pagos)/i))) { it.veces = Math.min(60, +m[1]); s = s.replace(m[0], " "); }
    const f = fechaFutura(s); if (f) { it.fecha = ymd(f[0]); s = s.replace(f[1], " "); } m = s.match(/(?:S\/\.?\s*|US?\$\s*)?(\d[\d.,]*)\s*(?:soles|sol\b|lucas)?/i); if (!m || !(num(m[1]) > 0)) { ctxT = null; continue; } it.monto = r2(num(m[1]));
    it.tipo = /\bme (pagan|deben|debe|entra|entran|depositan?|devuelven?|van a pagar)\b|\b(cobro|cobrar[ée]?|recibo|recibir[ée]?|bono|gratificaci[óo]n|sobretiempo|cts)\b/i.test(s) ? "entra" : /\b(debo|deuda|pr[ée]stamo|cuotas?|tarjeta|cr[ée]dito|letra)\b/i.test(s0) ? "deuda" : /\b(comprar|compro|quiero|regalos?|necesito|zapat|celular|ropa)/i.test(s) ? "compra" : "pago"; if (it.tipo === "compra") it.prio = /necesito|urgente/i.test(s) ? 2 : 3;
    it.que = s.replace(m[0], " ").replace(/\b(me (pagan|deben|debe|entran?|depositan?|devuelven?|van a pagar)|debo|tengo que|hay que|quiero|necesito|comprar(?:me)?|compro|pagar|pago|cuesta[n]?|vale[n]?|unos|unas|soles|además|también)\b/gi, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:de|del|a|al|en|por|para|el|la|los|las|y|con|una?)\s+)+/i, "").replace(/(?:\s+(?:de|del|a|al|en|por|para|el|la|y|con|es|son))+$/i, "").replace(/^./, c => c.toUpperCase()).slice(0, 60) || TIPOP[it.tipo]; o.items.push(it); ctxT = null;
  } return o;
}
/* Plan en uso: el último que abriste, igual en todos tus celulares */
const planEnUso = () => store.planes.reduce((m, p) => !m || (+p.uso || +p.creado || 0) > (+m.uso || +m.creado || 0) ? p : m, null);
const proximaFecha = it => it.fecha && !it.hecho && !it.paso && !it.pausa ? masMeses(parse(it.fecha), +it.hechas || 0) : null;
