// Trazo · IA con Groq y Gemini (claves guardadas solo en este dispositivo)
// Sin dependencias: fetch directo a las API públicas de cada proveedor.

export const PROVIDERS = {
  gemini: {
    name: 'Gemini', keyHint: 'AIza…', keyUrl: 'https://aistudio.google.com/apikey',
    models: [
      ['gemini-3.8-flash', 'Gemini 3.8 Flash · recomendado'],
      ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite · el más rápido'],
      ['gemini-4-argon', 'Gemini 4 Argon · el más capaz'],
      ['gemini-3.1-pro-preview', 'Gemini 3.1 Pro (vista previa)'],
      ['gemini-3.1-flash-lite', 'Gemini 3.1 Flash-Lite'],
    ],
    // todos los Gemini leen imágenes
    vision: null,
  },
  groq: {
    name: 'Groq', keyHint: 'gsk_…', keyUrl: 'https://console.groq.com/keys',
    models: [
      ['openai/gpt-oss-120b', 'GPT-OSS 120B · recomendado'],
      ['openai/gpt-oss-20b', 'GPT-OSS 20B · el más rápido'],
      ['qwen/qwen3.8-27b', 'Qwen 3.8 27B · lee imágenes'],
      ['llama-3.3-70b-versatile', 'Llama 3.3 70B'],
      ['minimaxai/minimax-m2.7', 'MiniMax M2.7 (vista previa)'],
      ['meta-models/muse-spark-open', 'Muse Spark (vista previa, lee imágenes)'],
    ],
    vision: [['qwen/qwen3.8-27b', 'Qwen 3.8 27B'], ['meta-models/muse-spark-open', 'Muse Spark (vista previa)']],
  },
};
const VISION_GROQ = /qwen3\.8|muse-spark|vision|llama-4/i;

const DEF = { prov: 'gemini', gk: '', qk: '', gm: 'gemini-3.8-flash', qm: 'openai/gpt-oss-120b', qv: 'qwen/qwen3.8-27b', fallback: true };
export function cfg() {
  try { return Object.assign({}, DEF, JSON.parse(localStorage.getItem('trazo.ai') || '{}')); } catch (_) { return Object.assign({}, DEF); }
}
export function saveCfg(c) { localStorage.setItem('trazo.ai', JSON.stringify(c)); }
export const cleanKey = k => String(k || '').replace(/^\s*(bearer\s+)?/i, '').replace(/["'\s]/g, '');
export const keyOf = (c, p) => (p === 'groq' ? c.qk : c.gk);
export const hasKey = (c, p) => !!cleanKey(keyOf(c, p));
export function ready(c = cfg()) { return hasKey(c, c.prov) || hasKey(c, c.prov === 'groq' ? 'gemini' : 'groq'); }
export function modelOf(c, p, vision) { return p === 'groq' ? (vision && !VISION_GROQ.test(c.qm) ? c.qv : c.qm) : c.gm; }

export class AIError extends Error {
  constructor(msg, status, prov) { super(msg); this.status = status; this.prov = prov; }
}
// Consejo claro en español según el error
export function tip(e) {
  const p = e && e.prov, st = e && e.status;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Sin conexión: la IA necesita internet. Tus notas siguen guardadas en el iPad.';
  if (st === 401 || st === 403 && p === 'gemini') return `La clave de ${PROVIDERS[p]?.name || 'IA'} no es válida o no tiene permiso. Revisa que la pegaste completa.`;
  if (st === 403 && p === 'groq') return 'Groq bloquea algunas redes y VPN. Apaga la VPN o usa Gemini.';
  if (st === 429) return 'Llegaste al límite gratuito por minuto. Espera un momento o cambia de proveedor.';
  if (st === 404) return 'Ese modelo ya no existe o no está disponible para tu clave. Elige otro en Ajustes de IA.';
  if (st === 413) return 'El texto es muy largo para este modelo. Prueba con una página o una zona.';
  if (st >= 500) return 'El servicio de IA está ocupado. Intenta de nuevo en unos segundos.';
  return (e && e.message) || 'Error desconocido';
}

const stripThink = t => String(t || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim();

async function http(url, init, prov, signal) {
  let r;
  try { r = await fetch(url, Object.assign({}, init, { signal })); }
  catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new AIError('No se pudo conectar con ' + PROVIDERS[prov].name, 0, prov);
  }
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch (_) {}
  if (!r.ok) {
    const m = (j && (j.error?.message || j.error?.status || j.message)) || txt.slice(0, 200) || r.statusText;
    throw new AIError(`${PROVIDERS[prov].name} ${r.status}: ${m}`, r.status, prov);
  }
  return j;
}

async function callGemini(c, { system, prompt, images, temperature, maxTokens, signal, model }) {
  const key = cleanKey(c.gk);
  if (!key) throw new AIError('Falta la clave de Gemini', 401, 'gemini');
  const parts = [{ text: prompt }];
  for (const im of images || []) { const [, mime, data] = /^data:([^;]+);base64,(.*)$/.exec(im) || []; if (data) parts.push({ inlineData: { mimeType: mime, data } }); }
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature, maxOutputTokens: maxTokens, thinkingConfig: { thinkingLevel: 'low' } },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const init = b => ({ method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(b) });
  let j;
  try { j = await http(url, init(body), 'gemini', signal); }
  catch (e) {
    // modelos que no aceptan el nivel de razonamiento: se reintenta sin él
    if (e.status === 400 && /thinking/i.test(e.message)) { delete body.generationConfig.thinkingConfig; j = await http(url, init(body), 'gemini', signal); }
    else throw e;
  }
  const cand = j && j.candidates && j.candidates[0];
  const text = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  if (!text) {
    const why = cand?.finishReason || j?.promptFeedback?.blockReason || 'respuesta vacía';
    throw new AIError('Gemini no devolvió texto (' + why + ')', 422, 'gemini');
  }
  return text;
}

async function callGroq(c, { system, prompt, images, temperature, maxTokens, signal, model }) {
  const key = cleanKey(c.qk);
  if (!key) throw new AIError('Falta la clave de Groq', 401, 'groq');
  const content = images && images.length ? [{ type: 'text', text: prompt }, ...images.slice(0, 3).map(u => ({ type: 'image_url', image_url: { url: u } }))] : prompt;
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content });
  const body = { model, messages, temperature, max_completion_tokens: maxTokens };
  if (/gpt-oss/.test(model)) body.reasoning_effort = 'low';
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const init = b => ({ method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(b) });
  let j;
  try { j = await http(url, init(body), 'groq', signal); }
  catch (e) {
    if (e.status === 400 && /reasoning/i.test(e.message)) { delete body.reasoning_effort; j = await http(url, init(body), 'groq', signal); }
    else throw e;
  }
  const text = stripThink(j?.choices?.[0]?.message?.content);
  if (!text) throw new AIError('Groq no devolvió texto', 422, 'groq');
  return text;
}

// Pregunta a la IA. Si el proveedor principal falla por límite, red o servidor, prueba el otro (si tiene clave).
export async function ask(opts) {
  const c = opts.cfg || cfg();
  const vision = !!(opts.images && opts.images.length);
  const order = [c.prov, c.prov === 'groq' ? 'gemini' : 'groq'].filter(p => hasKey(c, p));
  if (!order.length) throw new AIError('Configura una clave de Groq o Gemini en Ajustes de IA', 401, c.prov);
  const o = Object.assign({ temperature: 0.2, maxTokens: 8192 }, opts);
  let last;
  for (let i = 0; i < order.length; i++) {
    const p = order[i], model = modelOf(c, p, vision);
    try {
      const text = await (p === 'groq' ? callGroq : callGemini)(c, Object.assign({}, o, { model }));
      return { text: text.trim(), prov: p, model, fallback: i > 0 };
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      last = e;
      const retryable = !e.status || e.status === 429 || e.status >= 500 || (e.status === 403 && p === 'groq') || e.status === 404;
      if (!(c.fallback && retryable)) break;
    }
  }
  throw last;
}

export async function listModels(c, p) {
  const key = cleanKey(keyOf(c, p));
  if (!key) throw new AIError('Falta la clave', 401, p);
  if (p === 'groq') {
    const j = await http('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + key } }, 'groq');
    return (j.data || []).filter(m => m.active !== false && !/whisper|tts|orpheus|guard/i.test(m.id)).map(m => m.id).sort();
  }
  const j = await http('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } }, 'gemini');
  return (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/.test(m.name) && !/embedding|image-generation|tts|live|audio/i.test(m.name))
    .map(m => m.name.replace(/^models\//, '')).sort().reverse();
}

export async function test(c, p) {
  const cc = Object.assign({}, c, { prov: p, fallback: false });
  const r = await ask({ cfg: cc, prompt: 'Responde solo con la palabra: listo', maxTokens: 64 });
  return r;
}

// ---------- Texto ----------
// Parte un texto largo en trozos que respetan párrafos (las API gratuitas limitan tokens por minuto)
export function chunkText(text, max = 6000) {
  const out = []; let cur = '';
  for (const para of String(text).split(/\n{2,}/)) {
    if (para.length > max) {
      if (cur) { out.push(cur); cur = ''; }
      let rest = para;
      while (rest.length > max) {
        let cut = rest.lastIndexOf('. ', max); if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max); if (cut < max * 0.5) cut = max;
        out.push(rest.slice(0, cut + 1)); rest = rest.slice(cut + 1);
      }
      cur = rest;
    } else if ((cur + '\n\n' + para).length > max && cur) { out.push(cur); cur = para; }
    else cur = cur ? cur + '\n\n' + para : para;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

export const LANGS = [['es', 'Español'], ['en', 'Inglés'], ['pt', 'Portugués'], ['fr', 'Francés'], ['de', 'Alemán'], ['it', 'Italiano'], ['zh', 'Chino'], ['ja', 'Japonés']];
export const langName = code => (LANGS.find(l => l[0] === code) || [code, code])[1];

const SYS_TR = to => `Eres un traductor técnico profesional. Traduce al ${langName(to).toLowerCase()}${to === 'es' ? ' latinoamericano neutro' : ''} el texto que te den.
Reglas:
- El texto viene de un PDF: los saltos de línea pueden ser cortes de maquetación. Reconstruye los párrafos y une las palabras cortadas con guion.
- Conserva títulos, listas, numeración, cifras, unidades, códigos y nombres propios.
- Si un término técnico no tiene traducción común, déjalo en el original y pon la traducción entre paréntesis la primera vez.
- Devuelve solo la traducción, sin comentarios ni explicaciones.`;

export async function translate(text, { to = 'es', onProgress, signal, cfg: c } = {}) {
  c = c || cfg();
  // Gemini acepta trozos grandes; Groq gratuito limita tokens por minuto
  const max = c.prov === 'groq' ? 4500 : 12000;
  const parts = chunkText(text, max), out = [];
  let prov = null, model = null, fallback = false;
  for (let i = 0; i < parts.length; i++) {
    onProgress && onProgress(i, parts.length);
    const r = await ask({ cfg: c, system: SYS_TR(to), prompt: parts[i], signal, temperature: 0.1 });
    out.push(r.text); prov = r.prov; model = r.model; fallback = fallback || r.fallback;
  }
  onProgress && onProgress(parts.length, parts.length);
  return { text: out.join('\n\n'), prov, model, fallback, parts: parts.length };
}

// Tareas predefinidas que encajan con una app de notas
export const TASKS = {
  summary: { label: 'Resumir', sys: 'Resume en español, claro y breve, con viñetas cortas. Empieza por la idea principal. Sin preámbulos.' },
  keys: { label: 'Ideas clave', sys: 'Extrae en español las ideas clave, datos, cifras, fechas y acciones pendientes como una lista breve. Sin preámbulos.' },
  explain: { label: 'Explicar', sys: 'Explica en español, con palabras sencillas y un ejemplo concreto, lo que dice este texto. Máximo 8 oraciones.' },
  quiz: { label: 'Preguntas de repaso', sys: 'Escribe en español 5 preguntas de repaso con su respuesta corta, basadas solo en este texto.' },
  fix: { label: 'Corregir y ordenar', sys: 'Corrige ortografía y gramática y ordena en párrafos el texto (en su mismo idioma). Devuelve solo el texto corregido.' },
};
export const SYS_OCR = 'Transcribe con exactitud el texto escrito a mano (y el impreso) de la imagen, respetando renglones, viñetas y numeración. Si una palabra es ilegible, escribe [?]. Devuelve solo la transcripción.';
export const SYS_ASK = 'Responde en español usando solo el contenido que te doy. Si la respuesta no está ahí, dilo. Sé breve y concreto.';

// Traducción por bloques (para mostrarla encima del PDF): segmentos numerados [[n]] en una sola llamada
const SYS_SEG = to => `Eres un traductor técnico profesional. Traduce al ${langName(to).toLowerCase()}${to === 'es' ? ' latinoamericano neutro' : ''} cada segmento.
Los segmentos llegan numerados con marcas [[n]]. Devuelve exactamente las mismas marcas [[n]], en el mismo orden, cada una seguida solo de su traducción.
No unas ni dividas segmentos y no agregues comentarios. Números, códigos, unidades y nombres propios se quedan igual.
La traducción se imprime en el mismo espacio que el original: que sea fiel pero concisa.`;
export function parseSegments(text, n) {
  const out = new Array(n).fill(null), parts = String(text).split(/\[\[\s*(\d+)\s*\]\]/);
  for (let k = 1; k < parts.length; k += 2) { const i = +parts[k] - 1; if (i >= 0 && i < n && out[i] === null) out[i] = parts[k + 1].trim() || null; }
  return out;
}
export async function translateSegments(texts, { to = 'es', signal, cfg: c } = {}) {
  c = c || cfg();
  const max = c.prov === 'groq' ? 3500 : 9000, out = new Array(texts.length).fill(null);
  let meta = null;
  const batches = []; let cur = [], len = 0;
  texts.forEach((t, i) => { if (cur.length && len + t.length > max) { batches.push(cur); cur = []; len = 0; } cur.push(i); len += t.length + 8; });
  if (cur.length) batches.push(cur);
  for (const b of batches) {
    const r = await ask({ cfg: c, signal, temperature: 0.1, system: SYS_SEG(to), prompt: b.map((i, k) => `[[${k + 1}]]\n${texts[i]}`).join('\n\n') });
    meta = r;
    const got = b.length === 1 && !/\[\[/.test(r.text) ? [r.text.trim()] : parseSegments(r.text, b.length);
    b.forEach((i, k) => { out[i] = got[k]; });
  }
  // si el modelo se saltó alguna marca, se traduce ese segmento solo
  for (let i = 0; i < texts.length; i++) if (!out[i]) { const r = await ask({ cfg: c, signal, temperature: 0.1, system: SYS_SEG(to), prompt: `[[1]]\n${texts[i]}` }); out[i] = parseSegments(r.text, 1)[0] || r.text.replace(/\[\[\d+\]\]/g, '').trim(); meta = r; }
  return { texts: out, prov: meta && meta.prov, model: meta && meta.model, fallback: meta && meta.fallback };
}
