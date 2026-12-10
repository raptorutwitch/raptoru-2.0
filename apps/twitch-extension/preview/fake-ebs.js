// Fake EBS of the whole-extension preview (npm run ext:preview). The extension's REAL pages run in demo mode
// (RUNTIME.fixtureCall, the calibration build's hook): every answer comes from this page's memory — no network, no
// Core, no Twitch, no Studio, nothing debited. Bundled for the browser by preview.mjs (esbuild), served as
// /bench/preview-ebs.js. Sources, first match wins:
//   1. Casino, Mini-jeux (Random Ban), the shared fictitious balance: the casino demo's local Core
//      (test/responsive/casino-demo/local-core.js — the Core's own game engines);
//   2. Commandes, Roue du Sub, Événements, Chaos, Dragon, level: ./fixtures.js; Chaos moderation:
//      ./fixtures-interactions.js; Jeu des mots: ./fixtures-wordgame.js;
//   3. everything else (session, TTS, Soundboard, Bonk, Tombola with an open round, moderation, Music Hub): the
//      anonymised calibration fixtures (calibration/adapter.js).
// The frame's query: previewRole=viewer|moderator|broadcaster, previewOpen=profile|bjwatch (a first tap, below).
/* global window, document, location, URL, URLSearchParams, structuredClone, setTimeout */
import { createCalibrationSource } from '../calibration/adapter.js';
import { casinoDemoCall } from '../test/responsive/casino-demo/local-core.js';
import {
  effectById,
  normalizeChoice,
  priceOf,
} from '../extension/modules/interactions/catalog.js';
import * as F from './fixtures.js';
import { interactionsCall } from './fixtures-interactions.js';
import { withShell } from './fixtures-shell.js';
import { hubRoute, hubSession } from './fixtures-hub.js';
import { wordGameCall } from './fixtures-wordgame.js';

const query = new URLSearchParams(location.search);
const ROLE = ['viewer', 'moderator', 'broadcaster'].includes(
  query.get('previewRole'),
)
  ? query.get('previewRole')
  : 'viewer';
const calibration = createCalibrationSource();

/** Routes nobody answered (the smoke test reads them). */
const misses = new Set();
window.__previewMisses = misses;

const refuse = (code, status = 409, extra = {}) =>
  Promise.reject(
    Object.assign(new Error(code), {
      code,
      status,
      details: { ok: false, error: code, ...extra },
    }),
  );
const ok = (body) => Promise.resolve({ ok: true, ...structuredClone(body) });

// The shared fictitious balance (the casino demo's): every purchase of the preview takes from it.
const demo = () => window.__casinoDemo;
function debit(cost) {
  const balance = demo()?.state.balance ?? 0;
  if (cost > balance) return false;
  demo()?.balance(balance - cost);
  return true;
}

async function session(path) {
  const out = await calibration('GET', path);
  const team = ROLE !== 'viewer';
  Object.assign(out, {
    role: ROLE,
    twitch_user_id: F.ME.id,
    viewer_login: F.ME.name,
    user_login: F.ME.login,
    commands_public: true,
    sub_wheel: true,
    event_shop: { enabled: true, edition: F.EVENTS_STATE.edition },
    chaos: { enabled: true },
  });
  if (out.moderation?.tts) out.moderation.tts.can_moderate = team;
  return withShell(hubSession(out, query), { joined }); // favourites (fixtures-hub.js), history and Tombola (fixtures-shell.js)
}

let joined = false;
let seeded = false;
async function route(method, path, body, rawPath, key) {
  if (path === '/session' || path === '/state') return session(path);
  const hub = hubRoute(method, path, body);
  if (hub) return hub;
  // Chaos moderation (console section, viewer card): ./fixtures-interactions.js.
  const ix = await interactionsCall(method, path, body, key, calibration);
  if (ix) return ix;
  // The streamer: the moderation console's « Tu es Streamer : toutes les permissions ».
  if (
    method === 'GET' &&
    path === '/moderation/v2/whoami' &&
    ROLE === 'broadcaster'
  ) {
    const me = await calibration(method, path);
    return {
      ...me,
      role: 'broadcaster',
      actor: { ...me.actor, role: 'broadcaster' },
    };
  }
  // Jeu des mots (state + its realtime long-poll, a find simulated): ./fixtures-wordgame.js.
  const wg = wordGameCall(method, path, rawPath);
  if (wg) return wg;
  if (method === 'GET' && path === '/viewer/progression')
    return ok(F.PROGRESSION);
  if (method === 'GET' && path === '/modules/v3') {
    const casino = await casinoDemoCall(method, path);
    return { modules: [...casino.modules, F.DRAGON] };
  }
  // Blackjack: two tables already playing (simulated players), to watch as a spectator or to join.
  if (path === '/casino/bj/tables' && !seeded) {
    seeded = true;
    demo()?.table(4);
    demo()?.table(2);
  }
  // Mini-jeux, Casino (games, tables, history): the casino demo's local Core.
  if (/^\/casino\//.test(path) || /^\/modules\/v3\/random_ban/.test(path))
    return casinoDemoCall(method, rawPath, body, key);
  if (method === 'GET' && path === '/commands/public')
    return ok(F.COMMANDS_PUBLIC);
  if (method === 'GET' && path === '/commands/mine')
    return ok({ commands: [] });
  if (method === 'GET' && path === '/sub-wheel/me') return ok(F.SUB_WHEEL_ME);
  if (method === 'POST' && path === '/sub-wheel/team/rights')
    return ROLE === 'viewer'
      ? refuse('forbidden', 403)
      : Promise.resolve(structuredClone(F.SUB_WHEEL_TEAM));
  if (method === 'GET' && path === '/events/state') return ok(F.EVENTS_STATE);
  if (method === 'GET' && path === '/events/titles') return ok(F.EVENTS_TITLES);
  if (method === 'GET' && path === '/chaos/state') return ok(F.chaosState());
  if (method === 'POST' && path === '/chaos/quote') {
    const e = effectById(body?.effect);
    if (!e) return refuse('unknown_effect', 400);
    const choice = normalizeChoice(e, body.choice, 60);
    return ok({
      price: priceOf(e, choice).total,
      choice,
      outcome: { kind: 'queue', position: 2, eta_s: 20 },
      block: null,
    });
  }
  if (method === 'POST' && path === '/chaos/buy') {
    if (!debit(Number(body?.expected_price) || 0))
      return refuse('insufficient_funds');
    return ok({
      request: {
        id: `r${Date.now()}`,
        effect: body.effect,
        status: 'queued',
        price: body.expected_price,
        payment: 'jetons',
        position: 2,
        eta_s: 20,
        duration_ms: (body.choice?.duration ?? 10) * 1000,
      },
      outcome: { kind: 'queue', position: 2 },
    });
  }
  // Dragon: its art (the kit) is built outside the repository; without it the module says « Aperçu indisponible ».
  if (method === 'GET' && path === '/modules/v3/dragon/state')
    return ok({
      ...F.DRAGON,
      state: {
        kit_version: (await kit())?.version ?? null,
        palette: null,
        cooldown_s: 300,
        retry_after_ms: 0,
        presets: [],
      },
      recent: [],
    });
  if (method === 'GET' && path === '/modules/v3/dragon/asset/kit')
    return (await kit()) ?? refuse('asset_not_found', 404);
  if (method === 'POST' && path === '/modules/v3/dragon/appliquer')
    return debit(500)
      ? ok({ status: 'queued', result: { palette: body?.input, by: 'Toi' } })
      : refuse('insufficient_funds');
  // Dragon moderation (console and viewer card): fictitious history; each action changes only this page's memory.
  if (
    method === 'POST' &&
    path.startsWith('/modules/v3/moderation/dragon/admin/')
  )
    return dragonAdmin(path.split('/').pop(), body?.input ?? {});
  if (method === 'POST' && path === '/modules/v3/moderation/refund') {
    const row = dragonMod.items.find((r) => r.id === body?.activity_id);
    if (!row?.refundable) return refuse('already_refunded');
    Object.assign(row, {
      status: 'refunded',
      cancelable: false,
      refundable: false,
      replayable: false,
    });
    return ok({ refunded: row.amount });
  }
  // A purchase (TTS, sound, Bonk…): accepted, taken from the fictitious balance; nothing is played anywhere.
  if (method === 'POST' && path === '/actions/tokens') {
    const cost = Number(body?.expected_price ?? body?.payload?.expected_price);
    if (Number.isFinite(cost) && !debit(cost))
      return refuse('insufficient_tokens');
    return ok({ status: 'settled', module_id: body?.module_id });
  }
  if (method === 'POST' && path === '/actions/raffle') {
    const dup = joined;
    joined = true;
    return ok({ joined: true, duplicate: dup, source: 'extension' });
  }
  return null;
}

const dragonMod = structuredClone(F.DRAGON_MODERATION);
function dragonAdmin(action, input) {
  const row = dragonMod.items.find(
    (r) => r.id === (input.activity_id ?? input.redemption_id),
  );
  const done = (patch) => (
    Object.assign(row, patch),
    ok({ result: { ok: true } })
  );
  if (action === 'historique') {
    const items = input.viewer_id
      ? dragonMod.items.filter((r) => r.viewer.id === input.viewer_id)
      : dragonMod.items;
    return ok({ result: { items: items.slice(0, input.limit ?? 50) } });
  }
  if (action === 'delais')
    return ok({ result: { ...dragonMod.delays, at: Date.now() } });
  if (action === 'reset_delai')
    return (
      (dragonMod.delays.global_retry_after_ms = 0),
      ok({ result: { ok: true } })
    );
  if (!row) return refuse('not_found', 404);
  if (action === 'annuler' && row.cancelable)
    return done({
      status: 'canceled',
      cancelable: false,
      refundable: false,
      replayable: false,
    });
  if (action === 'rembourser_points' && row.refundable)
    return done({
      refund: { status: 'done' },
      cancelable: false,
      refundable: false,
      replayable: false,
    });
  if (action === 'rejouer' && row.replayable)
    return ok({ result: { status: 'queued' } });
  return refuse('not_allowed');
}

let kitPromise = null;
const kit = () =>
  (kitPromise ??= window
    .fetch('/bench/preview-kit.json')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null));

export async function previewCall(method, rawPath, body, key) {
  const path = String(rawPath).split('?')[0];
  const out =
    (await route(method, path, body, rawPath, key)) ??
    (await calibration(method, rawPath, body).catch((e) => {
      misses.add(`${method} ${path}`);
      throw e;
    }));
  // One balance everywhere (header, TTS, Tombola…): the casino demo's, which every purchase takes from.
  if (out?.wallet)
    out.wallet = (await casinoDemoCall('GET', '/session')).wallet;
  return out;
}

// The Hub reads the server's module list (Mini-jeux, Dragon) after its first render, which would drop ?demoModule=dragon:
// read it now, into the page's own registry (not a bundled copy), before the viewer starts.
const registry = await import(
  /* @vite-ignore */ new URL('shared/module-registry.js', location.href).href
);
await registry.loadHostModules({
  moduleCatalog: () => route('GET', '/modules/v3'),
});

// ?previewOpen=: opened as a viewer would, by a tap — profile: the mini-profile (the avatar right of the wallet);
// profilehist: its Historique tab; favoris: the favourites editor (« Tous », then « Personnaliser les favoris »); bjwatch: the first Blackjack table, as a spectator (with casinoGame=casino_blackjack).
const OPEN = {
  profile: ['.mp-avatar-btn'],
  profilehist: ['.mp-avatar-btn', '[data-tab="hist"]'],
  bjwatch: ['[data-watch]'],
  favoris: ['.rh-all-toggle', '.rh-fv-entry'],
};
const taps = OPEN[query.get('previewOpen')];
/** `sel` in the page or in an open shadow root (the casino draws in its own). */
function deep(sel, root = document) {
  const hit = root.querySelector(sel);
  if (hit) return hit;
  for (const el of root.querySelectorAll('*'))
    if (el.shadowRoot) {
      const inner = deep(sel, el.shadowRoot);
      if (inner) return inner;
    }
  return null;
}
if (taps)
  (async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const target of taps)
      for (let t = 0; t < 15_000; t += 100) {
        // Found: one more beat, so the screen that drew it is ready to answer (the casino's lobby redraws once).
        if (deep(target)) {
          await wait(600);
          deep(target)?.click();
          break;
        }
        await wait(100);
      }
  })();
