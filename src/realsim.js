// Simulador real: arranca el código del propio juego en un iframe aislado (sim.html) y le pide
// combates de verdad. El código del juego se descarga una sola vez por versión y se guarda en la
// caché del navegador; boot.js (unos 60 KB, dice qué versión hay) se consulta como mucho cada 6 h.

const CDN = 'https://pokecatch-online.app/';
const BOOT_URL = CDN + 'boot.js';
const BOOT_KEY = 'pokecatch-coach-boot';
const BOOT_TTL = 6 * 3600 * 1000;
const CACHE = 'pokecatch-coach-juego';

// Retoques mínimos al código del juego, solo dentro del simulador:
// 1) exponer el espacio de nombres interno del juego;
// 2) dejar empezar cualquier zona o nivel de Élite aunque aún no lo tengas desbloqueado
//    (y repetir zonas ya completadas, también las de megas legendarias), para poder simular.
const PATCHES = [
  { name: 'namespace', re: /([A-Za-z_$][\w$]*)\.TYPE_CHART=/, to: 'window.__PC=$1,$1.TYPE_CHART=' },
  {
    name: 'zone-lock',
    // (desde la v0.6.31x, también «&&!eliteReplay(...)»: repetir una Élite ya ganada)
    re: /([\w$]+)\?!([\w$]+)\.eliteOpen\(([\w$]+)\)\|\|!\2\.eliteCan\(([\w$]+),\1\)(?:&&!\2\.eliteReplay\(\4,\1\))?:([\w$]+)!=="open"&&\5!=="sealed"\)return!1/,
    to: '$1?!1:!1)return!1',
  },
  { name: 'zone-riddle', re: /\}:([\w$]+)==="sealed"\?\{id:([\w$]+),riddle/, to: '}:!1?{id:$2,riddle' },
  // Las megas legendarias solo dejan jugar la Élite cuando ya las has capturado en su mega-raid.
  {
    name: 'mega-lock',
    re: /if\(([\w$]+)\?\.mega&&\(([\w$]+)===7\?!([\w$]+)\.eliteOpen\(\1\)\|\|([\w$]+)\?\.capDone\(([\w$]+)\):\2>=1&&\2<=6&&!\4\?\.capDone\(\5\)\)\)return!1;/,
    to: 'if(!1)return!1;',
  },
  // ...y si a mitad de combate ven que no tienes esa Élite abierta, lo cortan con una «victoria» falsa
  // (evento zoneShut). Sin este retoque, una Élite que aún no has desbloqueado salía al 100 %.
  {
    name: 'mega-shut',
    re: /function ([\w$]+)\(([\w$]+)\)\{if\(!\2\|\|!([\w$]+)\.LegendZones\.get\(\2\.id\)\?\.mega\)return!1;/,
    to: 'function $1($2){return!1;',
  },
  // La captura shiny (nivel 6) solo empieza con la Élite abierta y en la fase «chroma»: que empiece siempre.
  // Opcional: si el juego cambia y no encaja, el simulador lo intenta igualmente sin él.
  {
    name: 'chroma-lock', optional: true,
    re: /([\w$]+)===6\?!\(([\w$]+)\?\.chromaOf\?([\w$]+)===2:([\w$]+)\.eliteOpen\(\2\)&&\(\3===1\|\|\3===2\)\):/,
    to: '$1===6?!1:',
  },
  {
    name: 'chroma-stage', optional: true,
    re: /([\w$]+)=([\w$]+)===6&&([\w$]+)\?\.chromaStage\(([\w$]+)\)/,
    to: '$1=$2===6&&2',
  },
];

async function getBoot(force) {
  if (!force) {
    try {
      const c = JSON.parse(localStorage.getItem(BOOT_KEY) || 'null');
      if (c && Date.now() - c.at < BOOT_TTL) return c.text;
    } catch { /* caché corrupta: se vuelve a pedir */ }
  }
  const text = await (await fetch(BOOT_URL, { cache: 'no-cache' })).text();
  try { localStorage.setItem(BOOT_KEY, JSON.stringify({ at: Date.now(), text })); } catch { /* sin espacio: da igual */ }
  return text;
}

async function getScript(url) {
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* sin Cache API (p. ej. http): se descarga sin guardar */ }
  if (cache) {
    const hit = await cache.match(url);
    if (hit) return hit.text();
  }
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  if (cache) await cache.put(url, resp.clone());
  return resp.text();
}

async function pruneCache(keep) {
  try {
    const cache = await caches.open(CACHE);
    for (const req of await cache.keys()) if (!keep.includes(req.url)) await cache.delete(req);
  } catch { /* nada que limpiar */ }
}

function parseBoot(boot) {
  const m = (re) => boot.match(re)?.[0];
  const urls = {
    css: m(/https:\/\/pokecatch-online\.app\/bundle\/app\.[0-9a-f]+\.css/),
    app: m(/https:\/\/pokecatch-online\.app\/bundle\/app\.[0-9a-f]+\.js/),
    vendor: [...boot.matchAll(/https:\/\/pokecatch-online\.app\/bundle\/vendor-supabase\.[0-9a-f]+\.js/g)].map((x) => x[0]),
  };
  if (!urls.css || !urls.app) throw new Error('No encuentro el código del juego en boot.js.');
  return urls;
}

export function patchApp(text) {
  for (const p of PATCHES) {
    if (!p.re.test(text)) {
      if (p.optional) continue;
      throw new Error(`El juego ha cambiado y el simulador no es compatible todavía (${p.name}).`);
    }
    text = text.replace(p.re, p.to);
  }
  return text;
}

export function createRealSim(saveText) {
  let frame = null;
  let ready = null;
  let nextId = 1;
  const pending = new Map();

  function onMessage(e) {
    if (!frame || e.source !== frame.contentWindow) return;
    const d = e.data || {};
    const job = pending.get(d.id);
    if (!job) return;
    job.seen = Date.now();
    if (d.type === 'progress') job.onProgress?.(d);
    if (d.type === 'done') { pending.delete(d.id); d.error ? job.reject(new Error(d.error)) : job.resolve(d); }
  }

  async function start() {
    let boot = await getBoot(false);
    let urls = parseBoot(boot);
    let scripts;
    try {
      scripts = await Promise.all([...urls.vendor, urls.app].map(async (u) => [u, await getScript(u)]));
    } catch {
      // boot.js guardado apunta a una versión que ya no existe: pedirlo de nuevo.
      boot = await getBoot(true);
      urls = parseBoot(boot);
      scripts = await Promise.all([...urls.vendor, urls.app].map(async (u) => [u, await getScript(u)]));
    }
    pruneCache([...urls.vendor, urls.app]);
    scripts = scripts.map(([u, t]) => [u, u === urls.app ? patchApp(t) : t]);

    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.display = 'none'; // oculto: así el juego no dibuja nada mientras simula
    frame.src = 'sim.html?v=20261224c';
    document.body.appendChild(frame);
    await new Promise((r) => { frame.onload = r; });
    addEventListener('message', onMessage);
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('El juego tarda demasiado en arrancar.')), 45000);
      const h = (e) => {
        if (e.source !== frame.contentWindow || e.data?.type !== 'ready') return;
        removeEventListener('message', h);
        clearTimeout(timer);
        e.data.ok ? resolve(e.data) : reject(new Error(e.data.error));
      };
      addEventListener('message', h);
    });
    frame.contentWindow.postMessage({ type: 'init', save: saveText, boot, urls, scripts }, '*');
    return answer;
  }

  // Vigilante: si el motor deja de contestar (p. ej. el móvil congeló la página), se reinicia
  // y el trabajo falla con un aviso en vez de quedarse esperando para siempre.
  let watchdog = null;
  const api = {};
  function watch() {
    if (watchdog) return;
    watchdog = setInterval(() => {
      if (!pending.size) { clearInterval(watchdog); watchdog = null; return; }
      if (document.hidden) { for (const j of pending.values()) j.seen = Date.now(); return; }
      if ([...pending.values()].some((j) => Date.now() - j.seen > 30000)) {
        const jobs = [...pending.values()];
        api.destroy();
        for (const j of jobs) j.reject(new Error('El motor del juego ha dejado de responder. Vuelve a intentarlo.'));
      }
    }, 2000);
  }

  return Object.assign(api, {
    // Arranca el juego (solo la primera vez). Devuelve una promesa.
    ready() {
      if (!ready) ready = start().catch((err) => { ready = null; throw err; });
      return ready;
    },
    // q = { zone, tier, uids: [...], ranks: { uid: rango }, runs, seed? } (con semilla, mismos «dados» en cada combate)
    async run(q, onProgress) {
      await this.ready();
      const id = nextId++;
      const p = new Promise((resolve, reject) => pending.set(id, { resolve, reject, onProgress, seen: Date.now() }));
      watch();
      frame.contentWindow.postMessage({ type: 'run', id, ...q }, '*');
      p.id = id;
      return p;
    },
    // Cancela solo un trabajo (el resto sigue).
    cancel(id) {
      if (pending.has(id)) frame?.contentWindow.postMessage({ type: 'cancel', id }, '*');
    },
    cancelAll() {
      for (const id of pending.keys()) frame?.contentWindow.postMessage({ type: 'cancel', id }, '*');
    },
    destroy() {
      this.cancelAll();
      removeEventListener('message', onMessage);
      frame?.remove();
      frame = null;
      ready = null;
      pending.clear();
    },
  });
}
