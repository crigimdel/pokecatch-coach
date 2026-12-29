// Extrae los datos de combate de PokeCatch Online a data/game.json.
//
// El juego guarda sus tablas (especies, movimientos, tabla de tipos, configuración)
// dentro de un cierre de su bundle, no en `window`. Este script abre el juego en
// Chromium sin interfaz, parchea el bundle al vuelo para exponer ese espacio de nombres
// y vuelca solo lo que el entrenador necesita.
//
// Uso:  npm install && npx playwright install chromium && npm run extract

import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME_URL = 'https://pokecatch-online.app/';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'game.json');
const HOOK = 'a.TYPE_CHART=';

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage({ locale: 'es-ES' });
  await page.addInitScript(() => { try { localStorage.setItem('pokecatch-lang', 'es'); } catch {} });
  let bundle = null;
  await page.route(/\/bundle\/app\.[0-9a-f]+\.js$/, async (route) => {
    const resp = await route.fetch();
    const body = await resp.text();
    if (!body.includes(HOOK)) throw new Error(`El bundle ya no contiene "${HOOK}": hay que actualizar el gancho`);
    bundle = route.request().url().split('/').pop();
    await route.fulfill({ response: resp, body: body.replace(HOOK, 'window.__PC=a,' + HOOK) });
  });
  await page.goto(GAME_URL, { waitUntil: 'networkidle', timeout: 120000 });
  await page.waitForFunction(() => window.__PC && window.__PC.Game && window.__PC.Game.DEX, null, { timeout: 60000 });

  const data = await page.evaluate(() => {
    const a = window.__PC, G = a.Game, C = a.CONFIG, L = a.LegendZones;
    const clone = (v) => JSON.parse(JSON.stringify(v));

    // Especies que aún pueden evolucionar (a.EVOLUTIONS: id -> [{to, ...}]); la torre solo usa formas finales.
    const evolves = new Set();
    const EVO = a.EVOLUTIONS || {};
    for (const [from, list] of Object.entries(EVO)) if ((list || []).some((e) => e && e.to && !a.FORMS?.isMega?.(e.to))) evolves.add(+from);
    for (const e of Object.values(G.PREVO || {})) if (e && e.from) evolves.add(+e.from);

    // Formas alternativas (FORMS.LIST: {id, base}); cuentan para la Pokédex shiny de su especie base.
    const formBase = {};
    for (const f of a.FORMS?.LIST || []) if (f && f.id && f.base) formBase[f.id] = f.base;

    const species = {};
    for (const p of a.POKEDEX) {
      const s = p.stats;
      const isMega = !!a.FORMS?.isMega?.(p.id);
      let being = null;
      try { being = G.beingOf({ id: p.id, uid: 'x', shiny: false }); } catch {}
      species[p.id] = {
        n: p.name,
        t: p.types,
        s: [s.hp, s.atk, s.def, s.spa, s.spd, s.spe],
        l: (p.learnAll || []).map(([lv, mv]) => [lv, mv]),
        r: G.regionOfDex(p.id) || null,
        ...(p.legendary ? { leg: 1 } : {}),
        ...(p.mythical ? { myth: 1 } : {}),
        ...(p.baby ? { baby: 1 } : {}),
        ...(isMega ? { mega: a.FORMS.baseOf(p.id) } : {}),
        ...(formBase[p.id] ? { fb: formBase[p.id] } : {}),
        ...(evolves.has(p.id) ? { evo: 1 } : {}),
        ...(being && being !== 'mon:' + p.id ? { b: being } : {}),
      };
    }

    const moves = {};
    for (const [k, m] of Object.entries(a.MOVES)) {
      moves[k] = { n: m.name, t: m.type, c: m.cat, p: G.movePower(k), a: Math.round(G.moveAcc(k) * 100) / 100 };
    }

    const regions = a.STORY.REGIONS.filter((r) => r.dex).map((r) => ({ key: r.key, name: r.name, dex: r.dex }));

    // Zonas legendarias normales, legendarios errantes (ROAM_ZONES) y megas legendarias (MEGA_ZONES).
    const list = (x) => (Array.isArray(x) ? x : Object.values(x || {}));
    const seen = new Set();
    const zones = [...list(L.ZONES), ...list(L.ROAM_ZONES), ...list(L.MEGA_ZONES)].filter((z) => !seen.has(z.id) && seen.add(z.id)).map((z) => {
      const elite = [1, 2, 3, 4, 5].map((t) => { try { return L.eliteKnobs(z.id, z.id, t); } catch { return null; } });
      // Captura shiny (después de la Élite V): los ajustes de la Élite V con los propios de cada legendario.
      let chroma = null;
      try { chroma = L.eliteKnobs(z.id, z.id, 5, true); } catch { /* sin captura shiny */ }
      const kind = z.mega ? 'mega' : z.roam ? 'roam' : 'zone';
      return { id: z.id, kind, base: z.base ?? null, region: z.region, zone: z.zone, level: z.level || 100, hp: z.hp ?? null, power: z.power ?? null, burst: z.burst || null, counter: z.counter || null, elite, chroma };
    });

    const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, clone(o[k])]));
    const config = pick(C, [
      'MAX_LEVEL', 'TEAM_SIZE', 'LEVEL_GAP', 'HP_LEVEL_MAX', 'HP_LEVEL_SCALE', 'HP_BOOST', 'SHINY_STAT_BONUS', 'SHINY_DEX',
      'MOVE_BLACKLIST', 'TYPE_EFF_MIN', 'TYPE_EFF_MAX', 'TASTES', 'LEGEND_ZONE', 'ELITE', 'WORLDBOSS', 'BLOC_BOSS',
      'TEAM_APART', 'ENEMY_HP_PER_ALLY', 'ENCOUNTER_EDGE', 'POWER_SLOPE', 'DUEL_RUNS', 'SPEED_WEAR', 'TYPE_POWER',
    ]);
    config.RANK_STAT = C.UNDERGROUND.RANK_STAT;
    config.RANK_MAX = C.UNDERGROUND.RANK_MAX;
    config.RAID = pick(C.RAID, ['LEVEL', 'MINE', 'ALLIES', 'BOSS']);
    config.TOWER = pick(C.TOWER, ['SIZE', 'LEVEL_START', 'LEVEL_STEP', 'LEVEL_MAX', 'BOSS_LEVEL', 'BOSS_EVERY', 'BOSS_TOP']);
    config.DAY_FILE = C.DAY_FILE?.URL || null;
    config.SHINY_DEX_SKIP = clone(C.ONLINE_TRADE?.QUEST || []);

    return { version: C.VERSION, species, moves, typeChart: clone(a.TYPE_CHART), types: Object.keys(a.TYPE_CHART), regions, zones, config };
  });

  // Si solo cambia el nombre del bundle (el juego se vuelve a publicar sin tocar los datos), no reescribe
  // el archivo: así la tarea programada no hace commits vacíos.
  const strip = ({ bundle: _b, extractedAt: _e, ...rest }) => JSON.stringify(rest);
  if (existsSync(OUT) && strip(JSON.parse(readFileSync(OUT, 'utf8'))) === strip(data)) {
    console.log(`Sin cambios en los datos (juego v${data.version}, ${bundle})`);
    process.exitCode = 0;
  } else {
    data.bundle = bundle;
    data.extractedAt = new Date().toISOString();
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(data));
    console.log(`OK ${OUT}: ${Object.keys(data.species).length} especies, ${Object.keys(data.moves).length} movimientos, ${data.zones.length} zonas legendarias (juego v${data.version}, ${bundle})`);
  }
} finally {
  await browser.close();
}
