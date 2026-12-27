'use strict';
const $ = id => document.getElementById(id), vista = $('vista');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ico = (n, t = 22) => `<svg width="${t}" height="${t}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const mem = {
  get(k, d) { try { const v = sessionStorage.getItem('yt.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem('yt.' + k, JSON.stringify(v)); } catch { } },
};
const llano = s => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
const num = (x, d) => x.toFixed(d).replace('.', ',');
const peso = b => !b || b <= 0 ? '' : b >= 1e9 ? num(b / 1e9, 1) + ' GB' : b >= 1e7 ? num(b / 1e6, 0) + ' MB' : b >= 1e6 ? num(b / 1e6, 1) + ' MB' : num(b / 1e3, 0) + ' KB';
const dos = n => String(n).padStart(2, '0');
const tiempo = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}:${dos(m)}:${dos(s % 60)}` : `${m}:${dos(s % 60)}`; };
const faltan = s => s < 0 ? '' : s < 60 ? `faltan ${s} s` : s < 3600 ? `faltan ${Math.floor(s / 60)} min` : `faltan ${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`;
const junta = (...l) => l.filter(Boolean).join(', ');
const cuenta = (n, q) => n ? `${n} ${q}${n > 1 ? 's' : ''}` : '';
const formato = t => [t.tipo === 'video' ? t.etiqueta : '', t.contenedor.toUpperCase()].filter(Boolean).join(' ');
const activa = t => ['leyendo', 'bajando', 'procesando'].includes(t.fase);
const avance = t => t.fase === 'error' ? 0 : t.progreso;
const idioma = c => { try { const n = new Intl.DisplayNames(['es'], { type: 'language' }).of(c.replace('_', '-')); return n[0].toUpperCase() + n.slice(1); } catch { return c; } };
// AV1 solo se reproduce en iPhone 15 Pro y posteriores: el propio iPhone dice si puede
const AV1 = (() => { try { return !!document.createElement('video').canPlayType('video/mp4; codecs="av01.0.08M.08"'); } catch { return false; } })();
const sirve = c => c.codec < 3 || (c.codec === 3 && AV1);

let S = null, tab = mem.get('tab', 0), clave = '', privados = false, filtro = mem.get('filtro', 0), texto = '', elegidos = null, porGuardar = [], cambiando = false;
let enviados = 0, avisoN = null, hoja = null;

// ───────── Conversación con el motor ─────────
async function pedir(a, d = {}) {
  const n = ++enviados;
  const r = await fetch('a/' + a, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
  if (!r.ok) throw new Error(r.status);
  const j = await r.json();
  if (n === enviados) recibir(j);
  return j.r || {};
}
const mandar = (a, d) => pedir(a, d).catch(() => avisar('La app no respondió. Reintenta.'));
let fallas = 0, fin = false;
async function sondear() {
  if (fin) return;
  const n = enviados;
  try {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 4000);
    const r = await fetch(`estado?rev=${S ? S.rev : 0}${privados && !document.hidden ? '&p=1' : ''}${!document.hidden || cine ? '&v=1' : ''}`, { signal: c.signal });
    clearTimeout(t);
    if (!r.ok) throw 0;
    const j = await r.json();
    fallas = 0;
    if (j.tareas && n === enviados) recibir(j); else if (S) contarLectura();
  } catch { fallas++; }
  if (fin) return;
  $('corte').classList.toggle('oculto', fallas < 3);
  const vivo = S && (S.tareas.some(t => activa(t) || t.fase === 'cola') || S.lectura.tipo === 'leyendo' || S.motor.fase !== 'listo' || S.bov.trabajo);
  setTimeout(sondear, fallas ? 500 : vivo || privados ? 450 : 1100);
}
function recibir(j) {
  const antes = S;
  S = j;
  if (j.lectura.tipo === 'leyendo') j.lectura.t0 = Date.now() - (j.lectura.lleva || 0) * 1000;
  if (avisoN === null) avisoN = S.aviso.n; else if (S.aviso.n !== avisoN) { avisoN = S.aviso.n; avisar(S.aviso.texto); }
  if (antes?.bov.abierta && !S.bov.abierta) { cambiando = false; if (privados) { elegidos = null; cerrarHoja(); } if (cine?.pm) cerrarCine(); }
  const l = S.lectura;
  if (l.tipo === 'video' && l.info.tiene_video) {
    // Si la calidad marcada no se reproduce en este iPhone, se marca la mejor que sí
    const cal = l.info.calidades.filter(sirve), c = cal.find(x => x.n === l.e.n) || cal.find(x => x.n && x.n <= S.prefs.calidad) || cal[cal.length - 1];
    if (c && c.n !== l.e.n) { l.e.n = c.n; mandar('elegir', { e: { n: c.n } }); }
  }
  pintar();
}
function avisar(t) { const e = $('aviso'); e.textContent = t; e.classList.add('ver'); clearTimeout(avisar.t); avisar.t = setTimeout(() => e.classList.remove('ver'), 2800); }

// ───────── Piezas ─────────
const TV = '<div class="c tv"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>';
const fuente = (t, p) => p ? (t.mini ? 'pmini/' + t.id : '') : t.mini ? 'mini/' + t.id : t.miniatura || '';
function imagen(src, avance, clase = '', dentro = '', id = '') {
  const c = x => src ? `<img class="c ${x}" src="${esc(src)}" alt="" onerror="caida(this)">` : TV.replace('c tv', 'c tv ' + x);
  return `<div class="img ${clase}"${id ? ` data-av="${id}"` : ''} style="--p:${(avance ?? 1) * 100}%">${avance === null ? c('') : c('g') + c('k') + '<div class="l"></div>'}${dentro}</div>`;
}
window.caida = e => { const d = document.createElement('div'); d.innerHTML = TV.replace('c tv', e.className + ' tv'); e.replaceWith(d.firstChild); };
const barras = (c = '') => `<div class="barras ${c}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>`;
const campoLink = (sug, extra = '') => `<form class="campo" data-f="link"><input id="link" type="url" inputmode="url" enterkeyhint="go" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${sug}" aria-label="${sug}">${extra}</form>`;
const interruptor = (a, v, si, t, i) => `<button class="fila" role="switch" aria-checked="${si}" data-a="${a}" data-v="${v}">${ico(i)}<span>${t}</span><i class="sw"></i></button>`;
const segmento = (a, l, v) => `<div class="seg" role="radiogroup">${l.map(([k, t, i]) => `<button role="radio" aria-checked="${k === v}" data-a="${a}" data-v="${k}">${ico(i, 19)}${t}</button>`).join('')}</div>`;

// ───────── Descargar ─────────
function portada() {
  const mas = (f, k) => S.tareas.filter(f).sort((a, b) => k * (a.creada - b.creada))[0];
  return mas(activa, 1) || mas(t => t.fase === 'cola', 1) || S.tareas.find(t => t.id === S.foco) || mas(t => t.fase === 'pausa' || t.fase === 'error', -1);
}
function contarLectura() {
  const l = S.lectura, e = $('paso');
  if (l.tipo !== 'leyendo' || !e) return;
  const s = S.motor.fase === 'listo' ? Math.floor((Date.now() - l.t0) / 1000) : 0, mucho = s >= 180;
  const t = s < 4 ? '' : mucho ? `Lleva ${Math.floor(s / 60)} minutos sin responder. Cierra a-Shell del todo, ábrela otra vez y repite el link. Si vuelve a pasar, mira Ajustes, Registro.` : `${l.paso || 'Conectando'} (${s} s)`;
  if (e.textContent !== t) e.textContent = t;
  e.classList.toggle('ambar', mucho);
}
function verDescargar() {
  const l = S.lectura, m = S.motor.fase;
  if (m === 'falta') return ['falta', faltaMotor];
  if (m === 'reabrir') return ['reabrir', () => `<div class="rueda">${barras()}<div class="pad" style="padding-top:24px"><h1 class="h1">Motor actualizado</h1><p class="apoyo" style="padding:8px 0 18px">Para usar la versión nueva cierra la app y ábrela otra vez: escribe <b>ytdl</b> en a-Shell o tócala en tu pantalla de inicio.</p><button class="boton" data-a="salir">Cerrar la app</button></div></div>`];
  if (l.tipo === 'leyendo') return ['lee' + l.url + m, () => `<div class="rueda">${barras('lee')}<div class="pad" style="padding-top:24px"><h1 class="h1">${m !== 'listo' ? 'Preparando el motor' : l.fotos ? 'Buscando fotos' : 'Leyendo el link'}</h1><p class="apoyo dos" style="margin:8px 0 6px">${esc(l.url)}</p><p class="dato" id="paso" style="min-height:3.6em;margin-bottom:10px"></p><button class="claro osc" data-a="cerrar_lectura">Cancelar</button></div></div>`, contarLectura];
  if (l.tipo === 'video') return ['V' + JSON.stringify(l.e) + l.info.url, () => conVideo(l.info, l.e)];
  if (l.tipo === 'lista') return ['L' + l.info.url + l.que + l.res + l.marcados.length + '.' + l.marcados.slice(0, 200).join(), () => conLista(l)];
  if (l.tipo === 'fallo') return ['F' + l.url + l.claro, () => fallo(l)];
  const p = portada();
  if (!p) return ['vacia' + m + S.motor.nueva, vacia];
  const r = S.tareas.filter(t => t.id !== p.id && t.fase !== 'lista').sort((a, b) => a.creada - b.creada);
  return ['C' + S.motor.nueva + p.id + p.fase + p.mini + p.titulo + r.map(t => t.id + t.fase + t.mini + t.titulo).join(), () => enCurso(p, r)];
}
const botonNueva = () => S.motor.nueva && S.motor.fase === 'listo' ? `<button class="claro osc" style="width:100%;margin-top:16px" data-a="actualizar">${ico('reintentar', 20)}Actualizar a la ${esc(S.motor.nueva)}</button>` : '';
const vacia = () => `<div class="rueda">${barras()}<div class="pad" style="padding-top:24px">
  <h1 class="h1">Pega el link<br>de un video</h1><div style="height:16px"></div>${campoLink('youtube.com, tiktok.com…')}
  <button class="boton" style="margin-top:10px" data-a="pegar">${ico('pegar')}Pegar link</button>
  <p class="apoyo" style="margin-top:14px">${S.motor.fase === 'listo' ? 'Sirve con YouTube, TikTok, Instagram, Facebook, X y cientos de sitios más. Copia el link con Compartir, Copiar enlace.' : S.motor.fase === 'actualizando' ? 'Actualizando el motor. Tarda de 1 a 3 minutos.' : 'Preparando el motor de descargas. Ya puedes pegar el link.'}</p>${botonNueva()}</div><div class="esp"></div></div>`;
const faltaMotor = () => `<div class="rueda">${barras()}<div class="pad" style="padding-top:24px"><h1 class="h1">Falta instalar el motor</h1><p class="apoyo" style="margin:8px 0 18px">Es lo que descarga los videos. Tarda de 1 a 3 minutos y se hace una sola vez.</p><button class="boton" data-a="actualizar">${ico('descargar')}Instalar el motor</button></div></div>`;
const fallo = l => `<div class="rueda">${barras('gris')}<div class="pad" style="padding-top:24px"><h1 class="h2">${esc(l.claro)}</h1><p class="apoyo dos" style="margin:8px 0 18px">${esc(l.url)}</p>
  ${l.fotos ? `<button class="boton" data-a="fotos">${ico('foto')}Buscar fotos en ese link</button><div style="height:10px"></div><button class="claro osc" style="width:100%" data-a="releer">Reintentar</button>` : `<button class="boton" data-a="releer">${ico('reintentar')}Reintentar</button>`}
  <div class="par" style="margin-top:10px"><button class="claro osc" data-a="cerrar_lectura">Usar otro link</button>${l.detalle ? '<button class="claro osc" data-a="detalle">Ver detalle</button>' : ''}</div><p class="dato reg oculto" id="detalle" style="margin-top:14px">${esc(l.detalle)}</p></div><div class="esp"></div></div>`;

function pesoDe(i, e) {
  let b = e.tipo === 'video' ? (i.calidades.find(c => c.n === e.n)?.bytes || 0) : e.audio === 'mp3' ? i.duracion * 28000 : i.bytes_audio;
  if (e.corte && i.duracion) b = b * Math.max(e.hasta - e.desde, 0) / i.duracion;
  return b;
}
function conVideo(i, e) {
  const video = e.tipo === 'video', cal = i.calidades.filter(sirve).length ? i.calidades.filter(sirve) : i.calidades;
  const b = pesoDe(i, e), malCorte = e.corte && e.hasta <= e.desde;
  const celda = (a, v, t, d, si) => `<button class="celda" role="radio" aria-checked="${si}" data-a="${a}" data-v="${v}"><b>${t}</b>${d ? `<span class="dato">${d}</span>` : ''}</button>`;
  return `<div class="rueda" data-rueda="video">${imagen(i.miniatura, null, 'portada', `<button class="ico x" data-a="cerrar_lectura" aria-label="Cerrar">${ico('cerrar', 19)}</button>${i.duracion ? `<span class="dur">${tiempo(i.duracion)}</span>` : ''}`)}
  <div class="pad" style="padding-top:16px"><h1 class="h2 dos tres">${esc(i.titulo)}</h1><p class="apoyo una" style="margin:5px 0 16px">${esc(junta(i.autor, i.sitio !== i.autor && i.sitio))}</p>
  ${i.tiene_video ? segmento('e_tipo', [['video', 'Video', 'video'], ['audio', 'Solo audio', 'audio']], e.tipo) + '<div style="height:12px"></div>' : ''}
  <div class="reja" role="radiogroup">${video ? cal.map(x => celda('e_n', x.n, x.etiqueta || 'Original', peso(x.bytes), x.n === e.n)).join('')
    : [['mp3', 'MP3'], ['m4a', 'M4A']].map(([k, t]) => celda('e_audio', k, t, peso(pesoDe(i, { ...e, audio: k, corte: false })), k === e.audio)).join('')}</div><div style="height:8px"></div>
  ${i.idiomas.length ? `<button class="fila" data-a="idiomas">${ico('idioma')}<span>Audio</span><b class="val">${esc(e.idioma ? idioma(e.idioma) : 'Original')}</b></button>` : ''}
  ${video && i.subs ? interruptor('e_subs', '', e.subs, i.subs_auto ? 'Subtítulos en español (automáticos)' : 'Subtítulos en español', 'subtitulos') : ''}
  ${i.duracion > 1 && S.motor.ffmpeg ? interruptor('e_corte', '', e.corte, 'Guardar solo un fragmento', 'tijeras') : ''}
  ${e.corte ? `<div class="rango" id="rango" style="--a:${e.desde / i.duracion * 100}%;--b:${e.hasta / i.duracion * 100}%"><input type="range" id="r_desde" min="0" max="${i.duracion}" value="${e.desde}" aria-label="Desde"><input type="range" id="r_hasta" min="0" max="${i.duracion}" value="${e.hasta}" aria-label="Hasta"></div>
   <div class="par"><label class="campo tiempo"><span class="dato">Desde</span><input id="t_desde" inputmode="numeric" value="${tiempo(e.desde)}"></label><label class="campo tiempo"><span class="dato">Hasta</span><input id="t_hasta" inputmode="numeric" value="${tiempo(e.hasta)}"></label></div>
   <p class="dato${malCorte ? ' ambar' : ''}" style="margin:8px 0">${malCorte ? 'El final debe ir después del inicio.' : 'Baja el video completo y después lo corta.'}</p>` : ''}
  ${i.url_lista ? `<button class="fila" data-a="ver_lista">${ico('lista')}<span>Este video es parte de una lista</span><b class="val">Ver lista</b></button>` : ''}</div></div>
  <div class="pie"><button class="boton" data-a="descargar"${malCorte ? ' disabled' : ''}>${ico('descargar')}<span id="cta">${cta(i, e)}</span></button></div>`;
}
function cta(i, e) {
  const q = e.tipo === 'audio' ? e.audio.toUpperCase() : i.calidades.find(c => c.n === e.n)?.etiqueta || 'MP4', b = pesoDe(i, e);
  return `Descargar ${q}${b ? `, ${e.tipo === 'audio' || e.corte ? 'unos ' : ''}${peso(b)}` : ''}`;
}
function conLista(l) {
  const n = l.marcados.length, total = l.info.entradas.length, q = l.que === 'audio' ? 'audio' : 'video', en = new Set(l.marcados);
  return `<div class="cab" style="padding:12px 6px 0 18px"><div class="t"><h1 class="h2 dos">${esc(l.info.titulo)}</h1><p class="apoyo una" style="margin-top:4px">${esc(junta(l.info.autor, total === 200 ? 'primeros 200 videos' : `${total} videos`))}</p></div><button class="ico" data-a="cerrar_lectura" aria-label="Cerrar">${ico('cerrar', 21)}</button></div>
  <div class="pad" style="padding-top:12px">${segmento('l_que', [['video', 'Video', 'video'], ['audio', 'Solo audio', 'audio']], l.que)}
  ${l.que === 'video' ? `<button class="fila" data-a="l_res">${ico('ajustes')}<span>Calidad máxima</span><b class="val">${l.res}p</b></button>` : ''}${interruptor('l_todos', '', n === total, 'Elegir todos', 'check')}</div>
  <div class="rueda" data-rueda="lista">${l.info.entradas.map((x, k) => `<button class="item${en.has(k) ? ' si' : ''}" role="checkbox" aria-checked="${en.has(k)}" data-a="l_uno" data-v="${k}">${imagen(x.miniatura, null)}<span class="t"><span class="n dos">${esc(x.titulo)}</span><span class="dato una" style="display:block">${esc(junta(x.autor !== l.info.autor && x.autor, x.duracion && tiempo(x.duracion)))}</span></span><i class="cas">${ico('check', 17)}</i></button>`).join('')}</div>
  <div class="pie"><button class="boton" data-a="descargar"${n ? '' : ' disabled'}>${ico('descargar')}${n ? `Descargar ${cuenta(n, q)}` : 'Elige al menos un video'}</button></div>`;
}

const dato = (t, estado = true) => junta(formato(t), t.fase === 'lista' || t.fase === 'cola' || !t.bajados || !t.bytes ? peso(t.bytes) : `${peso(t.bajados)} de ${peso(t.bytes)}`, estado && t.fase === 'pausa' && 'en pausa');
function botonFase(t, f = '') {
  const b = (a, i, n) => `<button class="ico ${f}" data-a="${a}" data-id="${t.id}" aria-label="${n}">${ico(i, 21)}</button>`;
  return t.fase === 'pausa' ? b('reanudar', 'play', 'Reanudar') : t.fase === 'error' ? b('reanudar', 'reintentar', 'Reintentar') : t.fase === 'lista' ? '' : b('pausar', 'pausa', 'Pausar');
}
function enCurso(t, resto) {
  const lista = t.fase === 'lista';
  return `<div class="rueda" data-rueda="curso">${lista ? `<button style="display:block;width:100%" data-a="reproducir" data-id="${t.id}" aria-label="Reproducir">${imagen(fuente(t), null, 'portada', `<span class="play">${ico('play', 32)}</span>`)}</button>` : imagen(fuente(t), avance(t), 'portada', '', t.id)}
  <div class="pad" style="padding-top:16px"><div class="cab"><div class="t" id="enc"></div>${botonFase(t, 'f')}<button class="ico f" data-a="${lista ? 'cerrar_portada' : 'quitar'}" data-id="${t.id}" aria-label="${lista ? 'Cerrar' : 'Quitar'}">${ico('cerrar', 21)}</button></div>
  <h2 class="fuerte dos" style="margin-top:10px">${esc(t.titulo)}</h2><p class="apoyo" style="margin-top:5px" id="dato"></p>
  ${lista ? `<div class="par" style="margin-top:14px"><button class="claro" data-a="reproducir" data-id="${t.id}">${ico('play', 20)}Reproducir</button><button class="claro osc" data-a="ver" data-id="${t.id}">${ico('compartir', 20)}Compartir</button></div>${t.tipo === 'video' ? '<p class="dato" style="margin-top:8px">Para guardarlo en Fotos toca Compartir, luego el botón de compartir de iOS y Guardar video.</p>' : ''}` : ''}
  ${t.fase === 'error' && t.detalle ? `<button class="dato ambar" style="padding:10px 0" data-a="detalle">Ver detalle</button><p class="dato reg oculto" id="detalle">${esc(t.detalle)}</p>` : ''}
  <div style="height:16px"></div>${campoLink('Pega otro link', `<button type="button" class="claro" data-a="pegar">${ico('pegar', 20)}Pegar</button>`)}${botonNueva()}</div>
  ${resto.length ? `<h2 class="fuerte" style="padding:22px 18px 4px">En cola</h2>` + resto.map(x => `<div class="item">${imagen(fuente(x), avance(x), '', '', x.id)}<div class="t"><p class="n dos">${esc(x.titulo)}</p><p class="dato dos${x.fase === 'error' ? ' ambar' : ''}" data-dato="${x.id}"></p></div>${botonFase(x)}<button class="ico" data-a="quitar" data-id="${x.id}" aria-label="Quitar">${ico('cerrar', 19)}</button></div>`).join('') : ''}<div class="esp"></div></div>`;
}
function avanzar() {
  const p = portada();
  document.querySelectorAll('[data-av]').forEach(e => { const t = S.tareas.find(x => x.id === e.dataset.av); if (t) e.style.setProperty('--p', avance(t) * 100 + '%'); });
  document.querySelectorAll('[data-dato]').forEach(e => { const t = S.tareas.find(x => x.id === e.dataset.dato); if (t) e.textContent = t.fase === 'error' ? t.error : dato(t); });
  const e = $('enc');
  if (!e || !p) return;
  const pct = Math.floor(p.progreso * 100);
  const h = p.fase === 'lista' ? '<h1 class="h1">Listo</h1>' : p.fase === 'error' ? `<h1 class="fuerte ambar">${esc(p.error)}</h1>`
    : p.fase === 'cola' || (p.fase === 'leyendo' && !pct) ? `<h1 class="h1">${p.fase === 'cola' ? 'En cola' : esc(p.paso || 'Conectando')}</h1>`
      : `<div class="cab" style="gap:12px"><b class="pct">${pct}<small>%</small></b><div class="t"><p class="fuerte">${p.fase === 'pausa' ? 'En pausa' : esc(p.paso) || (p.velocidad ? peso(p.velocidad) + '/s' : 'Conectando')}</p>${p.fase === 'bajando' && p.faltan >= 0 && !p.paso ? `<p class="apoyo">${faltan(p.faltan)}</p>` : ''}</div></div>`;
  if (e.dataset.h !== h) { e.innerHTML = h; e.dataset.h = h; }
  $('dato').textContent = dato(p, false);
}

// ───────── Archivos ─────────
const itemLista = (t, p) => {
  const si = elegidos?.has(t.id);
  return `<div class="item${si ? ' si' : ''}" role="button" tabindex="0" data-a="abrir" data-id="${t.id}">${imagen(fuente(t, p), null)}<div class="t"><p class="n dos">${esc(t.titulo)}</p><p class="dato una">${t.tipo === 'foto' ? junta('Foto', peso(t.bytes)) : junta(formato(t), t.duracion && tiempo(t.duracion), peso(t.bytes))}</p></div>${elegidos ? `<i class="cas">${ico('check', 17)}</i>` : `<button class="ico" data-a="menu" data-id="${t.id}" aria-label="Opciones de ${esc(t.titulo)}">${ico('mas', 23)}</button>`}</div>`;
};
const listas = () => S.tareas.filter(t => t.fase === 'lista').sort((a, b) => b.terminada - a.terminada);
function enVista() {
  if (privados) return S.bov.items.slice().sort((a, b) => b.terminada - a.terminada);
  const b = llano(texto.trim());
  return listas().filter(t => (!filtro || t.tipo === ['', 'video', 'audio', 'foto'][filtro]) && (!b || llano(t.titulo + ' ' + t.autor + ' ' + t.sitio).includes(b)));
}
const cabElegidos = l => { const m = l.filter(t => elegidos.has(t.id)); return `<div class="cab" style="padding:10px 18px 6px 6px"><button class="ico" data-a="no_elegir" aria-label="Dejar de elegir">${ico('cerrar', 21)}</button><div class="t"><h1 class="h2">${m.length === 1 ? '1 elegido' : m.length + ' elegidos'}</h1><p class="apoyo">${peso(m.reduce((s, t) => s + t.bytes, 0))}</p></div><button class="claro osc" data-a="todos">${m.length === l.length ? 'Ninguno' : 'Todos'}</button></div>`; };
const barraAcc = l => `<div class="acc">${l.map(([a, i, t, r]) => `<button data-a="${a}" class="${r || ''}">${ico(i, 23)}${t}</button>`).join('')}</div>`;
function verArchivos() {
  const todos = listas(), n = k => todos.filter(t => t.tipo === k).length;
  if (!todos.length) return ['Avacia', () => `<div class="rueda"><div class="pad cab" style="padding-top:14px"><h1 class="h1 t">Archivos</h1><button class="claro osc" data-a="privados">${ico('candado', 20)}Privados</button></div><div class="pad"><p class="apoyo" style="margin:8px 0 20px">Aquí verás lo que descargues. También queda en la app Archivos, carpeta a-Shell, YT_DOWNLOADER.</p><button class="boton" data-a="tab" data-v="0">${ico('descargar')}Descargar un video</button></div></div>`];
  const chips = ['Todo', 'Videos', 'Audio', ...(n('foto') ? ['Fotos'] : [])];
  if (filtro >= chips.length) filtro = 0;
  const l = enVista(), cab = elegidos ? cabElegidos(l) : `<div class="pad cab" style="padding-top:14px"><div class="t"><h1 class="h1">Archivos</h1><p class="apoyo" style="margin-top:5px">${[cuenta(n('video'), 'video'), cuenta(n('audio'), 'audio'), cuenta(n('foto'), 'foto')].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' y $1')}, ${peso(todos.reduce((s, t) => s + t.bytes, 0))}</p></div><button class="claro osc" data-a="privados">${ico('candado', 20)}Privados</button></div>`;
  return ['A' + chips.length, () => `<div id="cab"></div><div class="pad" style="padding-top:14px"><label class="campo buscar">${ico('buscar', 20)}<input id="buscar" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" placeholder="Buscar" aria-label="Buscar" value="${esc(texto)}"></label><div id="chips" role="tablist" style="display:flex;gap:8px;padding:10px 0 6px"></div></div><div class="rueda" id="lista" data-rueda="archivos"></div><div id="acc"></div>`, () => {
    parte('cab', cab);
    parte('chips', chips.map((c, k) => `<button class="chip" role="tab" aria-selected="${filtro === k}" data-a="filtro" data-v="${k}">${c}</button>`).join(''));
    parte('lista', (l.length ? l.map(t => itemLista(t)).join('') : `<p class="apoyo pad" style="padding-top:10px">${texto.trim() ? `Nada coincide con “${esc(texto.trim())}”.` : 'No tienes archivos de este tipo.'}</p>`) + '<div class="esp"></div>');
    parte('acc', elegidos ? barraAcc([['bloquear', 'candado', 'Bloquear'], ...(elegidos.size === 1 ? [['ver_elegido', 'compartir', 'Compartir']] : []), ['borrar', 'borrar', 'Borrar', 'rojo']]) : '');
  }];
}
function parte(id, h) { const e = $(id); if (e && e._h !== h) { e._h = h; const y = e.scrollTop; e.innerHTML = h; e.scrollTop = y; } }

// ───────── Privados ─────────
const DESFASE = (() => { let s = 7; return Array.from({ length: 22 }, () => { s = (s * 16807) % 2147483647; return s / 2147483647 * 2 - 1; }); })();
const COLORES = ['#C9C6C1', '#F2C230', '#2FC3CE', '#3FCB78', '#D4489F', '#FF3C3C', '#3F62E8'];
function senal(golpe = 0) {
  const c = $('senal'); if (!c) return;
  const w = c.width = c.clientWidth * devicePixelRatio, h = c.height = Math.max(c.clientHeight, 1) * devicePixelRatio, x = c.getContext('2d'), a = w / 7, f = h / DESFASE.length;
  const orden = c.classList.contains('abierta') ? 0 : 1;
  DESFASE.forEach((d, k) => { const dx = (d * 2.2 * orden + Math.sin(k * 2.4) * golpe * .9) * a; for (let i = -7; i < 14; i++) { x.fillStyle = COLORES[((i % 7) + 7) % 7]; x.fillRect(i * a + dx, k * f, a + 1, f + 1); } });
}
function sacudir() { const t0 = performance.now(), p = t => { const g = 1 - Math.min((t - t0) / 520, 1); senal(g); if (g > 0) requestAnimationFrame(p); }; requestAnimationFrame(p); }
const campoClave = (id, sug, fin) => `<div class="campo" style="margin-top:10px"><input id="${id}" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="64" enterkeyhint="${fin ? 'done' : 'next'}" placeholder="${sug}" aria-label="${sug}"><button type="button" class="ico" data-a="ojo" aria-label="Ver contraseña">${ico('ver', 21)}</button></div>`;
const esperan = () => porGuardar.length ? (porGuardar.length === 1 ? '1 archivo espera para bloquearse.' : `${porGuardar.length} archivos esperan para bloquearse.`) : '';
const trabajo = t => t ? `<div style="padding:14px 0 4px"><p class="fuerte">${t.total === 1 ? t.texto : `${t.texto} ${t.hechos} de ${t.total}`}</p><div class="barra" style="--p:${t.avance * 100}%"><i></i></div><p class="dato">No cierres a-Shell hasta que termine.</p></div>` : '';
function verPrivados() {
  const b = S.bov;
  if (b.abierta && porGuardar.length) { const ids = porGuardar; porGuardar = []; mandar('bloquear', { ids }); }
  if (!b.creada || cambiando) return ['Pcrear' + b.creada, () => `<canvas id="senal"></canvas><div class="rueda"><form class="pad" data-f="crear" style="padding-top:20px"><h1 class="h1">${b.creada ? 'Pon una contraseña nueva' : 'Crea tu contraseña'}</h1>
    ${b.creada ? '' : `<p class="apoyo" style="margin-top:6px">Los archivos que bloquees salen de la app Archivos y quedan cifrados dentro de a-Shell.</p><p class="apoyo" style="color:var(--marfil)">${esperan()}</p>`}
    ${campoClave('k1', 'Contraseña')}${campoClave('k2', 'Repite la contraseña', 1)}<p class="dato" style="margin-top:8px" id="nota">Letras, números o los dos. 4 como mínimo.</p>
    ${b.creada ? '' : '<p class="apoyo ambar" style="margin-top:12px">Anótala en un lugar seguro. Nadie puede recuperarla, ni la app. Si borras a-Shell, lo bloqueado se pierde.</p>'}
    <button class="boton" style="margin-top:16px" id="ok" disabled>${ico('candado')}<span>${b.creada ? 'Cambiar contraseña' : 'Crear contraseña'}</span></button><button type="button" class="claro osc" style="width:100%;margin-top:10px" data-a="volver">Volver</button></form><div class="esp"></div></div>`, null, () => senal()];
  if (!b.abierta) return ['Ppuerta', () => `<canvas id="senal"></canvas><div class="rueda"><form class="pad" data-f="abrir" style="padding-top:20px"><h1 class="h1">Privados</h1><p class="apoyo" style="margin-top:6px">${esperan() || 'Escribe tu contraseña para ver lo que bloqueaste.'}</p><div id="trabajo"></div>
    ${campoClave('k', 'Contraseña', 1)}<p class="apoyo ambar" style="margin-top:8px" id="nota"></p><button class="boton" style="margin-top:10px" id="ok" disabled>${ico('abierto')}<span>Abrir</span></button><button type="button" class="claro osc" style="width:100%;margin-top:10px" data-a="volver">Volver</button>
    <button type="button" class="apoyo" style="padding:18px 0" data-a="olvide">Olvidé mi contraseña</button></form></div>`, () => parte('trabajo', trabajo(b.trabajo)), () => senal()];
  const l = enVista();
  return ['Plista', () => `<canvas id="senal" class="abierta"></canvas><div id="cab"></div><div class="rueda" id="lista" data-rueda="privados"></div><div id="acc"></div>`, () => {
    parte('cab', elegidos ? cabElegidos(l) : `<div class="cab" style="padding:8px 8px 6px 6px"><button class="ico" data-a="volver" aria-label="Volver a Archivos" style="color:var(--marfil)">${ico('atras')}</button><div class="t"><h1 class="h1">Privados</h1>${l.length ? `<p class="apoyo" style="margin-top:3px">${cuenta(l.length, 'archivo')}, ${peso(l.reduce((s, t) => s + t.bytes, 0))}</p>` : ''}</div><button class="ico" data-a="op_privados" aria-label="Opciones de Privados" style="color:var(--marfil)">${ico('mas', 24)}</button></div>`);
    parte('lista', (b.trabajo ? `<div class="pad">${trabajo(b.trabajo)}</div>` : '') + (l.length ? l.map(t => itemLista(t, 1)).join('') : b.trabajo ? '' : '<p class="apoyo pad" style="padding-top:14px">Todavía no bloqueas nada. En Archivos, mantén presionado un video, elige los que quieras y toca Bloquear.</p>') + '<div class="esp"></div>');
    parte('acc', elegidos ? barraAcc([['sacar', 'abierto', 'Quitar bloqueo'], ['borrar', 'borrar', 'Borrar', 'rojo']]) : '');
  }, () => senal()];
}

// ───────── Ajustes ─────────
function verAjustes() {
  const p = S.prefs, m = S.motor, ocupado = m.fase === 'actualizando' || m.fase === 'preparando';
  const v = (a, t, d, x) => `<button class="fila aj" data-a="${a}"><span><b>${t}</b><span class="dato">${d}</span></span><b class="val">${x}</b></button>`;
  const s = (k, t, d) => `<button class="fila aj" role="switch" aria-checked="${p[k]}" data-a="pref" data-v="${k}"><span><b>${t}</b><span class="dato">${d}</span></span><i class="sw"></i></button>`;
  return ['J' + JSON.stringify([p, m, S.cookies]), () => `<div class="rueda pad" data-rueda="ajustes"><h1 class="h1" style="padding-top:14px">Ajustes</h1>
  <h2 class="grupo">Al descargar</h2>${v('a_calidad', 'Calidad preferida', 'La que se marca al abrir un link', p.calidad + 'p')}${v('a_audio', 'Formato de audio', p.audio === 'mp3' ? 'Abre en cualquier equipo' : 'El sonido original, sin convertir', p.audio.toUpperCase())}
  ${s('subtitulos', 'Subtítulos en español', 'Los agrega cuando el video los tiene')}${s('sin_pat', 'Quitar patrocinios', 'Corta la publicidad que lee el creador, en YouTube')}
  <h2 class="grupo">Motor</h2><div class="fila aj"><span><b>yt-dlp ${esc(m.version)}</b><span class="dato">${m.fase === 'actualizando' ? 'Actualizando. Tarda de 1 a 3 minutos' : m.fase === 'preparando' ? 'Preparando' : m.fase === 'reabrir' ? 'Cierra y abre la app para usar la nueva' : 'Trae el motor y la app más recientes'}</span></span><button class="claro osc" data-a="actualizar"${ocupado || m.fase === 'reabrir' ? ' disabled' : ''}>${ocupado ? 'Espera' : 'Actualizar'}</button></div>
  <div class="fila aj"><span><b>Componentes</b><span class="dato">${m.ffmpeg ? 'ffmpeg listo: une video y audio, y convierte a MP3' : 'Falta ffmpeg: solo se bajan archivos únicos'}. ${m.node ? 'JavaScript listo: YouTube da todas sus calidades' : 'Sin JavaScript: YouTube puede negar algunas calidades. Actualiza a-Shell en la App Store'}.</span></span></div>
  ${v(S.cookies ? 'sin_cookies' : 'cookies', 'Cookies', S.cookies ? 'Cargadas. Sirven para contenido con cuenta' : 'Para contenido que pide iniciar sesión', S.cookies ? 'Quitar' : 'Cargar')}${v('registro', 'Registro', 'Qué hizo el motor, por si algo falla', 'Ver')}
  <h2 class="grupo">App</h2>${v('salir', 'Cerrar la app', 'Vuelve a la terminal de a-Shell', 'Cerrar')}
  <p class="dato" style="padding:20px 0 24px">YT_DOWNLOADER ${esc(S.version)}<br>Los archivos quedan en la app Archivos, carpeta a-Shell, YT_DOWNLOADER. iOS detiene la descarga si sales de a-Shell; al volver, sigue donde quedó.</p></div>`];
}

// ───────── Pintado ─────────
const posiciones = mem.get('pos', {});
function pintar() {
  if (!S) return;
  const [k, h, poco, tras] = tab === 0 ? verDescargar() : tab === 1 ? (privados ? verPrivados() : verArchivos()) : verAjustes();
  const c = tab + k;
  if (c !== clave) {
    const r = vista.querySelector('[data-rueda]'); if (r) posiciones[r.dataset.rueda] = r.scrollTop;
    clave = c; vista.innerHTML = h();
    if (tras) { tras(); setTimeout(tras, 460); }
    if (poco) poco();
    const n = vista.querySelector('[data-rueda]'); if (n) n.scrollTop = posiciones[n.dataset.rueda] || 0;
  } else if (poco) poco();
  if (tab === 0) avanzar();
  document.querySelectorAll('nav button').forEach((b, i) => b.setAttribute('aria-selected', i === tab));
}
function irA(t) { tab = t; elegidos = null; if (privados) salirPrivados(); mem.set('tab', t); pintar(); }
function salirPrivados() { privados = false; porGuardar = []; cambiando = false; elegidos = null; mandar('cerrar_privados'); pintar(); }
function elegir(e) { Object.assign(S.lectura.e, e); mandar('elegir', { e }); pintar(); }
function cambiarLista(e) { Object.assign(S.lectura, e); mandar('elegir', { e }); pintar(); }

function abrirHoja(h) { cerrarHoja(); hoja = document.createElement('div'); hoja.innerHTML = `<div class="velo" data-a="cerrar_hoja"></div><div class="hoja" role="dialog" aria-modal="true">${h}</div>`; document.body.append(hoja); }
function cerrarHoja() { hoja?.remove(); hoja = null; }
const op = (a, i, t, id = '', c = '') => `<button class="op ${c}" data-a="${a}" data-id="${id}">${i ? ico(i) : ''}<span>${t}</span></button>`;
function opciones(t, l, v, f) { abrirHoja(`<h2 class="h2 in">${t}</h2>` + l.map(([k, n]) => `<button class="op" data-a="opcion" data-v="${k}"><span>${n}</span>${k === v ? ico('check') : ''}</button>`).join('')); opciones.f = v => f(l.find(x => String(x[0]) === v)[0]); }
function confirmar(t, d, b, f) { abrirHoja(`<div class="in"><h2 class="fuerte">${t}</h2><p class="apoyo" style="margin:4px 0 16px">${d}</p><div class="par"><button class="claro osc" data-a="cerrar_hoja">Conservar</button><button class="claro" data-a="confirmar">${ico('borrar', 20)}${b}</button></div></div>`); confirmar.f = f; }

// ───────── Reproductor ─────────
let cine = null;
function reproducir(t, p) {
  const url = (p ? 'pm/' : 'm/') + t.id, e = document.createElement('div');
  e.id = 'cine';
  e.innerHTML = `<header><button class="ico" data-a="cerrar_cine" aria-label="Cerrar" style="color:var(--marfil)">${ico('cerrar', 21)}</button><p class="una" style="flex:1;font-weight:560">${esc(t.titulo)}</p></header>` +
    (t.tipo === 'foto' ? `<img class="foto" src="${p ? url : 'mini/' + t.id}" alt="">` : t.tipo === 'audio' ? `<div style="flex:1;display:grid;place-items:center;padding:18px">${imagen(fuente(t, p), null, '" style="width:min(80vw,52vh);aspect-ratio:1;border-radius:8px').replace('style="--p:100%"', '')}</div><audio controls src="${url}"></audio>` : `<video controls src="${url}"${fuente(t, p) ? ` poster="${esc(fuente(t, p))}"` : ''}></video>`);
  document.body.append(e);
  cine = { e, t, pm: p, m: e.querySelector('video,audio') };
  if (cine.m) {
    const k = 'yt.pos.' + t.id, m = cine.m;
    m.addEventListener('loadedmetadata', () => { const s = +(localStorage.getItem(k) || 0); if (s > 5 && s < m.duration - 8) m.currentTime = s; }, { once: true });
    m.addEventListener('timeupdate', () => { try { localStorage.setItem(k, m.currentTime > m.duration - 8 ? 0 : m.currentTime); } catch { } });
    m.addEventListener('error', () => avisar('Este iPhone no reproduce ese formato. Prueba con Compartir.'));
    m.play().catch(() => { });
  }
}
function cerrarCine() { if (!cine) return; if (cine.m) { cine.m.pause(); cine.m.removeAttribute('src'); cine.m.load(); } cine.e.remove(); cine = null; }

// ───────── Toques ─────────
async function copiar(t) { try { await navigator.clipboard.writeText(t); } catch { await mandar('copiar', { texto: t }); } avisar('Copiado'); }
const ACC = {
  tab: v => irA(+v),
  async pegar() {
    let t = '';
    try { t = await navigator.clipboard.readText(); } catch { return mandar('pegar'); }
    if (/https?:\/\//.test(t)) mandar('leer', { texto: t }); else avisar('No hay un link copiado');
  },
  releer: () => mandar('leer', { texto: S.lectura.url, lista: S.lectura.como_lista }),
  detalle: () => $('detalle').classList.toggle('oculto'),
  e_tipo: v => elegir({ tipo: v }), e_n: v => elegir({ n: +v }), e_audio: v => elegir({ audio: v }),
  e_subs: () => elegir({ subs: !S.lectura.e.subs }), e_corte() { elegir({ corte: !S.lectura.e.corte }); if (S.lectura.e.corte) { const r = vista.querySelector('.rueda'); r.scrollTop = r.scrollHeight; } },
  idiomas() { const i = S.lectura.info.idiomas; opciones('Idioma del audio', i.map(x => [x.original ? '' : x.codigo, esc(idioma(x.codigo)) + (x.original ? ' (original)' : '')]), S.lectura.e.idioma, v => elegir({ idioma: v })); },
  ver_lista: () => mandar('leer', { texto: S.lectura.info.url_lista, lista: true }),
  l_que: v => cambiarLista({ que: v }), l_res: () => opciones('Calidad máxima', CAL, S.lectura.res, v => cambiarLista({ res: v })),
  l_todos() { const n = S.lectura.info.entradas.length; cambiarLista({ marcados: S.lectura.marcados.length === n ? [] : [...Array(n).keys()] }); },
  l_uno(v) { const m = S.lectura.marcados; cambiarLista({ marcados: m.includes(+v) ? m.filter(x => x !== +v) : [...m, +v] }); },
  pausar: (v, id) => mandar('pausar', { ids: [id] }), reanudar: (v, id) => mandar('reanudar', { ids: [id] }), quitar: (v, id) => mandar('quitar', { ids: [id] }),
  reproducir(v, id) { cerrarHoja(); const t = (privados ? S.bov.items : S.tareas).find(x => x.id === id); if (t) reproducir(t, privados); },
  ver(v, id) { cerrarHoja(); mandar('ver', { ids: [id] }); },
  filtro(v) { filtro = +v; mem.set('filtro', filtro); pintar(); },
  abrir(v, id) { if (elegidos) { elegidos.has(id) ? elegidos.delete(id) : elegidos.add(id); if (!elegidos.size) elegidos = null; pintar(); } else ACC.reproducir(v, id); },
  no_elegir() { elegidos = null; pintar(); },
  todos() { const l = enVista(); elegidos = elegidos.size === l.length ? null : new Set(l.map(t => t.id)); pintar(); },
  elegir_desde(v, id) { cerrarHoja(); elegidos = new Set([id]); pintar(); },
  menu(v, id) {
    const t = (privados ? S.bov.items : S.tareas).find(x => x.id === id); if (!t) return;
    abrirHoja(`<h2 class="fuerte dos in" style="padding-bottom:0">${esc(t.titulo)}</h2><p class="apoyo in">${esc(junta(t.autor, t.sitio !== t.autor && t.sitio)) || formato(t)}</p>` + op('reproducir', t.tipo === 'foto' ? 'ver' : 'play', t.tipo === 'foto' ? 'Ver' : 'Reproducir', id) +
      (privados ? op('sacar', 'abierto', 'Quitar bloqueo y devolver a Archivos', id) : op('bloquear', 'candado', 'Bloquear con contraseña', id) + op('ver', 'compartir', t.tipo === 'audio' ? 'Compartir' : 'Compartir o guardar en Fotos', id) + (t.url ? op('copiar_link', 'copiar', 'Copiar link', id) + op('otra_vez', 'descargar', 'Descargar en otro formato', id) : '')) +
      op('elegir_desde', 'varios', 'Elegir varios', id) + op('borrar', 'borrar', 'Borrar', id, 'rojo'));
  },
  copiar_link(v, id) { cerrarHoja(); copiar(S.tareas.find(t => t.id === id).url); },
  otra_vez(v, id) { cerrarHoja(); const u = S.tareas.find(t => t.id === id).url; irA(0); mandar('leer', { texto: u }); },
  bloquear(v, id) { cerrarHoja(); porGuardar = id ? [id] : [...elegidos]; elegidos = null; privados = true; pintar(); },
  ver_elegido() { const id = [...elegidos][0]; elegidos = null; pintar(); mandar('ver', { ids: [id] }); },
  sacar(v, id) { cerrarHoja(); const ids = id ? [id] : [...elegidos]; elegidos = null; mandar('sacar', { ids }); pintar(); },
  borrar(v, id) {
    const ids = id ? [id] : [...elegidos], p = privados;
    confirmar(ids.length === 1 ? '¿Borrar este archivo?' : `¿Borrar ${ids.length} archivos?`, `Se quita${ids.length > 1 ? 'n' : ''} de tu teléfono. No se puede deshacer.`, 'Borrar', () => { elegidos = null; mandar(p ? 'borrar_privados' : 'borrar', { ids }); pintar(); });
  },
  confirmar() { cerrarHoja(); confirmar.f(); }, opcion(v) { cerrarHoja(); opciones.f(v); }, cerrar_hoja: cerrarHoja, cerrar_cine: cerrarCine,
  privados() { elegidos = null; privados = true; pintar(); },
  volver() { if (cambiando) { cambiando = false; pintar(); } else salirPrivados(); },
  ojo(v, id, b) { const i = b.previousElementSibling, ver = i.type === 'password'; i.type = ver ? 'text' : 'password'; b.innerHTML = ico(ver ? 'ocultar' : 'ver', 21); b.setAttribute('aria-label', ver ? 'Ocultar contraseña' : 'Ver contraseña'); i.focus(); },
  olvide: () => abrirHoja('<div class="in"><h2 class="h2">Olvidé mi contraseña</h2><p class="apoyo" style="margin:10px 0 16px">La contraseña es la única llave de esos archivos y no está guardada en ningún lado, así que no se puede recuperar. Si ya no la recuerdas, solo queda borrar Privados y empezar de nuevo.</p><button class="claro osc" style="width:100%" data-a="olvide_borrar">Borrar Privados</button></div>'),
  olvide_borrar: () => confirmar('¿Borrar todo lo bloqueado?', 'Se borran para siempre los archivos de Privados y la contraseña. No se puede deshacer.', 'Borrar todo', () => mandar('borrar_privados_todo')),
  op_privados: () => abrirHoja('<h2 class="h2 in">Privados</h2>' + op('cambiar_clave', 'llave', 'Cambiar contraseña') + op('cerrar_ya', 'candado', 'Cerrar ahora')),
  cambiar_clave() { cerrarHoja(); cambiando = true; pintar(); }, cerrar_ya() { cerrarHoja(); salirPrivados(); },
  a_calidad: () => opciones('Calidad preferida', CAL, S.prefs.calidad, v => mandar('prefs', { p: { calidad: v } })),
  a_audio: () => opciones('Formato de audio', [['mp3', 'MP3'], ['m4a', 'M4A']], S.prefs.audio, v => mandar('prefs', { p: { audio: v } })),
  pref: v => mandar('prefs', { p: { [v]: !S.prefs[v] } }),
  cookies: () => abrirHoja('<div class="in"><h2 class="h2">Cargar cookies</h2><p class="apoyo" style="margin:10px 0">Algunos sitios solo muestran el video si iniciaste sesión. Exporta tus cookies desde el navegador de tu PC con una extensión que genere cookies.txt, pásalo al iPhone y elígelo aquí.</p><p class="apoyo ambar" style="margin-bottom:16px">Ese archivo da acceso a tu cuenta. No lo compartas y bórralo de Archivos después de cargarlo.</p><label class="boton">' + ico('carpeta') + 'Elegir cookies.txt<input type="file" id="galletas" accept=".txt,text/plain" style="display:none"></label></div>'),
  sin_cookies: () => mandar('cookies', { texto: '' }),
  async registro() { const r = (await mandar('registro'))?.registro || []; abrirHoja(`<div class="in"><h2 class="h2">Registro</h2><button class="claro" style="margin:12px 0" data-a="copiar_registro">${ico('copiar', 20)}Copiar todo</button><p class="dato reg" id="reg">${esc(r.slice(-120).reverse().join('\n\n')) || 'Todavía no hay movimientos.'}</p></div>`); ACC.reg = r.join('\n'); },
  copiar_registro: () => copiar(ACC.reg),
  salir: () => confirmarSalir(),
  salir_ya() { cerrarHoja(); fin = true; mandar('salir'); setTimeout(() => { document.body.innerHTML = '<div style="position:fixed;inset:0;display:grid;place-content:center;padding:30px;text-align:center;background:#000"><h1 class="h1">App cerrada</h1><p class="apoyo" style="margin-top:10px">Toca el ícono de terminal, arriba a la izquierda. Para volver a abrirla escribe <b style="color:var(--marfil)">ytdl</b>.</p></div>'; }, 300); },
};
const CAL = [[2160, '2160p (4K)'], [1440, '1440p (2K)'], [1080, '1080p'], [720, '720p'], [480, '480p'], [360, '360p']].filter(c => AV1 || c[0] <= 1080);
function confirmarSalir() { const n = S.tareas.filter(activa).length; if (n || S.bov.trabajo) { avisar(S.bov.trabajo ? 'Espera a que termine Privados' : 'Pausa la descarga antes de cerrar'); return; } ACC.salir_ya(); }

let largo = null, mantuvo = false;
document.addEventListener('click', ev => {
  atras();
  if (mantuvo) { mantuvo = false; ev.preventDefault(); return; }
  const b = ev.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const f = ACC[b.dataset.a] || (() => mandar(b.dataset.a));
  f(b.dataset.v, b.dataset.id || '', b);
});
document.addEventListener('pointerdown', ev => {
  mantuvo = false;
  const b = ev.target.closest('.item[data-a=abrir]'); if (!b || ev.target.closest('[data-a=menu]')) return;
  const x = ev.clientX, y = ev.clientY;
  largo = { x, y, t: setTimeout(() => { largo = null; mantuvo = true; ACC.abrir_largo(b.dataset.id); }, 480) };
});
ACC.abrir_largo = id => { elegidos = elegidos || new Set(); elegidos.has(id) ? elegidos.delete(id) : elegidos.add(id); if (!elegidos.size) elegidos = null; pintar(); };
const soltar = () => { if (largo) { clearTimeout(largo.t); largo = null; } };
document.addEventListener('pointermove', ev => { if (largo && Math.hypot(ev.clientX - largo.x, ev.clientY - largo.y) > 9) soltar(); });
['pointerup', 'pointercancel', 'scroll'].forEach(e => document.addEventListener(e, soltar, true));
document.addEventListener('contextmenu', ev => { if (!ev.target.closest('input,.reg')) ev.preventDefault(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('.item[tabindex]')) ev.target.click(); });

document.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = ev.target.dataset.f;
  if (f === 'link') { const i = $('link'); if (i.value.trim()) { const t = i.value; i.value = ''; i.blur(); mandar('leer', { texto: t }); } return; }
  const ok = $('ok'); if (ok.disabled) { if (f === 'crear' && document.activeElement === $('k1')) $('k2').focus(); return; }
  const txt = ok.querySelector('span'), antes = txt.textContent;
  ok.disabled = true; txt.textContent = f === 'abrir' ? 'Abriendo' : 'Guardando'; document.activeElement?.blur();
  if (f === 'crear') {
    const c = $('k1').value, nueva = !S.bov.creada, r = await mandar(nueva ? 'crear_clave' : 'cambiar_clave', { clave: c });
    if (r?.ok) { if (!nueva) avisar('Contraseña cambiada'); cambiando = false; clave = ''; pintar(); } else { avisar('No se pudo guardar la contraseña'); txt.textContent = antes; ok.disabled = false; }
  } else {
    const r = await mandar('abrir_clave', { clave: $('k').value });
    if (r?.ok) return;
    txt.textContent = antes; $('k').value = ''; sacudir();
    if (r?.espera) esperar(r.espera);
    else $('nota').textContent = r?.error ? 'La contraseña es correcta, pero no se pudo leer la lista. Mira el Registro en Ajustes.' : r?.quedan === 1 ? 'Contraseña incorrecta. Queda 1 intento antes de esperar.' : `Contraseña incorrecta. Quedan ${r?.quedan ?? 0} intentos.`;
  }
});
let bloqueo = 0;
function esperar(s) { bloqueo = Date.now() + s * 1000; const p = () => { const n = $('nota'), q = Math.ceil((bloqueo - Date.now()) / 1000); if (!n || !$('k')) return; if (q <= 0) { n.textContent = ''; $('ok').disabled = !$('k').value; return; } n.textContent = `Demasiados intentos. Prueba otra vez en ${q >= 120 ? Math.floor(q / 60) + ' min' : q + ' s'}.`; setTimeout(p, 500); }; p(); }
const segundos = t => { const p = t.replace(/[.,;]/g, ':').split(':').map(x => parseInt(x || '0', 10)); return p.some(isNaN) ? null : p.reduce((a, b) => a * 60 + b, 0); };
document.addEventListener('input', ev => {
  const i = ev.target;
  if (i.id === 'link') { const m = i.value.match(/https?:\/\/\S+/); if (m && i.value.length - (i._n || 0) > 8) { i.value = ''; i.blur(); mandar('leer', { texto: m[0] }); } i._n = i.value.length; }
  else if (i.id === 'buscar') { texto = i.value; pintar(); }
  else if (i.id === 'k') { $('ok').disabled = !i.value || Date.now() < bloqueo; if (Date.now() >= bloqueo) $('nota').textContent = ''; }
  else if (i.id === 'k1' || i.id === 'k2') {
    const a = $('k1').value, b = $('k2').value, mal = b && b.length >= a.length && a !== b;
    $('ok').disabled = a.length < 4 || a !== b;
    $('nota').textContent = a && a.length < 4 ? 'Usa 4 letras o números como mínimo.' : mal ? 'Las dos contraseñas no coinciden.' : 'Letras, números o los dos. 4 como mínimo.';
    $('nota').classList.toggle('ambar', !!mal);
  } else if (i.id === 'r_desde' || i.id === 'r_hasta') {
    const l = S.lectura, e = l.e, d = l.info.duracion;
    if (i.id === 'r_desde') { e.desde = Math.min(+i.value, e.hasta - 1); i.value = e.desde; } else { e.hasta = Math.max(+i.value, e.desde + 1); i.value = e.hasta; }
    $('rango').style.setProperty('--a', e.desde / d * 100 + '%'); $('rango').style.setProperty('--b', e.hasta / d * 100 + '%');
    $('t_desde').value = tiempo(e.desde); $('t_hasta').value = tiempo(e.hasta); $('cta').textContent = cta(l.info, e);
    clave = tab + 'V' + JSON.stringify(e) + l.info.url;
  }
});
document.addEventListener('change', async ev => {
  const i = ev.target;
  if (i.id === 'r_desde' || i.id === 'r_hasta') elegir({ desde: S.lectura.e.desde, hasta: S.lectura.e.hasta });
  else if (i.id === 't_desde' || i.id === 't_hasta') { const s = segundos(i.value), d = S.lectura.info.duracion; if (s === null) { clave = ''; pintar(); } else elegir({ [i.id.slice(2)]: Math.min(Math.max(s, 0), d) }); }
  else if (i.id === 'galletas' && i.files[0]) { const t = await i.files[0].text(); cerrarHoja(); mandar('cookies', { texto: t.slice(0, 2000000) }); }
});
document.addEventListener('focusin', ev => { if (ev.target.matches('input:not([type=range]):not([type=file])')) document.body.classList.add('escribe'); });
document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches?.('input:not([type=range])')) document.body.classList.remove('escribe'); }, 60));

// Deslizar desde el borde izquierdo lleva a la terminal si la página no tiene adónde volver: con esta entrada, vuelve un paso atrás
function atras() { if (!history.state?.yt) history.pushState({ yt: 1 }, ''); }
window.addEventListener('popstate', () => {
  if (cine) cerrarCine(); else if (hoja) cerrarHoja(); else if (elegidos) ACC.no_elegir(); else if (privados) ACC.volver();
  else if (tab) irA(0); else if (['video', 'lista', 'fallo'].includes(S?.lectura.tipo)) mandar('cerrar_lectura');
  atras();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (privados) { cerrarCine(); vista.style.visibility = 'hidden'; navigator.sendBeacon('a/cerrar_privados', '{}'); } mem.set('pos', posiciones); }
  else vista.style.visibility = '';
});
window.addEventListener('resize', () => senal());
atras();
sondear();
