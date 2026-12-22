import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngine, monsFromSave } from '../src/engine.js';

const game = JSON.parse(readFileSync(new URL('../data/game.json', import.meta.url), 'utf8'));

// Partida de prueba inventada (nunca subas una partida real al repositorio)
const save = {
  dex: {},
  mons: [
    { uid: 'a', id: 9, level: 100, shiny: false },   // Blastoise (agua)
    { uid: 'b', id: 3, level: 100, shiny: false },   // Venusaur (planta)
    { uid: 'c', id: 6, level: 100, shiny: true },    // Charizard shiny
    { uid: 'd', id: 6, level: 100, shiny: false },   // Charizard
    { uid: 'e', id: 150, level: 100, shiny: false }, // Mewtwo (legendario)
    { uid: 'f', id: 151, level: 100, shiny: false }, // Mew (singular)
    { uid: 'g', id: 25, level: 50, shiny: false, rank: 2 },
  ],
};
const E = createEngine(game, save);
const mons = monsFromSave(save);
const byUid = (u) => mons.find((m) => m.uid === u);

test('estadísticas como Game.statsOf', () => {
  const st = E.statsOf({ id: 6, level: 100 });
  const [hp, atk] = game.species[6].s;
  assert.equal(st.hp, Math.floor(2 * hp) + 100 + 10);
  assert.equal(st.atk, Math.floor(2 * atk) + 5);
});

test('un shiny propio sin Pokédex shiny usa el bonus de la Pokédex (0 %); uno rival usa SHINY_STAT_BONUS', () => {
  assert.equal(E.shinyBonus({ id: 6, shiny: true, mine: true }), 0);
  assert.equal(E.shinyBonus({ id: 6, shiny: true }), game.config.SHINY_STAT_BONUS);
});

test('el rango multiplica las estadísticas', () => {
  const r0 = E.statsOf({ id: 25, level: 50 }).atk;
  const r2 = E.statsOf({ id: 25, level: 50, rank: 2 }).atk;
  assert.ok(r2 > r0);
});

test('contra Charizard, Blastoise vale más que Venusaur', () => {
  const foe = { id: 6, level: 100 };
  assert.ok(E.counter(byUid('a'), foe).value > E.counter(byUid('b'), foe).value);
});

test('el nivel propio se limita al del rival', () => {
  const c = E.counter(byUid('a'), { id: 6, level: 40 });
  assert.equal(c.level, 40);
});

test('teamVs respeta el tamaño y el límite de legendarios', () => {
  const { team } = E.teamVs(mons, { id: 6, level: 100, boss: true }, 6, { legendCap: 1 });
  assert.ok(team.length <= 6);
  assert.ok(team.filter((r) => E.isLegend(r.mon.id)).length <= 1);
});

test('jefe mundial: sin especies repetidas y ordenado por potencia', () => {
  const { team } = E.worldBossTeam(mons);
  const keys = team.map((r) => (r.mon.shiny ? 's' : 'n') + r.mon.id);
  assert.equal(new Set(keys).size, keys.length);
  for (let i = 1; i < team.length; i++) assert.ok(team[i - 1].power >= team[i].power);
});

test('jefe del bloque: el jefe sube de PS con el escalón', () => {
  const id = game.config.BLOC_BOSS.BOSSES[0];
  const a = E.blocBoss(id, 0, 'atk'), b = E.blocBoss(id, 5, 'atk');
  assert.ok(b.hp > a.hp);
  const r = E.blocTeam(mons, id, 0, 'atk');
  assert.ok(r.team.length > 0 && r.team[0].value >= r.team[r.team.length - 1].value);
});

test('torre: nivel por planta y especies del tipo pedido', () => {
  assert.equal(E.towerLevel(1), game.config.TOWER.LEVEL_START);
  assert.ok(E.towerLevel(999) <= game.config.TOWER.LEVEL_MAX);
  const pool = E.towerPool(['dragon']);
  assert.ok(pool.length > 0 && pool.every((id) => game.species[id].t.includes('dragon') && !game.species[id].evo));
  const { team } = E.teamVsMany(mons, pool.slice(0, 5).map((id) => ({ id, level: 80 })), 3);
  assert.equal(team.length, 3);
});

test('una partida comprimida da un error claro', () => {
  assert.throws(() => monsFromSave({ mons: [['x', 1, 5]] }), /comprimido/);
});

// --- Reglas de equipo y probabilidad de victoria ----------------------------------------------
const megaIds = Object.entries(game.species).filter(([, s]) => s.mega != null).map(([id]) => +id).slice(0, 3);
const ruleSave = {
  dex: {},
  mons: [
    ...megaIds.map((id, i) => ({ uid: 'm' + i, id, level: 100, shiny: false })),
    { uid: 'x1', id: 9, level: 100, shiny: false },
    { uid: 'x2', id: 9, level: 100, shiny: false },
    { uid: 'x3', id: 9, level: 100, shiny: true },
    { uid: 'x4', id: 3, level: 100, shiny: false },
  ],
};
const R = createEngine(game, ruleSave);
const rmons = monsFromSave(ruleSave);
const megaCount = (team) => team.filter((r) => game.species[r.mon.id].mega != null).length;

test('una sola mega por equipo', () => {
  assert.ok(megaIds.length >= 2);
  assert.equal(megaCount(R.teamVs(rmons, { id: 6, level: 100 }, 6).team), 1);
  assert.equal(megaCount(R.teamVsMany(rmons, [{ id: 6, level: 100 }, { id: 3, level: 100 }], 6).team), 1);
  assert.ok(megaCount(R.blocTeam(rmons, game.config.BLOC_BOSS.BOSSES[0], 0, 'atk').team) <= 1);
  assert.ok(megaCount(R.worldBossTeam(rmons).team) <= 1);
});

test('sin repetir Pokémon: misma especie solo si cambia el shiny, y en la Élite ni eso', () => {
  const normal = R.teamVs(rmons, { id: 6, level: 100 }, 6).team.filter((r) => r.mon.id === 9);
  assert.equal(normal.length, 2); // uno normal y uno shiny
  assert.notEqual(normal[0].mon.shiny, normal[1].mon.shiny);
  const elite = R.teamVs(rmons, { id: 6, level: 100 }, 6, { bySpecies: true }).team.filter((r) => r.mon.id === 9);
  assert.equal(elite.length, 1);
});

test('probabilidad de victoria: estable, entre 0 y 1, y mejor con mejor equipo', () => {
  const strong = [{ id: 9, level: 100 }, { id: 9, level: 100 }];
  const weak = [{ id: 3, level: 10 }];
  const foe = [{ id: 6, level: 60 }];
  const a = R.winChance(strong, foe), b = R.winChance(strong, foe);
  assert.equal(a, b);
  assert.ok(a >= 0 && a <= 1);
  assert.ok(a > R.winChance(weak, foe));
  assert.equal(R.winChance([], foe), 0);
});

// Retoques del simulador real sobre el código del juego (con nombres minificados cualquiera).
test('patchApp aplica los retoques y falla si el juego cambia', async () => {
  const { patchApp } = await import('../src/realsim.js');
  const src = 'x;q.TYPE_CHART={};function bt(c,k){if(ze?.mega&&(k===7?!sa.eliteOpen(ze)||Et?.capDone(c):k>=1&&k<=6&&!Et?.capDone(c)))return!1;if(k?!sa.eliteOpen(ze)||!sa.eliteCan(c,k):ct!=="open"&&ct!=="sealed")return!1;return k?{}:ct==="sealed"?{id:c,riddle:1}:{}}function tn(c){if(!c||!sa.LegendZones.get(c.id)?.mega)return!1;return!!c.elite}';
  const out = patchApp(src);
  assert.ok(out.includes('window.__PC=q,q.TYPE_CHART='));
  assert.ok(out.includes('k?!1:!1)return!1'));
  assert.ok(out.includes('}:!1?{id:c,riddle'));
  assert.ok(out.includes('if(!1)return!1;') && !out.includes('capDone'));
  assert.ok(out.includes('function tn(c){return!1;'));
  assert.throws(() => patchApp('q.TYPE_CHART={}'), /no es compatible/);
});

test('rankUpAdvice: subir de rango a un miembro del equipo nunca empeora su valor y respeta el tope', () => {
  const foe = { id: 6, level: 100, boss: true };
  const adv = E.rankUpAdvice(mons, {
    row: (m) => ({ mon: m, ...E.counter(m, foe) }), size: 3, rules: { legendCap: 1 }, cap: 3,
    score: (team) => ({ p: E.winChance(team.map((r) => r.mon), [foe], { kind: 'static', runs: 300 }), v: team.reduce((a, r) => a + r.value, 0) }),
  });
  assert.equal(adv.team.length, 3);
  assert.ok(adv.list.length > 0);
  for (const a of adv.list) {
    assert.ok(a.from < 3);
    assert.equal(a.next.rank, a.from + 1);
    assert.equal(a.top.rank, 3 > a.from + 1 ? 3 : a.from + 1);
    if (a.inTeam) assert.ok(a.next.dv >= 0);
    assert.ok(a.next.team.filter((r) => E.isLegend(r.mon.id)).length <= 1);
  }
  // Pikachu ya está en rango 2: con tope 2 no se le propone
  const capped = E.rankUpAdvice(mons, { row: (m) => ({ mon: m, ...E.counter(m, foe) }), size: 6, cap: 2, score: (t) => ({ v: t.length }) });
  assert.ok(!capped.list.some((a) => a.mon.uid === 'g'));
});

test('blocTeam sigue igual tras separar blocRower', () => {
  const B = game.config.BLOC_BOSS;
  const r = E.blocTeam(mons, B.BOSSES[0], 0, null);
  assert.ok(r.team.length <= B.TEAM);
  assert.ok(r.ranking.every((x, i, a) => !i || a[i - 1].value >= x.value));
});
