// Lógica de avisos de Bolsillo (misma regla que la app 2.0). Fechas en hora de Lima.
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

export function cycleOf(d: Date, c: Cfg) {
  const pd = Math.min(31, Math.max(1, +c.diaCobro || 1));
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  let s = new Date(Date.UTC(y, m, Math.min(pd, dim(y, m))));
  if (s > d) { m--; if (m < 0) { m = 11; y--; } s = new Date(Date.UTC(y, m, Math.min(pd, dim(y, m)))); }
  let ny = s.getUTCFullYear(), nm = s.getUTCMonth() + 1; if (nm > 11) { nm = 0; ny++; }
  return { s, e: addD(new Date(Date.UTC(ny, nm, Math.min(pd, dim(ny, nm)))), -1) };
}
export function fase(d: Date, c: Cfg) {
  if (!c.regimen || !c.refCampo) return null;
  const C = +c.diasCampo || 21, Dd = +c.diasDesc || 21, T = C + Dd;
  let k = diff(P(c.refCampo), d) % T; if (k < 0) k += T;
  return k < C ? { f: "campo", dia: k + 1, de: C, fin: addD(d, C - k - 1) } : { f: "descanso", dia: k - C + 1, de: Dd, fin: addD(d, T - k - 1) };
}
const night = (h: string, c: Cfg) => { if (!h) return false; const x = +h.split(":")[0]; return x >= (+c.nocheDesde || 22) || x < 5; };
export function fijosPendientes(ref: Date, c: Cfg, gastos: Item[]) {
  const { s, e } = cycleOf(ref, c);
  return (c.fijos || []).filter((f: Item) => +f.monto > 0).map((f: Item) => {
    const dd = Math.min(31, Math.max(1, +f.dia || 1)); let due: Date | null = null;
    for (const b of [s, e]) { const d = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), Math.min(dd, dim(b.getUTCFullYear(), b.getUTCMonth())))); if (d >= s && d <= e) { due = d; break; } }
    const tag = f.id + "@" + ymd(s), n = norm(f.nombre);
    const paid = gastos.some((g) => g.fijoRef === tag || (!g.fijoRef && P(g.fecha) >= s && P(g.fecha) <= e && n && norm(g.comercio).includes(n) && Math.abs(pen(g, c) - +f.monto) < 1));
    return { ...f, due, paid };
  }).filter((f: Item) => f.due && !f.paid);
}
/** "libre" ya descuenta los gastos fijos que faltan pagar en el ciclo. */
export function stats(ref: Date, c: Cfg, gastos: Item[], ingresos: Item[], skip?: string) {
  const { s, e } = cycleOf(ref, c);
  const inR = (x: Item) => { const d = P(x.fecha); return d >= s && d <= e; };
  const list = gastos.filter((g) => g.id !== skip && inR(g));
  const spent = list.reduce((a, g) => a + pen(g, c), 0);
  const varIn = ingresos.filter(inR).reduce((a, g) => a + pen(g, c), 0);
  const fijo = +c.fijo || 0, ahorro = fijo * (+c.ahorroPct || 0) / 100;
  const gastable = fijo - ahorro + (c.varAhorro === false ? varIn : 0);
  const byCat: Record<string, number> = {};
  list.forEach((g) => byCat[g.categoria] = (byCat[g.categoria] || 0) + pen(g, c));
  const porPagar = fijosPendientes(ref, c, gastos).reduce((a: number, f: Item) => a + +f.monto, 0);
  return { s, e, list, spent, varIn, fijo, ahorro, gastable, byCat, porPagar, libre: gastable - spent - porPagar };
}

/** Aviso inmediato al registrar un gasto: topes, presupuesto e impulso. */
export function avisoGasto(g: Item, c: Cfg, gastos: Item[], ingresos: Item[]) {
  if (!g || !+c.fijo) return null;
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
/** Recordatorio de la noche. Con 3 días o más sin registrar, invita a ponerse al día. */
export function avisoNoche(hoy: Date, _c: Cfg, gastos: Item[]) {
  const h = ymd(hoy), deHoy = gastos.filter((g) => g.fecha === h);
  if (deHoy.some((g) => g.medio === "efectivo")) return null;
  const ult = gastos.reduce((m, g) => g.fecha > m && g.fecha <= h ? g.fecha : m, ""), n = ult ? diff(P(ult), hoy) : 0;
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
  if (A.cobro !== false && +st.s === +hoy) out.push({ title: "Hoy cobras", body: `Separa primero ${S0(st.ahorro)} para tu ahorro. Abre Bolsillo para ver cómo cerró el ciclo.`, tag: "cobro", url: "./" });
  if (A.fijos !== false) {
    const man = addD(hoy, 1), vistos = new Set<string>();
    for (const x of [...fijosPendientes(hoy, c, gastos), ...fijosPendientes(man, c, gastos)].filter((x: Item) => +x.due === +man)) { if (vistos.has(x.id)) continue; vistos.add(x.id); out.push({ title: `Mañana vence ${x.nombre}`, body: `${S0(+x.monto)}. Márcalo como pagado en Bolsillo cuando lo pagues.`, tag: "fijo-" + x.id, url: "./" }); }
  }
  return out;
}
