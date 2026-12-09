// LAB ONLY — aperçu du module Dragon (shared/dragon.js, le vrai module) sur un FAUX Core local : la liste des modules,
// l'état du Dragon, son kit d'aperçu et l'achat « appliquer », comme les sert le Core (apps/core-api/src/modules/dragon.ts :
// 500 Jetons, un seul délai de 5 min pour toute la chaîne, refus `global_cooldown` avant tout débit). Le kit et la palette
// du stream viennent de /bench/dragon/*.json (construits hors du dépôt par apps/studio/server/scripts/dragon-ext-kit.ts).
// Le délai est partagé par tous les cadres de la page (localStorage) : un achat dans l'un bloque les autres.
// Paramètres : dgLive=0 (hors live), dgKit=0 (pas de kit). Jamais embarqué (scripts/package.mjs retire lab-modules/).
import { loadHostModules, registerDemoSource } from '../../shared/module-registry.js';

const PRICE = 500;
const COOLDOWN_S = 300;
const KEY = 'lab-dragon';
const query = new URLSearchParams(globalThis.location?.search ?? '');
const live = query.get('dgLive') !== '0';
const withKit = query.get('dgKit') !== '0';

const read = () => {
  try {
    return JSON.parse(globalThis.localStorage.getItem(KEY)) ?? {};
  } catch {
    return {};
  }
};
const write = (s) => globalThis.localStorage.setItem(KEY, JSON.stringify(s));
const fail = (status, code, extra = {}) =>
  Promise.reject(Object.assign(new Error(code), { code, status, details: { ok: false, error: code, ...extra } }));
const json = async (name) => {
  const r = await globalThis.fetch(`/bench/dragon/${name}.json`);
  return r.ok ? r.json() : null;
};

const action = () => ({
  name: 'appliquer',
  label: 'Appliquer au dragon',
  price: PRICE,
  available: live,
  unavailable_reason: live ? null : 'stream_offline',
});
const entry = () => ({
  id: 'dragon',
  label: 'Dragon',
  description: 'Change les couleurs du dragon et du cadre de la webcam sur le stream.',
  category: 'interactions',
  enabled: true,
  actions: [action()],
});

registerDemoSource(async (method, path, body, next) => {
  if (path === '/modules/v3' && method === 'GET') return { modules: [entry()] };
  if (path === '/modules/v3/dragon/state') {
    const s = read();
    const kit = withKit ? await json('kit') : null;
    const left = s.last_at ? Math.max(0, s.last_at + COOLDOWN_S * 1000 - Date.now()) : 0;
    return {
      id: 'dragon',
      label: 'Dragon',
      enabled: true,
      actions: [action()],
      state: {
        kit_version: kit?.version ?? null,
        palette: s.palette ?? (await json('state'))?.palette ?? null,
        cooldown_s: COOLDOWN_S,
        retry_after_ms: left,
      },
      recent: [],
    };
  }
  if (path === '/modules/v3/dragon/asset/kit') {
    const kit = withKit ? await json('kit') : null;
    return kit ?? fail(404, 'asset_not_found');
  }
  if (path === '/modules/v3/dragon/appliquer' && method === 'POST') {
    if (!live) return fail(409, 'stream_offline');
    if (Number.isInteger(body?.expected_price) && body.expected_price !== PRICE) return fail(409, 'price_changed');
    const s = read();
    const left = s.last_at ? s.last_at + COOLDOWN_S * 1000 - Date.now() : 0;
    if (left > 0) return fail(409, 'global_cooldown', { retry_after_ms: left });
    write({ last_at: Date.now(), palette: body.input });
    return { ok: true, status: 'queued', result: { palette: body.input, by: 'Toi' } };
  }
  return next();
});

// The Hub reads the server's list after its first render, which drops ?demoModule=dragon: read it now (before the
// viewer starts, app/v2.js awaits this import) so the frame opens on the module.
await loadHostModules({ moduleCatalog: async () => ({ modules: [entry()] }) });
