// Motor de recomendaciones de PokeCatch Coach.
//
// Reproduce las fórmulas del propio juego (bundle v0.6.x), extraídas de su código:
//  - Estadísticas:    Game.statsOf  -> floor((floor(2*base*L/100)+5) * mult * gusto)
//  - PS máximos:      Game.maxHp    -> floor(ps * min(HP_LEVEL_MAX, 1+HP_LEVEL_SCALE*L/100) * HP_BOOST)
//  - Daño esperado:   Adventure.ls  -> ((2L/5+2)*P*A/D/50+2) * precisión * STAB * eficacia * LEVEL_GAP^(ΔL)
//  - Valor de counter: Adventure.counterParts (el que usa el juego para su equipo automático)
//  - Equipo:          Adventure.counterTeam (voraz, con límite de legendarios)
//  - Jefe mundial:    WorldBoss.power / autoTeam (solo cuenta la mayor de Ataque o At. Esp.)
//  - Jefe del bloque: BlocBoss.bossAt (estadísticas del jefe por escalón)
// Todo es puro: recibe los datos del juego (data/game.json) y la partida del jugador.

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

export function createEngine(game, save = null) {
  const C = game.config;
  const SP = game.species;
  const MV = game.moves;
  const TC = game.typeChart;
  const blacklist = new Set(C.MOVE_BLACKLIST || []);

  const sp = (id) => SP[id] || null;
  const baseStats = (id) => Object.fromEntries(STATS.map((k, i) => [k, sp(id).s[i]]));
  const bst = (id) => sp(id).s.reduce((a, b) => a + b, 0);
  const isLegend = (id) => !!(sp(id)?.leg || sp(id)?.myth);

  // --- Bonificación shiny ("Pokédex shiny" por región, Game.Ms / Ra) -------------
  const shinyRegionBonus = {};
  function shinyBonus(mon) {
    if (!mon.shiny) return 0;
    const sd = C.SHINY_DEX;
    if (!(sd && sd.ON && mon.mine && save)) return C.SHINY_STAT_BONUS || 0;
    const base = sp(mon.id)?.mega ?? mon.id;
    const reg = sp(base)?.r;
    if (!(reg in shinyRegionBonus)) {
      const r = game.regions.find((x) => x.key === reg);
      if (!r) shinyRegionBonus[reg] = 0;
      else {
        // Game.shinyDexIds: especies de la región sin legendarios, singulares ni las de misión de intercambio
        const skip = new Set(C.SHINY_DEX_SKIP || []);
        const ids = Object.keys(SP).map(Number)
          .filter((id) => id >= r.dex[0] && id <= r.dex[1] && !SP[id].leg && !SP[id].myth && !skip.has(id));
        // Game.shinyGot: la especie, o alguna de sus formas, capturada en shiny
        const formsOf = {};
        for (const [fid, s] of Object.entries(SP)) if (s.fb) (formsOf[s.fb] ||= []).push(fid);
        const got = ids.filter((id) => save.dex?.[id]?.shiny || (formsOf[id] || []).some((f) => save.dex?.[f]?.shiny)).length;
        const steps = sd.STEPS || 10;
        const step = Math.min(steps, Math.floor((got * steps) / ids.length));
        shinyRegionBonus[reg] = (step * (sd.MAX || 0)) / steps;
      }
    }
    return shinyRegionBonus[reg];
  }

  // --- Gustos (TASTES.mult) -----------------------------------------------------------
  function tasteEff(x) {
    const T = C.TASTES;
    const B = Math.min(Math.max(+x || 0, 0), T.MAX) / T.MAX;
    return T.CAP * ((1 - T.LIN) * (1 - (1 - B) ** 2) + T.LIN * B);
  }
  function tasteMult(taste, stat) {
    if (!taste || !(stat in C.TASTES.FLAVORS)) return 1;
    return 1 + tasteEff(taste.up?.[stat] || 0) - (stat === taste.h ? C.TASTES.DIS0 : 0);
  }

  const rankOf = (m) => Math.min(C.RANK_MAX, Math.max(0, Math.floor(+m?.rank || 0)));
  // m.rankEff: rango efectivo con decimales (en la Élite, lo que pasa de su nivel cuenta un 10 %).
  const statMult = (m) => (1 + shinyBonus(m)) * (m.statMult || 1) * C.RANK_STAT ** (m.rankEff ?? rankOf(m));

  function statsOf(m) {
    const b = baseStats(m.id), L = m.level, k = statMult(m);
    const st = (s) => Math.floor((Math.floor((2 * b[s] * L) / 100) + 5) * k * (m.taste ? tasteMult(m.taste, s) : 1));
    return { hp: Math.floor((Math.floor((2 * b.hp * L) / 100) + L + 10) * k), atk: st('atk'), def: st('def'), spa: st('spa'), spd: st('spd'), spe: st('spe') };
  }

  const hpLevel = (L) => Math.min(C.HP_LEVEL_MAX, 1 + (C.HP_LEVEL_SCALE * L) / 100);
  const maxHp = (m) => Math.floor(statsOf(m).hp * hpLevel(m.level) * C.HP_BOOST * (m.hpMult || 1));

  function effectiveness(type, defTypes) {
    let e = 1;
    for (const t of defTypes) e *= TC[type]?.[t] ?? 1;
    return Math.min(C.TYPE_EFF_MAX, Math.max(C.TYPE_EFF_MIN, e));
  }

  // Movimientos que puede usar (Game.learnOf: aprendidos hasta su nivel, sin la lista negra ni los vetados)
  function movesOf(m) {
    if (m.moves) return m.moves.map((k) => [0, k]);
    const all = sp(m.id).l;
    const ban = Array.isArray(m.ban) ? m.ban : null;
    if (!ban || !ban.length) return all;
    const kept = all.filter(([, k]) => !ban.includes(k));
    return kept.some(([lv, k]) => lv <= m.level && (MV[k]?.p || 0) > 0) ? kept : all;
  }

  // Daño esperado por golpe del mejor movimiento de `att` contra `def` (Adventure.ls)
  function bestHit(att, def, only = null) {
    const at = sp(att.id).t, dt = sp(def.id).t;
    const sa = statsOf(att), sd = statsOf(def);
    let best = 0, move = null;
    for (const [lv, k] of only ? [[0, only]] : movesOf(att)) {
      if (lv > att.level || (!only && !att.moves && blacklist.has(k))) continue;
      const mv = MV[k];
      const P = mv ? mv.p : 0;
      if (P <= 0) continue;
      const phys = mv.c === 'phys';
      const raw = ((2 * att.level) / 5 + 2) * P * (phys ? sa.atk : sa.spa) / Math.max(1, phys ? sd.def : sd.spd) / 50 + 2;
      const v = raw * (mv.a / 100) * (at.includes(mv.t) ? 1.5 : 1) * effectiveness(mv.t, dt);
      if (v > best) { best = v; move = k; }
    }
    return { dmg: best * C.LEVEL_GAP ** (att.level - def.level), move };
  }

  // Movimientos ofensivos utilizables contra `def` (no inmune), en el orden en que los aprende
  const rawEff = (type, defTypes) => defTypes.reduce((e, t) => e * (TC[type]?.[t] ?? 1), 1);
  function usable(att, def, extra = () => true) {
    const dt = sp(def.id).t;
    return [...new Set(movesOf(att).filter(([lv, k]) => lv <= att.level && !blacklist.has(k) && MV[k] && MV[k].p > 0
      && rawEff(MV[k].t, dt) !== 0 && extra(k)).map(([, k]) => k))];
  }
  // Adventure.wr: contraataque = el movimiento más flojo que no sea el principal (mejor si no es STAB)
  function counterMove(boss, me, forced = null) {
    if (forced && MV[forced] && rawEff(MV[forced].t, sp(me.id).t) !== 0) return forced;
    const main = bestHit(boss, me).move;
    const list = usable(boss, me, (k) => k !== main);
    const bt = sp(boss.id).t;
    const off = list.filter((k) => !bt.includes(MV[k].t));
    const pick = (off.length ? off : list).sort((x, y) => MV[x].p - MV[y].p)[0];
    return pick || main;
  }
  // Adventure.rr: en zonas legendarias sin contraataque fijo, el STAB de potencia mediana
  function medianStab(boss, me) {
    const bt = sp(boss.id).t;
    const list = usable(boss, me, (k) => bt.includes(MV[k].t)).sort((x, y) => MV[x].p - MV[y].p);
    return list.length ? list[(list.length - 1) >> 1] : counterMove(boss, me);
  }

  // Lo que pega un jefe (Adventure.Vs): golpe normal repartido + contraataque + ráfaga de rabia
  const LZ = C.LEGEND_ZONE;
  // Ajuste global de bossFight frente a combates reales del juego (ver test/engine.test.js).
  // spread: azar extra de cada combate (lo que el modelo no simula: estados, velocidad, críticos del jefe...).
  const BOSS_CALIB = { hp: 1.1, power: 1, spread: 0.2 };
  const zoneOf = (id) => (game.zones || []).find((z) => z.id === id) || null;
  // Las tres partes por separado: golpe normal, contraataque al que le pega y ráfaga de rabia.
  function bossParts(boss, me, zone = zoneOf(boss.id)) {
    const z = zone || {};
    const burstImmune = z.burst && MV[z.burst] && rawEff(MV[z.burst].t, sp(me.id).t) === 0;
    const cm = z.id && !z.counter ? medianStab(boss, me) : counterMove(boss, me, z.counter);
    const burst = z.burst && !burstImmune ? z.burst : bestHit(boss, me).move;
    const hit = (k) => (k ? bestHit(boss, me, k).dmg : 0);
    return { normal: bestHit(boss, me).dmg, counter: LZ.COUNTER * hit(cm), burst: LZ.BURST * hit(burst) };
  }
  function bossIncoming(boss, me) {
    const b = bossParts(boss, me);
    return b.normal / C.TEAM_SIZE + b.counter + (C.TEAM_SIZE / LZ.RAGE) * b.burst;
  }

  // Valor de un Pokémon propio contra un rival (Adventure.counterParts). Más alto = mejor.
  function counter(mine, foe) {
    const me = { ...mine, level: Math.min(mine.level, foe.level) };
    const out = bestHit(me, foe);
    const back = bestHit(foe, me);
    const hp = maxHp(me);
    const incoming = foe.boss ? bossIncoming(foe, me) : back.dmg;
    const value = (out.dmg * hp) / Math.max(1, foe.boss ? incoming : Math.max(hp / 10, incoming));
    return { value, move: out.move, dmg: out.dmg, foeMove: back.move, foeDmg: incoming, hp, survives: incoming > 0 ? hp / incoming : Infinity, level: me.level };
  }

  // --- Reglas de equipo ----------------------------------------------------------------------
  // Game.beingOf: cada Pokémon cuenta como "especie + shiny"; todas las megas comparten la misma
  // clave ("Une seule Méga par équipe"). bySpecies (sin repetir especie aunque sea shiny) queda como opción;
  // el Coach no la usa: en la Élite también se puede llevar la misma especie si una es shiny.
  const beingOf = (m) => sp(m.id)?.b ?? (m.shiny ? 'shiny:' : 'mon:') + m.id;
  const speciesOf = (m) => sp(m.id)?.b ?? 'sp:' + m.id;
  const isMega = (m) => sp(m.id)?.mega != null;
  const apart = (x, y) => (C.TEAM_APART || []).some(([a, list]) => (x.id === a && list.includes(y.id)) || (y.id === a && list.includes(x.id)));
  // ¿Puede entrar `m` en un equipo que ya tiene `team`?
  function fits(team, m, { legendCap = Infinity, bySpecies = false } = {}) {
    const key = bySpecies ? speciesOf : beingOf;
    const k = key(m);
    if (team.some((t) => key(t) === k || apart(t, m))) return false;
    if (isMega(m) && team.some(isMega)) return false;
    if (isLegend(m.id) && team.filter((t) => isLegend(t.id)).length >= legendCap) return false;
    return true;
  }

  // Un solo rival: Adventure.counterTeam (voraz por valor) con las reglas de equipo.
  function teamVs(mons, foe, size, rules = {}) {
    const rows = mons.map((m) => ({ mon: m, ...counter(m, foe) })).sort((a, b) => b.value - a.value);
    const team = [];
    for (const r of rows) {
      if (team.length >= size) break;
      if (fits(team.map((t) => t.mon), r.mon, rules)) team.push(r);
    }
    return { team, ranking: rows };
  }

  // Varios rivales (torre): voraz por cobertura. Cada rival cuenta lo que vale contra él el mejor
  // miembro del equipo (normalizado), más un poco de valor medio.
  function teamVsMany(mons, foes, size, rules = {}) {
    const grid = mons.map((m) => foes.map((f) => counter(m, f)));
    const bestPer = foes.map((_, j) => Math.max(1e-9, ...grid.map((row) => row[j].value)));
    const norm = grid.map((row) => row.map((c, j) => c.value / bestPer[j]));
    const avg = norm.map((row) => row.reduce((a, b) => a + b, 0) / foes.length);
    const chosen = [];
    const score = (idxs) => {
      let s = 0;
      for (let j = 0; j < foes.length; j++) s += Math.max(0, ...idxs.map((i) => norm[i][j]));
      return s + 0.1 * idxs.reduce((a, i) => a + avg[i], 0);
    };
    while (chosen.length < size && chosen.length < mons.length) {
      let bi = -1, bs = -Infinity;
      const cur = chosen.map((i) => mons[i]);
      for (let i = 0; i < mons.length; i++) {
        if (chosen.includes(i) || !fits(cur, mons[i], rules)) continue;
        const s = score([...chosen, i]);
        if (s > bs) { bs = s; bi = i; }
      }
      if (bi < 0) break;
      chosen.push(bi);
    }
    const covers = (i) => foes.map((f, j) => ({ foe: f, ...grid[i][j], norm: norm[i][j] }));
    const team = chosen.map((i) => ({ mon: mons[i], avg: avg[i], vs: covers(i) }));
    const ranking = mons.map((m, i) => ({ mon: m, avg: avg[i] })).sort((a, b) => b.avg - a.avg);
    return { team, ranking };
  }

  // --- Probabilidad de victoria (Adventure.winChance) -----------------------------------------
  // El juego estima un combate como una serie de duelos entre los Pokémon de delante: gana cada
  // duelo con probabilidad sigmoide(diferencia de "fuerza") y el ganador queda tocado.
  const TP = C.TYPE_POWER;
  const statSum = (m) => { const s = statsOf(m); return s.hp + s.atk + s.def + s.spa + s.spd + s.spe; };
  function typeEdge(a, b) { // Adventure.bo
    const at = sp(a.id).t, bt = sp(b.id).t;
    const k = bestMoveAgainst(a, bt);
    const off = k ? rawEff(MV[k].t, bt) : 1;
    const def = Math.max(...bt.map((t) => rawEff(t, at)));
    return (off === 0 ? TP.immune : off > 1 ? TP.strong : off < 1 ? TP.weak : 0) + (def > 1 ? TP.exposed : def < 1 ? TP.resists : 0);
  }
  const strength = (x) => (x - 35) / 9.4; // Adventure.Dn
  // Generador pseudoaleatorio con semilla: el mismo equipo da siempre el mismo porcentaje.
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function winChance(team, foes, { kind = 'trainer', field = 1, foePower = 1, runs = 2000, seed = 1, levelCap = null } = {}) {
    const mine = team.map((m) => (levelCap ? { ...m, level: Math.min(m.level, levelCap) } : m));
    const sumMine = mine.map(statSum), sumFoe = foes.map(statSum);
    const edgeAB = mine.map((m) => foes.map((f) => typeEdge(m, f)));
    const edgeBA = foes.map((f) => mine.map((m) => typeEdge(f, m)));
    const speMine = mine.map((m) => statsOf(m).spe), speFoe = foes.map((f) => statsOf(f).spe);
    const edge = (C.ENCOUNTER_EDGE[kind] || 0) * (kind === 'gym' ? Math.min(1, foes.length / C.TEAM_SIZE) : 1);
    // la(): fuerza media de un lado frente al otro
    const la = (side, other, sums, edges, mult) => side.reduce((acc, u) => acc
      + strength(sums[u.i] * mult * (0.5 + 0.5 * u.h)) + other.reduce((s, o) => s + edges[u.i][o.i], 0) / other.length, 0) / side.length;
    const avgSpe = (side, spe) => side.reduce((a, u) => a + spe[u.i], 0) / side.length;
    const wear = (a, aSpe, b, bSpe) => Math.min(C.SPEED_WEAR[1], Math.max(C.SPEED_WEAR[0], Math.sqrt(avgSpe(b, bSpe) / avgSpe(a, aSpe))));
    const rand = rng(seed);
    let wins = 0;
    for (let r = 0; r < runs; r++) {
      const A = mine.map((_, i) => ({ i, h: 1 })), B = foes.map((_, i) => ({ i, h: 1 }));
      while (A.length && B.length) {
        const a = A.slice(0, field), b = B.slice(0, field);
        const d = la(a, b, sumMine, edgeAB, 1) - la(b, a, sumFoe, edgeBA, foePower) + edge;
        const p = 1 / (1 + Math.exp(-d / C.POWER_SLOPE));
        if (rand() < p) { const w = wear(a, speMine, b, speFoe); a.forEach((u) => { u.h *= 1 - (1 - p) * w; }); B.shift(); }
        else { const w = wear(b, speFoe, a, speMine); b.forEach((u) => { u.h *= 1 - p * w; }); A.shift(); }
      }
      if (!B.length) wins++;
    }
    return mine.length ? wins / runs : 0;
  }

  // --- Jefe mundial (WorldBoss.power / autoTeam) ---------------------------------------
  function wbPower(m) {
    const b = baseStats(m.id);
    const k = (m.shiny ? 1 + C.SHINY_STAT_BONUS : 1) * C.RANK_STAT ** rankOf(m);
    const f = (x) => Math.floor((Math.floor((2 * x * m.level) / 100) + 5) * k);
    return Math.max(f(b.atk), f(b.spa));
  }
  function worldBossTeam(mons, { exclude = new Set() } = {}) {
    const rows = mons.filter((m) => !exclude.has(m.uid)).map((m) => ({ mon: m, power: wbPower(m) })).sort((a, b) => b.power - a.power);
    const seen = new Set(), team = [];
    for (const r of rows) {
      if (team.length >= C.WORLDBOSS.TEAM) break;
      const k = beingOf(r.mon);
      if (seen.has(k) || team.some((t) => apart(t.mon, r.mon))) continue;
      seen.add(k);
      team.push(r);
    }
    return { team, ranking: rows };
  }

  // --- Jefe del bloque (BlocBoss.bossAt + estimación de su simulación) --------------------
  const blocSteps = (taste) => (taste === C.BLOC_BOSS.MULTI?.TASTE ? C.BLOC_BOSS.MULTI.STEPS : C.BLOC_BOSS.STEPS);
  function blocBoss(id, step, taste) {
    const B = C.BLOC_BOSS, x = blocSteps(taste)[step], b = baseStats(id);
    const W = B.BST / bst(id), P = x.lv, D = C.RANK_STAT ** (x.r || 0);
    const F = (s) => Math.floor((Math.floor((2 * b[s] * W * P) / 100) + 5) * D * (s === taste ? 1 + B.LIKE : 1));
    const hp = Math.floor((Math.floor((2 * b.hp * W * P) / 100) + P + 10) * D);
    return { id, level: P, rank: x.r || 0, stats: { atk: F('atk'), def: F('def'), spa: F('spa'), spd: F('spd'), spe: F('spe') }, hp: Math.round(hp * B.HP_K * (x.hp ?? 1)), moves: B.MOVES?.[id] || null };
  }
  const rawDmg = (L, P, A, D) => ((2 * L) / 5 + 2) * P * A / Math.max(1, D) / 50 + 2;
  // Game.bestMoveAgainst: elige por potencia·precisión·STAB·eficacia·estadística base de ataque
  function bestMoveAgainst(m, defTypes) {
    const s = sp(m.id);
    let best = null, bv = -1;
    for (const [lv, k] of movesOf(m)) {
      if (lv > m.level || blacklist.has(k)) continue;
      const mv = MV[k];
      if (!mv || mv.p <= 0) continue;
      const v = mv.p * (mv.a / 100) * (s.t.includes(mv.t) ? 1.5 : 1) * effectiveness(mv.t, defTypes) * (mv.c === 'phys' ? s.s[1] : s.s[3]);
      if (v > bv) { bv = v; best = k; }
    }
    return best;
  }
  function blocTeam(mons, bossId, step, taste) {
    const B = C.BLOC_BOSS, boss = blocBoss(bossId, step, taste);
    const rows = mons.map(blocRower(boss)).sort((a, b) => b.value - a.value);
    const team = [];
    for (const r of rows) {
      if (team.length >= B.TEAM) break;
      if (fits(team.map((t) => t.mon), r.mon)) team.push(r);
    }
    return { boss, team, ranking: rows };
  }
  // Valor de cada Pokémon contra el jefe del bloque (daño por segundo × tiempo que aguanta)
  function blocRower(boss) {
    const B = C.BLOC_BOSS, bt = sp(boss.id).t;
    const bossMoves = (boss.moves || []).filter((k) => MV[k]);
    return (m) => {
      const me = { ...m, level: Math.min(100, m.level) };
      const st = statsOf(me), hp = maxHp(me);
      const k = bestMoveAgainst(me, bt);
      if (!k) return { mon: m, value: 0, dps: 0, move: null, hp, survives: 0 };
      const mv = MV[k], phys = mv.c === 'phys';
      const hit = rawDmg(me.level, mv.p, phys ? st.atk : st.spa, phys ? boss.stats.def : boss.stats.spd)
        * (sp(m.id).t.includes(mv.t) ? 1.5 : 1) * Math.max(0.25, effectiveness(mv.t, bt)) * B.TEAM_K;
      const dps = hit * (1 / B.HIT_S + B.SPECIAL_X / B.SPECIAL_S);
      // Golpe medio del jefe contra este Pokémon (con su lista fija de movimientos)
      const taken = bossMoves.length ? bossMoves.reduce((acc, bk) => {
        const bm = MV[bk], bp = bm.c === 'phys';
        const spread = (B.SPREAD || []).includes(bk);
        return acc + rawDmg(boss.level, bm.p, bp ? boss.stats.atk : boss.stats.spa, bp ? st.def : st.spd)
          * (bt.includes(bm.t) ? 1.5 : 1) * effectiveness(bm.t, sp(m.id).t) * (spread ? B.SPREAD_X : 1) * B.BOSS_K;
      }, 0) / bossMoves.length : 1;
      const survives = hp / Math.max(1, taken);
      const alive = Math.min(B.RIPOSTE_S, survives * B.BOSS_S * B.TEAM * 0.5);
      return { mon: m, value: dps * alive, dps, hit, move: k, hp, taken, survives };
    };
  }

  // --- ¿A quién subir de rango? -------------------------------------------------------------
  // Para cada Pokémon que aún puede subir, lo sube hasta `cap` (por defecto, el rango máximo);
  // rehace el equipo como el juego (voraz por valor, con las reglas de equipo) y mide cuánto mejora.
  //  row(m)       -> { mon, value, ... }  valor de un Pokémon contra el rival
  //  score(team)  -> { p?, v }            p = probabilidad de victoria (opcional), v = valor total
  // Prueba los del equipo y los `pool` mejores del banquillo (por su valor ya subidos a `cap`).
  function rankUpAdvice(mons, { row, size, rules = {}, score, cap = C.RANK_MAX, pool = 30 }) {
    cap = Math.min(C.RANK_MAX, cap);
    const rows = mons.map(row).sort((a, b) => b.value - a.value);
    const pick = (list) => {
      const team = [];
      for (const r of list) {
        if (team.length >= size) break;
        if (fits(team.map((t) => t.mon), r.mon, rules)) team.push(r);
      }
      return team;
    };
    const base = pick(rows);
    const s0 = score(base);
    const inTeam = new Set(base.map((r) => r.mon.uid));
    const up = (m, r) => ({ ...m, rank: r });
    const canUp = mons.filter((m) => rankOf(m) < cap);
    const bench = canUp.filter((m) => !inTeam.has(m.uid))
      .map((m) => ({ m, v: row(up(m, cap)).value })).sort((a, b) => b.v - a.v).slice(0, pool).map((x) => x.m);
    const sameTeam = (t) => t.length === base.length && t.every((r) => inTeam.has(r.mon.uid));
    const out = [];
    for (const m of [...canUp.filter((x) => inTeam.has(x.uid)), ...bench]) {
      const from = rankOf(m);
      const tryRank = (r) => {
        const nr = row(up(m, r));
        const team = pick(rows.map((x) => (x.mon.uid === m.uid ? nr : x)).sort((a, b) => b.value - a.value));
        const s = score(team);
        return { rank: r, team, ...s, dp: s.p != null && s0.p != null ? s.p - s0.p : null, dv: s.v - s0.v,
          joins: !inTeam.has(m.uid) && team.some((t) => t.mon.uid === m.uid), changed: !sameTeam(team) };
      };
      const top = tryRank(cap);
      if (inTeam.has(m.uid) || top.joins) out.push({ mon: m, from, inTeam: inTeam.has(m.uid), top });
    }
    const key = (a) => [a.top.dp ?? 0, a.top.dv];
    out.sort((a, b) => { const ka = key(a), kb = key(b); return kb[0] - ka[0] || kb[1] - ka[1]; });
    return { cap, base: s0, team: base, list: out };
  }

  // --- Rivales -------------------------------------------------------------------------------
  const RB = C.RAID?.BOSS;
  function raidFoe(id) {
    const ratio = RB ? RB.BST_REF / bst(id) : 1;
    return { id, level: C.RAID?.LEVEL || 100, shiny: true, boss: true,
      power: RB ? RB.POWER * ratio ** RB.POWER_EXP * (RB.ADJ?.[id] ?? 1) : 1,
      hpPower: RB ? RB.HP * ratio ** RB.HP_EXP * (RB.ADJ?.[id] ?? 1) : 1 };
  }
  function zoneFoe(zone, tier = 0) {
    const k = tier ? zone.elite?.[tier - 1] : { hp: zone.hp ?? LZ.HP, power: zone.power ?? LZ.POWER };
    return { id: zone.id, level: zone.level || 100, boss: true, elite: tier || 0, power: k?.power ?? 1, hpPower: k?.hp ?? 1 };
  }
  // --- Combate contra un legendario (zona, Élite I–V, captura shiny, captura de mega) ---------
  // Simulación propia del Coach, golpe a golpe, con el mismo reparto que el juego usa para elegir su
  // equipo automático (Adventure.Vs): cada golpe tuyo recibe el contraataque del jefe; cada TEAM_SIZE
  // golpes, el jefe da un golpe normal a uno al azar; cada RAGE golpes, su ráfaga os da a todos.
  // Vida y fuerza del jefe como el juego: maxHp · (1 + ENEMY_HP_PER_ALLY·(TEAM_SIZE−1)) · hp de la
  // zona o Élite; su daño, · power. En la Élite, el rango que pasa del nivel cuenta un ELITE.OVER.
  // Es una estimación: no tiene en cuenta estados, velocidad ni otras mecánicas del combate real.
  // tier: 0 zona, 1–5 Élite, 6 captura shiny (Élite V con sus ajustes), 7 captura de mega (Élite I).
  function zoneKnobs(zone, tier) {
    if (tier === 6) return zone.chroma || zone.elite?.[4] || { hp: C.ELITE.BASE.hp, power: C.ELITE.BASE.power };
    const t = tier === 7 ? 1 : tier;
    if (t) return zone.elite?.[t - 1] || { hp: C.ELITE.BASE.hp, power: C.ELITE.BASE.power };
    if (zone.kind === 'roam') return { hp: LZ.ROAM_HP ?? LZ.HP, power: LZ.ROAM_POWER ?? LZ.POWER };
    return { hp: zone.hp ?? LZ.HP, power: zone.power ?? LZ.POWER };
  }
  function bossFight(team, zone, tier = 0, { runs = 300, seed = 1, calib = BOSS_CALIB } = {}) {
    if (!team.length) return { wins: 0, done: runs };
    const t = tier === 6 ? 5 : tier === 7 ? 1 : tier;
    const kn = zoneKnobs(zone, tier);
    // En la Élite el jefe lleva rango = nivel; en la captura shiny, además, el bonus shiny de estadísticas.
    const boss = { id: zone.id, level: t ? C.MAX_LEVEL : zone.level || 100, rankEff: t || 0, statMult: tier === 6 ? 1 + (C.ELITE.CHROMA?.STAT ?? 0.15) : 1 };
    const mine = team.map((m) => {
      const r = rankOf(m);
      return { ...m, level: Math.min(m.level, boss.level), rankEff: t && r > t ? t + (r - t) * (C.ELITE.OVER ?? 0.1) : r };
    });
    // Zona normal (no errante): el jefe se refuerza con el nivel y el rango medio de tu equipo (aura).
    const aura = !t && zone.kind !== 'roam' && LZ.AURA
      ? (team.reduce((a, m) => a + (m.shiny ? 1 : Math.max(1, Math.min(m.level, C.MAX_LEVEL) / C.MAX_LEVEL * C.RANK_STAT ** rankOf(m))), 0) / team.length) ** LZ.AURA : 1;
    const bossHp = maxHp(boss) * (1 + (C.ENEMY_HP_PER_ALLY || 0) * (C.TEAM_SIZE - 1)) * (kn.hp ?? 1) * aura * calib.hp;
    const pw = (kn.power ?? 1) * aura ** 2 * calib.power;
    const hpMax = mine.map(maxHp);
    const out = mine.map((m) => bestHit(m, boss).dmg);
    const parts = mine.map((m) => bossParts(boss, m, zone));
    const rand = rng(seed);
    const roll = () => (0.85 + 0.15 * rand()) * (rand() < 1 / 16 ? 1.5 : 1);
    let wins = 0;
    for (let r = 0; r < runs; r++) {
      const hp = [...hpMax];
      let alive = mine.map((_, i) => i);
      // Factor de suerte del combate (log-normal), aplicado a la vida del jefe.
      const luck = calib.spread ? Math.exp(calib.spread * Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())) : 1;
      let bh = bossHp * luck, n = 0, turn = 0;
      while (alive.length && bh > 0 && n < 5000) {
        const i = alive[turn % alive.length];
        bh -= out[i] * roll();
        if (bh <= 0) break;
        hp[i] -= parts[i].counter * pw * roll();
        n++;
        if (n % C.TEAM_SIZE === 0) { const j = alive[Math.floor(rand() * alive.length)]; hp[j] -= parts[j].normal * pw * roll(); }
        if (n % LZ.RAGE === 0) for (const j of alive) hp[j] -= parts[j].burst * pw * roll();
        const before = alive.length;
        alive = alive.filter((j) => hp[j] > 0);
        turn = alive.length < before ? turn : turn + 1;
      }
      if (bh <= 0) wins++;
    }
    return { wins, done: runs };
  }

  function towerLevel(floor) {
    const T = C.TOWER;
    return Math.min(T.LEVEL_MAX, Math.floor(T.LEVEL_START + (floor - 1) * T.LEVEL_STEP));
  }
  function towerPool(types, maxDex = 721) {
    return Object.entries(SP).map(([id, s]) => ({ id: +id, s }))
      .filter(({ id, s }) => id <= maxDex && !s.leg && !s.myth && !s.baby && !s.evo && s.t.some((t) => types.includes(t)))
      .map(({ id }) => id);
  }

  return {
    statsOf, maxHp, effectiveness, bestHit, counter, teamVs, teamVsMany, fits, winChance, wbPower, worldBossTeam,
    blocBoss, blocSteps, blocTeam, blocRower, rankUpAdvice, raidFoe, zoneFoe, bossFight, zoneKnobs, towerLevel, towerPool, isLegend, shinyBonus, species: sp,
  };
}

// Pokémon propios de la partida, listos para el motor.
export function monsFromSave(save) {
  if (!save || !Array.isArray(save.mons)) throw new Error('La partida no tiene la lista de Pokémon ("mons").');
  if (save.mons.some((m) => Array.isArray(m))) throw new Error('Esta partida está en formato comprimido; expórtala de nuevo desde el juego.');
  return save.mons.map((m) => ({ ...m, mine: true }));
}
