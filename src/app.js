import { createEngine, monsFromSave } from './engine.js?v=20261220g';
import { createRealSim } from './realsim.js?v=20261220g';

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
  SIM = createRealSim(JSON.stringify(save));
  ZONE_RESULTS.clear();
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

function renderTrainer() {
  const t = SAVE.trainer || {};
  const shinies = MONS.filter((m) => m.shiny).length;
  const updated = SAVE.updatedAt ? new Date(SAVE.updatedAt).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const el = $('#trainer');
  el.hidden = false;
  el.innerHTML = `<span><b>${esc(t.name || 'Entrenador')}</b>${t.tag ? ' #' + esc(t.tag) : ''}</span>
    <span>${fmt(MONS.length)} Pokémon · <span class="shiny">${fmt(shinies)} ★</span></span>
    <span class="muted">Partida del ${esc(updated)}</span>
    <button class="link" id="forget">Olvidar partida</button>`;
  $('#forget').addEventListener('click', () => {
    localStorage.removeItem(SAVE_KEY);
    SAVE = null; MONS = []; E = null;
    SIM?.destroy(); SIM = null; ZONE_RESULTS.clear(); SIMSTATE = null;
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
  ['sim', 'Simulador'],
  ['custom', 'Cualquier Pokémon'],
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
  const views = { raids: viewRaids, mega: viewMega, bloc: viewBloc, wb: viewWorldBoss, tower: viewTower, zones: viewZones, sim: viewSim, custom: viewCustom };
  renderToken++;
  SIM?.cancelAll();
  panel.innerHTML = '';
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
  const title = real ? 'Combates completos simulados con el motor del propio juego.' : 'Estimación rápida y aproximada: el modelo simplificado de duelos del juego (no tiene en cuenta todo lo del combate real).';
  return `<div class="win ${cls}${real ? ' real' : ''}" title="${title}">
    <div class="win-pct">${pct}<small>%</small></div><div class="win-txt"><b>${real ? 'Victorias' : 'Victorias, estimación'}</b><span>${caption}${margin ? ` · margen ±${margin}` : ''}</span></div></div>`;
}

const RULES_NOTE = 'Como en el juego: una sola mega por equipo y sin repetir el mismo Pokémon (puedes llevar la misma especie si uno es shiny y el otro no).';

function counterSection(panel, foe, size, { title, tags, note, legendCap, bySpecies, kind = foe.boss ? 'static' : 'trainer', winCaption } = {}) {
  const { team, ranking } = E.teamVs(MONS, foe, size, { legendCap, bySpecies });
  const p = E.winChance(team.map((r) => r.mon), [foe], { kind, levelCap: foe.boss ? foe.level : null });
  panel.insertAdjacentHTML('beforeend', foeCard(foe.id, { level: foe.level, title, tags, note })
    + `<div class="card"><div class="team-head"><h3>Tu mejor equipo (${team.length})</h3>${winBox(p, winCaption || 'con este equipo, en este orden')}</div>
       ${counterCards(team, foe)}${rankingTable(ranking, counterCols)}
       <p class="note">${RULES_NOTE} «Valor» es la puntuación que usa el propio juego para su equipo automático: daño que haces × lo que aguantas frente a lo que te hace el rival.</p></div>`);
}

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
    title: `Jefe de raid de hoy (${today})`, tags: ['Shiny', 'Jefe'], winCaption: `solo con tus ${mine} Pokémon, sin contar a tus aliados`,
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
  counterSection(panel, { id: w.boss, level: 100, boss: true }, 6, {
    title: 'Mega-raid semanal', tags: ['Jefe'],
    note: 'El juego no publica todos los ajustes de la mega-raid; el cálculo usa las reglas generales de los jefes.',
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
  const r = E.blocTeam(MONS, boss, step, taste);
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
}

function viewWorldBoss(panel) {
  const used = new Set(Object.keys(SAVE.wb?.used || {}));
  const { team, ranking } = E.worldBossTeam(MONS, { exclude: used });
  panel.insertAdjacentHTML('beforeend', `<div class="card"><h2>Jefe mundial</h2>
    <p>Contra el jefe mundial el tipo no importa: el daño de cada Pokémon es su <strong>Ataque o Ataque Especial más alto</strong> (con el bonus shiny y el de rango). El juego no deja repetir la misma especie en el equipo ni llevar más de una mega. Aquí no hay victoria o derrota: cuenta el daño total.</p></div>
    <div class="card"><h3>Tu mejor equipo (${team.length})</h3><div class="grid">${team.map((r, i) => `<div class="mon">
      <div class="head"><span class="nm"><span class="idx">${i + 1}</span>${monLabel(r.mon)}</span><span class="lv">Nv. ${r.mon.level}</span></div>
      ${typesOf(r.mon.id)} ${extras(r.mon)}<dl><dt>Potencia</dt><dd>${fmt(r.power)}</dd></dl></div>`).join('')}</div>
      ${rankingTable(ranking, [{ h: 'Potencia', num: true, v: (r) => fmt(r.power) }])}
      ${used.size ? `<p class="note">He quitado ${used.size} Pokémon que ya atacaron hoy.</p>` : ''}</div>`);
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
  const { team, ranking } = E.teamVsMany(MONS, foes, GAME.config.TEAM_SIZE);
  // Probabilidad media contra plantas al azar de esta lista (cada planta saca T.SIZE rivales)
  let seed = floor * 7919 + types.join().length;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const draws = 40;
  let pSum = 0;
  for (let i = 0; i < draws && pool.length; i++) {
    const pick = Array.from({ length: Math.min(T.SIZE || 3, pool.length) }, () => foes[Math.floor(rnd() * foes.length)]);
    pSum += E.winChance(team.map((r) => r.mon), pick, { kind: 'trainer', runs: 300, seed: i + 1 });
  }
  const pTower = pool.length ? pSum / draws : 0;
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
}

// --------------------------------------------------------------------------------------------
// Legendarios y Élite + Simulador: combates reales con el motor del juego (src/realsim.js)

const ZONE_RESULTS = new Map(); // `${zona}:${nivel}:${rangoMin}` -> { cands, best }
let SIMSTATE = null;
const TIER_ROMAN = ['I', 'II', 'III', 'IV', 'V'];
const tierName = (t) => (t ? `Élite ${TIER_ROMAN[t - 1]}` : 'Zona legendaria');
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
const tierOptions = (tier) => `<option value="0">Zona legendaria</option>${[1, 2, 3, 4, 5].map((t) => `<option value="${t}" ${t === tier ? 'selected' : ''}>${tierName(t)}</option>`).join('')}`;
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
  const foe = E.zoneFoe(z, tier);
  const size = GAME.config.TEAM_SIZE;
  const rules = zoneRules(tier);
  const rows = withRank(MONS, minRank).map((m) => ({ mon: m, ...E.counter(m, foe) }));
  const surv = (r) => (r.survives === Infinity ? 1e12 : r.survives);
  const byValue = [...rows].sort((a, b) => b.value - a.value);
  const base = greedy(byValue, size, rules);
  const teams = [
    base,
    greedy([...rows].sort((a, b) => b.dmg - a.dmg || b.value - a.value), size, rules),
    greedy([...rows].sort((a, b) => surv(b) - surv(a) || b.value - a.value), size, rules),
    ...base.map((m) => greedy(byValue.filter((r) => r.mon.uid !== m.uid), size, rules)),
  ];
  const saved = (SAVE.elite?.[z.id]?.team || []).map((t) => monByUid(t.uid)).filter(Boolean);
  if (saved.length && saved.every((m, i) => E.fits(saved.slice(0, i), m, rules))) teams.push(saved);
  const seen = new Set();
  return teams.map((t) => t.map((m) => m.uid)).filter((u) => {
    const k = [...u].sort().join();
    if (!u.length || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function optimizeZone(z, tier, minRank, onProgress, token) {
  const key = `${z.id}:${tier}:${minRank}`;
  if (ZONE_RESULTS.has(key)) return ZONE_RESULTS.get(key);
  const cands = zoneCandidates(z, tier, minRank).map((uids) => ({ uids, wins: 0, done: 0 }));
  const ranks = ranksFor(MONS, minRank);
  const SCREEN = 30;
  const FINAL = 300;
  let total = cands.length * SCREEN + (FINAL - SCREEN);
  let base = 0;
  const stale = () => token !== renderToken;
  const go = async (c, runs) => {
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
  const extra = best.wins ? FINAL - SCREEN : 120;
  total = base + extra;
  await go(best, extra);
  const res = { cands, best, ranks };
  ZONE_RESULTS.set(key, res);
  return res;
}

const progressHtml = (done, total, label) => `<div class="progress"><div class="muted">${label} ${fmt(done)} / ${fmt(total)}</div><div class="bar"><i style="width:${total ? (100 * done / total).toFixed(0) : 0}%"></i></div></div>`;

function simUnavailable(err) {
  return `<p class="warn">No he podido arrancar el motor del juego para simular combates reales: ${esc(err.message)}</p>`;
}

function viewZones(panel) {
  const zones = sortedZones();
  const zid = panel.dataset.zone ? +panel.dataset.zone : (+Object.keys(SAVE.elite || {})[0] || zones[0].id);
  const tier = panel.dataset.tier ? +panel.dataset.tier : 0;
  panel.insertAdjacentHTML('beforeend', `${zonePicker(zid)}<div class="controls">
    <label>Dificultad<select id="tier">${tierOptions(tier)}</select></label>
  </div>`);
  bindZonePicker(panel, (id) => { panel.dataset.zone = id; render(); });
  $('#tier').addEventListener('change', (e) => { panel.dataset.tier = e.target.value; render(); });
  const z = zones.find((x) => x.id === zid);
  const foe = E.zoneFoe(z, tier);
  const cap = zoneRules(tier).legendCap;
  panel.insertAdjacentHTML('beforeend', foeCard(foe.id, {
    level: foe.level, title: tierName(tier), tags: ['Jefe', z.burst ? `Ráfaga: ${moveName(z.burst)}` : ''].filter(Boolean),
    note: tier ? `En la Élite solo puedes llevar ${cap} legendario y una mega; la misma especie sí puede repetirse si una es shiny.` : '',
  }) + '<div class="card" id="zone-team"></div>');
  const box = $('#zone-team');
  const token = renderToken;
  const show = (uids, head) => {
    const rows = uids.map((u) => monByUid(u)).filter(Boolean).map((m) => ({ mon: m, ...E.counter(m, foe) }));
    box.innerHTML = `<div class="team-head"><h3>Tu mejor equipo (${rows.length})</h3>${head}</div>${counterCards(rows, foe)}`;
  };
  const first = zoneCandidates(z, tier, 0)[0];
  show(first, progressHtml(0, 1, 'Preparando el motor del juego…'));
  SIM.ready()
    .then(() => optimizeZone(z, tier, 0, (d, t) => {
      if (token !== renderToken) return;
      const bar = box.querySelector('.progress');
      if (bar) bar.outerHTML = progressHtml(d, t, 'Simulando combates reales…');
    }, token))
    .then((res) => {
      if (token !== renderToken) return;
      const { best, cands } = res;
      const savedKey = (SAVE.elite?.[z.id]?.team || []).map((t) => t.uid).sort().join();
      show(best.uids, winBox(best.wins / best.done, `${fmt(best.wins)} de ${fmt(best.done)} combates simulados`, { real: true, n: best.done }));
      box.insertAdjacentHTML('beforeend', `
        <div class="actions"><button class="primary" id="to-sim">Abrir en el simulador</button></div>
        ${best.wins === 0 ? `<p class="warn">Ninguno de los equipos probados gana este combate. Prueba en el simulador qué pasa si subes de rango a tus Pokémon.</p>` : ''}
        <details class="more"><summary>Equipos probados (${cands.length})</summary><div class="table-wrap"><table>
          <thead><tr><th>Equipo</th><th class="num">Victorias</th><th class="num">%</th></tr></thead>
          <tbody>${cands.map((c) => `<tr><td>${teamNames(c.uids)}${[...c.uids].sort().join() === savedKey ? ' <span class="tag">tu equipo guardado</span>' : ''}</td><td class="num">${c.wins} / ${c.done}</td><td class="num">${fmt(100 * c.wins / c.done)} %</td></tr>`).join('')}</tbody>
        </table></div></details>
        <p class="note">${RULES_NOTE} Primero simulo 30 combates con cada equipo candidato y luego repito muchos más con el mejor. El «±» es el margen de error de la simulación.</p>`);
      $('#to-sim').addEventListener('click', () => openInSim(z.id, tier, best.uids));
    })
    .catch((err) => {
      if (err instanceof Cancelled || token !== renderToken) return;
      const p = E.winChance(first.map(monByUid), [foe], { kind: 'static', levelCap: foe.level });
      show(first, winBox(p, 'puede ser demasiado optimista'));
      box.insertAdjacentHTML('beforeend', simUnavailable(err));
    });
}

function openInSim(zone, tier, uids) {
  SIMSTATE = { ...defaultSimState(), zone, tier, slots: uids.map((uid) => ({ uid, rank: null })) };
  currentTab = 'sim';
  renderTabs();
  render();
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
  const out = [];
  const team = [];
  const rules = zoneRules(st.tier);
  st.slots.forEach((s, i) => {
    const m = monByUid(s.uid);
    if (!m) return out.push(`Hueco ${i + 1}: elige un Pokémon de la lista.`);
    if (team.some((t) => t.uid === m.uid)) return out.push(`${spName(m.id)} está repetido (es el mismo Pokémon).`);
    if (!E.fits(team, m, rules)) {
      const isMega = (x) => GAME.species[x.id]?.mega != null;
      if (isMega(m) && team.some(isMega)) out.push(`Solo puede haber una mega por equipo (${spName(m.id)}).`);
      else if (E.isLegend(m.id) && st.tier) out.push(`En la Élite solo puedes llevar ${rules.legendCap} legendario (${spName(m.id)}).`);
      else out.push(`${spName(m.id)} no puede ir en el mismo equipo (misma especie y mismo shiny, o el juego no lo permite).`);
    }
    team.push(m);
  });
  if (!st.slots.length) out.push('Añade al menos un Pokémon.');
  return out;
}

function viewSim(panel) {
  SIMSTATE ||= defaultSimState();
  const st = SIMSTATE;
  const z = sortedZones().find((x) => x.id === st.zone) || sortedZones()[0];
  const foe = E.zoneFoe(z, st.tier);
  const size = GAME.config.TEAM_SIZE;
  const rmax = RANK_MAX();
  const problems = simProblems(st);
  const reset = () => { st.result = null; render(); };

  panel.insertAdjacentHTML('beforeend', `<p class="lead">Elige un combate y un equipo, ajusta el rango de cada Pokémon hasta donde podrías subirlo y simula. Cada combate se juega entero con el motor del propio juego, en tu navegador.</p>
    ${zonePicker(z.id)}
    <div class="controls">
      <label>Dificultad<select id="s-tier">${tierOptions(st.tier)}</select></label>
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
    <p class="note">${RULES_NOTE}${st.tier ? ` En la Élite, cada rango por encima del nivel de Élite (${TIER_ROMAN[st.tier - 1]}) solo cuenta un ${fmt(100 * (GAME.config.ELITE?.OVER ?? 0.1))} %, como en el juego.` : ''} El orden importa: el primero es el que empieza el combate.</p>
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
    box.innerHTML = progressHtml(0, 1, 'Preparando el motor del juego…');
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
    resultBox.innerHTML = progressHtml(0, 1, 'Preparando el motor del juego…');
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
  counterSection(panel, { id, level, boss }, GAME.config.TEAM_SIZE, { title: 'Rival elegido', tags: boss ? ['Jefe'] : [] });
}

boot();
