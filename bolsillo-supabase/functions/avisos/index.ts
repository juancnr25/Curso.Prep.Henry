// Bolsillo: avisos push. Lo llaman el cron diario y el trigger de gastos nuevos.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { avisoGasto, avisoNoche, avisosManana, limaHoy } from "./logic.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
let conf: Record<string, string> | null = null;
async function getConf() {
  if (conf) return conf;
  const { data, error } = await sb.rpc("bolsillo_conf_get");
  if (error) throw error;
  conf = data as Record<string, string>;
  webpush.setVapidDetails("mailto:avisos@bolsillo.app", conf.vapid_public, conf.vapid_private);
  return conf;
}
async function cargar(uid: string) {
  const { data, error } = await sb.from("bolsillo_items").select("col,id,data").eq("user_id", uid).eq("deleted", false).in("col", ["config", "gastos", "ingresos", "planes"]);
  if (error) throw error;
  const rows = data || [];
  const cfg = rows.find((r) => r.col === "config")?.data || {};
  const gastos = rows.filter((r) => r.col === "gastos").map((r) => ({ ...r.data, id: r.id }));
  const ingresos = rows.filter((r) => r.col === "ingresos").map((r) => ({ ...r.data, id: r.id }));
  /* el cálculo del ciclo necesita los sueldos reales y el plan en uso */
  cfg._ing = ingresos; cfg._planes = rows.filter((r) => r.col === "planes").map((r) => ({ ...r.data, id: r.id }));
  return { cfg, gastos, ingresos };
}
async function enviar(uid: string, msg: unknown) {
  const { data } = await sb.from("bolsillo_push").select("endpoint,sub").eq("user_id", uid);
  let ok = 0;
  for (const s of data || []) {
    try {
      const d = webpush.generateRequestDetails(s.sub, JSON.stringify(msg), { TTL: 86400 });
      const r = await fetch(d.endpoint, { method: "POST", headers: d.headers as Record<string, string>, body: d.body as unknown as BodyInit });
      if (r.status === 404 || r.status === 410) await sb.from("bolsillo_push").delete().eq("endpoint", s.endpoint);
      else if (r.ok) ok++;
    } catch (_) { /* sigue con el resto */ }
  }
  return ok;
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  const c = await getConf();
  if (req.headers.get("x-bolsillo-token") !== c.cron_token) return json({ error: "No autorizado" }, 401);
  const b = await req.json().catch(() => ({}));
  const hoy = limaHoy();
  if (b.mode === "gasto") {
    const u = await cargar(b.user_id);
    if ((u.cfg.avisos || {}).alertas === false) return json({ enviados: 0 });
    const g = u.gastos.find((x) => x.id === b.id);
    const m = avisoGasto(g, u.cfg, u.gastos, u.ingresos);
    return json({ enviados: m ? await enviar(b.user_id, m) : 0 });
  }
  const { data: subs } = await sb.from("bolsillo_push").select("user_id");
  const users = [...new Set((subs || []).map((s) => s.user_id as string))];
  let n = 0;
  for (const uid of users) {
    const u = await cargar(uid);
    const A = u.cfg.avisos || {};
    if (b.mode === "noche" && A.noche !== false) { const m = avisoNoche(hoy, u.cfg, u.gastos); if (m) n += await enviar(uid, m); }
    if (b.mode === "manana") for (const m of avisosManana(hoy, u.cfg, u.gastos, u.ingresos)) n += await enviar(uid, m);
    if (b.mode === "prueba") n += await enviar(uid, { title: "Bolsillo", body: "Los avisos funcionan en este celular.", tag: "prueba", url: "./" });
  }
  return json({ usuarios: users.length, enviados: n });
});
