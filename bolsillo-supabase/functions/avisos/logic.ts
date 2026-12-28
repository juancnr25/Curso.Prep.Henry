// Lógica de avisos de Bolsillo (misma regla que la app 2.5). Fechas en hora de Lima.
// deno-lint-ignore-file no-explicit-any
export type Cfg = any; export type Item = any;
export const DAY = 864e5;
export const limaHoy = (now = Date.now()) => { const d = new Date(now - 5 * 3600e3); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); };
export const limaHora = (now = Date.now()) => new Date(now - 5 * 3600e3).getUTCHours();
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const P = (s: string) => new Date(String(s).slice(0, 10) + "T00:00:00Z");
export const addD = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
export const dim = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
export const diff = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY);
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"];
export const fd = (d: Date) => d.getUTCDate() + " " + MES[d.getUTCMonth()];
export const S0 = (n: number) => (n < 0 ? "-" : "") + "S/ " + Math.round(Math.abs(n || 0)).toLocaleString("es-PE");
export const pen = (x: Item, c: Cfg) => (+x.monto || 0) * (x.moneda === "USD" ? (+c.tc || 3.75) : 1);
const NOIMP = ["vivienda", "servicios", "deudas", "salud", "educacion"];
export const CATN: Record<string, string> = { comida: "Comida", delivery: "Delivery", transporte: "Transporte", servicios: "Servicios", vivienda: "Vivienda", salud: "Salud", familia: "Familia", tecno: "Tecnología", ocio: "Ocio", ropa: "Ropa", educacion: "Educación", deudas: "Deudas", otros: "Otros" };
const norm = (s: unknown) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

/* El sueldo llega cuando llega: el ciclo empieza el día en que te pagaron (ingresos de tipo "Sueldo", en c._ing),
   en la fecha que esperas (c.prox) o en el día de cobro aproximado. Mismo cálculo que nucleo.js. */
const kMes = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
const nominal = (k: number, c: Cfg) => { const pd = Math.min(31, Math.max(1, +c.diaCobro || 1)), y = Math.floor(k / 12), m = k - y * 12; return new Date(Date.UTC(y, m, Math.min(pd, dim(y, m)))); };
const kCerca = (d: Date, c: Cfg) => { const k = kMes(d); return [k, k - 1, k + 1].reduce((b, x) => Math.abs(diff(nominal(x, c), d)) < Math.abs(diff(nominal(b, c), d)) ? x : b); };
const tagDe = (d: Date, c: Cfg) => { let k = kMes(d); if (nominal(k, c) > d) k--; return ymd(nominal(k, c)); };
type Cobro = { f: Date; m: number; real: boolean; h: string };
function cobros(c: Cfg) {
  const M = new Map<number, Cobro>();
  for (const i of (c._ing || []) as Item[]) {
    if (i.tipo !== "Sueldo" || !i.fecha) continue;
    const d = P(i.fecha), k = i.ck ?? kCerca(d, c), x = M.get(k), h = i.desde || "";
    if (!x) M.set(k, { f: d, m: pen(i, c), real: true, h }); else { x.m += pen(i, c); if (d < x.f) { x.f = d; x.h = h; } }
  }
  const p = c.prox; if (p && p.f && !M.has(p.k)) M.set(p.k, { f: P(p.f), m: 0, real: false, h: "" });
  return M;
}
export function cycleOf(d: Date, c: Cfg) {
  const M = cobros(c), ini = (k: number) => M.get(k)?.f || nominal(k, c);
  let k = kMes(d) + 2; while (ini(k) > d) k--;
  const s = ini(k); let j = k + 1; while (ini(j) <= s) j++;
  const x = M.get(k), real = !!x?.real;
  return { s, e: addD(ini(j), -1), k, real, m: real ? x!.m : null, h: real ? x!.h : "", hs: M.get(j)?.h || "" };
}
const enCiclo = (x: Item, c: ReturnType<typeof cycleOf>) => { const d = P(x.fecha); return +d === +c.s ? !(c.h && x.hora && x.hora < c.h) : +d === +addD(c.e, 1) ? !!(c.hs && x.hora && x.hora < c.hs) : d > c.s && d <= c.e; };
/* Rotación con las fechas reales que anotaste (c.turnos); después de la última siguen los días del régimen. */
export function fase(d: Date, c: Cfg) {
  if (!c.regimen || !c.refCampo) return null;
  const C = +c.diasCampo || 21, D = +c.diasDesc || 21, T = C + D;
  const A = ((c.turnos || []) as Item[]).filter((x) => x && x.f).map((x) => ({ d: P(x.f), t: x.t as string })).sort((x, y) => +x.d - +y.d);
  let i = A.length - 1; while (i >= 0 && A[i].d > d) i--;
  const b = i >= 0 ? A[i] : { d: P(c.refCampo), t: "campo" }, L1 = b.t === "campo" ? C : D, otro = b.t === "campo" ? "descanso" : "campo";
  const tramo = (x: Date) => { let k = diff(b.d, x) % T; if (k < 0) k += T; const a = k < L1, s = addD(x, a ? -k : L1 - k); return { f: a ? b.t : otro, s, e: addD(s, (a ? L1 : T - L1) - 1) }; };
  let g = tramo(d); const sig = A[i + 1];
  if (sig) {
    const fin = addD(sig.d, -1), u = tramo(fin);
    if (u.f !== sig.t || (i >= 0 && +u.s <= +b.d)) { if (+g.s === +u.s) g.e = fin; }
    else { const ant = tramo(addD(u.s, -1)); if (+g.s === +u.s || +g.s === +ant.s) g = { ...ant, e: fin }; }
  }
  return { f: g.f, dia: diff(g.s, d) + 1, de: diff(g.s, g.e) + 1, fin: g.e };
}
/* En campo la empresa cubre todo: esos días no se espera ningún gasto */
const sinGasto = (d: Date, c: Cfg) => c.campoCero !== false && fase(d, c)?.f === "campo";
const night = (h: string, c: Cfg) => { if (!h) return false; const x = +h.split(":")[0]; return x >= (+c.nocheDesde || 22) || x < 5; };
export function fijosPendientes(ref: Date, c: Cfg, gastos: Item[]) {
  const ci = cycleOf(ref, c), { s, e } = ci;
  return (c.fijos || []).filter((f: Item) => +f.monto > 0).flatMap((f: Item) => {
    const dd = Math.min(31, Math.max(1, +f.dia || 1)), out: Date[] = [];
    for (let y = s.getUTCFullYear(), m = s.getUTCMonth(); new Date(Date.UTC(y, m, 1)) <= e; m === 11 ? (y++, m = 0) : m++) { const d = new Date(Date.UTC(y, m, Math.min(dd, dim(y, m)))); if (d >= s && d <= e) out.push(d); }
    return out.map((due) => {
      const tag = f.id + "@" + tagDe(due, c), n = norm(f.nombre);
      const paid = gastos.some((g) => g.fijoRef === tag || (!g.fijoRef && enCiclo(g, ci) && n && norm(g.comercio).includes(n) && Math.abs(pen(g, c) - +f.monto) < 1));
      return { ...f, due, paid };
    });
  }).filter((f: Item) => !f.paid);
}
/* Con el sueldo ya recibido, los pagos pendientes del plan en uso también se separan de la plata libre. */
const pendItem = (i: Item) => i.hecho || i.paso || i.pausa ? 0 : Math.max(0, +i.monto - (+i.ab || 0));
function planPag(c: Cfg, ci: ReturnType<typeof cycleOf>, gastos: Item[]) {
  const L = (c._planes || []) as Item[]; if (!ci.real || !L.length) return { total: 0, nombres: [] as string[] };
  const p = L.reduce((m, x) => (+x.uso || +x.creado || 0) > (+m.uso || +m.creado || 0) ? x : m); if (p.fuera) return { total: 0, nombres: [] };
  const I = (p.items || []).filter((i: Item) => i.tipo !== "entra" && pendItem(i) > 0); let total = 0;
  for (const i of I) { if (i.tipo === "compra" && +i.prio !== 1) continue; const n = Math.max(1, +i.veces || 1), h = +i.hechas || 0; for (let k = h; k < n; k++) { const b = i.fecha ? P(i.fecha) : k ? limaHoy() : null; if (b) { const y = b.getUTCFullYear(), m = b.getUTCMonth() + k, d = new Date(Date.UTC(y, m, Math.min(b.getUTCDate(), dim(y, m)))); if (d > ci.e) continue; } total += k === h ? pendItem(i) : +i.monto; } }
  /* pasajes para volver a casa: uno por cada salida de campo que todavía no pagó */
  if (+p.pasaje > 0) for (let d = addD(limaHoy(), 1); d <= ci.e; d = addD(d, 1)) { const f = fase(d, c); if (f && f.f === "descanso" && f.dia === 1 && !gastos.some((g) => g.viaje && Math.abs(diff(P(g.viaje), d)) <= 12)) total += +p.pasaje; }
  return { total, nombres: (p.items || []).filter((i: Item) => i.tipo !== "entra" && !i.paso && !i.pausa).map((i: Item) => norm(i.que)).filter(Boolean) as string[] };
}
/** "libre" ya descuenta los gastos fijos que faltan pagar en el ciclo. */
export function stats(ref: Date, c: Cfg, gastos: Item[], ingresos: Item[], skip?: string) {
  const ci = cycleOf(ref, c), { s, e } = ci;
  const list = gastos.filter((g) => g.id !== skip && enCiclo(g, ci));
  const spent = list.reduce((a, g) => a + pen(g, c), 0);
  const varIn = ingresos.filter((i) => i.tipo !== "Sueldo" && enCiclo(i, ci)).reduce((a, g) => a + pen(g, c), 0);
  const fijo = ci.real ? ci.m! : +c.fijo || 0, ahorro = fijo * (+c.ahorroPct || 0) / 100;
  const gastable = fijo - ahorro + (c.varAhorro === false ? varIn : 0);
  const byCat: Record<string, number> = {};
  list.forEach((g) => byCat[g.categoria] = (byCat[g.categoria] || 0) + pen(g, c));
  const hoy = limaHoy(), pl = hoy >= s && hoy <= e ? planPag(c, ci, gastos) : { total: 0, nombres: [] as string[] };
  const porPagar = fijosPendientes(ref, c, gastos).filter((f: Item) => !pl.nombres.some((n) => n.includes(norm(f.nombre)) || norm(f.nombre).includes(n))).reduce((a: number, f: Item) => a + +f.monto, 0) + pl.total;
  return { s, e, real: ci.real, list, spent, varIn, fijo, ahorro, gastable, byCat, porPagar, libre: gastable - spent - porPagar };
}

/** Aviso inmediato al registrar un gasto: topes, presupuesto e impulso. */
export function avisoGasto(g: Item, c: Cfg, gastos: Item[], ingresos: Item[]) {
  if (!g || !+c.fijo || g.plan || g.viaje) return null; /* lo del plan y los pasajes ya estaban previstos */
  const d = P(g.fecha), st0 = stats(d, c, gastos, ingresos, g.id), m = pen(g, c), out: string[] = [];
  const tp = +((c.topes || {})[g.categoria] || 0);
  if (tp) {
    const b = st0.byCat[g.categoria] || 0, a = b + m;
    if (b <= tp * 1.005 && a > tp * 1.005) out.push(`Pasaste el tope de ${CATN[g.categoria] || g.categoria}: ${S0(a)} de ${S0(tp)}.`);
    else if (b < tp * .8 && a >= tp * .8 && !g.fijoRef) out.push(`${CATN[g.categoria] || g.categoria} ya va en ${Math.round(a / tp * 100)} % del tope.`);
  }
  if (!g.fijoRef && st0.libre >= 0 && st0.libre - m < 0) out.push(`Con este gasto te pasas ${S0(m - st0.libre)} de tu plata libre.`);
  const f = fase(d, c);
  if (!g.fijoRef && !NOIMP.includes(g.categoria) && m >= (+c.impulso || 150) && (night(g.hora, c) || f?.f === "descanso")) out.push(`Compra grande ${night(g.hora, c) ? "de noche" : "en descanso"}: ${S0(m)} en ${g.comercio || CATN[g.categoria] || "algo"}.`);
  if (!out.length) return null;
  return { title: "Ojo con ese gasto", body: out.join(" "), tag: "gasto", url: "./" };
}
/** Recordatorio de la noche. Con 3 días o más sin registrar, invita a ponerse al día. En campo no molesta. */
export function avisoNoche(hoy: Date, _c: Cfg, gastos: Item[]) {
  if (sinGasto(hoy, _c)) return null;
  const h = ymd(hoy), deHoy = gastos.filter((g) => g.fecha === h);
  if (deHoy.some((g) => g.medio === "efectivo")) return null;
  const ult = gastos.reduce((m, g) => g.fecha > m && g.fecha <= h ? g.fecha : m, ""), n = ult ? Array.from({ length: Math.max(0, Math.min(400, diff(P(ult), hoy))) }, (_, i) => addD(hoy, -i)).filter((d) => !sinGasto(d, _c)).length : 0;
  if (n >= 3) return { title: `Llevas ${n} días sin registrar`, body: "Sube tus capturas juntas o escribe tu saldo de hoy, y Bolsillo se pone al día.", tag: "noche", url: "./?go=aldia" };
  const t = deHoy.reduce((a, g) => a + pen(g, _c), 0);
  return { title: "¿Gastaste en efectivo hoy?", body: deHoy.length ? `Hoy registraste ${S0(t)}. Si pagaste algo en efectivo, anótalo ahora.` : "Hoy no registraste gastos. Si pagaste algo en efectivo o con Yape, anótalo ahora.", tag: "noche", url: "./?go=manual" };
}
/** Avisos de la mañana: inicio de descanso, día de cobro y gastos fijos que vencen mañana. */
export function avisosManana(hoy: Date, c: Cfg, gastos: Item[], ingresos: Item[]) {
  const A = c.avisos || {}, out: { title: string; body: string; tag: string; url: string }[] = [];
  if (!+c.fijo) return out;
  const st = stats(hoy, c, gastos, ingresos), f = fase(hoy, c);
  if (A.descanso !== false && f && f.f === "descanso" && f.dia === 1) out.push({ title: "Empieza tu descanso", body: `Tienes ${S0(Math.max(st.libre, 0))} libres hasta el cobro del ${fd(addD(st.e, 1))}. Abre Bolsillo para ver cuánto puedes gastar por día.`, tag: "descanso", url: "./" });
  if (A.cobro !== false && +st.s === +hoy && !st.real) out.push({ title: "¿Ya te pagaron?", body: "Registra tu sueldo el día que llegue y tu mes empieza en la fecha real.", tag: "cobro", url: "./?go=cobro" });
  if (A.fijos !== false) {
    const man = addD(hoy, 1), vistos = new Set<string>();
    for (const x of [...fijosPendientes(hoy, c, gastos), ...fijosPendientes(man, c, gastos)].filter((x: Item) => +x.due === +man)) { if (vistos.has(x.id)) continue; vistos.add(x.id); out.push({ title: `Mañana vence ${x.nombre}`, body: `${S0(+x.monto)}. Márcalo como pagado en Bolsillo cuando lo pagues.`, tag: "fijo-" + x.id, url: "./" }); }
  }
  return out;
}
