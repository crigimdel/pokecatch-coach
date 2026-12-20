// Comprueba que src/engine.js da los mismos números que el juego.
//
// Abre el juego en Chromium sin interfaz con TU partida metida en su almacenamiento local
// (sin iniciar sesión y con las llamadas a su servidor bloqueadas, así que no toca tu cuenta),
// y compara estadísticas, PS, potencia contra el jefe mundial y el valor de counter que calcula
// el propio juego con los del motor.
//
// Uso:  node tools/verify-against-game.mjs ruta/a/pokecatch-save.json

import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createEngine, monsFromSave } from '../src/engine.js';

const file = process.argv[2];
if (!file) { console.error('Uso: node tools/verify-against-game.mjs pokecatch-save.json'); process.exit(2); }
const saveText = readFileSync(file, 'utf8');
const save = JSON.parse(saveText);
const game = JSON.parse(readFileSync(new URL('../data/game.json', import.meta.url), 'utf8'));
const E = createEngine(game, save);
const mons = monsFromSave(save);

const sample = [
  ...mons.filter((m) => m.shiny).slice(0, 20),
  ...mons.filter((m) => m.taste || m.rank).slice(0, 20),
  ...mons.filter((m) => !m.shiny).slice(0, 30),
];
const zone = game.zones[0];
const foes = [
  { id: 6, level: 100 },
  { id: 248, level: 80 },
  { ...E.raidFoe(game.config.BLOC_BOSS.BOSSES[0]) },
  { id: zone.id, level: zone.level, boss: true },
  { id: zone.id, level: zone.level, boss: true, elite: 2 },
];

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.co\/(rest|auth|functions)/, (r) => r.abort());
  const page = await ctx.newPage();
  await page.addInitScript((s) => {
    if (!sessionStorage.getItem('coach-verify')) { sessionStorage.setItem('coach-verify', '1'); localStorage.setItem('gachamon-save-v1', s); }
  }, saveText);
  await page.route(/\/bundle\/app\.[0-9a-f]+\.js$/, async (route) => {
    const resp = await route.fetch();
    await route.fulfill({ response: resp, body: (await resp.text()).replace('a.TYPE_CHART=', 'window.__PC=a,a.TYPE_CHART=') });
  });
  await page.goto('https://pokecatch-online.app/', { waitUntil: 'networkidle', timeout: 120000 });
  await page.waitForFunction(() => window.__PC?.Game?.S?.mons?.length, null, { timeout: 60000 });

  const res = await page.evaluate(({ uids, foes }) => {
    const a = window.__PC, G = a.Game, A = a.Adventure;
    return uids.map((uid) => {
      const m = G.S.mons.find((x) => x.uid === uid);
      if (!m) return null;
      const mm = { ...m, hp: null, status: null };
      return { uid, st: G.statsOf(mm), hp: G.maxHp(mm), wb: a.WorldBoss.power(m), cv: foes.map((f) => A.counterValue(mm, { ...f, foe: true })) };
    }).filter(Boolean);
  }, { uids: sample.map((m) => m.uid), foes });

  let bad = 0;
  const worst = foes.map(() => 0);
  for (const r of res) {
    const m = mons.find((x) => x.uid === r.uid);
    const same = JSON.stringify(E.statsOf(m)) === JSON.stringify(r.st) && E.maxHp(m) === r.hp && E.wbPower(m) === r.wb;
    if (!same) { bad++; console.log('Diferencia en', m.id, m.uid, { juego: r.st, motor: E.statsOf(m) }); }
    foes.forEach((f, i) => {
      const v = E.counter(m, f).value, g = r.cv[i];
      const err = g ? Math.abs(v / g - 1) : (v ? 1 : 0);
      worst[i] = Math.max(worst[i], err);
    });
  }
  console.log(`Estadísticas/PS/potencia: ${res.length - bad}/${res.length} idénticas`);
  foes.forEach((f, i) => console.log(`Counter contra ${f.id}${f.boss ? ' (jefe' + (f.elite ? ' élite ' + f.elite : '') + ')' : ''}: error máximo ${(100 * worst[i]).toFixed(2)} %`));
  process.exitCode = bad || worst.some((w) => w > 0.01) ? 1 : 0;
} finally {
  await browser.close();
}
