import { createEngine, monsFromSave } from './engine.js?v=20261229a';

const GAME_ORIGIN = 'https://pokecatch-online.app';
const SAVE_KEY = 'pokecatch-coach-save';
const MSG_READY = 'pokecatch-coach:listo';
const MSG_SAVE = 'pokecatch-coach:partida';

const TYPE_ES = {
  normal: ['Normal', '#9fa19f'], fire: ['Fuego', '#e62829'], water: ['Agua', '#2980ef'], grass: ['Planta', '#3fa129'],
  electric: ['Eléctrico', '#d4a800'], ice: ['Hielo', '#3dcef3'], fighting: ['Lucha', '#ff8000'], poison: ['Veneno', '#9141cb'],
  ground: ['Tierra', '#915121'], flying: ['Volador', '#81b9ef'], psychic: ['Psíquico', '#ef4179'], bug: ['Bicho', '#91a119'],
  rock: ['Roca', '#afa981'], ghost: ['Fantasma', '#704170'], dragon: ['Dragón', '#5060e1'], dark: ['Siniestro', '#624d4e'],
  steel: ['Acero', '#60a1b8'], fairy: ['Hada', '#ef70ef'],
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('es-ES', { maximumFractionDigits: d, minimumFractionDigits: d }) : '∞');

let GAME = null;
let SAVE = null;
let E = null;
let MONS = [];
let DAY = null;
let currentTab = 'raids';
let SIM = null; // motor real del juego (se arranca solo cuando hace falta)
let renderToken = 0;
// Equipo sugerido con o sin legendarios (y singulares). Se recuerda entre visitas.
const LEG_KEY = 'pokecatch-coach-legendarios';
let NOLEG = localStorage.getItem(LEG_KEY) === 'no';
const teamPool = () => (NOLEG ? MONS.filter((m) => !E.isLegend(m.id)) : MONS);
const legKey = () => (NOLEG ? 'noleg:' : '');
// «Mejor equipo a rango 5»: tus Pokémon como si todos estuvieran a rango 5 (los que ya lo están, igual).
const r5 = (ms) => withRank(ms, RANK_MAX());
const TEAM_TABS = ['raids', 'mega', 'bloc', 'wb', 'tower', 'zones', 'elite5', 'custom'];

// --------------------------------------------------------------------------------------------
// Arranque

async function boot() {
  setupBookmarklet();
  setupUpload();
  listenForGame();
  try {
    GAME = await (await fetch('data/game.json')).json();
    $('#game-version').textContent = `(v${GAME.version})`;
  } catch (e) {
    $('#boot').textContent = 'No se han podido cargar los datos del juego (data/game.json).';
    return;
  }
  $('#boot').hidden = true;
  if (location.hash.startsWith(PARTIDA)) {
    try {
      useSave(await saveFromHash(), true);
      return;
    } catch (err) {
      showOnboarding();
      loadError('La partida recibida no es válida: ' + err.message);
      return;
    }
  }
  const stored = localStorage.getItem(SAVE_KEY);
  if (stored) {
    try { useSave(JSON.parse(stored), false); return; } catch { localStorage.removeItem(SAVE_KEY); }
  }
  showOnboarding();
}

function showOnboarding() {
  $('#onboarding').hidden = false;
  $('#app').hidden = true;
  $('#trainer').hidden = true;
}

// --------------------------------------------------------------------------------------------
// Carga de la partida: marcador (postMessage desde el juego) o archivo

// El marcador: en la página del juego lee la partida, la comprime (gzip) y abre el Coach en la
// MISMA pestaña con la partida en el fragmento de la dirección (#partida=...). El fragmento no se
// envía a ningún servidor y el Coach lo borra en cuanto lo lee. Funciona igual en el móvil, donde
// Chrome congela las pestañas en segundo plano y no sirve pasar mensajes entre pestañas.
const PARTIDA = '#partida=';
function bookmarkletCode(coach) {
  return `(async()=>{var C=${JSON.stringify(coach)};if(location.hostname!=='pokecatch-online.app'){alert('Abre primero pokecatch-online.app y usa este marcador allí.');return}`
    + `var s=localStorage.getItem('gachamon-save-v1');if(!s){alert('No encuentro tu partida en este navegador: inicia sesión en el juego y espera a que cargue.');return}`
    + `try{var b=new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()),t='';for(var i=0;i<b.length;i+=32768)t+=String.fromCharCode.apply(null,b.subarray(i,i+32768));`
    + `location.href=C+'${PARTIDA}'+btoa(t).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')}catch(e){alert('No he podido preparar tu partida: '+e.message)}})()`;
}

const isTouch = () => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

function setupBookmarklet() {
  const coach = location.href.split('#')[0];
  const url = 'javascript:' + encodeURIComponent(bookmarkletCode(coach));
  const a = $('#bookmarklet');
  a.href = url;
  a.addEventListener('click', (e) => {
    e.preventDefault();
    if (isTouch()) $('#mobile-steps').open = true;
    else alert('Arrastra este botón a tu barra de marcadores y púlsalo estando en el juego.');
  });
  const ta = $('#bookmarklet-text');
  ta.value = url;
  ta.addEventListener('focus', () => ta.select());
  $('#copy-bookmarklet').addEventListener('click', () => copyBookmarklet(url));
}

// Copiar el código del marcador: API del portapapeles y, si falla, el método clásico con el cuadro de texto.
async function copyBookmarklet(url) {
  const out = $('#copy-status');
  const ta = $('#bookmarklet-text');
  let ok = false;
  try {
    await navigator.clipboard.writeText(url);
    ok = true;
  } catch { /* se prueba el otro método */ }
  if (!ok) {
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    try { ok = document.execCommand('copy'); } catch { ok = false; }
  }
  out.className = 'copy-status ' + (ok ? 'ok' : 'bad');
  out.textContent = ok
    ? 'Copiado. Ahora crea el marcador (pasos 2 y 3) y pega el código en su dirección.'
    : 'No he podido copiarlo automáticamente: mantén pulsado el cuadro de abajo, «Seleccionar todo» y «Copiar».';
}

// Partida que llega en la dirección (#partida=...), puesta por el marcador.
async function saveFromHash() {
  if (!location.hash.startsWith(PARTIDA)) return null;
  const b64 = location.hash.slice(PARTIDA.length).replace(/-/g, '+').replace(/_/g, '/');
  history.replaceState(null, '', location.pathname + location.search);
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  return JSON.parse(text);
}

function listenForGame() {
  window.addEventListener('message', (e) => {
    if (e.origin !== GAME_ORIGIN || !e.data || e.data.tipo !== MSG_SAVE) return;
    try {
      useSave(JSON.parse(e.data.save), true);
      history.replaceState(null, '', location.pathname + location.search);
    } catch (err) {
      loadError('La partida recibida no es válida: ' + err.message);
    }
  });
  if (location.hash === '#desde-juego' && window.opener) {
    let tries = 0;
    const ping = setInterval(() => {
      if (SAVE && tries > 2) return clearInterval(ping);
      try { window.opener.postMessage(MSG_READY, GAME_ORIGIN); } catch {}
      if (++tries > 40) clearInterval(ping);
    }, 300);
  }
}

function setupUpload() {
  const drop = $('#drop'), file = $('#file');
  const read = (f) => f && f.text().then((t) => useSave(JSON.parse(t), true)).catch((err) => loadError('No he podido leer el archivo: ' + err.message));
  file.addEventListener('change', () => read(file.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); read(e.dataTransfer.files[0]); });
}

function loadError(msg) {
  const el = $('#load-error');
  el.textContent = msg;
  el.hidden = false;
}

function useSave(save, persist) {
  if (!GAME) throw new Error('Los datos del juego aún no han cargado');
  const mons = monsFromSave(save).filter((m) => GAME.species[m.id]);
  SAVE = save;
  MONS = mons;
  E = createEngine(GAME, SAVE);
  SIM?.destroy();
  SIM = createEstimateSim();
  ZONE_RESULTS.clear();
  COMPARE.clear();
  SIMSTATE = null;
  if (persist) {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch {}
  }
  $('#onboarding').hidden = true;
  $('#load-error').hidden = true;
  $('#app').hidden = false;
  renderTrainer();
  renderTabs();
  // Al llegar el archivo diario solo se redibujan las pestañas que lo usan (no se pierde lo que estés escribiendo).
  loadDayFile().then(() => { if (['raids', 'mega', 'bloc'].includes(currentTab)) render(); });
  render();
}

// Cambios a mano en la colección (pestaña «Mi colección»): se aplican sobre la partida guardada en este
// navegador. Al volver a cargar la partida desde el juego se sustituyen por los datos reales.
function applyEdits() {
  SAVE.coachEdits = (SAVE.coachEdits || 0) + 1;
  MONS = monsFromSave(SAVE).filter((m) => GAME.species[m.id]);
  E = createEngine(GAME, SAVE);
  SIM?.destroy();
  SIM = createEstimateSim();
  ZONE_RESULTS.clear(); E5_ERRORS.clear(); COMPARE.clear(); SIMSTATE = null;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(SAVE)); } catch {}
  renderTrainer();
}

function renderTrainer() {
  const t = SAVE.trainer || {};
  const shinies = MONS.filter((m) => m.shiny).length;
  const updated = SAVE.updatedAt ? new Date(SAVE.updatedAt).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const el = $('#trainer');
  el.hidden = false;
  el.innerHTML = `<span><b>${esc(t.name || 'Entrenador')}</b>${t.tag ? ' #' + esc(t.tag) : ''}</span>
    <span>${fmt(MONS.length)} Pokémon · <span class="shiny">${fmt(shinies)} ★</span></span>
    <span class="muted">Partida del ${esc(updated)}${SAVE.coachEdits ? ' · con cambios a mano' : ''}</span>
    <button class="link" id="forget">Olvidar partida</button>`;
  $('#forget').addEventListener('click', () => {
    localStorage.removeItem(SAVE_KEY);
    SAVE = null; MONS = []; E = null;
    SIM?.destroy(); SIM = null; ZONE_RESULTS.clear(); E5_ERRORS.clear(); COMPARE.clear(); SIMSTATE = null;
    showOnboarding();
  });
}

// --------------------------------------------------------------------------------------------
// Archivo diario público del juego (raids, mega-raid, jefe del bloque)

const parisDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

async function loadDayFile() {
  if (DAY || !GAME.config.DAY_FILE) return;
  for (const offset of [0, -1]) {
    const day = parisDay(new Date(Date.now() + offset * 864e5));
    try {
      const r = await fetch(GAME.config.DAY_FILE + day + '.json', { cache: 'no-cache' });
      if (r.ok) { DAY = await r.json(); DAY.today = day; return; }
    } catch {}
  }
  DAY = { failed: true };
}

// --------------------------------------------------------------------------------------------
// Pestañas

const TABS = [
  ['raids', 'Raids de hoy'],
  ['mega', 'Mega-raid'],
  ['bloc', 'Jefe del bloque'],
  ['wb', 'Jefe mundial'],
  ['tower', 'Torre'],
  ['zones', 'Legendarios y Élite'],
  ['elite5', 'Todas las Élite V'],
  ['sim', 'Simulador'],
  ['custom', 'Cualquier Pokémon'],
  ['mine', 'Mi colección'],
];

function renderTabs() {
  const nav = $('#tabs');
  nav.innerHTML = TABS.map(([k, label]) => `<button role="tab" data-tab="${k}" aria-selected="${k === currentTab}">${label}</button>`).join('');
  nav.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    currentTab = b.dataset.tab;
    nav.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', x === b));
    b.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    render();
  }));
  // En el móvil las pestañas se desplazan en horizontal: que la activa quede a la vista.
  nav.querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function render() {
  if (!E) return;
  const panel = $('#panel');
  const views = { raids: viewRaids, mega: viewMega, bloc: viewBloc, wb: viewWorldBoss, tower: viewTower, zones: viewZones, elite5: viewElite5, sim: viewSim, custom: viewCustom, mine: viewMine };
  renderToken++;
  SIM?.cancelAll();
  panel.innerHTML = '';
  if (TEAM_TABS.includes(currentTab)) {
    panel.insertAdjacentHTML('beforeend', `<div class="controls"><label>Legendarios en el equipo sugerido<select id="noleg">
      <option value="si" ${NOLEG ? '' : 'selected'}>Con legendarios (como permita el combate)</option>
      <option value="no" ${NOLEG ? 'selected' : ''}>Sin legendarios ni singulares</option></select></label></div>`);
    panel.querySelector('#noleg').addEventListener('change', (e) => {
      NOLEG = e.target.value === 'no';
      try { localStorage.setItem(LEG_KEY, NOLEG ? 'no' : 'si'); } catch {}
      render();
    });
  }
  views[currentTab](panel);
}

// --------------------------------------------------------------------------------------------
// Piezas de interfaz

const spName = (id) => GAME.species[id]?.n || `#${id}`;
const moveName = (k) => (k && GAME.moves[k] ? GAME.moves[k].n : '—');
const typeChip = (t) => `<span class="type" style="background:${TYPE_ES[t]?.[1] || '#888'}">${TYPE_ES[t]?.[0] || t}</span>`;
const typesOf = (id) => `<span class="chips">${(GAME.species[id]?.t || []).map(typeChip).join('')}</span>`;
const monLabel = (m) => `${esc(spName(m.id))}${m.shiny ? ' <span class="shiny" title="Shiny">★</span>' : ''}`;
const extras = (m) => [m.rank ? `Rango ${m.rank}` : '', m.fav ? 'Favorito' : ''].filter(Boolean).map((x) => `<span class="tag">${x}</span>`).join(' ');

function foeCard(id, { level, title, tags = [], note = '' }) {
  return `<div class="card"><div class="foe">
    <div><div class="muted">${esc(title)}</div><div class="name">${esc(spName(id))}</div></div>
    ${typesOf(id)}<span class="tag">Nv. ${level}</span>${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
  </div>${note ? `<p class="note">${note}</p>` : ''}</div>`;
}

function counterCards(team, foe) {
  const maxV = Math.max(...team.map((r) => r.value), 1e-9);
  return `<div class="grid">${team.map((r, i) => `<div class="mon">
      <div class="head"><span class="nm"><span class="idx">${i + 1}</span>${monLabel(r.mon)}</span><span class="lv">Nv. ${r.mon.level}</span></div>
      ${typesOf(r.mon.id)} ${extras(r.mon)}
      <dl>
        <dt>Ataque</dt><dd>${esc(moveName(r.move))}</dd>
        <dt>Daño/golpe</dt><dd>${fmt(r.dmg)} PS</dd>
        <dt>Aguanta</dt><dd>${r.survives === Infinity ? 'sin daño' : '~' + fmt(r.survives, 1) + ' golpes'}</dd>
        <dt>Valor</dt><dd><div class="bar"><i style="width:${(100 * r.value / maxV).toFixed(0)}%"></i></div></dd>
      </dl></div>`).join('')}</div>`;
}

// Tarjetas sencillas (nombre, tipos, rango y unos datos) para cualquier equipo.
function simpleCards(rows, fields) {
  return `<div class="grid">${rows.map((x, i) => `<div class="mon">
    <div class="head"><span class="nm"><span class="idx">${i + 1}</span>${monLabel(x.mon)}</span><span class="lv">Nv. ${x.mon.level}</span></div>
    ${typesOf(x.mon.id)} ${extras(x.mon)}<dl>${fields(x).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>`).join('')}</div>`;
}
// «Mejor equipo a rango 5»: mons ya con el rango subido; dice a quién habría que subir.
function r5Card(mons, cardsHtml, head = '') {
  const R = RANK_MAX();
  const need = mons.map((m) => ({ m, from: monByUid(m.uid)?.rank || 0 })).filter((x) => x.from < R);
  return `<div class="card r5-card"><div class="team-head"><h3>Mejor equipo a rango ${R} (${mons.length})</h3>${head}</div>
    <p class="muted">El equipo con más posibilidades si todos tus Pokémon estuvieran a rango ${R}, con las mismas reglas del combate${NOLEG ? ' y sin legendarios' : ''}.
    ${need.length ? `Tendrías que subir: ${need.map((x) => `${monLabel(x.m)} (${x.from} → ${R})`).join(', ')}.` : `Ya los tienes todos a rango ${R}.`}</p>${cardsHtml}</div>`;
}

function rankingTable(rows, cols, limit = 30) {
  return `<details class="more"><summary>Ver los ${Math.min(limit, rows.length)} mejores de tu colección</summary><div class="table-wrap"><table>
    <thead><tr><th>#</th><th>Pokémon</th><th class="num">Nv.</th>${cols.map((c) => `<th class="${c.num ? 'num' : ''}">${c.h}</th>`).join('')}</tr></thead>
    <tbody>${rows.slice(0, limit).map((r, i) => `<tr><td>${i + 1}</td><td>${monLabel(r.mon)}</td><td class="num">${r.mon.level}</td>${cols.map((c) => `<td class="${c.num ? 'num' : ''}">${c.v(r)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div></details>`;
}

const counterCols = [
  { h: 'Ataque', v: (r) => esc(moveName(r.move)) },
  { h: 'Daño/golpe', num: true, v: (r) => fmt(r.dmg) },
  { h: 'Aguanta', num: true, v: (r) => (r.survives === Infinity ? '∞' : fmt(r.survives, 1)) },
  { h: 'Valor', num: true, v: (r) => fmt(r.value) },
];

// Recuadro con la probabilidad de victoria (modelo de duelos del propio juego: Adventure.winChance)
function winBox(p, caption, { real = false, n = 0 } = {}) {
  const pct = Math.round(100 * p);
  const cls = pct >= 70 ? 'good' : pct >= 40 ? 'mid' : 'bad';
  const margin = real && n ? Math.round(100 * 1.96 * Math.sqrt(Math.max(p * (1 - p), 0.25 / n) / n)) : 0;
  const title = real ? 'Combates simulados uno a uno con la simulación propia del Coach (una estimación: no tiene en cuenta estados, velocidad ni otras mecánicas del juego).' : 'Estimación rápida y aproximada: el modelo simplificado de duelos del juego (no tiene en cuenta todo lo del combate real).';
  return `<div class="win ${cls}${real ? ' real' : ''}" title="${title}">
    <div class="win-pct">${pct}<small>%</small></div><div class="win-txt"><b>${real ? 'Victorias' : 'Victorias, estimación'}</b><span>${caption}${margin ? ` · margen ±${margin}` : ''}</span></div></div>`;
}

const RULES_NOTE = 'Como en el juego: una sola mega por equipo y sin repetir el mismo Pokémon (puedes llevar la misma especie si uno es shiny y el otro no).';

function counterSection(panel, foe, size, { title, tags, note, legendCap, bySpecies, kind = foe.boss ? 'static' : 'trainer', winCaption, advice = false } = {}) {
  const rules = { legendCap, bySpecies };
  const { team, ranking } = E.teamVs(teamPool(), foe, size, rules);
  const levelCap = foe.boss ? foe.level : null;
  const p = E.winChance(team.map((r) => r.mon), [foe], { kind, levelCap });
  panel.insertAdjacentHTML('beforeend', foeCard(foe.id, { level: foe.level, title, tags, note })
    + `<div class="card"><div class="team-head"><h3>Tu mejor equipo (${team.length})</h3>${winBox(p, winCaption || 'con este equipo, en este orden')}</div>
       ${counterCards(team, foe)}${rankingTable(ranking, counterCols)}
       <p class="note">${RULES_NOTE} «Valor» es la puntuación que usa el propio juego para su equipo automático: daño que haces × lo que aguantas frente a lo que te hace el rival.</p></div>`);
  const t5 = E.teamVs(r5(teamPool()), foe, size, rules).team;
  panel.insertAdjacentHTML('beforeend', r5Card(t5.map((r) => r.mon), counterCards(t5, foe),
    winBox(E.winChance(t5.map((r) => r.mon), [foe], { kind, levelCap }), winCaption || 'con este equipo, todos a rango 5')));
  if (advice) {
    const adv = E.rankUpAdvice(teamPool(), {
      row: (m) => ({ mon: m, ...E.counter(m, foe) }), size, rules,
      score: (t) => ({ p: E.winChance(t.map((r) => r.mon), [foe], { kind, levelCap, runs: 600, seed: 7 }), v: t.reduce((a, r) => a + r.value, 0) }),
    });
    panel.insertAdjacentHTML('beforeend', rankAdviceCard(adv, { withP: true }));
  }
  compareCard(panel, { key: `duel:${legKey()}${foe.id}:${foe.level}:${foe.boss ? 1 : 0}:${size}`, size, suggested: team.map((r) => r.mon), rules, evaluate: duelEval(foe, kind, levelCap) });
}

// --- ¿A quién subir de rango? (estimación rápida: raids, mega-raid, bloque, cualquier Pokémon) ---
const signed = (x, d = 0) => (x > 0 ? '+' : x < 0 ? '−' : '±') + fmt(Math.abs(x), d);
function adviceCell(step, base, withP) {
  const vPct = base.v ? (100 * step.dv) / base.v : 0;
  const main = withP && step.p != null
    ? `<b>${fmt(100 * step.p)} %</b> <span class="delta ${step.dp > 0.005 ? 'up' : ''}">${signed(100 * step.dp)}</span>`
    : `<span class="delta ${vPct > 0.5 ? 'up' : ''}">${signed(vPct)} %</span>`;
  const sub = withP ? `<small class="muted">valor ${signed(vPct)} %</small>` : '';
  return `${main}${sub ? '<br>' + sub : ''}${step.joins ? ' <span class="tag">entra en el equipo</span>' : ''}`;
}
function rankAdviceCard(adv, { withP, limit = 6 } = {}) {
  const gain = (st) => (withP && st.p != null ? st.dp > 0.005 : false) || (adv.base.v ? st.dv / adv.base.v > 0.005 : st.dv > 0);
  const list = adv.list.filter((a) => gain(a.top)).slice(0, limit);
  const head = `<h3>¿A quién subo de rango?</h3>`;
  if (!list.length) {
    return `<div class="card">${head}<p class="muted">${adv.list.length ? 'Subir de rango a uno solo de tus Pokémon apenas cambia este combate.' : `Tus candidatos ya están en rango ${adv.cap} o más.`}</p></div>`;
  }
  return `<div class="card">${head}
    <p>${withP ? `Ahora ganas un <b>${fmt(100 * adv.base.p)} %</b> (estimación)${adv.base.p >= 0.99 ? ': ya ganas casi siempre, así que subir de rango solo te da más margen' : ''}. ` : ''}Si subieras a rango ${adv.cap} a un solo Pokémon, estos son los que más mejoran tu equipo, empezando por el mejor:</p>
    <div class="table-wrap"><table class="advice">
      <thead><tr><th>#</th><th>Pokémon</th><th class="num">Rango</th><th>A rango ${adv.cap}</th></tr></thead>
      <tbody>${list.map((a, i) => `<tr><td>${i + 1}</td><td>${monLabel(a.mon)} <span class="muted">Nv. ${a.mon.level}</span>${a.inTeam ? '' : ' <span class="tag">banquillo</span>'}</td>
        <td class="num">${a.from} → ${a.top.rank}</td><td>${adviceCell(a.top, adv.base, withP)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="note">Pruebo a subir a rango ${adv.cap} a cada Pokémon de tu equipo y a los mejores del banquillo, uno cada vez, y rehago el equipo como lo haría el juego. «Banquillo» son Pokémon que ahora no entran en el equipo; si al subirlos entran, lo indico. ${withP ? 'El porcentaje es la estimación rápida del modelo de duelos del juego; el «valor» es la suma del valor de counter del equipo.' : 'El porcentaje es cuánto sube la puntuación total del equipo.'}</p></div>`;
}

// --- Comparar equipos: el sugerido frente a uno elegido por ti, en las mismas condiciones ---
// opts.key       identifica el combate (se recuerda tu equipo para él mientras no recargues)
// opts.size      tamaño del equipo
// opts.suggested Pokémon del equipo sugerido (en orden)
// opts.rules     reglas del equipo (legendCap...)
// opts.real      true: combates simulados uno a uno (se elige cuántos); false: cálculo instantáneo
// opts.evaluate  async (team = [{ mon, rank }], { runs, seed }) -> { p?, wins?, done?, v?, vLabel? }
const COMPARE = new Map();
function compareCard(panel, { key, size, suggested, rules = {}, real = false, evaluate, metric = 'Victorias' }) {
  const sugg = suggested.filter(Boolean);
  let st = COMPARE.get(key);
  if (!st) { st = { slots: sugg.map((m) => ({ uid: m.uid, rank: m.rank || 0 })), runs: 200, result: null }; COMPARE.set(key, st); }
  const box = document.createElement('div');
  box.className = 'card compare';
  panel.appendChild(box);
  const token = renderToken;
  const rmax = RANK_MAX();
  const rankOfSlot = (sl) => sl.rank ?? (monByUid(sl.uid)?.rank || 0);
  const paint = () => {
    const problems = teamProblems(st.slots, rules);
    const r = st.result;
    box.innerHTML = `<h3>Comparar equipos</h3>
      <p class="muted">Elige tu equipo (puedes cambiar el rango de cada uno) y lo ${real ? 'simulo combate a combate' : 'calculo'} frente al que te sugiero, en las mismas condiciones.</p>
      <div class="controls"><label>Buscar entre<select class="c-show">${[['all', 'Todos mis Pokémon'], ['shiny', 'Solo los shiny ★'], ['normal', 'Solo los normales']].map(([k, t]) => `<option value="${k}" ${k === (st.show || 'all') ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
      <div class="table-wrap"><table class="sim-team compare-team">
        <thead><tr><th>#</th><th>Sugerido</th><th>Tu equipo</th><th>Rango</th><th></th></tr></thead>
        <tbody>${Array.from({ length: size }, (_, i) => {
          const sm = sugg[i];
          const sl = st.slots[i];
          const m = sl && monByUid(sl.uid);
          const cur = m?.rank || 0;
          return `<tr data-i="${i}"><td>${i + 1}</td>
            <td>${sm ? `${monLabel(sm)} <span class="muted">R${sm.rank || 0}</span>` : '—'}</td>
            <td><div class="pk-field"><div class="pk-wrap"><input class="c-mon" type="search" enterkeyhint="search" placeholder="Busca un Pokémon…" value="${m ? esc(spName(m.id) + (m.shiny ? ' ★' : '') + ' · Nv. ' + m.level) : ''}" autocomplete="off" autocapitalize="off" spellcheck="false"></div></div></td>
            <td>${m ? `<select class="c-rank">${Array.from({ length: rmax + 1 }, (_, k) => `<option value="${k}" ${k === rankOfSlot(sl) ? 'selected' : ''}>${k === cur ? `${k} (actual)` : k}</option>`).join('')}</select>` : ''}</td>
            <td>${m ? '<button class="link c-del">Quitar</button>' : ''}</td></tr>`;
        }).join('')}</tbody></table></div>
      ${problems.length && st.slots.length ? `<ul class="warn">${problems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <div class="controls sim-run">
        <button class="link c-copy">Copiar el sugerido</button><button class="link c-clear">Vaciar</button>
        ${real ? `<label>Combates<select class="c-runs">${[100, 200, 500].map((n) => `<option ${n === st.runs ? 'selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
        <button class="primary c-go" ${problems.length ? 'disabled' : ''}>Comparar</button>
      </div>
      <div class="c-result">${r ? resultHtml(r) : ''}</div>`;
    const reset = () => { st.result = null; paint(); };
    box.querySelector('.c-show').addEventListener('change', (e) => { st.show = e.target.value; });
    box.querySelectorAll('tr[data-i]').forEach((tr) => {
      const i = +tr.dataset.i;
      attachPicker(tr.querySelector('.c-mon'), (m) => {
        if (i < st.slots.length) st.slots[i] = { uid: m.uid, rank: null }; else st.slots.push({ uid: m.uid, rank: null });
        reset();
      }, () => st.show || 'all');
      tr.querySelector('.c-rank')?.addEventListener('change', (e) => { st.slots[i].rank = +e.target.value; reset(); });
      tr.querySelector('.c-del')?.addEventListener('click', () => { st.slots.splice(i, 1); reset(); });
    });
    box.querySelector('.c-copy').addEventListener('click', () => { st.slots = sugg.map((m) => ({ uid: m.uid, rank: m.rank || 0 })); reset(); });
    box.querySelector('.c-clear').addEventListener('click', () => { st.slots = []; reset(); });
    box.querySelector('.c-runs')?.addEventListener('change', (e) => { st.runs = +e.target.value; });
    box.querySelector('.c-go').addEventListener('click', async (e) => {
      e.target.disabled = true;
      const out = box.querySelector('.c-result');
      out.innerHTML = real ? progressHtml(0, 2 * st.runs, 'Simulando combates…') : '';
      const seed = 1 + (key.length * 7919 + st.runs) % 9973;
      const mine = st.slots.map((sl) => ({ mon: monByUid(sl.uid), rank: rankOfSlot(sl) }));
      const theirs = sugg.map((m) => ({ mon: m, rank: m.rank || 0 }));
      try {
        let doneA = 0;
        const prog = (base) => (d) => { const bar = token === renderToken && out.querySelector('.progress'); if (bar) bar.outerHTML = progressHtml(base + d, 2 * st.runs, 'Simulando combates…'); };
        const a = await evaluate(theirs, { runs: st.runs, seed, onProgress: prog(0), token });
        doneA = st.runs;
        const b = await evaluate(mine, { runs: st.runs, seed, onProgress: prog(doneA), token });
        if (token !== renderToken) return;
        st.result = { a, b, real, metric };
        paint();
      } catch (err) {
        if (err instanceof Cancelled || token !== renderToken) return;
        out.innerHTML = simUnavailable(err);
        e.target.disabled = false;
      }
    });
  };
  const resultHtml = ({ a, b, real: isReal, metric: mt }) => {
    const cell = (x) => (x.p != null
      ? `<b>${fmt(100 * x.p)} %</b>${x.done ? ` <small class="muted">${fmt(x.wins)} de ${fmt(x.done)}</small>` : ''}`
      : `<b>${fmt(x.v)}</b>`);
    const dp = a.p != null ? 100 * (b.p - a.p) : null;
    const dv = a.v != null && a.v ? (100 * (b.v - a.v)) / a.v : null;
    const tieP = dp != null && Math.abs(dp) < (isReal ? 3 : 0.5);
    // Si ganan casi lo mismo (p. ej. los dos al 100 %), desempata el valor de counter.
    const useV = dp == null || (tieP && dv != null && Math.abs(dv) >= 1);
    const diff = useV ? dv ?? 0 : dp;
    const unit = useV ? (dp == null ? ' %' : ' % de valor') : ' puntos';
    const verdict = (useV ? Math.abs(diff) < 1 : tieP) ? 'Prácticamente iguales' + (isReal ? ' (la diferencia puede ser azar)' : '')
      : `${diff > 0 ? 'Tu equipo es mejor' : 'El sugerido es mejor'}: ${signed(Math.abs(diff))}${unit}${dp != null && useV ? ' (ganan lo mismo, pero aguanta/pega más)' : ''}`;
    return `<div class="table-wrap"><table class="advice"><thead><tr><th>Equipo</th><th>${esc(mt)}</th>${a.v != null && a.p != null ? '<th class="num">Valor</th>' : ''}</tr></thead><tbody>
      <tr><td>Sugerido</td><td>${cell(a)}</td>${a.v != null && a.p != null ? `<td class="num">${fmt(a.v)}</td>` : ''}</tr>
      <tr><td>Tu equipo</td><td>${cell(b)}</td>${b.v != null && b.p != null ? `<td class="num">${fmt(b.v)}</td>` : ''}</tr>
      </tbody></table></div><p><b>${verdict}.</b></p>
      <p class="note">${isReal ? 'Los dos equipos juegan los mismos combates (misma secuencia de azar) con la simulación propia del Coach.' : 'Cálculo rápido con las fórmulas del juego: sirve para comparar, pero es más optimista que un combate real.'}</p>`;
  };
  paint();
}

// Evaluadores para compareCard
const withRanks = (team) => team.map(({ mon, rank }) => ({ ...mon, rank }));
// Combates simulados contra una zona (legendario, Élite, captura).
const realZoneEval = (z, tier) => async (team, { runs, seed, onProgress, token }) => {
  await SIM.ready();
  for (;;) {
    if (token !== renderToken) throw new Cancelled();
    const r = await SIM.run({ zone: z.id, tier, uids: team.map((t) => t.mon.uid), ranks: Object.fromEntries(team.map((t) => [t.mon.uid, t.rank])), runs, seed },
      (d) => (token !== renderToken ? SIM.cancel(d.id) : onProgress(d.done)));
    if (!r.cancelled) return { p: r.wins / r.done, wins: r.wins, done: r.done };
  }
};
// Estimación (modelo de duelos del juego) contra un rival.
const duelEval = (foe, kind, levelCap) => async (team) => {
  const ms = withRanks(team);
  return { p: E.winChance(ms, [foe], { kind, levelCap }), v: ms.reduce((a, m) => a + E.counter(m, foe).value, 0) };
};

function dayMissing(panel) {
  panel.insertAdjacentHTML('beforeend', `<div class="card">${DAY?.failed
    ? '<p class="warn">No he podido descargar el archivo diario del juego. Prueba a recargar más tarde.</p>'
    : '<p class="muted">Descargando el archivo diario del juego…</p>'}</div>`);
}

// --------------------------------------------------------------------------------------------
// Vistas

function viewRaids(panel) {
  if (!DAY || DAY.failed || !DAY.raids) return dayMissing(panel);
  const today = DAY.today;
  const bosses = DAY.raids.days?.[today] || DAY.raids.days?.[DAY.day] || {};
  const regs = GAME.regions.filter((r) => bosses[r.key] != null);
  if (!regs.length) return panel.insertAdjacentHTML('beforeend', '<div class="card"><p class="muted">Hoy no hay jefes de raid publicados.</p></div>');
  const pick = panel.dataset.reg && bosses[panel.dataset.reg] ? panel.dataset.reg : (SAVE.dayDraw?.reg && bosses[SAVE.dayDraw.reg] ? SAVE.dayDraw.reg : regs[0].key);
  panel.insertAdjacentHTML('beforeend', `<div class="subtabs raid-regs" role="tablist" aria-label="Región">${regs.map((r) => `<button type="button" role="tab" data-reg="${r.key}" aria-selected="${r.key === pick}">${esc(r.name)}<small>${esc(spName(bosses[r.key]))}</small></button>`).join('')}</div>`);
  panel.querySelectorAll('.raid-regs [data-reg]').forEach((b) => b.addEventListener('click', () => { panel.dataset.reg = b.dataset.reg; render(); }));
  const id = bosses[pick];
  const foe = E.raidFoe(id);
  const mine = GAME.config.RAID?.MINE || 2;
  counterSection(panel, foe, mine, {
    title: `Jefe de raid de hoy (${today})`, tags: ['Shiny', 'Jefe'], advice: true, winCaption: `solo con tus ${mine} Pokémon, sin contar a tus aliados`,
    note: `En la raid llevas ${mine} Pokémon tuyos (más los de tus aliados), así que te propongo los ${mine} mejores. Más abajo tienes la lista completa.`,
  });
}

function viewMega(panel) {
  if (!DAY || DAY.failed || !DAY.mega) return dayMissing(panel);
  const weeks = [['Esta semana', DAY.mega], ['La próxima semana', DAY.megaNext]].filter(([, w]) => w?.boss);
  const sel = panel.dataset.week ? +panel.dataset.week : 0;
  panel.insertAdjacentHTML('beforeend', `<div class="controls"><label>Semana<select id="week">${weeks.map(([l, w], i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${l} (${esc(w.week)}): ${esc(spName(w.boss))}</option>`).join('')}</select></label></div>`);
  $('#week').addEventListener('change', (e) => { panel.dataset.week = e.target.value; render(); });
  const w = weeks[sel]?.[1];
  if (!w || !GAME.species[w.boss]) return panel.insertAdjacentHTML('beforeend', '<div class="card"><p class="muted">No conozco a este jefe.</p></div>');
  // Élite de la mega-raid: el jefe semanal es una de las zonas de megas legendarias del juego.
  const mz = GAME.zones.find((z) => z.id === w.boss);
  const mtier = mz ? +(panel.dataset.mtier || CAPTURE) : 0;
  if (mz) {
    const name = esc(spName(mz.id));
    panel.insertAdjacentHTML('beforeend', `<div class="controls"><label>Modo<select id="mtier">
      ${[CAPTURE, SHINY, 1, 2, 3, 4, 5].map((t) => `<option value="${t}" ${t === mtier ? 'selected' : ''}>${t === CAPTURE ? `Captura de ${name}` : t === SHINY ? `Captura shiny de ${name}` : `${tierName(t)} de ${name}`}</option>`).join('')}
      <option value="-1" ${mtier === -1 ? 'selected' : ''}>Estimación rápida (fórmula de duelos)</option>
    </select></label></div>`);
    $('#mtier').addEventListener('change', (e) => { panel.dataset.mtier = e.target.value; render(); });
  }
  const pct = fmt(100 * (GAME.config.ELITE?.CHROMA?.CATCH ?? 0.01));
  const notes = {
    [CAPTURE]: `Raid de captura de la mega: cada victoria te da un ${pct} % de capturarla (con Ultra Ball). Cuenta como Élite I para el rango.`,
    [SHINY]: `Raid de captura shiny: el juego la abre cuando ya has capturado la mega y llegas a esa fase. Usa la dificultad de la Élite V y cada victoria te da un ${pct} % de capturarla shiny.`,
  };
  if (mtier > 0) {
    return zoneSection(panel, mz, mtier, { note: notes[mtier] || 'En el juego, la Élite de una mega legendaria se abre cuando ya la has capturado en su mega-raid.' });
  }
  counterSection(panel, { id: w.boss, level: 100, boss: true }, 6, {
    title: 'Mega-raid semanal', tags: ['Jefe'], advice: true,
    note: `Estimación rápida con las reglas generales de los jefes (más optimista que la simulación combate a combate).${mz ? ' Para la captura, la captura shiny y la Élite simuladas combate a combate, elige en «Modo».' : ''}`,
  });
}

function viewBloc(panel) {
  if (!DAY || DAY.failed || !DAY.bloc) return dayMissing(panel);
  const { boss, taste } = DAY.bloc;
  const steps = E.blocSteps(taste);
  const last = SAVE.bloc?.last?.step;
  const step = panel.dataset.step != null ? +panel.dataset.step : Math.min(steps.length - 1, Number.isFinite(last) ? last : 0);
  panel.insertAdjacentHTML('beforeend', `<div class="controls"><label>Escalón del jefe<select id="step">${steps.map((s, i) => `<option value="${i}" ${i === step ? 'selected' : ''}>${i + 1}. Nv. ${s.lv}${s.r ? ' · rango ' + s.r : ''}</option>`).join('')}</select></label></div>`);
  $('#step').addEventListener('change', (e) => { panel.dataset.step = e.target.value; render(); });
  const r = E.blocTeam(teamPool(), boss, step, taste);
  const tasteTxt = taste === 'all' ? 'todos los gustos' : `le gusta ${taste}`;
  const bestTxt = SAVE.bloc?.best ? ` Tu mejor marca: escalón ${SAVE.bloc.best}.` : '';
  panel.insertAdjacentHTML('beforeend', foeCard(boss, { level: r.boss.level, title: `Jefe del bloque de hoy (${DAY.bloc.day})`, tags: [`${fmt(r.boss.hp)} PS`, tasteTxt],
    note: `Movimientos del jefe: ${(r.boss.moves || []).map(moveName).map(esc).join(', ') || '—'}.${bestTxt}` })
    + `<div class="card"><h3>Tu mejor equipo (${r.team.length})</h3><div class="grid">${r.team.map((x, i) => `<div class="mon">
        <div class="head"><span class="nm"><span class="idx">${i + 1}</span>${monLabel(x.mon)}</span><span class="lv">Nv. ${x.mon.level}</span></div>
        ${typesOf(x.mon.id)} ${extras(x.mon)}
        <dl><dt>Ataque</dt><dd>${esc(moveName(x.move))}</dd><dt>Daño/golpe</dt><dd>${fmt(x.hit)} PS</dd><dt>Aguanta</dt><dd>~${fmt(x.survives, 1)} golpes</dd></dl></div>`).join('')}</div>
      ${rankingTable(r.ranking, [
        { h: 'Ataque', v: (x) => esc(moveName(x.move)) },
        { h: 'Daño/golpe', num: true, v: (x) => fmt(x.hit) },
        { h: 'Daño/s', num: true, v: (x) => fmt(x.dps) },
        { h: 'Aguanta', num: true, v: (x) => fmt(x.survives, 1) },
      ])}
      <p class="note">${RULES_NOTE} El jefe del bloque se pelea con ${GAME.config.BLOC_BOSS.TEAM} Pokémon. El orden combina el daño por segundo contra el jefe con lo que aguanta cada uno sus ataques (estimación de la simulación del juego).</p></div>`);
  const b5 = E.blocTeam(r5(teamPool()), boss, step, taste).team;
  panel.insertAdjacentHTML('beforeend', r5Card(b5.map((x) => x.mon), simpleCards(b5, (x) => [['Ataque', esc(moveName(x.move))], ['Daño/golpe', `${fmt(x.hit)} PS`], ['Aguanta', `~${fmt(x.survives, 1)} golpes`]])));
  {
    const adv = E.rankUpAdvice(teamPool(), { row: E.blocRower(r.boss), size: GAME.config.BLOC_BOSS.TEAM, score: (t) => ({ v: t.reduce((a, x) => a + x.value, 0) }) });
    panel.insertAdjacentHTML('beforeend', rankAdviceCard(adv, { withP: false }));
  }
  const rower = E.blocRower(r.boss);
  compareCard(panel, { key: `bloc:${legKey()}${boss}:${step}`, size: GAME.config.BLOC_BOSS.TEAM, suggested: r.team.map((x) => x.mon), metric: 'Puntuación contra el jefe',
    evaluate: async (t) => ({ v: withRanks(t).reduce((a, m) => a + rower(m).value, 0) }) });
}

function viewWorldBoss(panel) {
  const used = new Set(Object.keys(SAVE.wb?.used || {}));
  const { team, ranking } = E.worldBossTeam(teamPool(), { exclude: used });
  panel.insertAdjacentHTML('beforeend', `<div class="card"><h2>Jefe mundial</h2>
    <p>Contra el jefe mundial el tipo no importa: el daño de cada Pokémon es su <strong>Ataque o Ataque Especial más alto</strong> (con el bonus shiny y el de rango). El juego no deja repetir la misma especie en el equipo ni llevar más de una mega. Aquí no hay victoria o derrota: cuenta el daño total.</p></div>
    <div class="card"><h3>Tu mejor equipo (${team.length})</h3><div class="grid">${team.map((r, i) => `<div class="mon">
      <div class="head"><span class="nm"><span class="idx">${i + 1}</span>${monLabel(r.mon)}</span><span class="lv">Nv. ${r.mon.level}</span></div>
      ${typesOf(r.mon.id)} ${extras(r.mon)}<dl><dt>Potencia</dt><dd>${fmt(r.power)}</dd></dl></div>`).join('')}</div>
      ${rankingTable(ranking, [{ h: 'Potencia', num: true, v: (r) => fmt(r.power) }])}
      ${used.size ? `<p class="note">He quitado ${used.size} Pokémon que ya atacaron hoy.</p>` : ''}</div>`);
  const w5 = E.worldBossTeam(r5(teamPool()), { exclude: used }).team;
  panel.insertAdjacentHTML('beforeend', r5Card(w5.map((x) => x.mon), simpleCards(w5, (x) => [['Potencia', fmt(x.power)]])));
  compareCard(panel, { key: `wb:${legKey()}`, size: GAME.config.WORLDBOSS.TEAM, suggested: team.map((r) => r.mon), metric: 'Potencia total',
    evaluate: async (t) => ({ v: withRanks(t).reduce((a, m) => a + E.wbPower(m), 0) }) });
}

function viewTower(panel) {
  const T = GAME.config.TOWER;
  const top = SAVE.tower?.top || 0;
  const floor = panel.dataset.floor ? +panel.dataset.floor : top + 1;
  const t1 = panel.dataset.t1 || 'dragon', t2 = panel.dataset.t2 || '';
  const typeOpts = (sel, empty) => (empty ? '<option value="">—</option>' : '') + GAME.types.map((t) => `<option value="${t}" ${t === sel ? 'selected' : ''}>${TYPE_ES[t]?.[0] || t}</option>`).join('');
  panel.insertAdjacentHTML('beforeend', `<div class="controls">
      <label>Planta<input type="number" id="floor" min="1" max="999" value="${floor}"></label>
      <label>Tipo de la planta<select id="t1">${typeOpts(t1)}</select></label>
      <label>Segundo tipo<select id="t2">${typeOpts(t2, true)}</select></label>
    </div>`);
  const upd = () => { panel.dataset.floor = $('#floor').value; panel.dataset.t1 = $('#t1').value; panel.dataset.t2 = $('#t2').value; render(); };
  ['#floor', '#t1', '#t2'].forEach((s) => $(s).addEventListener('change', upd));
  const level = E.towerLevel(Math.max(1, floor));
  const types = [t1, t2].filter(Boolean);
  const pool = E.towerPool(types);
  const foes = pool.map((id) => ({ id, level }));
  const { team, ranking } = E.teamVsMany(teamPool(), foes, GAME.config.TEAM_SIZE);
  // Probabilidad media contra plantas al azar de esta lista (cada planta saca T.SIZE rivales).
  // Siempre las mismas plantas para la misma planta y tipos, así se pueden comparar equipos.
  const draws = 40;
  const towerP = (ms) => {
    let seed = floor * 7919 + types.join().length;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let pSum = 0;
    for (let i = 0; i < draws && pool.length; i++) {
      const pick = Array.from({ length: Math.min(T.SIZE || 3, pool.length) }, () => foes[Math.floor(rnd() * foes.length)]);
      pSum += E.winChance(ms, pick, { kind: 'trainer', runs: 300, seed: i + 1 });
    }
    return pool.length ? pSum / draws : 0;
  };
  const pTower = towerP(team.map((r) => r.mon));
  const worst = (r) => r.vs.reduce((a, b) => (b.norm < a.norm ? b : a));
  panel.insertAdjacentHTML('beforeend', `<div class="card"><h2>Torre · planta ${floor}</h2>
      <p>Rivales de nivel <strong>${level}</strong> con tipo ${types.map(typeChip).join(' ')}: ${pool.length} especies posibles (formas finales, sin legendarios). Tu récord: planta ${top}.</p></div>
    <div class="card"><div class="team-head"><h3>Equipo con mejor cobertura (${team.length})</h3>${winBox(pTower, `media contra ${draws} plantas al azar de ${T.SIZE || 3} rivales`)}</div><div class="grid">${team.map((r, i) => {
      const w = worst(r);
      return `<div class="mon"><div class="head"><span class="nm"><span class="idx">${i + 1}</span>${monLabel(r.mon)}</span><span class="lv">Nv. ${r.mon.level}</span></div>
        ${typesOf(r.mon.id)} ${extras(r.mon)}
        <dl><dt>Eficacia media</dt><dd><div class="bar"><i style="width:${(100 * r.avg).toFixed(0)}%"></i></div></dd>
        <dt>Peor rival</dt><dd>${esc(spName(w.foe.id))}</dd></dl></div>`;
    }).join('')}</div>
    ${rankingTable(ranking, [{ h: 'Eficacia media', num: true, v: (r) => fmt(100 * r.avg) + ' %' }])}
    <p class="note">${RULES_NOTE} Las plantas de la torre sacan 3 rivales al azar de esta lista cada semana, así que el equipo busca cubrir a todos: cada rival cuenta lo que vale contra él tu mejor Pokémon del equipo.</p></div>`);
  const tw5 = E.teamVsMany(r5(teamPool()), foes, GAME.config.TEAM_SIZE).team;
  panel.insertAdjacentHTML('beforeend', r5Card(tw5.map((x) => x.mon), simpleCards(tw5, (x) => [['Eficacia media', `${fmt(100 * x.avg)} %`]]),
    winBox(towerP(tw5.map((x) => x.mon)), `media contra ${draws} plantas al azar, todos a rango ${RANK_MAX()}`)));
  compareCard(panel, { key: `tower:${legKey()}${floor}:${types.join()}`, size: GAME.config.TEAM_SIZE, suggested: team.map((r) => r.mon),
    metric: `Victorias (media de ${draws} plantas)`, evaluate: async (t) => ({ p: towerP(withRanks(t)) }) });
}

// --------------------------------------------------------------------------------------------
// Legendarios y Élite + Simulador: combates contra legendarios con la simulación propia del Coach
// (E.bossFight). Antes se jugaban con el código del propio juego, pero el juego ahora lo impide a
// propósito (congela su código y bloquea otros dominios) y el Coach respeta esa decisión.
let autoSeed = 1;
function createEstimateSim() {
  let nextId = 1;
  const pending = new Set(), cancelled = new Set();
  const teamOf = (q) => q.uids.map((u) => {
    const m = MONS.find((x) => String(x.uid) === String(u));
    return m && (q.ranks?.[m.uid] != null ? { ...m, rank: q.ranks[m.uid] } : m);
  }).filter(Boolean);
  return {
    ready: () => Promise.resolve({}),
    // q = { zone, tier, uids, ranks, runs, seed? }: con semilla, mismos «dados» para comparar equipos.
    run(q, onProgress) {
      const id = nextId++;
      pending.add(id);
      const base = q.seed != null ? q.seed * 100003 : (autoSeed += 7919) * 1009;
      const p = (async () => {
        const z = GAME.zones.find((x) => x.id === q.zone);
        if (!z) throw new Error('No conozco ese legendario.');
        const team = teamOf(q);
        let wins = 0, done = 0;
        while (done < q.runs) {
          if (cancelled.has(id)) { pending.delete(id); return { id, wins, done, cancelled: true }; }
          const n = Math.min(50, q.runs - done);
          const r = E.bossFight(team, z, q.tier || 0, { runs: n, seed: base + done + 1 });
          wins += r.wins; done += n;
          onProgress?.({ id, wins, done });
          await new Promise((res) => setTimeout(res, 0));
        }
        pending.delete(id);
        return { id, wins, done };
      })();
      p.id = id;
      return p;
    },
    cancel: (id) => { if (pending.has(id)) cancelled.add(id); },
    cancelAll: () => { for (const id of pending) cancelled.add(id); },
    destroy() { this.cancelAll(); },
  };
}

const ZONE_RESULTS = new Map(); // `${zona}:${nivel}:${rangoMin}` -> { cands, best }
let SIMSTATE = null;
const TIER_ROMAN = ['I', 'II', 'III', 'IV', 'V'];
// Niveles del juego: 0 zona, 1–5 Élite, 6 captura shiny («chroma», con los ajustes de la Élite V)
// y 7 captura de la mega-raid (con los de la Élite I).
const CAPTURE = 7, SHINY = 6;
const tierName = (t) => (t === CAPTURE ? 'Captura' : t === SHINY ? 'Captura shiny' : t ? `Élite ${TIER_ROMAN[t - 1]}` : 'Zona legendaria');
const effTier = (t) => (t === SHINY ? 5 : t === CAPTURE ? 1 : t);
const isCapture = (t) => t === CAPTURE || t === SHINY;
const zoneRules = (tier) => ({ legendCap: tier ? GAME.config.ELITE?.LEGENDS ?? 1 : Infinity });
const regionName = (k) => GAME.regions.find((r) => r.key === k)?.name || k;
const sortedZones = () => [...GAME.zones].sort((a, b) => GAME.regions.findIndex((r) => r.key === a.region) - GAME.regions.findIndex((r) => r.key === b.region) || a.id - b.id);
// Selector de legendario: pestañas por región y, dentro, un botón por legendario.
const KIND_TAG = { roam: 'Errante', mega: 'Mega' };
const KIND_ORDER = { zone: 0, roam: 1, mega: 2 };
function zonePicker(zid) {
  const sel = GAME.zones.find((z) => z.id === zid) || sortedZones()[0];
  const regs = GAME.regions.filter((r) => GAME.zones.some((z) => z.region === r.key));
  const list = GAME.zones.filter((z) => z.region === sel.region)
    .sort((a, b) => KIND_ORDER[a.kind || 'zone'] - KIND_ORDER[b.kind || 'zone'] || a.id - b.id);
  return `<div class="zone-picker">
    <div class="subtabs" role="tablist" aria-label="Región">${regs.map((r) => `<button type="button" role="tab" data-reg="${r.key}" aria-selected="${r.key === sel.region}">${esc(r.name)}</button>`).join('')}</div>
    <div class="zone-list">${list.map((z) => `<button type="button" class="zone-btn" data-zone="${z.id}" aria-pressed="${z.id === sel.id}">
      <b>${esc(spName(z.id))}</b><span>${esc(z.zone || '')}${KIND_TAG[z.kind] ? ` · ${KIND_TAG[z.kind]}` : ''}</span></button>`).join('')}</div>
  </div>`;
}
// Al cambiar de región se elige su primer legendario.
function bindZonePicker(root, onZone) {
  root.querySelectorAll('.zone-picker [data-reg]').forEach((b) => b.addEventListener('click', () => {
    const first = GAME.zones.filter((z) => z.region === b.dataset.reg)
      .sort((a, c) => KIND_ORDER[a.kind || 'zone'] - KIND_ORDER[c.kind || 'zone'] || a.id - c.id)[0];
    if (first) onZone(first.id);
  }));
  root.querySelectorAll('.zone-picker [data-zone]').forEach((b) => b.addEventListener('click', () => onZone(+b.dataset.zone)));
}
// Captura shiny (nivel 6): la tienen todos los legendarios, después de la Élite V. Captura (7): solo las megas.
const tierOptions = (tier, z) => `<option value="0">Zona legendaria</option>${[1, 2, 3, 4, 5, ...(z?.kind === 'mega' ? [CAPTURE] : []), SHINY].map((t) => `<option value="${t}" ${t === tier ? 'selected' : ''}>${tierName(t)}</option>`).join('')}`;
const monByUid = (uid) => MONS.find((m) => m.uid === uid);
const teamNames = (uids) => uids.map((u) => { const m = monByUid(u); return m ? monLabel(m) : '?'; }).join(', ');
const RANK_MAX = () => GAME.config.RANK_MAX ?? 5;

class Cancelled extends Error {}

// Pokémon con el rango subido a `minRank` (para "¿y si subo todos a rango X?").
const withRank = (mons, minRank) => (minRank ? mons.map((m) => ((m.rank || 0) >= minRank ? m : { ...m, rank: minRank })) : mons);
const ranksFor = (mons, minRank) => Object.fromEntries(minRank ? mons.filter((m) => (m.rank || 0) < minRank).map((m) => [m.uid, minRank]) : []);

function greedy(rows, size, rules) {
  const team = [];
  for (const r of rows) {
    if (team.length >= size) break;
    if (E.fits(team, r.mon, rules)) team.push(r.mon);
  }
  return team;
}

// Equipos candidatos: el del juego (por «valor»), uno más ofensivo, uno más resistente, variantes
// quitando a cada miembro del primero y, si existe, el equipo que tienes guardado para esa Élite.
function zoneCandidates(z, tier, minRank) {
  const foe = E.zoneFoe(z, effTier(tier));
  const size = GAME.config.TEAM_SIZE;
  const rules = zoneRules(tier);
  const rows = withRank(teamPool(), minRank).map((m) => ({ mon: m, ...E.counter(m, foe) }));
  const surv = (r) => (r.survives === Infinity ? 1e12 : r.survives);
  const byValue = [...rows].sort((a, b) => b.value - a.value);
  const base = greedy(byValue, size, rules);
  const teams = [
    base,
    greedy([...rows].sort((a, b) => b.dmg - a.dmg || b.value - a.value), size, rules),
    greedy([...rows].sort((a, b) => surv(b) - surv(a) || b.value - a.value), size, rules),
    ...base.map((m) => greedy(byValue.filter((r) => r.mon.uid !== m.uid), size, rules)),
  ];
  const saved = withRank((SAVE.elite?.[z.id]?.team || []).map((t) => monByUid(t.uid)).filter((m) => m && (!NOLEG || !E.isLegend(m.id))), minRank);
  if (saved.length && saved.every((m, i) => E.fits(saved.slice(0, i), m, rules))) teams.push(saved);
  const seen = new Set();
  return teams.map((t) => t.map((m) => m.uid)).filter((u) => {
    const k = [...u].sort().join();
    if (!u.length || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// opts.screen / opts.final: combates por candidato y con el mejor (menos = más rápido y menos preciso).
// opts.maxCands: como mucho tantos equipos candidatos; opts.zeroExtra: combates extra si ninguno gana.
async function optimizeZone(z, tier, minRank, onProgress, token, { screen = 30, final = 300, tag = '', maxCands = Infinity, zeroExtra = 120 } = {}) {
  const key = `${tag}${legKey()}${z.id}:${tier}:${minRank}`;
  if (ZONE_RESULTS.has(key)) return ZONE_RESULTS.get(key);
  const cands = zoneCandidates(z, tier, minRank).slice(0, maxCands).map((uids) => ({ uids, wins: 0, done: 0 }));
  const ranks = ranksFor(MONS, minRank);
  const SCREEN = screen;
  const FINAL = final;
  let total = cands.length * SCREEN + (FINAL - SCREEN);
  let base = 0;
  const stale = () => token !== renderToken;
  const go = async (c, runs) => {
    if (!runs) return;
    if (stale()) throw new Cancelled();
    const r = await SIM.run({ zone: z.id, tier, uids: c.uids, ranks, runs }, (d) => (stale() ? SIM.cancel(d.id) : onProgress(base + d.done, total)));
    if (r.cancelled) {
      if (stale()) throw new Cancelled();
      return go(c, runs); // cancelada por error: repetir
    }
    c.wins += r.wins;
    c.done += r.done;
    base += runs;
  };
  onProgress(0, total);
  for (const c of cands) await go(c, SCREEN);
  cands.sort((a, b) => b.wins / b.done - a.wins / a.done);
  const best = cands[0];
  const extra = best.wins ? FINAL - SCREEN : zeroExtra;
  total = base + extra;
  await go(best, extra);
  const res = { cands, best, ranks };
  ZONE_RESULTS.set(key, res);
  return res;
}

const progressHtml = (done, total, label) => `<div class="progress"><div class="muted">${label} ${fmt(done)} / ${fmt(total)}</div><div class="bar"><i style="width:${total ? (100 * done / total).toFixed(0) : 0}%"></i></div></div>`;

function simUnavailable(err) {
  return `<p class="warn">No he podido simular estos combates: ${esc(err.message)}</p>`;
}

function viewZones(panel) {
  const zones = sortedZones();
  const zid = panel.dataset.zone ? +panel.dataset.zone : (+Object.keys(SAVE.elite || {})[0] || zones[0].id);
  const zsel = zones.find((x) => x.id === zid) || zones[0];
  let tier = panel.dataset.tier ? +panel.dataset.tier : 0;
  if (tier === CAPTURE && zsel.kind !== 'mega') tier = 0;
  panel.insertAdjacentHTML('beforeend', `${zonePicker(zid)}<div class="controls">
    <label>Dificultad<select id="tier">${tierOptions(tier, zsel)}</select></label>
  </div>`);
  bindZonePicker(panel, (id) => { panel.dataset.zone = id; render(); });
  $('#tier').addEventListener('change', (e) => { panel.dataset.tier = e.target.value; render(); });
  const catchPct = fmt(100 * (GAME.config.ELITE?.CHROMA?.CATCH ?? 0.01));
  zoneSection(panel, zsel, tier, { note: tier === SHINY && zsel.kind !== 'mega'
    ? `Captura shiny: en el juego se abre cuando ganas la Élite V. Es como la Élite V, con sus propios ajustes para cada legendario, y cada victoria te da un ${catchPct} % de capturarlo shiny.` : '' });
}

// Todas las Élite V: tu mejor equipo y su probabilidad de victoria contra cada legendario en Élite V,
// con la simulación propia. Para que quepan todos en un par de minutos, cada uno se juega con menos combates
// que en «Legendarios y Élite» (el margen de error es mayor); desde cada fila se abre el análisis completo.
let E5_TIER = 5; // 5: Élite V; 6: captura shiny
const E5_OPTS = { screen: 20, final: 200, tag: 'e5:', maxCands: 8, zeroExtra: 0 };
const E5_ERRORS = new Map(); // `${legKey()}${nivel}:${zona}` -> mensaje
function viewElite5(panel) {
  const zones = sortedZones();
  const keyOf = (z) => `${E5_OPTS.tag}${legKey()}${z.id}:${E5_TIER}:0`;
  const cap = zoneRules(E5_TIER).legendCap;
  panel.insertAdjacentHTML('beforeend', `<div class="card">
    <div class="controls"><label>Combate<select id="e5-tier">
      <option value="5" ${E5_TIER === 5 ? 'selected' : ''}>Élite V</option>
      <option value="6" ${E5_TIER === SHINY ? 'selected' : ''}>Captura shiny (después de la Élite V)</option></select></label></div>
    <h3>${E5_TIER === SHINY ? 'Captura shiny' : 'Élite V'} contra todos los legendarios</h3>
    <p class="note">Para cada legendario, errante y mega legendaria, el Coach prueba varios equipos de tu colección combate a combate con la simulación propia del Coach (una estimación) en ${E5_TIER === SHINY ? 'su captura shiny (la que se abre al ganar la Élite V)' : 'Élite V'} y se queda con el que más gana.${E5_TIER === SHINY ? ` Cada victoria tiene un ${fmt(100 * (GAME.config.ELITE?.CHROMA?.CATCH ?? 0.01))} % de captura, así que también te dice cuántos combates harían falta de media.` : ''} Como mucho ${cap} legendario y una mega por equipo, como en el juego. Se juegan hasta 200 combates por legendario: pulsa «Ver análisis completo» para más combates, el mejor equipo a rango ${RANK_MAX()} y a quién subir.</p>
    <div id="e5-summary"></div>
  </div>
  <div class="card e5-list" id="e5-rows">${zones.map((z) => `<div class="e5-row" data-z="${z.id}">
    <div class="e5-head"><div><b>${esc(spName(z.id))}</b> <span class="muted">${esc(regionName(z.region))}${KIND_TAG[z.kind] ? ` · ${KIND_TAG[z.kind]}` : ''}</span></div>
      <div class="e5-pct muted">pendiente</div></div>
    <div class="e5-team muted"></div>
    <button type="button" class="e5-open">Ver análisis completo</button>
  </div>`).join('')}</div>`);
  panel.querySelector('#e5-tier').addEventListener('change', (e) => { E5_TIER = +e.target.value; render(); });
  panel.querySelectorAll('.e5-open').forEach((b) => b.addEventListener('click', () => {
    panel.dataset.zone = b.closest('.e5-row').dataset.z;
    panel.dataset.tier = E5_TIER;
    currentTab = 'zones';
    renderTabs();
    render();
  }));
  const token = renderToken;
  const rowOf = (z) => panel.querySelector(`#e5-rows .e5-row[data-z="${z.id}"]`);
  const pctCls = (p) => (p >= 0.7 ? 'good' : p >= 0.4 ? 'mid' : 'bad');
  const setPct = (row, html, cls = '') => { const c = row.querySelector('.e5-pct'); c.className = `e5-pct ${cls}`; c.innerHTML = html; };
  const showRow = (z) => {
    const row = rowOf(z);
    if (!row) return;
    const res = ZONE_RESULTS.get(keyOf(z));
    const err = E5_ERRORS.get(`${legKey()}${E5_TIER}:${z.id}`);
    const team = row.querySelector('.e5-team');
    if (res) {
      const p = res.best.wins / res.best.done;
      // Si ningún equipo gana, cuentan todos los combates jugados (con todos los equipos probados).
      const n = res.best.wins ? res.best.done : res.cands.reduce((a, c) => a + c.done, 0);
      const margin = Math.round(100 * 1.96 * Math.sqrt(Math.max(p * (1 - p), 0.25 / n) / n));
      const c = GAME.config.ELITE?.CHROMA?.CATCH ?? 0.01;
      const tries = E5_TIER === SHINY && p > 0 ? `<small>~${fmt(Math.round(1 / (p * c)))} combates para capturarlo</small>` : '';
      setPct(row, `<b>${Math.round(100 * p)} %</b><small>${res.best.wins ? `±${margin} · ${fmt(res.best.wins)}/${fmt(res.best.done)}` : `ninguno gana · ${fmt(n)} combates`}</small>${tries}`, `e5-${pctCls(p)}`);
      team.innerHTML = teamNames(res.best.uids);
      team.classList.remove('muted');
    } else if (err) {
      setPct(row, 'no se ha podido simular', 'warn');
      team.innerHTML = `<span class="warn">${esc(err)}</span>`;
      team.classList.remove('muted');
    }
  };
  const summary = () => {
    const box = panel.querySelector('#e5-summary');
    if (!box) return;
    const ps = zones.map((z) => ZONE_RESULTS.get(keyOf(z))).filter(Boolean).map((r) => r.best.wins / r.best.done);
    const errs = zones.filter((z) => E5_ERRORS.has(`${legKey()}${E5_TIER}:${z.id}`)).length;
    const left = zones.length - ps.length - errs;
    const n = (f) => ps.filter(f).length;
    box.innerHTML = `${ps.length ? `<p>De ${fmt(ps.length)} legendarios simulados: ganas casi siempre (90 % o más) a <b>${n((p) => p >= 0.9)}</b>, más de la mitad de las veces a <b>${n((p) => p >= 0.5)}</b>, y a <b>${n((p) => p === 0)}</b> no les ganas nunca. Media: <b>${Math.round(100 * ps.reduce((a, b) => a + b, 0) / ps.length)} %</b>.</p>` : ''}
      ${left ? progressHtml(zones.length - left, zones.length, 'Simulando legendarios…') : ''}
      ${errs ? `<p class="warn">${errs} no se han podido simular: el motivo está debajo de cada uno.</p>` : ''}`;
  };
  zones.forEach(showRow);
  summary();
  (async () => {
    try {
      await SIM.ready();
    } catch (err) {
      if (token !== renderToken) return;
      panel.querySelector('#e5-summary').innerHTML = simUnavailable(err);
      return;
    }
    for (const z of zones) {
      if (token !== renderToken) return;
      if (ZONE_RESULTS.has(keyOf(z)) || E5_ERRORS.has(`${legKey()}${E5_TIER}:${z.id}`)) continue;
      const row = rowOf(z);
      if (row) setPct(row, 'simulando…', 'muted');
      try {
        await optimizeZone(z, E5_TIER, 0, (d, t) => {
          const r = token === renderToken && rowOf(z);
          if (r) setPct(r, `simulando… ${Math.round(100 * d / Math.max(t, 1))} %`, 'muted');
        }, token, E5_OPTS);
      } catch (err) {
        if (err instanceof Cancelled || token !== renderToken) return;
        E5_ERRORS.set(`${legKey()}${E5_TIER}:${z.id}`, err.message);
      }
      showRow(z);
      summary();
    }
  })();
}

// Equipo con combates simulados contra una zona legendaria o su Élite, y a quién subir de rango.
// La usan «Legendarios y Élite» y la Élite de la mega-raid.
function zoneSection(panel, z, tier, { note = '' } = {}) {
  const foe = E.zoneFoe(z, effTier(tier));
  const cap = zoneRules(tier).legendCap;
  panel.insertAdjacentHTML('beforeend', foeCard(foe.id, {
    level: foe.level, title: tierName(tier), tags: ['Jefe', z.burst ? `Ráfaga: ${moveName(z.burst)}` : ''].filter(Boolean),
    note: [note, tier ? `En la Élite solo puedes llevar ${cap} legendario y una mega; la misma especie sí puede repetirse si una es shiny.` : ''].filter(Boolean).join(' '),
  }) + '<div class="card" id="zone-team"></div>');
  const box = $('#zone-team');
  const token = renderToken;
  const minRank = 0;
  const ranked = (uids, r = minRank) => withRank(uids.map((u) => monByUid(u)).filter(Boolean), r);
  const show = (uids, head) => {
    const rows = ranked(uids).map((m) => ({ mon: m, ...E.counter(m, foe) }));
    box.innerHTML = `<div class="team-head"><h3>Tu mejor equipo (${rows.length})</h3>${head}</div>${counterCards(rows, foe)}`;
  };
  const first = zoneCandidates(z, tier, minRank)[0];
  show(first, progressHtml(0, 1, 'Preparando la simulación…'));
  SIM.ready()
    .then(() => optimizeZone(z, tier, minRank, (d, t) => {
      if (token !== renderToken) return;
      const bar = box.querySelector('.progress');
      if (bar) bar.outerHTML = progressHtml(d, t, 'Simulando combates…');
    }, token))
    .then((res) => {
      if (token !== renderToken) return;
      const { best, cands } = res;
      const savedKey = (SAVE.elite?.[z.id]?.team || []).map((t) => t.uid).sort().join();
      show(best.uids, winBox(best.wins / best.done, `${fmt(best.wins)} de ${fmt(best.done)} combates simulados`, { real: true, n: best.done }));
      if (isCapture(tier)) {
        const c = GAME.config.ELITE?.CHROMA?.CATCH ?? 0.01, p = best.wins / best.done;
        box.insertAdjacentHTML('beforeend', `<p class="note">${p > 0
          ? `Ganas un ${fmt(100 * p)} % y cada victoria tiene un ${fmt(100 * c)} % de captura: de media, unos <b>${fmt(1 / (p * c))} combates</b> para ${z.kind === 'mega' ? 'capturarla' : 'capturarlo'}${tier === SHINY ? ' shiny' : ''}.`
          : `Con este equipo no ganas este combate, así que no podrías ${z.kind === 'mega' ? 'capturarla' : 'capturarlo'}: mira abajo el mejor equipo a rango ${RANK_MAX()} y a quién subir.`}</p>`);
      }
      box.insertAdjacentHTML('beforeend', `
        <div class="actions"><button class="primary" id="to-sim">Abrir en el simulador</button></div>
        ${best.wins === 0 ? `<p class="warn">Ninguno de los equipos probados gana este combate con tus rangos actuales. Mira abajo el mejor equipo a rango ${RANK_MAX()} y a quién subir.</p>` : ''}
        <details class="more"><summary>Equipos probados (${cands.length})</summary><div class="table-wrap"><table>
          <thead><tr><th>Equipo</th><th class="num">Victorias</th><th class="num">%</th></tr></thead>
          <tbody>${cands.map((c) => `<tr><td>${teamNames(c.uids)}${[...c.uids].sort().join() === savedKey ? ' <span class="tag">tu equipo guardado</span>' : ''}</td><td class="num">${c.wins} / ${c.done}</td><td class="num">${fmt(100 * c.wins / c.done)} %</td></tr>`).join('')}</tbody>
        </table></div></details>
        <p class="note">${RULES_NOTE} Primero simulo 30 combates con cada equipo candidato y luego repito muchos más con el mejor. El «±» es el margen de error de la simulación. Es una estimación del Coach, no el combate del juego: comparada con combates reales del juego se desvía de media unos 10 puntos (más en algunos legendarios), así que úsala para comparar equipos más que como cifra exacta.</p>`);
      $('#to-sim').addEventListener('click', () => openInSim(z.id, tier, best.uids, res.ranks));
      panel.insertAdjacentHTML('beforeend', '<div class="card r5-card" id="zone-r5"></div><div class="card" id="rank-advice"></div>');
      zoneR5Box($('#zone-r5'), z, tier, foe, token);
      zoneAdviceBox($('#rank-advice'), z, tier, res, token);
      compareCard(panel, { key: `zone:${legKey()}${z.id}:${tier}`, size: GAME.config.TEAM_SIZE, suggested: ranked(best.uids), rules: zoneRules(tier), real: true, evaluate: realZoneEval(z, tier) });
    })
    .catch((err) => {
      if (err instanceof Cancelled || token !== renderToken) return;
      // Si la simulación falla no doy porcentaje: la estimación rápida no conoce la dureza de la Élite
      // (resistencias, daño extra) ni la de los legendarios y saldría cerca del 100 % aunque no sea así.
      show(first, '<p class="muted">Sin porcentaje de victoria.</p>');
      box.insertAdjacentHTML('beforeend', simUnavailable(err));
    });
}

// ¿A quién subo de rango? con combates simulados: el mejor equipo, y variantes con un solo Pokémon un
// rango más (los del equipo y los mejores del banquillo, que entran en lugar del más flojo).
// Todas las variantes se juegan con la misma semilla que el equipo de partida (mismos «dados»).
// Mejor equipo a rango 5 contra una zona, con combates simulados (después del equipo actual).
function zoneR5Box(box, z, tier, foe, token) {
  const R = RANK_MAX();
  box.innerHTML = `<h3>Mejor equipo a rango ${R}</h3>${progressHtml(0, 1, 'Esperando al equipo actual…')}`;
  optimizeZone(z, tier, R, (d, t) => {
    const bar = token === renderToken && box.querySelector('.progress');
    if (bar) bar.outerHTML = progressHtml(d, t, `Probando equipos a rango ${R}…`);
  }, token).then((res) => {
    if (token !== renderToken) return;
    const mons = withRank(res.best.uids.map(monByUid).filter(Boolean), R);
    const rows = mons.map((m) => ({ mon: m, ...E.counter(m, foe) }));
    const p = res.best.wins / res.best.done;
    box.outerHTML = r5Card(mons, counterCards(rows, foe), winBox(p, `${fmt(res.best.wins)} de ${fmt(res.best.done)} combates simulados, todos a rango ${R}`, { real: true, n: res.best.done }))
      .replace('<div class="card r5-card">', `<div class="card r5-card" id="zone-r5">`);
    const nb = $('#zone-r5');
    if (isCapture(tier) && p > 0) {
      const c = GAME.config.ELITE?.CHROMA?.CATCH ?? 0.01;
      nb.insertAdjacentHTML('beforeend', `<p class="note">A rango ${R}: de media, unos <b>${fmt(1 / (p * c))} combates</b> para ${z.kind === 'mega' ? 'capturarla' : 'capturarlo'}${tier === SHINY ? ' shiny' : ''}.</p>`);
    }
    if (!res.best.wins) nb.insertAdjacentHTML('beforeend', `<p class="warn">Ni siquiera con todos a rango ${R} gana ninguno de los equipos probados.</p>`);
    nb.insertAdjacentHTML('beforeend', '<div class="actions"><button class="link" id="r5-sim">Abrir en el simulador</button></div>');
    nb.querySelector('#r5-sim').addEventListener('click', () => openInSim(z.id, tier, res.best.uids, Object.fromEntries(res.best.uids.map((u) => [u, R]))));
  }).catch((err) => {
    if (err instanceof Cancelled || token !== renderToken) return;
    box.insertAdjacentHTML('beforeend', simUnavailable(err));
  });
}

const ADVICE_RUNS = 100;
const ADVICE_BENCH = 3;
// Las sugerencias de rango prueban siempre a subir al rango máximo (5).
const adviceCap = () => RANK_MAX();
function zoneAdviceVariants(z, tier, best) {
  const cap = adviceCap(tier);
  const foe = E.zoneFoe(z, effTier(tier));
  const rules = zoneRules(tier);
  const team = best.uids.map(monByUid).filter(Boolean);
  const out = team.filter((m) => (m.rank || 0) < cap)
    .map((m) => ({ mon: m, from: m.rank || 0, to: cap, uids: best.uids, inTeam: true }));
  const inTeam = new Set(best.uids);
  // Los del equipo, del más flojo al más fuerte contra este jefe: el primero que deje sitio es el que sale.
  const weakFirst = team.map((m, i) => ({ i, v: E.counter(m, foe).value })).sort((a, b) => a.v - b.v);
  const bench = teamPool().filter((m) => !inTeam.has(m.uid) && (m.rank || 0) < cap)
    .map((m) => ({ m, v: E.counter({ ...m, rank: cap }, foe).value }))
    .sort((a, b) => b.v - a.v);
  let n = 0;
  for (const { m, v } of bench) {
    if (n >= ADVICE_BENCH) break;
    for (const w of weakFirst) {
      if (v <= w.v) break;
      const rest = team.filter((_, i) => i !== w.i);
      if (!E.fits(rest, m, rules)) continue;
      const uids = best.uids.map((u, i) => (i === w.i ? m.uid : u));
      out.push({ mon: m, from: m.rank || 0, to: cap, uids, inTeam: false, out: team[w.i] });
      n++;
      break;
    }
  }
  return { cap, variants: out };
}

function zoneAdviceBox(box, z, tier, res, token) {
  const cap = adviceCap(tier);
  const head = `<h3>¿A quién subo de rango?</h3>`;
  const capNote = tier ? `Ojo: en ${tierName(tier)} cada rango por encima de ${effTier(tier)} solo cuenta un ${fmt(100 * (GAME.config.ELITE?.OVER ?? 0.1))} % (así lo hace el juego); el cálculo ya lo tiene en cuenta.` : '';
  const paint = (adv) => {
    const rows = adv.rows.slice().sort((a, b) => b.wins - a.wins);
    const pct = (w) => (100 * w) / adv.runs;
    box.innerHTML = `${head}
      <p>Con tu mejor equipo ganas <b>${fmt(pct(adv.base))} %</b> en esta prueba (${adv.runs} combates simulados). Si subieras a rango ${cap} a un solo Pokémon:</p>
      ${rows.length ? `<div class="table-wrap"><table class="advice">
        <thead><tr><th>#</th><th>Pokémon</th><th class="num">Rango</th><th>Victorias</th><th></th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${monLabel(r.mon)} <span class="muted">Nv. ${r.mon.level}</span>${r.inTeam ? '' : ` <span class="tag">banquillo</span><br><small class="muted">entra por ${esc(spName(r.out.id))}${r.out.shiny ? ' ★' : ''}</small>`}</td>
          <td class="num">${r.from} → ${r.to}</td>
          <td><b>${fmt(pct(r.wins))} %</b> <span class="delta ${r.wins > adv.base ? 'up' : ''}">${signed(pct(r.wins - adv.base))}</span></td>
          <td><button class="link" data-try="${i}">Probar</button></td></tr>`).join('')}</tbody>
      </table></div>` : `<p class="muted">Los Pokémon de tu equipo ya están en rango ${cap} y no hay nadie en el banquillo que mejore al subir.</p>`}
      <p class="note">${capNote} Cada fila juega los mismos ${adv.runs} combates que tu equipo actual (misma secuencia de azar), cambiando solo el rango de ese Pokémon, para que la diferencia sea fiable. Diferencias de 1–3 puntos pueden ser azar: pulsa «Probar» para simular más combates en el simulador. «Banquillo» son Pokémon que ahora no van en el equipo y que entrarían en lugar del indicado.</p>`;
    box.querySelectorAll('[data-try]').forEach((b) => b.addEventListener('click', () => {
      const r = rows[+b.dataset.try];
      openInSim(z.id, tier, r.uids, { [r.mon.uid]: r.to });
    }));
  };
  if (res.advice) return paint(res.advice);
  const { variants } = zoneAdviceVariants(z, tier, res.best);
  if (!variants.length) {
    box.innerHTML = `${head}<p class="muted">Tu equipo ya está en rango ${cap} y nadie del banquillo lo mejora subiéndolo a rango ${cap}.</p>${capNote ? `<p class="note">${capNote}</p>` : ''}`;
    return;
  }
  box.innerHTML = `${head}<p>Pruebo, con combates simulados, qué pasa si subes a rango ${cap} a cada Pokémon de tu equipo y a los ${ADVICE_BENCH} mejores del banquillo (${variants.length} pruebas de ${ADVICE_RUNS} combates).</p>
    ${capNote ? `<p class="note">${capNote}</p>` : ''}<div class="actions"><button class="primary" id="advice-go">Calcular a quién subir</button></div>`;
  box.querySelector('#advice-go').addEventListener('click', async (e) => {
    e.target.disabled = true;
    const total = (variants.length + 1) * ADVICE_RUNS;
    let base = 0;
    const prog = (d) => {
      const bar = token === renderToken && box.querySelector('.progress');
      if (bar) bar.outerHTML = progressHtml(base + d, total, 'Simulando combates…');
    };
    box.insertAdjacentHTML('beforeend', progressHtml(0, total, 'Simulando combates…'));
    const seed = 1 + (z.id * 31 + tier) % 997;
    const play = async (uids, ranks) => {
      for (;;) {
        if (token !== renderToken) throw new Cancelled();
        const r = await SIM.run({ zone: z.id, tier, uids, ranks: { ...res.ranks, ...ranks }, runs: ADVICE_RUNS, seed }, (d) => (token !== renderToken ? SIM.cancel(d.id) : prog(d.done)));
        if (!r.cancelled) { base += ADVICE_RUNS; return r.wins; }
      }
    };
    try {
      const baseWins = await play(res.best.uids, {});
      const rows = [];
      for (const v of variants) rows.push({ ...v, wins: await play(v.uids, { [v.mon.uid]: v.to }) });
      res.advice = { runs: ADVICE_RUNS, base: baseWins, rows };
      if (token === renderToken) paint(res.advice);
    } catch (err) {
      if (err instanceof Cancelled || token !== renderToken) return;
      box.querySelector('.progress')?.remove();
      box.insertAdjacentHTML('beforeend', simUnavailable(err));
      e.target.disabled = false;
    }
  });
}

function openInSim(zone, tier, uids, ranks = {}) {
  SIMSTATE = { ...defaultSimState(), zone, tier, slots: uids.map((uid) => ({ uid, rank: ranks[uid] ?? null })) };
  currentTab = 'sim';
  renderTabs();
  render();
}

// --- Mi colección: editar a mano rangos y niveles, añadir y quitar Pokémon ---

let MINE_Q = '';
function viewMine(panel) {
  const R = RANK_MAX(), L = GAME.config.MAX_LEVEL ?? 100;
  const speciesList = Object.entries(GAME.species).filter(([, sp]) => sp?.n).map(([id, sp]) => [+id, sp.n]).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  panel.insertAdjacentHTML('beforeend', `<div class="card">
    <h3>Mi colección</h3>
    <p class="note">Si subes de rango o de nivel a un Pokémon, o capturas uno nuevo, puedes cambiarlo aquí sin volver a cargar la partida. Los cambios se guardan en este navegador y se usan en todas las pestañas. Cuando vuelvas a cargar tu partida desde el juego, se sustituyen por los datos reales.</p>
    <form id="mine-add" class="mine-add">
      <label class="grow">Añadir Pokémon<input id="mine-sp" type="text" list="mine-sp-list" placeholder="Especie (escribe para buscar)" autocomplete="off" required></label>
      <datalist id="mine-sp-list">${speciesList.map(([, n]) => `<option value="${esc(n)}">`).join('')}</datalist>
      <label>Nivel<input id="mine-lv" type="number" min="1" max="${L}" value="${L}" inputmode="numeric"></label>
      <label>Rango<select id="mine-rk">${Array.from({ length: R + 1 }, (_, r) => `<option value="${r}">${r}</option>`).join('')}</select></label>
      <label class="check"><input id="mine-sh" type="checkbox"> Shiny ★</label>
      <button class="primary" type="submit">Añadir</button>
    </form>
    <p id="mine-msg" class="muted" hidden></p>
  </div>
  <div class="card">
    <div class="controls"><label class="grow">Buscar en tu colección<input id="mine-q" type="search" value="${esc(MINE_Q)}" placeholder="Nombre, o «shiny»" autocomplete="off"></label></div>
    <div id="mine-list"></div>
  </div>`);
  const msg = (t) => { const el = $('#mine-msg'); el.textContent = t; el.hidden = !t; };
  const byName = new Map(speciesList.map(([id, n]) => [norm(n), id]));

  const drawList = () => {
    const q = norm(MINE_Q.trim());
    const wantShiny = /shiny|★/.test(q);
    const words = q.replace(/shiny|★/g, '').trim();
    const list = MONS.filter((m) => (!wantShiny || m.shiny) && (!words || norm(spName(m.id)).includes(words)))
      .sort((a, b) => spName(a.id).localeCompare(spName(b.id), 'es') || (b.shiny - a.shiny) || (b.level - a.level));
    const MAX = 60;
    $('#mine-list').innerHTML = `<p class="muted">${fmt(list.length)} de ${fmt(MONS.length)} Pokémon${list.length > MAX ? ` · se muestran los ${MAX} primeros: busca para encontrar el resto` : ''}.</p>
      ${list.slice(0, MAX).map((m) => `<div class="mine-row" data-uid="${esc(String(m.uid))}">
        <div class="mine-name">${monLabel(m)} ${typesOf(m.id)}</div>
        <label>Nv.<input class="mine-lv" type="number" min="1" max="${L}" value="${m.level || 1}" inputmode="numeric"></label>
        <label>Rango<select class="mine-rk">${Array.from({ length: R + 1 }, (_, r) => `<option value="${r}" ${r === (m.rank || 0) ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
        <button type="button" class="mine-del" title="Quitar de la colección">Quitar</button>
      </div>`).join('')}`;
  };
  const saveMon = (uid, change) => {
    const m = SAVE.mons.find((x) => String(x.uid) === uid);
    if (!m) return;
    change(m);
    applyEdits();
  };
  $('#mine-list').addEventListener('change', (e) => {
    const row = e.target.closest('.mine-row');
    if (!row) return;
    const uid = row.dataset.uid;
    if (e.target.classList.contains('mine-rk')) {
      const r = +e.target.value;
      saveMon(uid, (m) => { if (r) m.rank = r; else delete m.rank; });
      msg(`Rango cambiado: ${spName(SAVE.mons.find((x) => String(x.uid) === uid)?.id)} a rango ${r}.`);
    } else if (e.target.classList.contains('mine-lv')) {
      const lv = Math.min(L, Math.max(1, Math.round(+e.target.value || 1)));
      e.target.value = lv;
      saveMon(uid, (m) => { m.level = lv; });
      msg(`Nivel cambiado: ${spName(SAVE.mons.find((x) => String(x.uid) === uid)?.id)} a nivel ${lv}.`);
    }
  });
  $('#mine-list').addEventListener('click', (e) => {
    if (!e.target.classList.contains('mine-del')) return;
    const uid = e.target.closest('.mine-row').dataset.uid;
    const m = SAVE.mons.find((x) => String(x.uid) === uid);
    if (!m || !confirm(`¿Quitar ${spName(m.id)}${m.shiny ? ' ★' : ''} (nivel ${m.level}) de tu colección?`)) return;
    SAVE.mons = SAVE.mons.filter((x) => x !== m);
    SAVE.team = (SAVE.team || []).filter((u) => String(u) !== uid);
    applyEdits();
    drawList();
    msg(`${spName(m.id)} quitado de tu colección.`);
  });
  $('#mine-q').addEventListener('input', (e) => { MINE_Q = e.target.value; drawList(); });
  $('#mine-add').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = byName.get(norm($('#mine-sp').value.trim()));
    if (!id) { msg('No encuentro esa especie: elígela de la lista de sugerencias.'); return; }
    const level = Math.min(L, Math.max(1, Math.round(+$('#mine-lv').value || L)));
    const rank = +$('#mine-rk').value;
    const shiny = $('#mine-sh').checked;
    // Igual que crea el juego un Pokémon capturado (makeMon), con un uid propio del Coach.
    const mon = { uid: `coach-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, id, level, xp: 0, caughtAt: Date.now(), shiny, ...(rank ? { rank } : {}) };
    SAVE.mons.push(mon);
    SAVE.dex ||= {};
    const d = SAVE.dex[id] ||= { caught: 0, firstAt: Date.now() };
    d.caught = (d.caught || 0) + 1;
    if (shiny) d.shiny = d.shiny || 1;
    (SAVE.seen ||= {})[id] = true;
    if (shiny) (SAVE.seenShiny ||= {})[id] = true;
    applyEdits();
    MINE_Q = spName(id);
    $('#mine-q').value = MINE_Q;
    drawList();
    $('#mine-sp').value = '';
    $('#mine-sh').checked = false;
    msg(`Añadido: ${spName(id)}${shiny ? ' ★' : ''}, nivel ${level}${rank ? `, rango ${rank}` : ''}.`);
  });
  drawList();
}

// --- Simulador ---

// Buscador de tus Pokémon: sin acentos ni mayúsculas; «shiny» o «★» en el texto filtra los shiny.
const norm = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let MON_INDEX = null;
function monIndex() {
  if (MON_INDEX && MON_INDEX.mons === MONS) return MON_INDEX;
  const list = MONS.map((m) => ({ m, key: norm(spName(m.id)) }))
    .sort((a, b) => a.key.localeCompare(b.key) || (b.m.shiny ? 1 : 0) - (a.m.shiny ? 1 : 0) || b.m.level - a.m.level || (b.m.rank || 0) - (a.m.rank || 0));
  MON_INDEX = { mons: MONS, list };
  return MON_INDEX;
}
function searchMons(text, show, limit = 40) {
  let q = norm(text).trim();
  let onlyShiny = show === 'shiny';
  if (/(^|\s)(shiny|★)(\s|$)/.test(q)) { onlyShiny = true; q = q.replace(/(^|\s)(shiny|★)(\s|$)/g, ' ').trim(); }
  const rows = monIndex().list.filter(({ m, key }) => (!onlyShiny || m.shiny) && (show !== 'normal' || !m.shiny) && (!q || key.includes(q)));
  if (q) rows.sort((a, b) => (b.key.startsWith(q) ? 1 : 0) - (a.key.startsWith(q) ? 1 : 0));
  return { total: rows.length, rows: rows.slice(0, limit).map((r) => r.m) };
}
const variantTag = (m) => (m.shiny ? '<span class="variant shiny-v">★ Shiny</span>' : '<span class="variant">Normal</span>');
const pickRow = (m, i) => `<li role="option" data-uid="${esc(m.uid)}" data-i="${i}">
  <span class="pk-main"><b>${esc(spName(m.id))}</b> ${variantTag(m)}<span class="pk-sub">Nv. ${m.level} · Rango ${m.rank || 0}${m.fav ? ' · Favorito' : ''}</span></span>${typesOf(m.id)}</li>`;

// Cuadro de búsqueda con lista desplegable (sirve igual con dedo que con teclado).
function attachPicker(input, onPick, getShow) {
  const box = document.createElement('ul');
  box.className = 'picker';
  box.setAttribute('role', 'listbox');
  box.hidden = true;
  input.after(box);
  let rows = [];
  let active = -1;
  const paint = () => {
    const res = searchMons(input.value, getShow());
    rows = res.rows;
    active = rows.length ? 0 : -1;
    box.innerHTML = rows.length
      ? rows.map(pickRow).join('') + (res.total > rows.length ? `<li class="pk-more">y ${fmt(res.total - rows.length)} más: escribe más letras para afinar</li>` : '')
      : '<li class="pk-more">Ningún Pokémon tuyo coincide</li>';
    mark();
    box.hidden = false;
  };
  const mark = () => box.querySelectorAll('li[data-uid]').forEach((li) => li.classList.toggle('active', +li.dataset.i === active));
  const choose = (i) => { const m = rows[i]; if (m) { box.hidden = true; onPick(m); } };
  input.addEventListener('focus', () => { input.select(); paint(); });
  input.addEventListener('input', paint);
  input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown') { active = Math.min(rows.length - 1, active + 1); mark(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); mark(); e.preventDefault(); }
    else if (e.key === 'Enter') { choose(active); e.preventDefault(); }
    else if (e.key === 'Escape') { box.hidden = true; }
  });
  box.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('li[data-uid]');
    if (!li) return;
    e.preventDefault();
    choose(+li.dataset.i);
  });
}

function defaultSimState() {
  const zones = sortedZones();
  return { zone: +Object.keys(SAVE.elite || {})[0] || zones[0].id, tier: 1, minRank: 0, runs: 100, slots: [], result: null, show: 'all' };
}

const effRank = (slot, st) => {
  const m = monByUid(slot.uid);
  return slot.rank ?? Math.max(m?.rank || 0, st.minRank);
};

function simProblems(st) {
  return teamProblems(st.slots, zoneRules(st.tier));
}
// Problemas de un equipo elegido a mano (slots = [{ uid }]) con las reglas del combate.
function teamProblems(slots, rules = {}) {
  const out = [];
  const team = [];
  slots.forEach((s, i) => {
    const m = monByUid(s.uid);
    if (!m) return out.push(`Hueco ${i + 1}: elige un Pokémon de la lista.`);
    if (team.some((t) => t.uid === m.uid)) return out.push(`${spName(m.id)} está repetido (es el mismo Pokémon).`);
    if (!E.fits(team, m, rules)) {
      const isMega = (x) => GAME.species[x.id]?.mega != null;
      if (isMega(m) && team.some(isMega)) out.push(`Solo puede haber una mega por equipo (${spName(m.id)}).`);
      else if (E.isLegend(m.id) && Number.isFinite(rules.legendCap)) out.push(`En la Élite solo puedes llevar ${rules.legendCap} legendario (${spName(m.id)}).`);
      else out.push(`${spName(m.id)} no puede ir en el mismo equipo (misma especie y mismo shiny, o el juego no lo permite).`);
    }
    team.push(m);
  });
  if (!slots.length) out.push('Añade al menos un Pokémon.');
  return out;
}

function viewSim(panel) {
  SIMSTATE ||= defaultSimState();
  const st = SIMSTATE;
  const z = sortedZones().find((x) => x.id === st.zone) || sortedZones()[0];
  if (isCapture(st.tier) && z.kind !== 'mega') st.tier = 0;
  const foe = E.zoneFoe(z, effTier(st.tier));
  const size = GAME.config.TEAM_SIZE;
  const rmax = RANK_MAX();
  const problems = simProblems(st);
  const reset = () => { st.result = null; render(); };

  panel.insertAdjacentHTML('beforeend', `<p class="lead">Elige un combate y un equipo, ajusta el rango de cada Pokémon hasta donde podrías subirlo y simula. Cada combate se simula golpe a golpe con la simulación propia del Coach, en tu navegador: es una estimación (no tiene en cuenta estados, velocidad ni otras mecánicas del juego).</p>
    ${zonePicker(z.id)}
    <div class="controls">
      <label>Dificultad<select id="s-tier">${tierOptions(st.tier, z)}</select></label>
      <label>Rango hasta el que puedes subir<select id="s-minrank"><option value="0">El que tienen ahora</option>${Array.from({ length: rmax }, (_, i) => i + 1).map((r) => `<option value="${r}" ${r === st.minRank ? 'selected' : ''}>Todos al menos a rango ${r}</option>`).join('')}</select></label>
    </div>
    ${foeCard(foe.id, { level: foe.level, title: tierName(st.tier), tags: ['Jefe'] })}
    <div class="card"><div class="team-head"><h3>Equipo</h3><div class="actions">
      <button id="s-suggest">Sugerir equipo</button>
      <button class="link" id="s-clear">Vaciar</button>
    </div></div>
    <div id="s-suggest-progress"></div>
    <div class="controls"><label>Buscar entre<select id="s-show">${[['all', 'Todos mis Pokémon'], ['shiny', 'Solo los shiny ★'], ['normal', 'Solo los normales']].map(([k, t]) => `<option value="${k}" ${k === (st.show || 'all') ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="table-wrap"><table class="sim-team">
      <thead><tr><th>#</th><th>Pokémon</th><th>Variante</th><th>Tipos</th><th>Rango para simular</th><th></th></tr></thead>
      <tbody>${Array.from({ length: size }, (_, i) => {
        const s = st.slots[i];
        const m = s && monByUid(s.uid);
        const cur = m?.rank || 0;
        const eff = s ? effRank(s, st) : 0;
        return `<tr data-i="${i}">
          <td>${i + 1}</td>
          <td><div class="pk-field"><div class="pk-wrap"><input class="s-mon" type="search" enterkeyhint="search" placeholder="Busca un Pokémon…" value="${m ? esc(spName(m.id) + (m.shiny ? ' ★' : '') + ' · Nv. ' + m.level) : ''}" autocomplete="off" autocapitalize="off" spellcheck="false"></div></div></td>
          <td>${m ? variantTag(m) : ''}</td>
          <td>${m ? typesOf(m.id) : ''}</td>
          <td>${m ? `<label class="rank-lbl">Rango <select class="s-rank">${Array.from({ length: rmax + 1 }, (_, r) => `<option value="${r}" ${r === eff ? 'selected' : ''}>${r === cur ? `${r} (actual)` : r}</option>`).join('')}</select></label>` : ''}</td>
          <td>${m ? '<button class="link s-del">Quitar</button>' : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    ${problems.length && st.slots.length ? `<ul class="warn">${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    <div class="controls sim-run">
      <label>Combates<select id="s-runs">${[50, 100, 200, 500].map((n) => `<option ${n === st.runs ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <button class="primary" id="s-go" ${problems.length ? 'disabled' : ''}>Simular</button>
    </div>
    <div id="s-result"></div>
    <p class="note">${RULES_NOTE}${st.tier ? ` En la Élite, cada rango por encima del nivel de Élite (${TIER_ROMAN[effTier(st.tier) - 1]}) solo cuenta un ${fmt(100 * (GAME.config.ELITE?.OVER ?? 0.1))} %, como en el juego.` : ''} El orden importa: el primero es el que empieza el combate.</p>
    </div>`);

  bindZonePicker(panel, (id) => { st.zone = id; reset(); });
  $('#s-tier').addEventListener('change', (e) => { st.tier = +e.target.value; reset(); });
  $('#s-minrank').addEventListener('change', (e) => { st.minRank = +e.target.value; st.slots.forEach((s) => { s.rank = null; }); reset(); });
  $('#s-runs').addEventListener('change', (e) => { st.runs = +e.target.value; });
  $('#s-show').addEventListener('change', (e) => { st.show = e.target.value; });
  $('#s-clear').addEventListener('click', () => { st.slots = []; reset(); });
  panel.querySelectorAll('tr[data-i]').forEach((tr) => {
    const i = +tr.dataset.i;
    attachPicker(tr.querySelector('.s-mon'), (m) => {
      if (i < st.slots.length) st.slots[i] = { uid: m.uid, rank: null };
      else st.slots.push({ uid: m.uid, rank: null });
      reset();
    }, () => st.show || 'all');
    tr.querySelector('.s-rank')?.addEventListener('change', (e) => { st.slots[i].rank = +e.target.value; reset(); });
    tr.querySelector('.s-del')?.addEventListener('click', () => { st.slots.splice(i, 1); reset(); });
  });

  const token = renderToken;
  const resultBox = $('#s-result');
  const showResult = () => {
    const r = st.result;
    if (!r) return;
    resultBox.innerHTML = r.error ? simUnavailable({ message: r.error })
      : `<div class="team-head">${winBox(r.wins / r.done, `${fmt(r.wins)} de ${fmt(r.done)} combates simulados`, { real: true, n: r.done })}</div>`;
  };
  showResult();

  $('#s-suggest').addEventListener('click', async (e) => {
    e.target.disabled = true;
    const box = $('#s-suggest-progress');
    box.innerHTML = progressHtml(0, 1, 'Preparando la simulación…');
    try {
      await SIM.ready();
      const res = await optimizeZone(z, st.tier, st.minRank, (d, t) => { box.innerHTML = progressHtml(d, t, 'Probando equipos…'); }, token);
      if (token !== renderToken) return;
      st.slots = res.best.uids.map((uid) => ({ uid, rank: null }));
      st.result = { wins: res.best.wins, done: res.best.done };
      render();
    } catch (err) {
      if (err instanceof Cancelled || token !== renderToken) return;
      box.innerHTML = simUnavailable(err);
      e.target.disabled = false;
    }
  });

  $('#s-go').addEventListener('click', async (e) => {
    e.target.disabled = true;
    resultBox.innerHTML = progressHtml(0, 1, 'Preparando la simulación…');
    const ranks = Object.fromEntries(st.slots.map((s) => [s.uid, effRank(s, st)]));
    try {
      await SIM.ready();
      if (token !== renderToken) return;
      const r = await SIM.run({ zone: z.id, tier: st.tier, uids: st.slots.map((s) => s.uid), ranks, runs: st.runs }, (d) => {
        if (token !== renderToken) SIM.cancel(d.id);
        else resultBox.innerHTML = progressHtml(d.done, st.runs, 'Simulando combates…');
      });
      if (token !== renderToken) return;
      st.result = r.cancelled ? { error: 'La simulación se ha interrumpido. Vuelve a pulsar Simular.' } : { wins: r.wins, done: r.done };
    } catch (err) {
      if (token !== renderToken) return;
      st.result = { error: err.message };
    }
    showResult();
    e.target.disabled = false;
  });
}

function viewCustom(panel) {
  const ids = Object.keys(GAME.species).map(Number).sort((a, b) => a - b);
  const id = panel.dataset.id ? +panel.dataset.id : 150;
  const level = panel.dataset.level ? +panel.dataset.level : 100;
  const boss = panel.dataset.boss === '1';
  panel.insertAdjacentHTML('beforeend', `<div class="controls">
    <label>Pokémon rival<input id="sp" list="sp-list" value="${esc(spName(id))}" autocomplete="off"></label>
    <datalist id="sp-list">${ids.map((i) => `<option value="${esc(spName(i))}"></option>`).join('')}</datalist>
    <label>Nivel<input type="number" id="lvl" min="1" max="100" value="${level}"></label>
    <label class="check"><input type="checkbox" id="boss" ${boss ? 'checked' : ''}> Es un jefe</label>
  </div>`);
  const byName = new Map(ids.map((i) => [spName(i).toLowerCase(), i]));
  $('#sp').addEventListener('change', (e) => { const v = byName.get(e.target.value.trim().toLowerCase()); if (v) { panel.dataset.id = v; render(); } });
  $('#lvl').addEventListener('change', (e) => { panel.dataset.level = Math.max(1, Math.min(100, +e.target.value || 100)); render(); });
  $('#boss').addEventListener('change', (e) => { panel.dataset.boss = e.target.checked ? '1' : '0'; render(); });
  counterSection(panel, { id, level, boss }, GAME.config.TEAM_SIZE, { title: 'Rival elegido', tags: boss ? ['Jefe'] : [], advice: true });
}

boot();
