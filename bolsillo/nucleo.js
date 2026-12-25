/* Bolsillo · núcleo: fechas, dinero, ciclo, proyección y lectura de textos. Sin pantalla ni red: se prueba solo. */
"use strict";
const APP_VERSION = "2.0.0";
const CATS = [["comida", "Comida y mercado"], ["delivery", "Delivery y restaurantes"], ["transporte", "Transporte"], ["servicios", "Servicios"], ["vivienda", "Vivienda"], ["salud", "Salud"], ["familia", "Familia"], ["tecno", "Tecnología"], ["ocio", "Ocio y salidas"], ["ropa", "Ropa y cuidado"], ["educacion", "Educación"], ["deudas", "Deudas y préstamos"], ["otros", "Otros"]];
const CATN = Object.fromEntries(CATS);
const CATC = { comida: "Comida", delivery: "Delivery", transporte: "Transporte", servicios: "Servicios", vivienda: "Vivienda", salud: "Salud", familia: "Familia", tecno: "Tecnología", ocio: "Ocio", ropa: "Ropa", educacion: "Educación", deudas: "Deudas", otros: "Otros" };
const SUG = { comida: 22, delivery: 7, transporte: 7, servicios: 9, vivienda: 20, salud: 4, familia: 8, tecno: 4, ocio: 6, ropa: 3, educacion: 3, deudas: 5, otros: 2 };
const FIJAS = ["vivienda", "servicios", "deudas"], NOIMP = ["vivienda", "servicios", "deudas", "salud", "educacion"];
const MEDIOS = [["yape", "Yape"], ["plin", "Plin"], ["debito", "Débito"], ["efectivo", "Efectivo"], ["transferencia", "Transferencia"], ["otro", "Otro"]];
const MEDN = Object.fromEntries(MEDIOS);
const TIPOS_ING = ["Bono", "Sobretiempo", "Reintegro o devolución", "Trabajo extra o venta", "Otro"];
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"];
const MESL = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];
const DIA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DEF = { fijo: 0, diaCobro: 1, ahorroPct: 20, varAhorro: true, tc: 3.75, topes: {}, hormiga: 15, hormigaPct: 5, impulso: 150, nocheDesde: 22, regimen: true, refCampo: "2026-10-07", diasCampo: 21, diasDesc: 21, contexto: "", evitado: 0, prov: "anthropic", keys: {}, models: {}, modelsX: {}, lists: {}, iaVia: "auto", fijos: [] };

let cfg = { ...DEF };
const store = { gastos: [], ingresos: [], espera: [], metas: [] };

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
const S = n => oculto ? "S/ •••" : (n < 0 ? "-" : "") + "S/ " + NF2.format(Math.abs(n || 0));
const S0 = n => { if (oculto) return "S/ •••"; const r = Math.round(Math.abs(n || 0)); return (n < 0 && r ? "-" : "") + "S/ " + NF0.format(r); };
const pen = x => (+x.monto || 0) * (x.moneda === "USD" ? (+cfg.tc || 3.75) : 1);
const sum = a => a.reduce((t, x) => t + pen(x), 0);
const r2 = n => Math.round(n * 100) / 100;
const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clean = o => JSON.parse(JSON.stringify(o));
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

/* ---------- ciclo y rotación ---------- */
function cycleOf(d) {
  const pd = Math.min(31, Math.max(1, +cfg.diaCobro || 1)); let y = d.getFullYear(), m = d.getMonth(), s = new Date(y, m, Math.min(pd, dim(y, m)));
  if (s > d) { m--; if (m < 0) { m = 11; y--; } s = new Date(y, m, Math.min(pd, dim(y, m))); }
  let ny = s.getFullYear(), nm = s.getMonth() + 1; if (nm > 11) { nm = 0; ny++; }
  return { s, e: addD(new Date(ny, nm, Math.min(pd, dim(ny, nm))), -1) };
}
function fase(d) {
  if (!cfg.regimen || !cfg.refCampo) return null;
  const C = +cfg.diasCampo || 21, D = +cfg.diasDesc || 21, T = C + D; let k = diff(parse(cfg.refCampo), d) % T; if (k < 0) k += T;
  return k < C ? { f: "campo", dia: k + 1, de: C, fin: addD(d, C - k - 1) } : { f: "descanso", dia: k - C + 1, de: D, fin: addD(d, T - k - 1) };
}
const night = h => { if (!h) return false; const x = +h.split(":")[0]; return x >= (+cfg.nocheDesde || 22) || x < 5; };
function isImpulse(g) { if (g.fijoRef || NOIMP.includes(g.categoria) || pen(g) < (+cfg.impulso || 150)) return false; return night(g.hora) || fase(parse(g.fecha))?.f === "descanso"; }
const inR = (x, s, e) => { const d = parse(x.fecha); return d >= s && d <= e; };

/* ---------- gastos fijos ---------- */
function dueIn(f, s, e) { const dd = Math.min(31, Math.max(1, +f.dia || 1)); for (const b of [s, e]) { const d = new Date(b.getFullYear(), b.getMonth(), Math.min(dd, dim(b.getFullYear(), b.getMonth()))); if (d >= s && d <= e) return d; } return null; }
function fijosCiclo(ref) {
  const { s, e } = cycleOf(ref || today()), usados = new Set(), enC = store.gastos.filter(g => inR(g, s, e));
  return (cfg.fijos || []).filter(f => +f.monto > 0).map(f => {
    const due = dueIn(f, s, e), tag = f.id + "@" + ymd(s), n = norm(f.nombre);
    const g = store.gastos.find(x => x.fijoRef === tag) || enC.find(x => !x.fijoRef && !usados.has(x.id) && n && norm(x.comercio).includes(n) && Math.abs(pen(x) - f.monto) < 1);
    if (g) usados.add(g.id);
    return { ...f, monto: +f.monto, due, tag, paid: !!g, gid: g && g.id, real: g ? pen(g) : +f.monto };
  }).filter(f => f.due).sort((a, b) => a.due - b.due);
}

/* ---------- ritmo de gasto ---------- */
const ultimoRegistro = () => { const h = ymd(today()); return store.gastos.reduce((m, g) => g.fecha > m && g.fecha <= h ? g.fecha : m, ""); };
/* Días completos sin registrar nada. Con 3 o más, esos días no cuentan como "gasto cero" en el promedio. */
function hueco() { const u = ultimoRegistro(); return u ? Math.max(0, diff(parse(u), today())) : 0; }
function ritmo() {
  const t = today(), from = addD(t, -84), u = ultimoRegistro(); if (!u) return null;
  let st = parse(store.gastos.reduce((m, g) => g.fecha < m ? g.fecha : m, "9999")); if (st < from) st = from;
  const fin = hueco() >= 3 ? addD(parse(u), 1) : t, n = diff(st, fin); if (n < 5) return null;
  const acc = { campo: [0, 0], descanso: [0, 0] }; let tot = 0;
  for (let d = st; d < fin; d = addD(d, 1)) { const f = fase(d); if (f) acc[f.f][1]++; }
  store.gastos.forEach(g => { if (g.fijoRef || FIJAS.includes(g.categoria)) return; const d = parse(g.fecha); if (d < st || d >= fin) return; const f = fase(d), m = pen(g); if (f) acc[f.f][0] += m; tot += m; });
  const all = tot / n, r = k => acc[k][1] >= 4 ? acc[k][0] / acc[k][1] : all;
  return { campo: r("campo"), descanso: r("descanso"), todo: all, n, medido: { campo: acc.campo[1] >= 4, descanso: acc.descanso[1] >= 4 }, en: d => { const f = fase(d); return f ? r(f.f) : all; } };
}

/* ---------- estado del ciclo ---------- */
function stats(ref, extra, skip) {
  const { s, e } = cycleOf(ref || today()), t = today(), cur = t >= s && t <= e;
  const list = store.gastos.filter(g => g.id !== skip && inR(g, s, e)); if (extra) list.push(extra);
  const spent = sum(list), varIn = sum(store.ingresos.filter(i => inR(i, s, e)));
  const fijo = +cfg.fijo || 0, ahorro = fijo * (+cfg.ahorroPct || 0) / 100, gastable = fijo - ahorro + (cfg.varAhorro ? 0 : varIn);
  const byCat = {}; list.forEach(g => byCat[g.categoria] = (byCat[g.categoria] || 0) + pen(g));
  const fx = fijosCiclo(s), pend = fx.filter(f => !f.paid), porPagar = pend.reduce((a, f) => a + f.monto, 0);
  const left = gastable - spent, libre = left - (cur ? porPagar : 0), restDays = cur ? diff(t, e) + 1 : 0;
  const R = cur ? ritmo() : null; let q = libre, agota = null; const hu = cur ? hueco() : 0;
  if (R) { if (hu >= 3) for (let d = addD(parse(ultimoRegistro()), 1); d < t; d = addD(d, 1)) if (d >= s) q -= R.en(d); for (let d = addD(t, 1); d <= e; d = addD(d, 1)) { q -= R.en(d); if (q < 0 && !agota) agota = d; } if (libre < 0) agota = t; }
  const hormigas = list.filter(g => pen(g) < (+cfg.hormiga || 15) && !FIJAS.includes(g.categoria) && !g.fijoRef);
  return { s, e, list, spent, varIn, fijo, ahorro, gastable, byCat, cur, fx, pend, porPagar, left, libre, restDays, diario: restDays ? libre / restDays : 0, R, cierre: R ? q : null, agota, hueco: hu, hormigas, impuls: list.filter(isImpulse) };
}
/* Cuánto queda libre al final de cada día del ciclo; después de hoy, la proyección. */
function serie(st) {
  const t = today(), pagos = new Set(st.fx.filter(f => f.gid).map(f => f.gid)), base = st.gastable - st.fx.reduce((a, f) => a + f.real, 0), out = []; let q = base;
  const porDia = {}; st.list.forEach(g => { if (!pagos.has(g.id)) porDia[g.fecha] = (porDia[g.fecha] || 0) + pen(g); });
  for (let d = st.s; d <= st.e; d = addD(d, 1)) { const fut = d > t; if (fut && !st.R) break; const g = porDia[ymd(d)] || 0; q -= fut ? Math.max(g, st.R.en(d)) : g; out.push({ d, q, g, fut }); }
  return { base, pts: out };
}
function presFase(st) {
  const f = fase(today()); if (!f || !st.cur || !st.fijo) return null; const R = st.R, ratio = R && R.medido.campo && R.medido.descanso && R.descanso > 0 ? Math.min(1, R.campo / R.descanso) : .4;
  let Dd = 0, Dc = 0; for (let d = today(); d <= st.e; d = addD(d, 1)) { const x = fase(d); x && x.f === "descanso" ? Dd++ : Dc++; }
  const u = Math.max(st.libre, 0) / Math.max(1, Dd + Dc * ratio); return { f, Dd, Dc, porDiaD: u, porDiaC: u * ratio, hoy: f.f === "descanso" ? u : u * ratio, paraDescanso: u * Dd };
}

/* Lo que puedes gastar hoy: distinto en campo y en descanso. Es la misma cifra en toda la app. */
const porDiaHoy = st => { const p = presFase(st); return Math.max(0, p ? p.hoy : st.diario); };

/* ---------- alertas: cada una dice qué pasa y qué hacer ---------- */
function alerts(st) {
  const a = [], c = cfg; if (!(+c.fijo)) return [];
  if (st.hueco >= 3) a.push({ n: "ambar", t: `Llevas ${st.hueco} días sin registrar`, d: `El último gasto es del ${fd(parse(ultimoRegistro()))}. Lo que pagaste después no está descontado.`, a: ["Ponte al día", "alDia"] });
  if (st.cur) {
    if (st.libre < 0) a.push({ n: "rojo", t: `Te pasaste ${S0(-st.libre)}`, d: st.porPagar ? `Ya cuento ${S0(st.porPagar)} de gastos fijos por pagar. Congela Ocio, Delivery y Tecnología hasta el ${fd(st.e)}.` : `Estás usando tu ahorro del ciclo. Congela Ocio, Delivery y Tecnología hasta el ${fd(st.e)}.` });
    else if (st.agota) a.push({ n: "rojo", t: `A este ritmo te quedas sin plata el ${fd(st.agota)}`, d: `Te faltarían ${S0(-st.cierre)} para llegar al cobro. Baja a ${S0(porDiaHoy(st))} por día.` });
    else if (st.cierre != null && st.cierre < st.gastable * .08) a.push({ n: "ambar", t: "Vas justo", d: `Cerrarías con ${S0(st.cierre)} de margen. Un gasto grande te saca del presupuesto.` });
    st.pend.filter(x => diff(today(), x.due) <= 3).forEach(x => { const dd = diff(today(), x.due); a.push({ n: dd < 0 ? "rojo" : "ambar", t: `${x.nombre} ${dd < 0 ? "está vencido" : dd === 0 ? "vence hoy" : dd === 1 ? "vence mañana" : `vence en ${dias(dd)}`}`, d: `${S0(x.monto)}, con fecha ${fd(x.due)}.`, a: ["Ya lo pagué", "fijo:" + x.id] }); });
  }
  const topes = CATS.map(([k, n]) => { const tp = +(c.topes[k] || 0), sp = st.byCat[k] || 0; return { k, n, tp, sp, p: tp ? sp / tp : 0 }; }).filter(x => x.p >= .8).sort((x, y) => y.p - x.p);
  topes.forEach(x => { if (x.p > 1.005) a.push({ n: "rojo", t: `${CATC[x.k]}: pasaste el tope`, d: `${S0(x.sp)} de ${S0(x.tp)}, ${Math.round(x.p * 100)} %.`, a: ["Ver gastos", "cat:" + x.k] }); else if (x.p < .995 && !FIJAS.includes(x.k)) a.push({ n: "ambar", t: `${CATC[x.k]} va en ${Math.round(x.p * 100)} % del tope`, d: `Te quedan ${S0(x.tp - x.sp)} hasta el ${fd(st.e)}.`, a: ["Ver gastos", "cat:" + x.k] }); });
  const hs = sum(st.hormigas);
  if (st.hormigas.length >= 3 && hs >= c.fijo * (+c.hormigaPct || 5) / 100) a.push({ n: "ambar", t: `${st.hormigas.length} compras chicas suman ${S0(hs)}`, d: `Repetido todo el año son ${S0(hs * 12)}.`, a: ["Ver cuáles", "hormiga"] });
  if (st.impuls.length) a.push({ n: "ambar", t: `${st.impuls.length} compra${st.impuls.length > 1 ? "s" : ""} con pinta de impulso`, d: st.impuls.slice(-3).map(g => `${g.comercio || CATN[g.categoria]} ${S0(pen(g))}`).join(", ") + "." });
  const due = store.espera.filter(x => Date.now() - x.creado >= 48 * 36e5);
  if (due.length) a.push({ n: "info", t: due.length > 1 ? `Decide ${due.length} compras en espera` : `¿Todavía quieres ${due[0].que}?`, d: "Ya pasaron 48 horas desde que lo anotaste.", a: ["Decidir", "comprar"] });
  if (st.cur && !(c.fijos || []).length) a.push({ n: "info", t: "Agrega tus gastos fijos", d: "Alquiler, internet, cuotas. Sin ellos, la plata libre sale más alta de lo real.", a: ["Agregar", "fijos"] });
  const o = { rojo: 0, ambar: 1, info: 2 }; return a.sort((x, y) => o[x.n] - o[y.n]);
}

/* ---------- ¿cómo pega este gasto? ---------- */
function evaluar(g, skip) {
  const st0 = stats(today(), null, skip), m = pen(g), r = []; let lvl = 0; const up = n => lvl = Math.max(lvl, n), tp = +(cfg.topes[g.categoria] || 0);
  if (tp) { const af = (st0.byCat[g.categoria] || 0) + m, p = af / tp; if (p > 1.005) { up(2); r.push(`Pasas tu tope de ${CATC[g.categoria]}: ${S0(af)} de ${S0(tp)}.`); } else if (p >= .8) { up(1); r.push(`Llegas al ${Math.round(p * 100)} % del tope de ${CATC[g.categoria]}.`); } }
  const inCur = parse(g.fecha) >= st0.s && parse(g.fecha) <= st0.e;
  if (+cfg.fijo > 0 && st0.cur && inCur) {
    if (m > Math.max(st0.libre, 0)) { up(2); r.push(`Cuesta más de lo que te queda libre (${S0(Math.max(st0.libre, 0))}).`); }
    else if (m > st0.libre * .25) { up(1); r.push(`Se lleva el ${Math.round(m / st0.libre * 100)} % de lo que te queda hasta el ${fd(st0.e)}.`); }
    if (st0.restDays && st0.libre > 0) { const h = porDiaHoy(st0); r.push(`Para hoy pasas de ${S0(h)} por día a ${S0(Math.max(0, h * (st0.libre - m) / st0.libre))}.`); }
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
function resumenPrevio() { const p = stats(addD(cycleOf(today()).s, -1)); if (!p.spent && !p.varIn) return null; const pp = stats(addD(p.s, -1)); const cambios = CATS.map(([k]) => ({ k, a: p.byCat[k] || 0, b: pp.byCat[k] || 0 })).filter(x => x.a || x.b).map(x => ({ ...x, d: x.a - x.b })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)); return { p, pp, ingreso: p.fijo + p.varIn, ahorroReal: p.fijo + p.varIn - p.spent, cambios, tag: ymd(p.s) }; }
function conciliar(saldos) {
  const prev = cfg.conc, total = Object.values(saldos).reduce((a, b) => a + (+b || 0), 0); if (!prev) return { primero: true, total };
  const f0 = prev.fecha.slice(0, 10), d0 = parse(f0); let cobros = 0; for (let d = addD(d0, 1); d <= today(); d = addD(d, 1)) if (+cycleOf(d).s === +d) cobros++;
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
